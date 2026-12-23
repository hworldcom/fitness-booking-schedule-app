import assert from "node:assert/strict";
import test from "node:test";
import {
  myCoachesSection,
  myCoachesHref,
} from "@/domain/my-coaches-navigation";

test("Legacy My coaches links preserve supported query formats", () => {
  for (const value of [
    undefined,
    "connected",
    "external",
    "unknown",
    ["requests", "requests"],
  ])
    assert.equal(myCoachesSection(value), "connected");
  assert.equal(myCoachesSection("requests"), "requests");
  assert.equal(
    myCoachesHref("connected", "connected"),
    "/my-coaches?status=connected",
  );
  assert.equal(
    myCoachesHref("connected", "unconnected"),
    "/my-coaches?status=unconnected",
  );
  assert.equal(
    myCoachesHref("requests", "unconnected"),
    "/my-coaches?section=requests",
  );
});
