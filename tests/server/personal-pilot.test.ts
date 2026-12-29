import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { workspaceResumeHref } from "@/auth/workspace-resume";
import { workspaceFlowDocument } from "@/server/auth/workspace-flow";
import { workspaceHandoff } from "@/server/auth/workspace-handoff-config";
import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";
import {
  personalPilotConfiguration,
  personalSessionCookie,
} from "@/server/personal-pilot-config";
import {
  personalReturnTo,
  personalStartUrl,
} from "@/server/personal-pilot-paths";

const uat = {
  MOVX_PERSONAL_PILOT_ORIGIN: "https://my-uat.movx.club",
  NEXT_PUBLIC_SITE_URL: "https://uat.movx.club",
  MOVX_HOSTED_ENVIRONMENT: "dev",
  VERCEL: "1",
};

function usePilotEnvironment(t: TestContext) {
  const saved = Object.fromEntries(
    Object.keys(uat).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, uat);
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("My MovX uses a marked fragment for a signed-in Personal start link", () => {
  const pilot = personalPilotConfiguration(uat);
  assert.ok(pilot);
  const destination = "/sessions/groups?gymAfter=tag#history";
  const original = personalStartUrl(pilot, destination).href;
  const hint = "d".repeat(64);
  const marked = new URL(workspaceResumeHref(original, hint));
  assert.equal(marked.searchParams.get("returnTo"), destination);
  assert.equal(marked.searchParams.get("resume"), "1");
  assert.equal(marked.hash, `#movx-login=${hint}`);
  assert.equal(workspaceResumeHref(original, "invalid"), original);
  const canonicalBookings = "https://uat.movx.club/sessions";
  assert.equal(workspaceResumeHref(canonicalBookings, hint), canonicalBookings);
});

test("Personal handoff pages show recovery actions only when needed", async (t) => {
  usePilotEnvironment(t);
  const pilot = workspaceHandoff("personal");
  assert.ok(pilot);

  for (const stage of ["start", "authorize", "complete"] as const) {
    const response = workspaceFlowDocument(pilot, stage, true);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /<title>My MovX<\/title>/);
    assert.doesNotMatch(html, /<h1|Opening My MovX/);
    assert.match(html, /form\.requestSubmit\(\)/);
    const scriptEnabled = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    assert.doesNotMatch(scriptEnabled, />Continue to My bookings</);
    if (stage === "complete") {
      assert.match(scriptEnabled, /id="flow-retry" type="submit" hidden/);
      assert.match(scriptEnabled, /id="flow-restart" hidden/);
      assert.match(scriptEnabled, /role="status"/);
    } else {
      assert.match(
        html,
        /<noscript><button type="submit">Continue to My bookings/,
      );
    }
    assert.equal(html.includes('name="loginContext"'), stage === "start");
  }
  for (const stage of ["retry", "unavailable"] as const) {
    const response = workspaceFlowDocument(pilot, stage);
    const html = await response.text();
    assert.equal(response.status, stage === "retry" ? 400 : 503);
    assert.match(html, /<h1>.*My MovX/);
    assert.match(html, /href="https:\/\/my-uat\.movx\.club\/sessions"/);
  }
});

test("a resume hint without a verified grant keeps the normal Personal exchange", async (t) => {
  usePilotEnvironment(t);
  const pilot = personalPilotConfiguration(uat);
  assert.ok(pilot);
  const start = personalStartUrl(
    pilot,
    "/sessions/groups?gymAfter=tag#history",
  );
  start.searchParams.set("resume", "1");
  const handler = workspaceHandoffHandlers("personal");
  const headers = { host: pilot.personalHost, origin: pilot.personal };
  const request = (origin: string) =>
    new NextRequest(start, {
      method: "POST",
      headers: { ...headers, origin },
      body: new URLSearchParams({ loginContext: "d".repeat(64) }),
    });
  const response = await handler.start(request(pilot.personal));
  assert.equal(response.status, 303);
  const destination = new URL(response.headers.get("location") ?? "");
  assert.equal(destination.origin, pilot.canonical);
  assert.equal(destination.pathname, "/personal/authorize");
  assert.match(
    destination.searchParams.get("challenge") ?? "",
    /^[a-f0-9]{64}$/,
  );
  assert.match(
    response.headers.get("set-cookie") ?? "",
    /^__Host-movx-personal-flow=/,
  );
  assert.equal((await handler.start(request(pilot.canonical))).status, 404);
});

