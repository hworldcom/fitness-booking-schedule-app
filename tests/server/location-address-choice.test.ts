import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createAddressChoiceProof } from "@/server/assistant/location-address-choice";
import type { AssistantPrincipal } from "@/server/assistant/contracts";
const principal: AssistantPrincipal = {
  scope: "a".repeat(64),
  actor: {
    authUserId: randomUUID(),
    profileId: randomUUID(),
    runId: randomUUID(),
    runRole: "member",
  },
};
const input = {
  action: "update" as const,
  target: randomUUID(),
  revision: "2026-12-04T10:11:12.123456Z",
  name: "QA Studio",
  query: "Spandauer Straße 4",
  intentHash: "a".repeat(64),
  label: "Spandauer Straße 4, 10178 Berlin, Germany",
  latitude: 52.52,
  longitude: 13.41,
};
test("address choices preserve exact intended values and versions and cannot cross actor/scope or be forged", () => {
  let clock = 1000;
  const proof = createAddressChoiceProof({
    key: () => Buffer.alloc(32, 7).toString("base64"),
    now: () => clock,
  });
  const issued = proof.issue(input, principal);
  assert.deepEqual(proof.verify(issued.proof, principal), issued.choice);
  assert.equal(issued.choice.revision, input.revision);
  const [payload, signature] = issued.proof.split(".");
  const changed = Buffer.from(
    JSON.stringify({ ...issued.choice, latitude: 48.1 }),
  ).toString("base64url");
  assert.equal(proof.verify(changed + "." + signature, principal), null);
  assert.equal(
    proof.verify(
      payload + "." + (signature[0] === "A" ? "B" : "A") + signature.slice(1),
      principal,
    ),
    null,
  );
  assert.equal(
    proof.verify(issued.proof, { ...principal, scope: "b".repeat(64) }),
    null,
  );
  for (const field of ["authUserId", "profileId", "runId"] as const)
    assert.equal(
      proof.verify(issued.proof, {
        ...principal,
        actor: { ...principal.actor, [field]: randomUUID() },
      }),
      null,
    );
  assert.equal(
    proof.verify(issued.proof, {
      ...principal,
      actor: { ...principal.actor, runRole: "operator" },
    }),
    null,
  );
  clock = 901000;
  assert.equal(proof.verify(issued.proof, principal), null);
  for (const invalid of ["", "a.b", "x".repeat(3585)])
    assert.equal(proof.verify(invalid, principal), null);
});
test("key rotation and invalid selected contexts fail closed without losing coordinate/source precision", () => {
  const one = createAddressChoiceProof({
    key: () => Buffer.alloc(32, 1).toString("base64"),
  });
  const two = createAddressChoiceProof({
    key: () => Buffer.alloc(32, 2).toString("base64"),
  });
  assert.equal(two.verify(one.issue(input, principal).proof, principal), null);
  assert.equal(
    one.verify(
      one.issue({ ...input, latitude: 91 }, principal).proof,
      principal,
    ),
    null,
  );
  assert.equal(
    one.verify(
      one.issue({ ...input, target: null }, principal).proof,
      principal,
    ),
    null,
  );
  const created = one.issue(
    { ...input, action: "create", target: null, revision: null },
    principal,
  );
  assert.equal(one.verify(created.proof, principal)?.action, "create");
  assert.throws(() =>
    createAddressChoiceProof({ key: () => undefined }).issue(input, principal),
  );
});

test("maximum Unicode choice payload stays within current-tab message bounds", () => {
  const proofs = createAddressChoiceProof({
    key: () => Buffer.alloc(32, 3).toString("base64"),
  });
  const issued = proofs.issue(
    {
      ...input,
      name: "場".repeat(240),
      query: "場".repeat(160),
      label: "場".repeat(240),
    },
    principal,
  );
  assert.ok(issued.proof.length <= 3584);
  assert.ok(
    `Use the exact record ${issued.choice.id} for the previous requested change.\nVerified address choice: ${issued.proof}`
      .length <= 4000,
  );
  assert.ok(proofs.verify(issued.proof, principal));
});

test("choice expiry remains exactly fifteen minutes when the wall clock ticks during issuance", () => {
  let clock = 1000;
  const proofs = createAddressChoiceProof({
    key: () => Buffer.alloc(32, 4).toString("base64"),
    now: () => clock++,
  });
  const issued = proofs.issue(input, principal);
  assert.equal(issued.choice.expires - issued.choice.issued, 900000);
  assert.ok(proofs.verify(issued.proof, principal));
});
