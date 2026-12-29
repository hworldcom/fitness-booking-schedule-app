import { discoveryPilotConfiguration } from "./discovery-pilot-config";
import { personalPilotConfiguration } from "./personal-pilot-config";

export { STUDIO_START_PATH } from "../auth/workspace-resume";

export const UAT_STUDIO_HOST = "studio-uat.movx.club";
export const STUDIO_PATH = "/studio";
export const STUDIO_DIRECTORY_PATH = `${STUDIO_PATH}?view=workspaces`;
export const STUDIO_AUTHORIZE_PATH = "/studio/authorize";
export const STUDIO_COMPLETE_PATH = "/auth/studio/complete";

type Environment = Readonly<Record<string, string | undefined>>;

function originUrl(value: string | undefined) {
  const url = value ? URL.parse(value) : null;
  return url && (value === url.origin || value === `${url.origin}/`)
    ? url
    : null;
}

export function studioPilotConfiguration(
  environment: Environment = process.env,
) {
  const studio = originUrl(environment.MOVX_STUDIO_PILOT_ORIGIN);
  const canonical = originUrl(environment.NEXT_PUBLIC_SITE_URL);
  if (!studio || !canonical) return null;

  const uat =
    environment.MOVX_HOSTED_ENVIRONMENT === "dev" &&
    studio.origin === `https://${UAT_STUDIO_HOST}` &&
    canonical.origin === "https://uat.movx.club";
  const local =
    !environment.VERCEL &&
    environment.MOVX_HOSTED_ENVIRONMENT !== "prod" &&
    studio.protocol === "http:" &&
    studio.hostname === "127.0.0.1" &&
    canonical.protocol === "http:" &&
    canonical.hostname === "localhost" &&
    studio.port !== "" &&
    studio.port === canonical.port &&
    discoveryPilotConfiguration(environment)?.host !== studio.host &&
    personalPilotConfiguration(environment)?.personalHost !== studio.host;

  return uat || local
    ? {
        studio: studio.origin,
        canonical: canonical.origin,
        studioHost: studio.host,
        canonicalHost: canonical.host,
        secure: uat,
      }
    : null;
}

export type StudioPilot = NonNullable<
  ReturnType<typeof studioPilotConfiguration>
>;

export function studioSessionCookie(pilot: Pick<StudioPilot, "secure">) {
  return `${pilot.secure ? "__Host-" : ""}movx-studio-session`;
}
