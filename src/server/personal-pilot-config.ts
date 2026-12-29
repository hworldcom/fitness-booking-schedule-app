import { discoveryPilotConfiguration } from "./discovery-pilot-config";

export { PERSONAL_START_PATH } from "../auth/workspace-resume";

export const UAT_PERSONAL_HOST = "my-uat.movx.club";

type Environment = Readonly<Record<string, string | undefined>>;

function originUrl(value: string | undefined) {
  const url = value ? URL.parse(value) : null;
  return url && (value === url.origin || value === `${url.origin}/`)
    ? url
    : null;
}

export function personalPilotConfiguration(
  environment: Environment = process.env,
) {
  const personal = originUrl(environment.MOVX_PERSONAL_PILOT_ORIGIN);
  const canonical = originUrl(environment.NEXT_PUBLIC_SITE_URL);
  if (!personal || !canonical) return null;

  const uat =
    environment.MOVX_HOSTED_ENVIRONMENT === "dev" &&
    personal.origin === `https://${UAT_PERSONAL_HOST}` &&
    canonical.origin === "https://uat.movx.club";
  const local =
    !environment.VERCEL &&
    environment.MOVX_HOSTED_ENVIRONMENT !== "prod" &&
    personal.protocol === "http:" &&
    personal.hostname === "127.0.0.1" &&
    canonical.protocol === "http:" &&
    canonical.hostname === "localhost" &&
    personal.port !== "" &&
    personal.port === canonical.port &&
    discoveryPilotConfiguration(environment)?.host !== personal.host;

  return uat || local
    ? {
        personal: personal.origin,
        canonical: canonical.origin,
        personalHost: personal.host,
        canonicalHost: canonical.host,
        secure: uat,
      }
    : null;
}

export type PersonalPilot = NonNullable<
  ReturnType<typeof personalPilotConfiguration>
>;

export const PERSONAL_BOOKINGS_PATH = "/sessions";
export const PERSONAL_AUTHORIZE_PATH = "/personal/authorize";
export const PERSONAL_COMPLETE_PATH = "/auth/personal/complete";
export const PERSONAL_POST_HEADER = "x-movx-personal-action";

export function personalSessionCookie(pilot: PersonalPilot) {
  return `${pilot.secure ? "__Host-" : ""}movx-personal-session`;
}
