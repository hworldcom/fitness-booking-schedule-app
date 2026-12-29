import { parseAvailabilityCommand } from "@/availability/command";
import assert from "node:assert/strict";
import test from "node:test";
import {
  applyAvailabilityCommand,
  availabilityActorAccess,
  availabilityDatesInRange,
  availabilityMonth,
  copyAvailabilityDay,
  expandDateOverrideRanges,
  rangesFromHours,
  weeklyHours,
  weeklyRanges,
} from "@/features/coaches/availability-editor-model";
import {
  berlinAvailabilityDate,
  type EffectiveAvailabilityPolicy,
} from "@/domain/effective-availability";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import type { AuthSessionSnapshot } from "@/auth/contracts";

test("private drafts are scoped to the signed-in account, run and approved coach access", () => {
  const session: AuthSessionSnapshot = {
    status: "signed-in",
    subject: "coach-user",
    email: "coach@example.test",
    expiresAt: 123,
  };
  const actor: ActorSnapshot = {
    status: "authorized",
    profile: {
      slug: "coach",
      displayName: "Coach",
      avatarUrl: null,
      coachPortraitUrl: null,
    },
    demoRun: { slug: "run", name: "Run" },
    role: "member",
    coachAccessStatus: "approved",
  };
  const data = {
    scope: "coach-user:profile:run:member",
    actorIdentity: "coach:run:member",
  };
  assert.equal(availabilityActorAccess(session, actor, data), "allowed");
  assert.equal(
    availabilityActorAccess({ ...session, expiresAt: 456 }, actor, data),
    "allowed",
  );
  assert.equal(
    availabilityActorAccess({ status: "signed-out" }, actor, data),
    "denied",
  );
  assert.equal(
    availabilityActorAccess(
      { ...session, subject: "another-user" },
      actor,
      data,
    ),
    "denied",
  );
  assert.equal(
    availabilityActorAccess(
      session,
      { ...actor, coachAccessStatus: "suspended" },
      data,
    ),
    "denied",
  );
  assert.equal(
    availabilityActorAccess(
      session,
      { ...actor, demoRun: { slug: "other-run", name: "Other" } },
      data,
    ),
    "denied",
  );
  assert.equal(
    availabilityActorAccess(session, { status: "unavailable" }, data),
    "pending",
  );
});

const venue = {
  locationId: "60000000-0000-4000-8000-000000000001",
  locationUpdatedAt: "2026-10-16T10:00:00.123456+00:00",
};
const second = { ...venue, locationId: "60000000-0000-4000-8000-000000000002" };
const operationId = "10000000-0000-4000-8000-000000000001";

test("a combined command replaces weekly hours and only the selected date overrides", () => {
  const restored = {
    date: "2026-10-19",
    mode: "unavailable" as const,
    hours: [],
  };
  const unchanged = { ...restored, date: "2026-10-28" };
  const initial: EffectiveAvailabilityPolicy = {
    revision: 1,
    weeklyHours: [{ ...venue, isoWeekday: 1, localStartTime: "10:00" }],
    dates: [restored, unchanged],
  };
  const command = {
    kind: "combined",
    operationId,
    expectedRevision: initial.revision,
    hours: [{ ...venue, isoWeekday: 1, localStartTime: "12:00" }],
    dates: [
      { ...restored, mode: "weekly" },
      { ...restored, date: "2026-10-30" },
    ],
  };
  const parsed = parseAvailabilityCommand(command);
  assert.ok(parsed);
  assert.deepEqual(applyAvailabilityCommand(initial, parsed, 2), {
    revision: 2,
    weeklyHours: command.hours,
    dates: [unchanged, command.dates[1]],
  });
  assert.equal(parseAvailabilityCommand({ ...command, hours: [null] }), null);
  assert.equal(parseAvailabilityCommand({ ...command, dates: [] }), null);
  assert.equal(parseAvailabilityCommand({ ...command, kind: "weekly" }), null);
  assert.equal(parseAvailabilityCommand({ ...command, kind: "dates" }), null);
});

test("date overrides expand inclusively across Berlin's clock change and preserve each range's settings", () => {
  const today = "2026-10-24";
  const unavailable = {
    from: today,
    through: "2026-10-26",
    mode: "unavailable" as const,
    hours: [],
  };
  const custom = {
    from: "2026-10-31",
    through: "2026-11-01",
    mode: "custom" as const,
    hours: [{ ...venue, localStartTime: "09:00" }],
  };
  const dates = expandDateOverrideRanges([custom, unavailable], today);
  assert.deepEqual(
    dates.map(({ date, mode }) => [date, mode]),
    [
      ["2026-10-24", "unavailable"],
      ["2026-10-25", "unavailable"],
      ["2026-10-26", "unavailable"],
      ["2026-10-31", "custom"],
      ["2026-11-01", "custom"],
    ],
  );
  assert.deepEqual(dates[4].hours, custom.hours);
  assert.deepEqual(
    parseAvailabilityCommand({
      kind: "dates",
      operationId,
      expectedRevision: 1,
      dates,
    })?.kind,
    "dates",
  );
});

test("override ranges reject past, overlapping, reversed and oversized selections", () => {
  const today = "2026-10-16";
  const range = {
    from: today,
    through: "2026-10-30",
    mode: "weekly" as const,
    hours: [],
  };
  const next = { ...range, from: "2026-11-01", through: "2026-11-16" };
  assert.equal(expandDateOverrideRanges([range, next], today).length, 31);
  assert.throws(
    () =>
      expandDateOverrideRanges(
        [range, { ...next, through: "2026-11-17" }],
        today,
      ),
    /31/,
  );
  assert.throws(
    () =>
      expandDateOverrideRanges(
        [range, { ...next, from: range.through }],
        today,
      ),
    /overlaps/,
  );
  assert.throws(
    () => expandDateOverrideRanges([{ ...range, from: "2026-10-15" }], today),
    /from today/,
  );
  assert.throws(
    () => availabilityDatesInRange("2026-10-30", today),
    /valid date or date range/,
  );
  assert.throws(() => availabilityDatesInRange(today, "2026-11-16"), /31/);
});

