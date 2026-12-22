import "server-only";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import {
  suggestedBookingSiteUsername,
  type BookingSiteImportDetails,
  type BookingSiteImportResult,
} from "@/domain/booking-site-import";
import { boundedRequestBody } from "@/server/http/bounded-body";
import {
  isInstagramImportHost,
  publicImportUrl,
  readBookingSiteImportThumbnail,
  readBookingSiteWebpage,
} from "./booking-site-webpage";

type JsonRecord = Record<string, unknown>;
function record(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function text(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  return (
    value
      .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
      .trim()
      .slice(0, maximum) || null
  );
}

function imageUrl(value: unknown, source: URL) {
  const item = record(value);
  const image = item?.url ?? item?.contentUrl ?? value;
  return typeof image === "string"
    ? (publicImportUrl(image, source)?.href ?? null)
    : null;
}

function addressText(value: unknown) {
  const address = record(value);
  if (!address) return text(value, 200);
  return text(
    [
      address.streetAddress,
      address.postalCode,
      address.addressLocality,
      address.addressRegion,
      address.addressCountry,
    ]
      .filter((part) => typeof part === "string")
      .join(", "),
    200,
  );
}

const profileSchemaTypes = new Set([
  "Organization",
  "LocalBusiness",
  "ExerciseGym",
  "HealthClub",
  "SportsActivityLocation",
  "SportsClub",
  "Person",
]);

function readProfileSchema(script: string): JsonRecord | null {
  try {
    const root: unknown = JSON.parse(script);
    const candidates = Array.isArray(root) ? root : [root];
    for (const candidate of candidates.slice(0, 40)) {
      const top = record(candidate);
      if (!top) continue;
      const graph = Array.isArray(top["@graph"])
        ? top["@graph"].slice(0, 40)
        : [];
      for (const item of [top, ...graph]) {
        const node = record(item);
        const type = node?.["@type"];
        const types = Array.isArray(type) ? type : [type];
        if (
          node &&
          types.some(
            (value) =>
              typeof value === "string" &&
              profileSchemaTypes.has(value.split("/").at(-1) ?? ""),
          )
        )
          return node;
      }
    }
  } catch {
    // A malformed JSON-LD script does not preclude the page metadata.
  }
  return null;
}

export function readBookingSiteMetadata(
  html: string,
  url: URL,
): BookingSiteImportDetails {
  const metadata = new Map<string, string>();
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [
    ...parse(html).childNodes,
  ].reverse();
  let profile: JsonRecord | null = null;
  let title: string | null = null;
  for (let node = nodes.pop(); node; node = nodes.pop()) {
    if ("tagName" in node) {
      if (node.tagName === "meta") {
        const attrs = new Map(
          node.attrs.map(({ name, value }) => [name, value]),
        );
        const name = (
          attrs.get("property") ?? attrs.get("name")
        )?.toLowerCase();
        const content = attrs.get("content")?.trim();
        if (name && content && !metadata.has(name)) metadata.set(name, content);
      }
      if (node.tagName === "title" && !title) {
        title = text(
          node.childNodes.find((child) => "value" in child)?.value,
          80,
        );
      }
      if (
        node.tagName === "script" &&
        !profile &&
        node.attrs.some(
          ({ name, value }) =>
            name === "type" && value === "application/ld+json",
        )
      ) {
        const script = node.childNodes.find((child) => "value" in child)?.value;
        if (script) profile = readProfileSchema(script);
      }
    }
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--) {
        nodes.push(node.childNodes[index]);
      }
    }
  }
  const pictureUrl = imageUrl(profile?.logo, url);
  const coverCandidates = [
    metadata.get("og:image:secure_url"),
    metadata.get("og:image"),
    metadata.get("twitter:image"),
    profile?.image,
  ]
    .map((value) => imageUrl(value, url))
    .filter((image): image is string => !!image && image !== pictureUrl);
  return {
    displayName:
      text(profile?.name, 80) ??
      text(metadata.get("og:site_name"), 80) ??
      text(metadata.get("og:title"), 80) ??
      title,
    bio:
      text(profile?.description, 1200) ??
      text(metadata.get("og:description"), 1200) ??
      text(metadata.get("description"), 1200),
    address: addressText(profile?.address),
    pictureUrl,
    ...(coverCandidates.length ? { coverCandidates } : {}),
  };
}

function completeImport(
  details: BookingSiteImportDetails,
): BookingSiteImportResult {
  return Object.values(details).some(Boolean)
    ? { status: "ready", details }
    : { status: "no-details" };
}

