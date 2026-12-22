import assert from "node:assert/strict";
import test from "node:test";
import { gymClassCalendar } from "../src/domain/gym-class-calendar";
import type { GymClass } from "../src/domain/gym-workspace";

function classAt(name: string, startsAt: string): GymClass {
  return {
    id: name,
    name,
    startsAt,
    instructor: "Demo coach",
    durationMinutes: 60,
    amountCents: 1800,
  };
}

test("the first upcoming Berlin date shows its classes in schedule order", () => {
  const past = classAt("Past class", "2026-12-21T17:00:00Z");
  const late = classAt("Late class", "2026-12-22T23:30:00Z");
  const evening = classAt("Evening class", "2026-12-23T17:00:00Z");
  const thursday = classAt("Thursday class", "2026-12-24T11:00:00Z");
  const calendar = gymClassCalendar(
    [past, late, evening, thursday],
    undefined,
    "2026-12-22",
  );

  assert.equal(calendar.date, "2026-12-23");
  assert.equal(calendar.firstDay, "2026-12-22");
  assert.equal(calendar.lastDay, "2026-12-28");
  assert.deepEqual(
    calendar.days.map(({ count }) => count),
    [0, 2, 1, 0, 0, 0, 0],
  );
  assert.deepEqual(calendar.classes, [late, evening]);
  assert.equal(calendar.previous, null);
  assert.equal(calendar.next, null);
});

test("week links move by seven Berlin dates across daylight-saving time", () => {
  const march = classAt("March class", "2026-03-26T17:00:00Z");
  const april = classAt("April class", "2026-04-04T17:00:00Z");
  const first = gymClassCalendar([march, april], "2026-03-29", "2026-03-24");

  assert.equal(first.date, "2026-03-29");
  assert.deepEqual(first.classes, []);
  assert.equal(first.lastDay, "2026-03-30");
  assert.equal(first.next, "2026-04-04");

  const second = gymClassCalendar(
    [march, april],
    first.next ?? undefined,
    "2026-03-24",
  );
  assert.equal(second.firstDay, "2026-03-31");
  assert.equal(second.lastDay, "2026-04-06");
  assert.deepEqual(second.classes, [april]);
  assert.equal(second.previous, "2026-03-26");
  assert.equal(second.next, null);
});

test("invalid, ambiguous, and out-of-range dates fall back to the first upcoming class", () => {
  const classes = [classAt("New year class", "2027-01-02T18:00:00Z")];
  for (const date of [
    "2026-12-32",
    ["2026-12-29", "2027-01-02"],
    "2026-12-28",
    "2027-01-05",
  ]) {
    assert.equal(
      gymClassCalendar(classes, date, "2026-12-29").date,
      "2027-01-02",
    );
  }
});

test("an empty upcoming schedule has no week navigation", () => {
  const calendar = gymClassCalendar([], "2027-01-06", "2026-12-29");
  assert.equal(calendar.date, "2026-12-29");
  assert.equal(calendar.days.length, 7);
  assert.deepEqual(calendar.classes, []);
  assert.equal(calendar.previous, null);
  assert.equal(calendar.next, null);
});
