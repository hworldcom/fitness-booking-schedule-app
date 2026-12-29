import assert from "node:assert/strict";
import test from "node:test";
import {
  isAthleteCoachFilter,
  isAthleteCoachCursor,
} from "@/domain/athlete-coaches";

test("the retained coach directory accepts only supported filters and profile cursors", () => {
  const id = "29200000-0000-4000-8000-000000000001";
  const cursor = { at: "2026-11-27T10:00:00.123456+00:00", key: `p:${id}` };
  for (const value of ["all", "connected", "unconnected"])
    assert.equal(isAthleteCoachFilter(value), true);
  for (const value of ["external", "pending", ["all"], null])
    assert.equal(isAthleteCoachFilter(value), false);
  assert.equal(isAthleteCoachCursor(cursor), true);
  for (const invalid of [
    { ...cursor, key: `e:${id}` },
    { ...cursor, key: "p:unknown" },
    { ...cursor, at: "invalid" },
    { ...cursor, extra: true },
  ])
    assert.equal(isAthleteCoachCursor(invalid), false);
});