export async function readInstagramBookingDetails(
  username: string,
  signal: AbortSignal,
  settings: Readonly<Record<string, string | undefined>> = process.env,
  fetchGraph: typeof fetch = fetch,
): Promise<BookingSiteImportResult> {
  const token = settings.MOVX_INSTAGRAM_DISCOVERY_TOKEN?.trim();
  const account = settings.MOVX_INSTAGRAM_DISCOVERY_ACCOUNT_ID?.trim() ?? "";
  const version = settings.MOVX_INSTAGRAM_GRAPH_VERSION?.trim() ?? "";
  if (!token || !/^\d{10,25}$/.test(account) || !/^v\d{1,3}\.0$/.test(version))
    return { status: "instagram-unavailable" };
  if (!/^[a-z0-9._]{1,30}$/i.test(username))
    return { status: "invalid-source" };

  const endpoint = new URL(`https://graph.facebook.com/${version}/${account}`);
  const lookup = (mediaFields: string) => {
    endpoint.searchParams.set(
      "fields",
      `business_discovery.username(${username}){username,name,biography,profile_picture_url${mediaFields}}`,
    );
    return fetchGraph(endpoint, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal,
    });
  };
  let response = await lookup(
    ",media.limit(6){media_type,media_url,thumbnail_url}",
  );
  if (response.status === 400) {
    await response.body?.cancel();
    response = await lookup("");
  }
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.status === 429
  )
    return { status: "instagram-unavailable" };
  if (!response.ok)
    return { status: response.status >= 500 ? "unavailable" : "no-details" };
  const body = await boundedRequestBody(response, 64 * 1024);
  if (!body) return { status: "unavailable" };
  const payload = record(JSON.parse(new TextDecoder().decode(body)));
  const profile = record(payload?.business_discovery);
  if (text(profile?.username, 30)?.toLowerCase() !== username.toLowerCase())
    return { status: "no-details" };
  const source = new URL("https://www.instagram.com/");
  const media = record(profile?.media)?.data;
  const coverCandidates = Array.isArray(media)
    ? media
        .slice(0, 6)
        .map((item) => {
          const post = record(item);
          if (post?.media_type === "VIDEO")
            return imageUrl(post.thumbnail_url, source);
          return post?.media_type === "IMAGE" ||
            post?.media_type === "CAROUSEL_ALBUM"
            ? imageUrl(post.media_url, source)
            : null;
        })
        .filter((image): image is string => image !== null)
    : [];
  return completeImport({
    displayName: text(profile?.name, 80),
    bio: text(profile?.biography, 1200),
    address: null,
    pictureUrl: imageUrl(profile?.profile_picture_url, source),
    ...(coverCandidates.length ? { coverCandidates } : {}),
  });
}

