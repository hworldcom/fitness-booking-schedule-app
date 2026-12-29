import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import {
  discoveryApplicationOrigin,
  discoveryPilotResponse,
} from "../../src/server/discovery-pilot";
import { gymAppointmentPath } from "../../src/domain/gym-workspace";
import { safeReturnTo, signInHref } from "../../src/auth/return-to";

const uat = {
  MOVX_DISCOVERY_PILOT_ORIGIN: "https://app-uat.movx.club",
  NEXT_PUBLIC_SITE_URL: "https://uat.movx.club",
  MOVX_HOSTED_ENVIRONMENT: "dev",
  VERCEL: "1",
};
const local = {
  MOVX_DISCOVERY_PILOT_ORIGIN: "http://127.0.0.1:3100",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3100",
};

function request(
  path: string,
  init?: ConstructorParameters<typeof NextRequest>[1],
) {
  const headers = new Headers(init?.headers);
  if (!headers.has("host")) headers.set("host", "app-uat.movx.club");
  return new NextRequest(`https://app-uat.movx.club${path}`, {
    ...init,
    headers,
  });
}

test("the exact opt-in is limited to UAT or a same-port loopback pair", () => {
  assert.equal(
    discoveryApplicationOrigin("app-uat.movx.club", uat),
    "https://uat.movx.club",
  );
  assert.equal(
    discoveryApplicationOrigin("127.0.0.1:3100", local),
    "http://localhost:3100",
  );
  for (const settings of [
    { ...uat, MOVX_DISCOVERY_PILOT_ORIGIN: undefined },
    {
      ...uat,
      MOVX_DISCOVERY_PILOT_ORIGIN: "https://app-uat.movx.club/elsewhere",
    },
    { ...uat, NEXT_PUBLIC_SITE_URL: "https://movx.club" },
    { ...uat, MOVX_HOSTED_ENVIRONMENT: "prod" },
  ]) {
    assert.equal(
      discoveryPilotResponse(request("/explore"), settings)?.status,
      404,
    );
  }
  assert.equal(
    discoveryApplicationOrigin("127.0.0.1:3100", { ...local, VERCEL: "1" }),
    null,
  );
  assert.equal(
    discoveryApplicationOrigin("127.0.0.1:3100", {
      ...local,
      NEXT_PUBLIC_SITE_URL: "http://localhost:3200",
    }),
    null,
  );
  assert.equal(
    discoveryPilotResponse(
      request("/explore", {
        headers: {
          host: "uat.movx.club",
          "x-forwarded-host": "app-uat.movx.club",
        },
      }),
      uat,
    ),
    null,
  );
});

test("discovery holds Explore and its public media while excluding personal credentials", () => {
  for (const path of [
    "/explore/communities?host=gym",
    "/images/default-event-sky.webp",
    "/icon.svg",
    "/vendor/maplibre-gl-worker.mjs",
    "/_next/image?url=%2Fimages%2Fdefault-event-sky.webp&w=640&q=75",
    "/api/coaches/portraits/example?v=2026-12-28",
    "/api/coaches/lena/website/banner/card?v=1",
    "/api/coaches/lena/media/photos/photo/thumbnail",
    "/api/events/group-0123456789abcdef0123456789abcdef/banner/card?v=1",
    "/api/event-photos/coach/example?slot=0&v=1&view=public",
    "/api/event-photos/demo-gym/example?slot=0&v=1&view=community",
  ]) {
    const response = discoveryPilotResponse(
      request(path, {
        method: "HEAD",
        headers: {
          cookie: "movx-test=present",
          authorization: "Bearer synthetic",
        },
      }),
      uat,
    );
    assert.equal(response?.headers.get("x-middleware-next"), "1", path);
    assert.equal(
      response.headers.has("x-middleware-request-cookie"),
      false,
      path,
    );
    assert.equal(
      response.headers.has("x-middleware-request-authorization"),
      false,
      path,
    );
    assert.equal(response.headers.has("set-cookie"), false, path);
  }
});

