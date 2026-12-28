export const UAT_DISCOVERY_HOST = "app-uat.movx.club";

export type PilotEnvironment = Readonly<{
  [key: string]: string | undefined;
  MOVX_DISCOVERY_PILOT_ORIGIN?: string;
  NEXT_PUBLIC_SITE_URL?: string;
  MOVX_HOSTED_ENVIRONMENT?: string;
  VERCEL?: string;
}>;

function originUrl(value: string | undefined) {
  if (!value) return null;
  const url = URL.parse(value);
  return url && (value === url.origin || value === `${url.origin}/`)
    ? url
    : null;
}

export function discoveryPilotConfiguration(
  environment: PilotEnvironment = process.env,
) {
  const discovery = originUrl(environment.MOVX_DISCOVERY_PILOT_ORIGIN);
  const application = originUrl(environment.NEXT_PUBLIC_SITE_URL);
  if (!discovery || !application) return null;

  const uat =
    discovery.origin === `https://${UAT_DISCOVERY_HOST}` &&
    application.origin === "https://uat.movx.club" &&
    environment.MOVX_HOSTED_ENVIRONMENT === "dev";
  const local =
    !environment.VERCEL &&
    environment.MOVX_HOSTED_ENVIRONMENT !== "prod" &&
    discovery.protocol === "http:" &&
    discovery.hostname === "127.0.0.1" &&
    application.protocol === "http:" &&
    application.hostname === "localhost" &&
    discovery.port !== "" &&
    discovery.port === application.port;

  return uat || local
    ? {
        host: discovery.host,
        discovery: discovery.origin,
        application: application.origin,
      }
    : null;
}
