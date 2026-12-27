import "server-only";
import sharp from "sharp";
import {
  COACH_BANNER_MAX_SOURCE_BYTES,
  COACH_BANNER_VARIANTS,
} from "@/domain/coach-website";
import { EVENT_PHOTO_SIZE } from "@/domain/event-photos";

export class InvalidCoachBannerError extends Error {}

async function normalizeImages<Variant extends string>(
  input: Uint8Array,
  variants: Readonly<Record<Variant, { width: number; height: number; maxBytes: number }>>,
) {
  if (!input.byteLength || input.byteLength > COACH_BANNER_MAX_SOURCE_BYTES)
    throw new InvalidCoachBannerError();
  try {
    const source = sharp(input, {
      animated: false,
      failOn: "warning",
      limitInputPixels: 24_000_000,
    });
    const metadata = await source.metadata();
    if (
      !metadata.format ||
      !["jpeg", "png", "webp"].includes(metadata.format) ||
      !metadata.width ||
      !metadata.height ||
      metadata.width < 320 ||
      metadata.height < 120 ||
      metadata.width > 8192 ||
      metadata.height > 8192 ||
      (metadata.pages ?? 1) !== 1
    )
      throw new InvalidCoachBannerError();
    const normalized = {} as Record<
      Variant,
      Uint8Array<ArrayBuffer>
    >;
    for (const variant of Object.keys(variants) as Variant[]) {
      const dimensions = variants[variant];
      const { data, info } = await source
        .clone()
        .rotate()
        .resize(dimensions.width, dimensions.height, {
          fit: "cover",
          position: "centre",
        })
        .flatten({ background: "#f3f1ec" })
        .webp({ quality: 82, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      if (
        info.width !== dimensions.width ||
        info.height !== dimensions.height ||
        data.byteLength > dimensions.maxBytes
      )
        throw new InvalidCoachBannerError();
      normalized[variant] = new Uint8Array(data);
    }
    return Object.freeze(normalized);
  } catch (error) {
    if (error instanceof InvalidCoachBannerError) throw error;
    throw new InvalidCoachBannerError();
  }
}

export function normalizeCoachBanner(input: Uint8Array) {
  return normalizeImages(input, COACH_BANNER_VARIANTS);
}

export async function normalizeEventPhoto(input: Uint8Array) {
  const { photo } = await normalizeImages(input, { photo: EVENT_PHOTO_SIZE });
  return photo;
}
