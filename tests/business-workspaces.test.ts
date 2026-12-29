import assert from "node:assert/strict";
import test from "node:test";
import {
  businessWorkspaceHref,
  parseBusinessWorkspacePage,
} from "@/domain/business-workspaces";
import {
  isPublicMarketplacePath,
  shouldRenderMobileNavigation,
} from "@/components/shell-routes";

const coach = {
  kind: "coach",
  id: "11111111-1111-4111-8111-111111111111",
  name: "Coach profile",
  role: "owner",
} as const;
const gym = {
  kind: "gym",
  id: "22222222-2222-4222-8222-222222222222",
  name: "Gym profile",
  role: "owner",
} as const;

test("the business directory distinguishes verified choices and an empty result from an invalid response", () => {
  const page = { workspaces: [coach, gym], nextAfter: gym.id };
  const empty = { workspaces: [], nextAfter: null };
  assert.deepEqual(parseBusinessWorkspacePage(page), page);
  assert.deepEqual(parseBusinessWorkspacePage(empty), empty);
  for (const invalid of [
    { workspaces: [{ ...coach, role: "instructor" }], nextAfter: null },
    { workspaces: [{ ...gym, id: "../settings" }], nextAfter: null },
    { workspaces: [{ ...gym, name: " " }], nextAfter: null },
    { workspaces: [gym], nextAfter: "/gym-workspace" },
    { workspaces: [gym] },
    { workspaces: Array.from({ length: 52 }, () => gym), nextAfter: null },
  ])
    assert.equal(parseBusinessWorkspacePage(invalid), null);
});

test("business choices open the coaching profile, the exact owner gym or the assigned-class workspace", () => {
  assert.equal(businessWorkspaceHref(coach), "/coach");
  assert.equal(
    businessWorkspaceHref(gym),
    `/gym-workspace?view=activities&gymId=${gym.id}`,
  );
  const instructor = businessWorkspaceHref({ ...gym, role: "instructor" });
  assert.equal(instructor, `/gym-workspace/${gym.id}/assigned-classes`);
  assert.equal(isPublicMarketplacePath(instructor), true);
  assert.equal(
    shouldRenderMobileNavigation({ status: "signed-out" }, instructor),
    false,
  );
});
