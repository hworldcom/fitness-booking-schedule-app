import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseSessionDescriptionInput } from "@/domain/session-description";
import { descriptionDraftHttp } from "@/server/coaches/booking-site-description";

const origin = "http://localhost:3100";
const session = {
  requestId: randomUUID(),
  format: "group",
  name: "Morning boxing",
  description: "",
  notes: "Bring wraps",
  tone: "energetic",
  length: "detailed",
};

test("session draft settings require an allowed tone, length and format", () => {
  assert.deepEqual(parseSessionDescriptionInput(session), session);
  for (const tone of ["casual", "funny", "bold", "creative", "witty"]) {
    assert.deepEqual(parseSessionDescriptionInput({ ...session, tone }), {
      ...session,
      tone,
    });
  }
  assert.equal(
    parseSessionDescriptionInput({ ...session, tone: "arbitrary" }),
    null,
  );
  assert.equal(
    parseSessionDescriptionInput({ ...session, length: "longer" }),
    null,
  );
  assert.equal(
    parseSessionDescriptionInput({ ...session, actorId: randomUUID() }),
    null,
  );
  assert.equal(
    parseSessionDescriptionInput({
      ...session,
      format: "private",
      description: "x".repeat(1001),
    }),
    null,
  );
  assert.notEqual(
    parseSessionDescriptionInput({ ...session, description: "x".repeat(1500) }),
    null,
  );
});

test("session description HTTP rejects other origins and returns only a reviewed draft", async () => {
  function request(headers: Record<string, string>, input: unknown = session) {
    return new Request(origin + "/api/coach/session-description", {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    });
  }
  const headers = { origin, "content-type": "application/json" };
  const seen: unknown[] = [];
  const generate = async (input: unknown) => {
    seen.push(input);
    return "Bring your wraps for morning boxing.";
  };
  const denied = await descriptionDraftHttp(
    request({ ...headers, origin: "https://example.org" }),
    origin,
    generate,
    parseSessionDescriptionInput,
  );
  const invalid = await descriptionDraftHttp(
    request(headers, { ...session, format: "other" }),
    origin,
    generate,
    parseSessionDescriptionInput,
  );
  const disabled = await descriptionDraftHttp(
    request(headers),
    origin,
    null,
    parseSessionDescriptionInput,
  );
  const ready = await descriptionDraftHttp(
    request(headers),
    origin,
    generate,
    parseSessionDescriptionInput,
  );
  assert.equal(denied.status, 403);
  assert.equal(invalid.status, 400);
  assert.equal(disabled.status, 503);
  assert.deepEqual(await ready.json(), {
    status: "ready",
    description: "Bring your wraps for morning boxing.",
  });
  assert.deepEqual(seen, [session]);
});
