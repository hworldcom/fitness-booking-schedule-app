import assert from "node:assert/strict";
import test from "node:test";
import {
  parseSessionTypeCommand,
  parseSessionTypes,
} from "@/domain/session-types";
const base = {
  commandId: "93400000-0000-4000-8000-000000000001",
  action: "save",
  id: "93400000-0000-4000-8000-000000000002",
  expectedRevision: -1,
  format: "private",
  name: "  Boxing technique  ",
  description: "Footwork and pads",
  color: "#2563eb",
  durationMinutes: 75,
  defaultLocationId: null,
  bookable: true,
};
test("session type commands reject ambiguous or invalid terms", () => {
  assert.equal(parseSessionTypeCommand(base)?.name, "Boxing technique");
  for (const durationMinutes of [60, 75, 90])
    assert.ok(parseSessionTypeCommand({ ...base, durationMinutes }));
  for (const change of [
    { durationMinutes: 45 },
    { durationMinutes: 120 },
    { name: " " },
    { name: "x".repeat(81) },
    { color: "red" },
    { format: "online" },
    { expectedRevision: 0.5 },
    { defaultLocationId: "invalid" },
    { price: 60 },
    { description: "x".repeat(1001) },
    { bookable: null },
  ])
    assert.equal(parseSessionTypeCommand({ ...base, ...change }), null);
  assert.equal(
    parseSessionTypeCommand({ ...base, commandId: undefined }),
    null,
  );
  assert.ok(
    parseSessionTypeCommand({
      commandId: base.commandId,
      action: "archive",
      id: base.id,
      expectedRevision: 2,
    }),
  );
  assert.equal(
    parseSessionTypeCommand({
      commandId: base.commandId,
      action: "archive",
      id: base.id,
      expectedRevision: -1,
    }),
    null,
  );
  assert.ok(
    parseSessionTypeCommand({ commandId: base.commandId, action: "defaults" }),
  );
  assert.equal(
    parseSessionTypeCommand({
      commandId: base.commandId,
      action: "defaults",
      id: base.id,
    }),
    null,
  );
});

test("private offerings require bounded terms and an assigned venue for a single slot", () => {
  const privateSettings = {
    startsAt: "2027-01-03T10:15:00.000Z",
    priceMode: "donation",
    amountCents: 0,
    totalCapacity: 4,
  };
  const dated = { ...base, defaultLocationId: base.id, privateSettings };
  assert.deepEqual(
    parseSessionTypeCommand(dated)?.privateSettings,
    privateSettings,
  );
  for (const durationMinutes of [15, 105, 1425, 1485])
    assert.equal(
      parseSessionTypeCommand({ ...dated, durationMinutes })?.durationMinutes,
      durationMinutes,
    );
  for (const durationMinutes of [0, 17, 1500])
    assert.equal(parseSessionTypeCommand({ ...dated, durationMinutes }), null);
  assert.equal(
    parseSessionTypeCommand({
      ...dated,
      durationMinutes: 105,
      privateSettings: { ...privateSettings, startsAt: null },
    }),
    null,
  );
  assert.equal(
    parseSessionTypeCommand({ ...dated, defaultLocationId: null }),
    null,
  );
  assert.equal(parseSessionTypeCommand({ ...dated, format: "group" }), null);
  for (const invalid of [
    { startsAt: "2027-01-03T10:16:00.000Z" },
    { startsAt: "2027-02-31T10:15:00.000Z" },
    { priceMode: "paid", amountCents: 0 },
    { priceMode: "free", amountCents: 200 },
    { priceMode: "request", amountCents: -1 },
    { amountCents: 3.14 },
    { totalCapacity: 0 },
    { totalCapacity: 2147483648 },
    { transferable: true },
  ]) {
    assert.equal(
      parseSessionTypeCommand({
        ...dated,
        privateSettings: { ...privateSettings, ...invalid },
      }),
      null,
    );
  }
  assert.ok(
    parseSessionTypeCommand({
      ...base,
      privateSettings: {
        startsAt: null,
        priceMode: "paid",
        amountCents: 5000,
        totalCapacity: null,
      },
    }),
  );
  assert.equal(parseSessionTypeCommand(base)?.privateSettings, undefined);
});
test("catalog fails closed on corrupted duration or lifecycle", () => {
  const row = {
    id: base.id,
    format: base.format,
    name: "Boxing",
    description: base.description,
    color: base.color,
    durationMinutes: 75,
    defaultLocationId: null,
    bookable: true,
    revision: 1,
    archived: false,
  };
  assert.equal(parseSessionTypes([row])[0].durationMinutes, 75);
  assert.throws(() => parseSessionTypes([{ ...row, durationMinutes: 61 }]));
  assert.throws(() => parseSessionTypes([{ ...row, archived: "false" }]));
  assert.throws(() => parseSessionTypes([{ ...row, privateNotes: "hidden" }]));
});
