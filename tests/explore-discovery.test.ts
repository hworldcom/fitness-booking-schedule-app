import assert from "node:assert/strict";
import test from "node:test";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import type { AuthSessionSnapshot } from "@/auth/contracts";
import {
  BERLIN_SEARCH_ORIGIN,
  distanceInKm,
  exploreVisitScope,
} from "@/explore/location";

test("distance handles zero, poles and the antimeridian without invalid arithmetic", () => {
  assert.equal(distanceInKm(BERLIN_SEARCH_ORIGIN, BERLIN_SEARCH_ORIGIN), 0);
  assert.ok(
    Math.abs(
      distanceInKm(
        { latitude: 0, longitude: 0 },
        { latitude: 0.1, longitude: 0 },
      ) - 11.1195,
    ) < 0.01,
  );
  assert.ok(
    distanceInKm(
      { latitude: 0, longitude: 179.9 },
      { latitude: 0, longitude: -179.9 },
    ) < 23,
  );
  assert.ok(
    Number.isFinite(
      distanceInKm(
        { latitude: 90, longitude: 180 },
        { latitude: -90, longitude: -180 },
      ),
    ),
  );
});

test("device location visits separate verified accounts and datasets", () => {
  const session: AuthSessionSnapshot = {
    status: "signed-in",
    subject: "account-a",
    email: "a@example.test",
    expiresAt: null,
  };
  const actor = {
    status: "authorized",
    demoRun: { slug: "dataset-a", name: "A" },
  } as ActorSnapshot;
  const scope = exploreVisitScope(session, actor);
  assert.notEqual(
    scope,
    exploreVisitScope({ ...session, subject: "account-b" }, actor),
  );
  assert.notEqual(
    scope,
    exploreVisitScope(session, {
      ...actor,
      demoRun: { slug: "dataset-b", name: "B" },
    } as ActorSnapshot),
  );
  assert.notEqual(scope, exploreVisitScope(session, { status: "unavailable" }));
});

test("ephemeral visits cannot share a prior device position across sessions whose actors are still unavailable", () => {
  const session: AuthSessionSnapshot = {
    status: "signed-in",
    subject: "account-a",
    email: "a@example.test",
    expiresAt: null,
  };
  const unavailable = { status: "unavailable" } as const;
  assert.notEqual(
    exploreVisitScope(session, unavailable),
    exploreVisitScope({ ...session, subject: "account-b" }, unavailable),
  );
  assert.notEqual(
    exploreVisitScope(session, unavailable),
    exploreVisitScope({ status: "signed-out" }, unavailable),
  );
  assert.equal(
    exploreVisitScope(session, unavailable),
    exploreVisitScope({ ...session }, unavailable),
  );
  assert.notEqual(
    exploreVisitScope({ status: "unavailable" }, unavailable),
    exploreVisitScope({ status: "signed-out" }, unavailable),
  );
});
