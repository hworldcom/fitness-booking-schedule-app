import type { PublicCoachStartingRate } from "./coach-starting-rate";

export const COACH_WEBSITE_SCHEMA_VERSION = 1;
export const COACH_BANNER_MAX_SOURCE_BYTES = 4 * 1024 * 1024;
export const COACH_BANNER_VARIANTS = {
  card: { width: 800, height: 300, maxBytes: 384 * 1024 },
  hero: { width: 1600, height: 600, maxBytes: 1024 * 1024 },
} as const;
export type CoachBannerVariant = keyof typeof COACH_BANNER_VARIANTS;
export type CoachWebsiteContent = Readonly<{
  brandLabel: string;
  introduction: string;
}>;
export type CoachBannerImage = Readonly<{
  url: string;
  width: number;
  height: number;
}>;
export type CoachWebsite = Readonly<{
  schemaVersion: 1;
  revision: number;
  content: CoachWebsiteContent;
  banner: Readonly<Record<CoachBannerVariant, CoachBannerImage>> | null;
  startingRate?: PublicCoachStartingRate;
}>;
export type CoachWebsiteCard = Readonly<{
  schemaVersion: 1;
  revision: number;
  brandLabel: string;
  introduction: string;
  banner: CoachBannerImage | null;
  startingRate?: PublicCoachStartingRate;
}>;
export type CoachWebsiteFailure = Readonly<{
  status:
    | "invalid"
    | "conflict"
    | "signed-out"
    | "forbidden"
    | "unavailable"
    | "not-found";
}>;
export type CoachWebsiteResult =
  | Readonly<{
      status: "ready" | "saved";
      website: CoachWebsite;
      cleanupPending?: boolean;
    }>
  | CoachWebsiteFailure;

export const EMPTY_COACH_WEBSITE_CONTENT: CoachWebsiteContent = Object.freeze({
  brandLabel: "",
  introduction: "",
});

export function isWebsiteRecord(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function isWebsiteRevision(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) &&
    Number(value) >= 0 &&
    Number(value) <= 2147483647
  );
}
export type CoachWebsiteContentIssue = Readonly<{
  field: string;
  message: string;
}>;

/** One validation pass supplies both authoritative parsing and owner feedback. */
export function validateCoachWebsiteContent(value: unknown): {
  content: CoachWebsiteContent | null;
  issues: readonly CoachWebsiteContentIssue[];
} {
  const issues: CoachWebsiteContentIssue[] = [];
  const issue = (field: string, message: string) =>
    issues.push({ field, message });
  if (!isWebsiteRecord(value))
    return {
      content: null,
      issues: [
        {
          field: "content",
          message:
            "Website content could not be read. Reload the saved version before editing.",
        },
      ],
    };
  const record = value;
  if (
    Object.keys(value).some(
      (key) =>
        !Object.hasOwn(EMPTY_COACH_WEBSITE_CONTENT, key) &&
        // Accept old requests and rows without carrying these fields into the DTO.
        ![
          "approach",
          "experience",
          "faqs",
          "focusLabels",
          "languages",
          "socialLinks",
          "websiteUrl",
          "links",
        ].includes(key),
    )
  )
    issue(
      "content",
      "Website content contains an unrecognized field. Reload the saved version before editing.",
    );
  function text(
    raw: unknown,
    field: string,
    label: string,
    max: number,
  ) {
    if (typeof raw !== "string") {
      issue(field, `${label} must be text.`);
      return "";
    }
    const result = raw.replace(/\r\n/g, "\n").trim();
    if ([...result].length > max)
      issue(
        field,
        `${label} must be ${max.toLocaleString("en-US")} characters or fewer (currently ${[...result].length.toLocaleString("en-US")}).`,
      );
    if (
      /[<>\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(
        result,
      )
    )
      issue(
        field,
        `${label} contains unsupported characters. Remove angle brackets and hidden control characters.`,
      );
    if (/[\n\t]/.test(result))
      issue(field, `${label} must be on one line, without tabs.`);
    return result;
  }
  const optional = (key: string) =>
    record[key] === undefined ? "" : record[key];
  const brandLabel = text(
    optional("brandLabel"),
    "brandLabel",
    "Brand label",
    80,
  );
  const introduction = text(
    optional("introduction"),
    "introduction",
    "Short introduction",
    220,
  );
  return {
    content: issues.length
      ? null
      : Object.freeze({
          brandLabel,
          introduction,
        }),
    issues: Object.freeze(issues),
  };
}

// Rebuild the DTO rather than forwarding arbitrary object fields to SQL/browser props.
export function parseCoachWebsiteContent(
  value: unknown,
): CoachWebsiteContent | null {
  return validateCoachWebsiteContent(value).content;
}

export function coachBannerUrl(
  slug: string | null,
  revision: number,
  variant: CoachBannerVariant,
) {
  const base =
    slug === null
      ? "/api/coach/website/banner"
      : `/api/coaches/${encodeURIComponent(slug)}/website/banner`;
  return `${base}/${variant}?v=${revision}`;
}

export function projectCoachWebsite(
  content: CoachWebsiteContent,
  revision: number,
  hasBanner: boolean,
  slug: string | null,
  startingRate?: PublicCoachStartingRate,
): CoachWebsite {
  const image = (variant: CoachBannerVariant) =>
    Object.freeze({
      url: coachBannerUrl(slug, revision, variant),
      width: COACH_BANNER_VARIANTS[variant].width,
      height: COACH_BANNER_VARIANTS[variant].height,
    });
  return Object.freeze({
    schemaVersion: 1,
    revision,
    content,
    banner: hasBanner
      ? Object.freeze({ card: image("card"), hero: image("hero") })
      : null,
    ...(startingRate ? { startingRate } : {}),
  });
}
