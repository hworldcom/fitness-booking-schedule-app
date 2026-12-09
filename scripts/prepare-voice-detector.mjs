import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  VOICE_DETECTOR_ASSET_PATH,
  VOICE_DETECTOR_ASSETS,
} from "../src/assistant/voice-detector-assets.ts";
const require = createRequire(import.meta.url);
const vad = path.dirname(require.resolve("@ricky0123/vad-web/package.json"));
const ort = path.resolve(
  path.dirname(require.resolve("onnxruntime-web/wasm")),
  "..",
);
for (const [directory, version] of [
  [vad, "0.0.31"],
  [ort, "1.22.0"],
]) {
  if (
    JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"))
      .version !== version
  )
    throw Error(
      "Voice detector asset version differs from the reviewed runtime",
    );
}
const target = path.join(process.cwd(), "public", VOICE_DETECTOR_ASSET_PATH);
await mkdir(target, { recursive: true });
const manifest = {};
for (const [key, name] of Object.entries(VOICE_DETECTOR_ASSETS)) {
  const source = path.join(
    key === "model" || key === "worklet" ? vad : ort,
    "dist",
    name,
  );
  await copyFile(source, path.join(target, name));
  manifest[name] = createHash("sha256")
    .update(await readFile(source))
    .digest("hex");
}
await copyFile(
  path.join(vad, "dist/bundle.min.js.LICENSE.txt"),
  path.join(target, "vad.LICENSE.txt"),
);
await writeFile(
  path.join(target, "manifest.json"),
  JSON.stringify({ vad: "0.0.31", ort: "1.22.0", sha256: manifest }, null, 2),
);
console.log("Prepared same-origin local speech detector assets.");
