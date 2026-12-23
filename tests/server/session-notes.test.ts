import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "@/app/api/session-notes/route";

test("the session notes API rejects legacy shared reads, saves and retries", async (t) => {
  const origin = "http://localhost:3100";
  const env = {
    NEXT_PUBLIC_SITE_URL: origin,
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55321",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "notes-test",
  };
  const previous = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });

  const bookingId = "11000000-0000-4000-8000-000000000001";
  const read = { action: "read", args: { bookingId, kind: "shared" } };
  const save = {
    action: "save",
    args: {
      ...read.args,
      operationId: "11000000-0000-4000-8000-000000000002",
      revision: 0,
      body: "Retired shared note",
    },
  };
  for (const command of [read, save, save]) {
    const response = await POST(
      new Request(origin + "/api/session-notes", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ command, scope: "fixture:athlete" }),
      }),
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { status: "invalid" });
  }
});