test("Personal only activates for its exact UAT or distinct loopback host", () => {
  const pilot = personalPilotConfiguration(uat);
  assert.ok(pilot);
  assert.equal(pilot.personalHost, "my-uat.movx.club");
  assert.equal(personalSessionCookie(pilot), "__Host-movx-personal-session");
  for (const override of [
    { MOVX_HOSTED_ENVIRONMENT: "prod" },
    { NEXT_PUBLIC_SITE_URL: "https://movx.club" },
    { MOVX_PERSONAL_PILOT_ORIGIN: "https://app-uat.movx.club" },
    { MOVX_PERSONAL_PILOT_ORIGIN: "https://my-uat.movx.club/elsewhere" },
    { MOVX_PERSONAL_PILOT_ORIGIN: undefined },
  ])
    assert.equal(personalPilotConfiguration({ ...uat, ...override }), null);

  const local = {
    MOVX_PERSONAL_PILOT_ORIGIN: "http://127.0.0.1:3197",
    NEXT_PUBLIC_SITE_URL: "http://localhost:3197",
  };
  assert.ok(personalPilotConfiguration(local));
  assert.equal(personalPilotConfiguration({ ...local, VERCEL: "1" }), null);
  assert.equal(
    personalPilotConfiguration({
      ...local,
      MOVX_DISCOVERY_PILOT_ORIGIN: local.MOVX_PERSONAL_PILOT_ORIGIN,
    }),
    null,
  );
});

test("Personal retains booking destinations and rejects redirects outside the slice", () => {
  const pilot = personalPilotConfiguration(uat);
  assert.ok(pilot);
  const target = "/sessions/groups?gymAfter=tag#history";
  assert.equal(
    personalStartUrl(pilot, target).searchParams.get("returnTo"),
    target,
  );
  assert.equal(personalReturnTo(target, pilot), target);
  assert.equal(
    personalReturnTo(
      "/sessions/8783813e-83af-4516-be53-449c5b946618?tab=notes",
      pilot,
    ),
    "/sessions/8783813e-83af-4516-be53-449c5b946618?tab=notes",
  );
  for (const unsafe of [
    "https://attacker.example/sessions",
    "//attacker.example/sessions",
    "/%2fattacker.example",
    "/sessions/%2e%2e/account",
    "/sessions/%5c%5cattacker.example",
    "/api/auth/session",
    "/coach",
  ])
    assert.equal(personalReturnTo(unsafe, pilot), "/sessions");
});

test("Personal proxy protects mutations and keeps external navigation on canonical", async () => {
  const { NextRequest } = await import("next/server");
  const { personalPilotResponse } = await import("@/server/personal-pilot");
  const saved = Object.fromEntries(
    Object.keys(uat).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, uat);
  const request = (path: string, method = "GET", origin?: string) =>
    new NextRequest(`https://my-uat.movx.club${path}`, {
      method,
      headers: { host: "my-uat.movx.club", ...(origin ? { origin } : {}) },
    });

  try {
    const guest = await personalPilotResponse(
      request("/sessions/groups?gymAfter=tag"),
    );
    assert.equal(guest?.status, 307);
    const start = new URL(guest?.headers.get("location") ?? "");
    assert.equal(start.pathname, "/auth/personal/start");
    assert.equal(
      start.searchParams.get("returnTo"),
      "/sessions/groups?gymAfter=tag",
    );

    const studio = await personalPilotResponse(request("/coach?view=bookings"));
    assert.equal(
      studio?.headers.get("location"),
      "https://uat.movx.club/coach?view=bookings",
    );
    assert.equal(
      (await personalPilotResponse(request("/api/auth/identity")))?.status,
      404,
    );
    assert.equal(
      (
        await personalPilotResponse(
          request("/api/session-bookings?options=edit"),
        )
      )?.status,
      404,
    );
    assert.equal(
      (
        await personalPilotResponse(
          request(
            "/api/session-bookings",
            "POST",
            uat.MOVX_PERSONAL_PILOT_ORIGIN,
          ),
        )
      )?.status,
      404,
    );
    assert.equal(
      (
        await personalPilotResponse(
          request("/auth/personal/complete", "POST", uat.NEXT_PUBLIC_SITE_URL),
        )
      )?.status,
      403,
    );
    assert.equal(
      (
        await personalPilotResponse(
          request("/api/auth/operations", "POST", "https://app-uat.movx.club"),
        )
      )?.status,
      403,
    );

    delete process.env.MOVX_PERSONAL_PILOT_ORIGIN;
    assert.equal(
      (await personalPilotResponse(request("/sessions")))?.status,
      404,
    );
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
