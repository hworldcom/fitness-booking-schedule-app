import assert from "node:assert/strict";
import test from "node:test";
import {
  communityPageCursor,
  parseCommunityMemberPage,
  parseCommunityDecisionForm,
  parseCommunityMembershipForm,
  parseJoinedCommunityPage,
} from "@/domain/coach-community";

const id = "10000000-0000-4000-8000-000000000001";

test("community lists expose only display data and respect an unavailable coach page", () => {
  const members = parseCommunityMemberPage({
    items: [{ id, name: "Member", email: "private@example.test" }],
    nextCursor: null,
  });
  assert.deepEqual(members, {
    items: [{ id, name: "Member" }],
    nextCursor: null,
  });
  const joined = parseJoinedCommunityPage({
    items: [{ id, slug: "hidden-coach", name: null, revision: 1 }],
    nextCursor: null,
  });
  assert.equal(joined.items[0].name, null);
  assert.throws(() =>
    parseJoinedCommunityPage({
      items: [{ id, slug: "../../other", name: "Other", revision: 1 }],
      nextCursor: null,
    }),
  );
});

test("community pagination rejects duplicate and partial cursor data", () => {
  assert.equal(communityPageCursor(undefined), null);
  assert.equal(communityPageCursor(id), id);
  assert.equal(communityPageCursor([id]), false);
  assert.throws(() =>
    parseCommunityMemberPage({
      items: [
        { id, name: "Member" },
        { id, name: "Second" },
      ],
      nextCursor: null,
    }),
  );
  assert.throws(() =>
    parseCommunityMemberPage({
      items: [{ id, name: "Member" }],
      nextCursor: id,
    }),
  );
});

test("community requests, following and owner decisions have distinct form contracts", () => {
  const operation = { revision: "1", operationId: id, scope: "a".repeat(64) };
  function form(input: Record<string, string>) {
    const data = new FormData();
    for (const [key, value] of Object.entries(input)) data.set(key, value);
    return data;
  }
  for (const intent of ["request", "withdraw", "follow", "unfollow", "leave"]) {
    assert.equal(
      parseCommunityMembershipForm(
        form({ ...operation, slug: "coach", intent }),
      )?.command.intent,
      intent,
    );
  }
  assert.equal(
    parseCommunityMembershipForm(
      form({ ...operation, slug: "coach", intent: "approve" }),
    ),
    null,
  );
  const review = form({ ...operation, memberId: id, intent: "approve" });
  assert.equal(parseCommunityDecisionForm(review)?.intent, "approve");
  review.append("intent", "decline");
  assert.equal(parseCommunityDecisionForm(review), null);
  assert.equal(
    parseCommunityDecisionForm(
      form({ ...operation, memberId: id, intent: "follow" }),
    ),
    null,
  );
});