const hours = [
  { ...venue, isoWeekday: 1 as const, localStartTime: "09:00" },
  { ...venue, isoWeekday: 1 as const, localStartTime: "10:00" },
  { ...second, isoWeekday: 1 as const, localStartTime: "11:00" },
  { ...second, isoWeekday: 2 as const, localStartTime: "15:00" },
];

test("range editing round-trips adjacent hours without merging different venues or versions", () => {
  const draft = weeklyRanges(hours);
  assert.deepEqual(
    draft[0].map((r) => [r.startTime, r.endTime, r.locationId]),
    [
      ["09:00", "11:00", venue.locationId],
      ["11:00", "12:00", second.locationId],
    ],
  );
  assert.deepEqual(weeklyHours(draft), hours);
  assert.equal(
    rangesFromHours([
      { ...venue, localStartTime: "09:00" },
      {
        ...venue,
        locationUpdatedAt: "2026-10-17T10:00:00Z",
        localStartTime: "10:00",
      },
    ]).length,
    2,
  );
});
test("copy replaces only selected days and does not mutate the source or unselected days", () => {
  const draft = weeklyRanges(hours);
  const before = JSON.stringify(draft);
  const copied = copyAvailabilityDay(draft, 0, [1, 4]);
  assert.equal(JSON.stringify(draft), before);
  assert.deepEqual(
    weeklyHours(copied)
      .filter((h) => h.isoWeekday === 2)
      .map((h) => h.localStartTime),
    ["09:00", "10:00", "11:00"],
  );
  assert.equal(copied[3], draft[3]);
  assert.notEqual(copied[1][0], draft[0][0]);
  const off = copyAvailabilityDay(draft, 6, [0]);
  assert.equal(off[0].length, 0);
});
test("date restoration removes only selected overrides and weekly saves preserve exceptions", () => {
  const policy: EffectiveAvailabilityPolicy = {
    revision: 4,
    weeklyHours: hours,
    dates: [
      { date: "2026-10-20", mode: "unavailable", hours: [] },
      {
        date: "2026-10-21",
        mode: "custom",
        hours: [{ ...second, localStartTime: "14:00" }],
      },
    ],
  };
  const restored = applyAvailabilityCommand(
    policy,
    {
      kind: "dates",
      operationId,
      expectedRevision: 4,
      dates: [{ date: "2026-10-20", mode: "weekly", hours: [] }],
    },
    5,
  );
  assert.equal(policy.dates.length, 2);
  assert.deepEqual(restored.dates, [policy.dates[1]]);
  assert.equal(restored.revision, 5);
  const changed = applyAvailabilityCommand(
    restored,
    { kind: "weekly", operationId, expectedRevision: 5, hours: [] },
    6,
  );
  assert.deepEqual(changed.dates, restored.dates);
  assert.deepEqual(changed.weeklyHours, []);
});
test("untrusted action payloads reject cross-venue duplicate hours, forged scope and oversized batches", () => {
  const weekly = { kind: "weekly", operationId, expectedRevision: 0, hours };
  assert.ok(parseAvailabilityCommand(weekly));
  for (const value of [
    null,
    [],
    { ...weekly, ownerId: "forged" },
    { ...weekly, expectedRevision: -1 },
    { ...weekly, expectedRevision: 1.5 },
    { ...weekly, expectedRevision: 1_000_000_000 },
    { ...weekly, operationId: "forged" },
    { ...weekly, hours: [hours[0], { ...hours[0], ...second }] },
    { ...weekly, hours: [{ ...hours[0], localStartTime: "23:00" }] },
    { ...weekly, hours: [{ ...hours[0], locationUpdatedAt: "invalid" }] },
  ])
    assert.equal(parseAvailabilityCommand(value), null);
  const dates = {
    kind: "dates",
    operationId,
    expectedRevision: 0,
    dates: [{ date: "2026-10-20", mode: "unavailable", hours: [] }],
  };
  assert.ok(parseAvailabilityCommand(dates));
  const month = Array.from({ length: 31 }, (_, index) => ({
    ...dates.dates[0],
    date: "2026-10-" + String(index + 1).padStart(2, "0"),
  }));
  assert.deepEqual(parseAvailabilityCommand({ ...dates, dates: month }), {
    ...dates,
    dates: month,
  });
  for (const entries of [
    [...dates.dates, ...dates.dates],
    [],
    [...month, { ...dates.dates[0], date: "2026-11-01" }],
    [{ date: "2027-02-29", mode: "unavailable", hours: [] }],
    [{ date: "2026-10-20", mode: "custom", hours: [] }],
    [
      {
        date: "2026-10-20",
        mode: "weekly",
        hours: [{ ...venue, localStartTime: "09:00" }],
      },
    ],
  ])
    assert.equal(parseAvailabilityCommand({ ...dates, dates: entries }), null);
});
test("editor date navigation uses Berlin dates and leap-safe calendar months", () => {
  assert.equal(
    berlinAvailabilityDate(new Date("2026-10-16T22:30:00Z")),
    "2026-10-17",
  );
  assert.deepEqual(availabilityMonth("2028-02-29"), {
    from: "2028-02-01",
    through: "2028-02-29",
    previous: "2028-01-01",
    next: "2028-03-01",
    label: "February 2028",
  });
});
