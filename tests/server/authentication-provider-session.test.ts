import assert from "node:assert/strict";
import test from "node:test";
import { AuthApiError } from "@supabase/supabase-js";
import { verifiedProviderContext } from "@/server/auth/session";
import type { serverAuthClient } from "@/server/auth/client";
const subject = "90000000-0000-4000-8000-000000000001";
const sessionId = "90000000-0000-4000-8000-000000000002";
function client(
  error: AuthApiError | null,
  confirmed = true,
  identity: { subject?: string; sessionId?: string; expiry?: number } = {},
) {
  const currentSubject = identity.subject ?? subject;
  return {
    auth: {
      getClaims: async () => ({
        data: {
          claims: {
            sub: currentSubject,
            session_id: identity.sessionId ?? sessionId,
            exp: identity.expiry ?? 2000000000,
          },
        },
        error: null,
      }),
      getUser: async () => ({
        data: {
          user: {
            id: currentSubject,
            email: "athlete@example.test",
            email_confirmed_at: confirmed ? "2026-10-17T00:00:00Z" : undefined,
            identities: [{ provider: "email" }],
            user_metadata: { role: "coach", email_verified: true },
          },
        },
        error,
      }),
    },
  } as unknown as NonNullable<Awaited<ReturnType<typeof serverAuthClient>>>;
}
test("revoked or expired managed sessions become signed-out while provider outages stay unavailable", async () => {
  for (const code of [
    "session_not_found",
    "session_expired",
    "bad_jwt",
    "refresh_token_not_found",
  ])
    assert.equal(
      (
        await verifiedProviderContext(
          client(new AuthApiError("bounded fixture", 401, code)),
        )
      ).session.status,
      "signed-out",
    );
  assert.equal(
    (
      await verifiedProviderContext(
        client(
          new AuthApiError(
            "private upstream detail",
            503,
            "unexpected_failure",
          ),
        ),
      )
    ).session.status,
    "unavailable",
  );
  const verified = await verifiedProviderContext(client(null));
  assert.equal(verified.session.status, "signed-in");
  assert.equal(verified.authSessionId, sessionId);
  assert.equal(
    (await verifiedProviderContext(client(null, false))).session.status,
    "unavailable",
  );
});

test("opaque login context survives token renewal, changes for a new login and never exposes the raw session ID", async () => {
  const initial = (await verifiedProviderContext(client(null))).session;
  assert.equal(initial.status, "signed-in");
  if (initial.status !== "signed-in") throw Error("fixture");
  assert.match(initial.loginContext!, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(initial).includes(sessionId), false);
  const renewed = (
    await verifiedProviderContext(client(null, true, { expiry: 2000003600 }))
  ).session;
  assert.equal(renewed.status, "signed-in");
  if (renewed.status !== "signed-in") throw Error("fixture");
  assert.equal(renewed.loginContext, initial.loginContext);
  for (const identity of [
    { sessionId: "90000000-0000-4000-8000-000000000003" },
    { subject: "90000000-0000-4000-8000-000000000004" },
  ]) {
    const next = (await verifiedProviderContext(client(null, true, identity)))
      .session;
    assert.equal(next.status, "signed-in");
    if (next.status !== "signed-in") throw Error("fixture");
    assert.notEqual(next.loginContext, initial.loginContext);
  }
  for (const rejected of [
    client(null, false),
    client(null, true, { sessionId: "forged" }),
    client(new AuthApiError("fixture", 401, "session_not_found")),
  ]) {
    const result = (await verifiedProviderContext(rejected)).session;
    assert.notEqual(result.status, "signed-in");
    assert.equal("loginContext" in result, false);
  }
});
