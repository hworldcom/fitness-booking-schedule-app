import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import {
  studioPilotConfiguration,
  studioSessionCookie,
} from "@/server/studio-pilot-config";
import { studioReturnTo } from "@/server/studio-pilot-paths";
import { studioPilotResponse } from "@/server/studio-pilot";
import { workspaceHandoffHandlers } from "@/server/auth/workspace-handoff";

const uat = {
  MOVX_STUDIO_PILOT_ORIGIN: "https://studio-uat.movx.club",
  MOVX_PERSONAL_PILOT_ORIGIN: "https://my-uat.movx.club",
  MOVX_DISCOVERY_PILOT_ORIGIN: "https://app-uat.movx.club",
  NEXT_PUBLIC_SITE_URL: "https://uat.movx.club",
  MOVX_HOSTED_ENVIRONMENT: "dev",
  VERCEL: "1",
};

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