test("the app root serves guest Explore and redirects older Explore URLs", () => {
  const search = "?format=group&format=event&layout=map&pin=listing-1";
  const home = discoveryPilotResponse(
    request("/" + search, {
      headers: {
        cookie: "movx-test=present",
        authorization: "Bearer synthetic",
      },
    }),
    uat,
  );
  assert.equal(home?.status, 200);
  assert.equal(home.headers.get("location"), null);
  assert.equal(
    home.headers.get("x-middleware-rewrite"),
    "https://app-uat.movx.club/explore" + search,
  );
  assert.equal(home.headers.has("x-middleware-request-cookie"), false);
  assert.equal(home.headers.has("x-middleware-request-authorization"), false);
  assert.equal(home.headers.has("set-cookie"), false);

  const legacy = discoveryPilotResponse(request("/explore" + search), uat);
  assert.equal(legacy?.status, 307);
  assert.equal(
    legacy.headers.get("location"),
    "https://app-uat.movx.club/" + search,
  );
  assert.equal(
    discoveryPilotResponse(
      request("/", { headers: { host: "uat.movx.club" } }),
      uat,
    ),
    null,
  );
  assert.equal(
    discoveryPilotResponse(request("/"), {
      ...uat,
      MOVX_DISCOVERY_PILOT_ORIGIN: undefined,
    })?.status,
    404,
  );
});

test("browser pages preserve their exact canonical destination", () => {
  for (const path of [
    "/gyms/test-gym/classes/test-class",
    "/events/group-0123456789abcdef0123456789abcdef",
    "/@lena?session=offer-id&date=2026-12-30",
    "/gyms/test-gym/appointments/test-offer/test-coach?date=2026-12-30",
    "/sign-in?returnTo=%2Fsessions%3Ftab%3Dgroups",
    "/sessions",
    "/coach/events",
  ]) {
    const response = discoveryPilotResponse(request(path), uat);
    assert.equal(response?.status, 307, path);
    assert.equal(
      response.headers.get("location"),
      `https://uat.movx.club${path}`,
    );
  }
});

test("discovery returns no API data or mutation redirects for private routes", () => {
  for (const path of [
    "/api/auth/session",
    "/auth/callback",
    "/api/profile/avatar?v=1",
    "/api/event-photos/coach/example",
    "/api/event-photos/coach/example?slot=0&v=1&view=owner",
    "/api/event-photos/coach/example?view=public",
  ]) {
    const response = discoveryPilotResponse(request(path), uat);
    assert.equal(response?.status, 404, path);
    assert.equal(response.headers.has("location"), false, path);
  }
  for (const path of [
    "/explore",
    "/sign-in",
    "/api/event-photos/coach/example",
  ]) {
    const response = discoveryPilotResponse(
      request(path, { method: "POST" }),
      uat,
    );
    assert.equal(response?.status, 405, path);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
    assert.equal(response.headers.has("location"), false, path);
  }
});

test("the appointment picker and sign-in return retain a single valid selected date", () => {
  const offer = "/gyms/test-gym/appointments/test-offer";
  assert.equal(
    gymAppointmentPath("test-gym", "test-offer", undefined, "2026-12-30"),
    `${offer}?date=2026-12-30`,
  );
  const exact = gymAppointmentPath(
    "test-gym",
    "test-offer",
    "test-coach",
    "2026-12-30",
  );
  assert.equal(exact, `${offer}/test-coach?date=2026-12-30`);
  const returnTo = new URL(
    signInHref(exact),
    uat.NEXT_PUBLIC_SITE_URL,
  ).searchParams.get("returnTo");
  assert.equal(safeReturnTo(returnTo, uat.NEXT_PUBLIC_SITE_URL), exact);
  for (const date of ["2026-11-31", ["2026-12-30", "2026-12-31"], undefined]) {
    assert.equal(
      gymAppointmentPath("test-gym", "test-offer", "test-coach", date),
      `${offer}/test-coach`,
    );
  }
});
