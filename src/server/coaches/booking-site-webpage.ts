import "server-only";
import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request as requestHttps } from "node:https";
import { BlockList, isIP } from "node:net";
import sharp from "sharp";
import { normalizeCoachBanner } from "./banner-normalization";

const resourceFormats = {
  webpage: {
    types: ["text/html", "application/xhtml+xml"],
    maximumBytes: 512 * 1024,
  },
  image: {
    types: ["image/jpeg", "image/png", "image/webp"],
    maximumBytes: 2 * 1024 * 1024,
  },
};
const blocked = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(prefix, bits);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [prefix, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  blocked.addSubnet(prefix, bits, "ipv6");

export function isPublicImportAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address);
  return (
    family === 6 &&
    globalV6.check(address, "ipv6") &&
    !blocked.check(address, "ipv6")
  );
}

export function publicImportUrl(input: string, base?: URL): URL | null {
  try {
    const url = new URL(input, base);
    const host = url.hostname.replace(/\.$/, "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !host.includes(".") ||
      /(?:^|\.)(?:localhost|local|internal|onion|test|invalid)$/.test(host) ||
      isIP(host) ||
      host.length > 253 ||
      !host
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    )
      return null;
    url.hostname = host;
    url.hash = "";
    return url.href.length <= 2048 ? url : null;
  } catch {
    return null;
  }
}

async function connectToPublicHost(
  url: URL,
  signal: AbortSignal,
  accept: string,
): Promise<IncomingMessage> {
  const addresses = await new Promise<{ address: string; family: number }[]>(
    (done, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      void lookup(url.hostname, { all: true })
        .then(done, reject)
        .finally(() => signal.removeEventListener("abort", abort));
    },
  );
  const address = addresses.find(({ family }) => family === 4) ?? addresses[0];
  if (
    !address ||
    addresses.some(({ address }) => !isPublicImportAddress(address))
  )
    throw new Error("Import host has a non-public address");

  return new Promise((resolveResponse, reject) => {
    const outgoing = requestHttps(
      url,
      {
        agent: false,
        family: address.family,
        lookup: (_host, _options, callback) =>
          callback(null, address.address, address.family),
        signal,
        headers: {
          accept,
          "accept-encoding": "identity",
          "user-agent": "MovX booking-site import",
        },
      },
      resolveResponse,
    );
    outgoing.once("error", reject);
    outgoing.end();
  });
}

export function isInstagramImportHost(url: URL) {
  return (
    url.hostname === "instagram.com" || url.hostname.endsWith(".instagram.com")
  );
}

type RequestResource = (
  url: URL,
  signal: AbortSignal,
  accept: string,
) => Promise<IncomingMessage>;

async function readPublicImportResource(
  source: URL,
  signal: AbortSignal,
  kind: keyof typeof resourceFormats,
  request: RequestResource,
) {
  const { types, maximumBytes } = resourceFormats[kind];
  const allowedUrl = (value: string, base?: URL): URL | null => {
    const url = publicImportUrl(value, base);
    return url && !(kind === "webpage" && isInstagramImportHost(url))
      ? url
      : null;
  };
  const initialUrl = allowedUrl(source.href);
  if (!initialUrl) return null;
  let url: URL = initialUrl;
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await request(url, signal, types.join(", "));
    const status = response.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status)) {
      response.destroy();
      const target = response.headers.location
        ? allowedUrl(response.headers.location, url)
        : null;
      if (!target || redirects === 3) break;
      url = target;
      continue;
    }

    const type = response.headers["content-type"]?.split(";")[0].trim();
    const encoding = response.headers["content-encoding"];
    if (
      status !== 200 ||
      !type ||
      !types.includes(type) ||
      (encoding && encoding !== "identity") ||
      Number(response.headers["content-length"]) > maximumBytes
    ) {
      response.destroy();
      break;
    }

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > maximumBytes) throw new Error("Import resource too large");
      chunks.push(chunk);
    }
    return { bytes: Buffer.concat(chunks), url };
  }
  return null;
}

export async function readBookingSiteWebpage(
  source: URL,
  signal: AbortSignal,
  request: RequestResource = connectToPublicHost,
) {
  const page = await readPublicImportResource(
    source,
    signal,
    "webpage",
    request,
  );
  return page ? { html: page.bytes.toString("utf8"), url: page.url } : null;
}

export async function readBookingSiteImportThumbnail(
  pictureUrl: string,
  requestSignal: AbortSignal,
  request: RequestResource = connectToPublicHost,
  variant: "logo" | "cover" = "logo",
) {
  const url = publicImportUrl(pictureUrl);
  if (!url) return null;
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(2000)]);
  try {
    const image = await readPublicImportResource(url, signal, "image", request);
    if (!image?.bytes.length || signal.aborted) return null;
    if (variant === "cover") {
      const { hero } = await normalizeCoachBanner(image.bytes);
      return signal.aborted
        ? null
        : `data:image/webp;base64,${Buffer.from(hero).toString("base64")}`;
    }

    const source = sharp(image.bytes, {
      animated: false,
      failOn: "warning",
      limitInputPixels: 16_000_000,
    });
    const metadata = await source.metadata();
    if (
      !["jpeg", "png", "webp"].includes(metadata.format ?? "") ||
      (metadata.pages ?? 1) !== 1
    )
      return null;

    const preview = await source
      .timeout({ seconds: 1 })
      .rotate()
      .resize(192, 192, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 76 })
      .toBuffer();
    return !signal.aborted && preview.length <= 64 * 1024
      ? `data:image/webp;base64,${preview.toString("base64")}`
      : null;
  } catch {
    return null;
  }
}
