import assert from "node:assert/strict";
import test from "node:test";
import {
  accountProfileRole,
  coachAccountEntry,
} from "@/features/profile/profile";

test("account summary copy reflects capability without merging identities", () => {
  assert.equal(accountProfileRole("not-applied"), "Athlete account");
  assert.equal(
    accountProfileRole("pending"),
    "Athlete account · coach application pending",
  );
  assert.equal(
    accountProfileRole("rejected"),
    "Athlete account · coach application needs changes",
  );
  assert.equal(
    accountProfileRole("suspended"),
    "Athlete account · coach access suspended",
  );
  assert.equal(accountProfileRole("approved"), "Athlete and coach account");
  assert.equal(accountProfileRole("demo"), "Athlete and coach account");
});

test("ordinary accounts have no coach entry on Profile", () => {
  assert.equal(coachAccountEntry("not-applied"), null);
});

test("coach application states link to their bounded destinations", () => {
  assert.deepEqual(coachAccountEntry("pending"), {
    title: "Coach application pending",
    description:
      "Your private coach profile remains editable while MovX reviews the application.",
    href: "/profile/coach",
    action: "Open coach application",
  });
  assert.deepEqual(coachAccountEntry("rejected"), {
    title: "Coach application needs changes",
    description:
      "Update your private coach profile and resubmit it for MovX review.",
    href: "/profile/coach",
    action: "Update coach application",
  });
  assert.deepEqual(coachAccountEntry("suspended"), {
    title: "Coach access suspended",
    description:
      "Review your coach status and retain access to permitted existing-session actions.",
    href: "/coach",
    action: "Review coach access",
  });
});

test("approved and demo coaches have no workspace card on personal Profile", () => {
  for (const status of ["approved", "demo"] as const) {
    assert.equal(coachAccountEntry(status), null);
  }
});
