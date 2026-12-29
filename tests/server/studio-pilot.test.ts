import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { NextRequest } from "next/server";
import { workspaceResumeHref } from "@/auth/workspace-resume";
import {
  STUDIO_DIRECTORY_PATH,
  studioPilotConfiguration,
  studioSessionCookie,
} from "@/server/studio-pilot-config";
import {
  automaticStudioWorkspaceHref,
  studioReturnTo,
  studioStartUrl,
} from "@/server/studio-pilot-paths";
import { studioPilotResponse } from "@/server/studio-pilot";
import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";
import { workspaceHandoff } from "@/server/auth/workspace-handoff-config";
import { workspaceFlowDocument } from "@/server/auth/workspace-flow";

const uat = {
  MOVX_STUDIO_PILOT_ORIGIN: "https://studio-uat.movx.club",
  MOVX_PERSONAL_PILOT_ORIGIN: "https://my-uat.movx.club",
  MOVX_DISCOVERY_PILOT_ORIGIN: "https://app-uat.movx.club",
  NEXT_PUBLIC_SITE_URL: "https://uat.movx.club",
  MOVX_HOSTED_ENVIRONMENT: "dev",
  VERCEL: "1",
};

function usePilotEnvironment(t: TestContext) {
  const previous = Object.fromEntries(
    Object.keys(uat).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, uat);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("the Studio link carries a login hint only on a cross-host start", () => {
  const pilot = studioPilotConfiguration(uat);
  assert.ok(pilot);
  const target = "/studio?after=cursor#workspaces";
  const hint = "e".repeat(64);
  const start = new URL(
    workspaceResumeHref(studioStartUrl(pilot, target).href, hint),
  );
  assert.equal(start.searchParams.get("returnTo"), target);
  assert.equal(start.searchParams.get("resume"), "1");
  assert.equal(start.hash, `#movx-login=${hint}`);
  assert.equal(workspaceResumeHref("/studio", hint), "/studio");
});

test("Studio's automatic pages stay quiet and retain error recovery", async (t) => {
  usePilotEnvironment(t);
  const pilot = workspaceHandoff("studio");
  assert.ok(pilot);
  for (const stage of ["start", "authorize", "complete"] as const) {
    const response = workspaceFlowDocument(pilot, stage, true);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /<title>Studio<\/title>/);
    assert.doesNotMatch(html, /<h1>|Opening Studio/);
    assert.match(html, /form\.requestSubmit\(\)/);
    const withScript = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    assert.doesNotMatch(withScript, />Continue to Studio</);
    if (stage === "complete") {
      assert.match(withScript, /id="flow-retry" type="submit" hidden/);
      assert.match(withScript, /id="flow-restart" hidden/);
      assert.match(withScript, /role="status"/);
    } else {
      assert.match(html, /<noscript><button type="submit">Continue to Studio/);
    }
    assert.equal(html.includes('name="loginContext"'), stage === "start");
  }
  const error = workspaceFlowDocument(pilot, "unavailable");
  assert.equal(error.status, 503);
  assert.match(
    await error.text(),
    /<h1>Studio is temporarily unavailable<\/h1>/,
  );
});

test("a Personal cookie and a Studio resume hint still require the Studio exchange", async (t) => {
  usePilotEnvironment(t);
  const pilot = studioPilotConfiguration(uat);
  assert.ok(pilot);
  const start = studioStartUrl(pilot, "/studio");
  start.searchParams.set("resume", "1");
  const response = await workspaceHandoffHandlers("studio").start(
    new NextRequest(start, {
      method: "POST",
      headers: {
        host: pilot.studioHost,
        origin: pilot.studio,
        cookie: "__Host-movx-personal-session=" + "a".repeat(43),
      },
      body: new URLSearchParams({ loginContext: "e".repeat(64) }),
    }),
  );
  assert.equal(response.status, 303);
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.origin, pilot.canonical);
  assert.equal(location.pathname, "/studio/authorize");
  assert.match(
    response.headers.get("set-cookie") ?? "",
    /^__Host-movx-studio-flow=/,
  );
});

test("Studio activates on the UAT pair and a non-colliding loopback pair", () => {
  const pilot = studioPilotConfiguration(uat);
  assert.ok(pilot);
  assert.equal(studioSessionCookie(pilot), "__Host-movx-studio-session");
  for (const override of [
    { MOVX_HOSTED_ENVIRONMENT: "prod" },
    { NEXT_PUBLIC_SITE_URL: "https://movx.club" },
    { MOVX_STUDIO_PILOT_ORIGIN: "https://studio.movx.club" },
    { MOVX_STUDIO_PILOT_ORIGIN: "https://studio-uat.movx.club/not-an-origin" },
  ])
    assert.equal(studioPilotConfiguration({ ...uat, ...override }), null);

  const local = {
    NEXT_PUBLIC_SITE_URL: "http://localhost:3209",
    MOVX_STUDIO_PILOT_ORIGIN: "http://127.0.0.1:3209",
  };
  assert.ok(studioPilotConfiguration(local));
  for (const flag of [
    "MOVX_PERSONAL_PILOT_ORIGIN",
    "MOVX_DISCOVERY_PILOT_ORIGIN",
  ])
    assert.equal(
      studioPilotConfiguration({
        ...local,
        [flag]: local.MOVX_STUDIO_PILOT_ORIGIN,
      }),
      null,
    );
});

