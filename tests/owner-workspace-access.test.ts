import assert from "node:assert/strict";
import test from "node:test";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import type { AuthSessionSnapshot } from "@/auth/contracts";
import { ownerWorkspaceAccess } from "@/auth/owner-workspace-access";

const actor: ActorSnapshot = {
  status: "authorized",
  profile: {
    slug: "athlete-one",
    displayName: "Athlete One",
    avatarUrl: null,
    coachPortraitUrl: null,
  },
  demoRun: { slug: "run-one", name: "Run One" },
  role: "member",
  coachAccessStatus: "not-applied",
};
const session: AuthSessionSnapshot = {
  status: "signed-in",
  subject: "21200000-0000-4000-8000-000000000001",
  email: "athlete@example.test",
  expiresAt: null,
};
const expected = {
  subject: session.subject,
  actorIdentity: "athlete-one:run-one:member",
};
test("Workspace access binds the server owner while retaining athlete capability across coach application states", () => {
  for (const status of [
    "not-applied",
    "pending",
    "approved",
    "demo",
    "rejected",
    "suspended",
  ] as const)
    assert.equal(
      ownerWorkspaceAccess(
        session,
        { ...actor, coachAccessStatus: status },
        expected,
      ),
      "allowed",
    );
  assert.equal(
    ownerWorkspaceAccess({ ...session, subject: "another" }, actor, expected),
    "denied",
  );
  assert.equal(
    ownerWorkspaceAccess(
      session,
      { ...actor, profile: { ...actor.profile, slug: "another" } },
      expected,
    ),
    "denied",
  );
  assert.equal(
    ownerWorkspaceAccess(
      session,
      { ...actor, demoRun: { ...actor.demoRun, slug: "another" } },
      expected,
    ),
    "denied",
  );
  assert.equal(
    ownerWorkspaceAccess(session, { ...actor, role: "operator" }, expected),
    "denied",
  );
  assert.equal(
    ownerWorkspaceAccess({ status: "unavailable" }, actor, expected),
    "pending",
  );
  assert.equal(
    ownerWorkspaceAccess(session, { status: "unavailable" }, expected),
    "pending",
  );
  assert.equal(
    ownerWorkspaceAccess(
      { status: "signed-out" },
      { status: "unavailable" },
      expected,
    ),
    "denied",
  );
  for (const status of ["signed-out", "forbidden", "preview"] as const)
    assert.equal(ownerWorkspaceAccess(session, { status }, expected), "denied");
});