export function parseBookingSiteImportSource(
  value: unknown,
):
  | { source: "website"; url: URL }
  | { source: "instagram"; username: string }
  | null {
  const request = record(value);
  const input = request?.url;
  const source = request?.source;
  if (
    typeof input !== "string" ||
    !input.trim() ||
    input.length > 2048 ||
    (source !== undefined && source !== "website" && source !== "instagram")
  )
    return null;

  const address = input.trim();
  if (source === "website" && address.startsWith("@")) return null;
  if (source === "instagram") {
    const handle = /^@?([a-z0-9._]{1,30})$/i.exec(address)?.[1];
    if (handle) return { source, username: handle };
  }
  // Upgrade copied website addresses before the HTTPS-only transport sees them.
  const websiteAddress =
    source === "instagram"
      ? address
      : address.replace(/^http:\/\//i, "https://");
  const url = publicImportUrl(
    /^[a-z][a-z\d+.-]*:/i.test(websiteAddress)
      ? websiteAddress
      : `https://${websiteAddress}`,
  );
  if (!url) return null;
  if (!isInstagramImportHost(url))
    return source === "instagram" ? null : { source: "website", url };
  if (
    source === "website" ||
    websiteAddress !== address ||
    !["instagram.com", "www.instagram.com"].includes(url.hostname)
  )
    return null;

  const username = /^\/([a-z0-9._]{1,30})\/?$/i.exec(url.pathname)?.[1];
  return username ? { source: "instagram", username } : null;
}

function importFieldProvided(value: unknown) {
  return (
    value !== undefined && (typeof value !== "string" || value.trim() !== "")
  );
}

export function parseBookingSiteImportRequest(value: unknown) {
  const request = record(value);
  if (request?.website !== undefined || request?.instagram !== undefined) {
    const website = parseBookingSiteImportSource({
      source: "website",
      url: request.website,
    });
    const instagram = parseBookingSiteImportSource({
      source: "instagram",
      url: request.instagram,
    });
    const websiteUrl = website?.source === "website" ? website.url : undefined;
    const instagramUsername =
      instagram?.source === "instagram" ? instagram.username : undefined;
    if (
      (!websiteUrl && !instagramUsername) ||
      (!websiteUrl && importFieldProvided(request.website)) ||
      (!instagramUsername && importFieldProvided(request.instagram))
    )
      return null;
    return {
      ...(websiteUrl && { website: websiteUrl }),
      ...(instagramUsername && { instagram: instagramUsername }),
    };
  }
  const input = parseBookingSiteImportSource(value);
  if (!input) return null;
  return input.source === "website"
    ? { website: input.url }
    : { instagram: input.username };
}

export function mergeBookingSiteDetails(
  website: BookingSiteImportDetails | null,
  instagram: BookingSiteImportDetails | null,
): BookingSiteImportDetails {
  const sources = [website, instagram];
  const logo =
    sources.find((details) => details?.picturePreviewUrl) ??
    sources.find((details) => details?.pictureUrl);
  const cover = sources.find((details) => details?.coverPreviewUrl);
  return {
    displayName: website?.displayName ?? instagram?.displayName ?? null,
    bio: website?.bio ?? instagram?.bio ?? null,
    address: website?.address ?? instagram?.address ?? null,
    pictureUrl: logo?.pictureUrl ?? null,
    ...(logo?.picturePreviewUrl
      ? { picturePreviewUrl: logo.picturePreviewUrl }
      : {}),
    ...(cover?.coverPreviewUrl
      ? { coverPreviewUrl: cover.coverPreviewUrl }
      : {}),
  };
}

const importSources = {
  readWebsite: readBookingSiteWebpage,
  readInstagram: readInstagramBookingDetails,
  readThumbnail: readBookingSiteImportThumbnail,
};

async function prepareCover(
  candidates: readonly string[],
  signal: AbortSignal,
  readThumbnail: typeof readBookingSiteImportThumbnail,
) {
  for (const url of [...new Set(candidates)].slice(0, 3)) {
    if (signal.aborted) break;
    const preview = await readThumbnail(url, signal, undefined, "cover");
    if (preview) return preview;
  }
  return null;
}

async function prepareSourceDetails(
  lookup: Promise<BookingSiteImportResult>,
  requestSignal: AbortSignal,
  readThumbnail: typeof readBookingSiteImportThumbnail,
): Promise<BookingSiteImportResult> {
  try {
    const result = await lookup;
    if (result.status !== "ready") return result;
    const { pictureUrl, coverCandidates } = result.details;
    if (requestSignal.aborted || (!pictureUrl && !coverCandidates?.length))
      return result;
    const photoSignal = AbortSignal.any([
      requestSignal,
      AbortSignal.timeout(3000),
    ]);
    const [picturePreviewUrl, coverPreviewUrl] = await Promise.all([
      pictureUrl ? readThumbnail(pictureUrl, photoSignal) : null,
      coverCandidates
        ? prepareCover(coverCandidates, photoSignal, readThumbnail)
        : null,
    ]);
    return {
      status: "ready",
      details: {
        ...result.details,
        ...(picturePreviewUrl ? { picturePreviewUrl } : {}),
        ...(coverPreviewUrl ? { coverPreviewUrl } : {}),
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}

export async function importCoachBookingSiteDetails(
  value: unknown,
  requestSignal: AbortSignal,
  sources = importSources,
): Promise<BookingSiteImportResult> {
  const input = parseBookingSiteImportRequest(value);
  if (!input) return { status: "invalid-source" };
  const importSignal = AbortSignal.any([
    requestSignal,
    AbortSignal.timeout(9000),
  ]);
  const lookupSignal = AbortSignal.any([
    importSignal,
    AbortSignal.timeout(6000),
  ]);
  const [website, instagram] = await Promise.all([
    input.website
      ? prepareSourceDetails(
          sources.readWebsite(input.website, lookupSignal).then((page) =>
            page
              ? completeImport(readBookingSiteMetadata(page.html, page.url))
              : { status: "no-details" },
          ),
          importSignal,
          sources.readThumbnail,
        )
      : null,
    input.instagram
      ? prepareSourceDetails(
          sources.readInstagram(input.instagram, lookupSignal),
          importSignal,
          sources.readThumbnail,
        )
      : null,
  ]);
  if (website?.status === "ready" || instagram?.status === "ready") {
    const result = completeImport(
      mergeBookingSiteDetails(
        website?.status === "ready" ? website.details : null,
        instagram?.status === "ready" ? instagram.details : null,
      ),
    );
    if (result.status !== "ready") return result;
    const suggestedUsername = suggestedBookingSiteUsername({
      website: website?.status === "ready" ? input.website : undefined,
      instagram: instagram?.status === "ready" ? input.instagram : undefined,
    });
    return suggestedUsername ? { ...result, suggestedUsername } : result;
  }
  return website?.status === "unavailable" ||
    instagram?.status === "unavailable"
    ? { status: "unavailable" }
    : (instagram ?? website ?? { status: "no-details" });
}