test("Studio retains directory and exact instructor destinations", () => {
  const pilot = studioPilotConfiguration(uat);
  assert.ok(pilot);
  const path =
    "/gym-workspace/12345678-9abc-4def-8123-456789abcdef/assigned-classes";
  assert.equal(
    studioReturnTo(path + "?scope=upcoming#classes", pilot),
    path + "?scope=upcoming#classes",
  );
  assert.equal(
    studioReturnTo("/studio?after=cursor", pilot),
    "/studio?after=cursor",
  );
  assert.equal(
    studioReturnTo(STUDIO_DIRECTORY_PATH, pilot),
    STUDIO_DIRECTORY_PATH,
  );
  for (const path of [
    "/coach",
    "/gym-workspace",
    "/sessions",
    "/studio/authorize",
    "/studio/%2e%2e/account",
    "//uat.movx.club/studio",
    "/studio/%5c%5celsewhere.example",
  ])
    assert.equal(studioReturnTo(path, pilot), "/studio");
});

test("the first Studio visit opens its sole verified workspace on the correct host", () => {
  const pilot = studioPilotConfiguration(uat);
  assert.ok(pilot);
  const id = "12345678-9abc-4def-8123-456789abcdef";
  const coach = { kind: "coach", role: "owner", id, name: "Coach" } as const;
  const gym = { kind: "gym", role: "owner", id, name: "Gym" } as const;
  const instructor = { ...gym, role: "instructor" } as const;

  assert.equal(
    automaticStudioWorkspaceHref(
      { workspaces: [coach], nextAfter: null },
      {},
      pilot,
    ),
    pilot.canonical + "/coach",
  );
  assert.equal(
    automaticStudioWorkspaceHref(
      { workspaces: [gym], nextAfter: null },
      {},
      pilot,
    ),
    pilot.canonical + `/gym-workspace?view=activities&gymId=${id}`,
  );
  const instructorHref = automaticStudioWorkspaceHref(
    { workspaces: [instructor], nextAfter: null },
    {},
    pilot,
  );
  assert.ok(instructorHref);
  assert.equal(
    new URL(instructorHref, pilot.studio).href,
    pilot.studio + `/gym-workspace/${id}/assigned-classes`,
  );
});

test("Studio retains the directory for choices, pagination, and explicit browsing", () => {
  const pilot = studioPilotConfiguration(uat);
  assert.ok(pilot);
  const id = "12345678-9abc-4def-8123-456789abcdef";
  const coach = { kind: "coach", role: "owner", id, name: "Coach" } as const;
  const gym = {
    kind: "gym",
    role: "owner",
    id: "23456789-9abc-4def-8123-456789abcdef",
    name: "Gym",
  } as const;
  const singlePage = { workspaces: [coach], nextAfter: null };
  assert.equal(
    automaticStudioWorkspaceHref(singlePage, { view: "workspaces" }, pilot),
    null,
  );
  assert.equal(
    automaticStudioWorkspaceHref(singlePage, { after: id }, pilot),
    null,
  );
  assert.equal(
    automaticStudioWorkspaceHref({ ...singlePage, nextAfter: id }, {}, pilot),
    null,
  );
  assert.equal(
    automaticStudioWorkspaceHref(
      { workspaces: [], nextAfter: null },
      {},
      pilot,
    ),
    null,
  );
  assert.equal(
    automaticStudioWorkspaceHref(
      { workspaces: [coach, gym], nextAfter: null },
      {},
      pilot,
    ),
    null,
  );
});

test("Studio validates the host and origin before granting the narrow route scope", async () => {
  const previous = Object.fromEntries(
    Object.keys(uat).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, uat);
  const request = (path: string, method = "GET", origin?: string) =>
    new NextRequest(uat.MOVX_STUDIO_PILOT_ORIGIN + path, {
      method,
      headers: { host: "studio-uat.movx.club", ...(origin ? { origin } : {}) },
    });

  try {
    const hub = await studioPilotResponse(request("/"));
    assert.equal(
      hub?.headers.get("location"),
      uat.MOVX_STUDIO_PILOT_ORIGIN + "/studio",
    );
    const path =
      "/gym-workspace/12345678-9abc-4def-8123-456789abcdef/assigned-classes?test=1";
    const guest = await studioPilotResponse(request(path));
    assert.equal(guest?.status, 307);
    const start = new URL(guest?.headers.get("location") ?? "");
    assert.equal(start.pathname, "/auth/studio/start");
    assert.equal(start.searchParams.get("returnTo"), path);

    const editor = await studioPilotResponse(
      request("/gym-workspace?view=team"),
    );
    assert.equal(
      editor?.headers.get("location"),
      uat.NEXT_PUBLIC_SITE_URL + "/gym-workspace?view=team",
    );
    assert.equal(
      (await studioPilotResponse(request("/api/business-workspaces")))?.status,
      200,
    );
    assert.equal(
      (await studioPilotResponse(request("/api/messages")))?.status,
      404,
    );
    assert.equal(
      (await studioPilotResponse(request("/auth/google/start")))?.status,
      404,
    );
    assert.equal(
      (
        await studioPilotResponse(
          request("/studio", "POST", uat.MOVX_STUDIO_PILOT_ORIGIN),
        )
      )?.status,
      405,
    );
    assert.equal(
      (
        await studioPilotResponse(
          request(
            "/api/auth/operations",
            "POST",
            uat.MOVX_PERSONAL_PILOT_ORIGIN,
          ),
        )
      )?.status,
      403,
    );
    const crossOrigin = request(
      "/auth/studio/start",
      "POST",
      uat.MOVX_PERSONAL_PILOT_ORIGIN,
    );
    assert.equal(
      (await workspaceHandoffHandlers("studio").start(crossOrigin)).status,
      404,
    );
    assert.equal(
      (
        await workspaceHandoffHandlers("personal").start(
          request("/auth/personal/start"),
        )
      ).status,
      404,
    );

    delete process.env.MOVX_STUDIO_PILOT_ORIGIN;
    assert.equal((await studioPilotResponse(request("/studio")))?.status, 404);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
