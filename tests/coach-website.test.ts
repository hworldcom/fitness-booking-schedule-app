import assert from "node:assert/strict";
import test from "node:test";
import {
  parseCoachWebsiteContent,
  validateCoachWebsiteContent,
  projectCoachWebsite,
} from "@/domain/coach-website";

test("optional website header fields retain bounds and normalized plain text", () => {
  const empty = parseCoachWebsiteContent({});
  assert.ok(empty);
  assert.deepEqual(empty, { brandLabel: "", introduction: "" });
  assert.equal(projectCoachWebsite(empty, 0, false, "coach").banner, null);
  const fields = {
    brandLabel: "😀".repeat(80),
    introduction: "x".repeat(220),
  };
  assert.deepEqual(
    parseCoachWebsiteContent({ brandLabel: " " + fields.brandLabel, introduction: fields.introduction + " " }),
    fields,
  );
  for (const [field, invalid] of Object.entries({
    brandLabel: "x".repeat(81),
    introduction: "x".repeat(221),
  })) assert.equal(parseCoachWebsiteContent({ ...fields, [field]: invalid }), null);
});

test("malformed content, injected fields, markup and hidden controls fail closed", () => {
  for (const input of [
    null, [], { privateAvatar: "secret" }, { brandLabel: 5 }, { brandLabel: null },
    { introduction: "<b>invalid</b>" }, { brandLabel: "A\u202eB" },
  ]) assert.equal(parseCoachWebsiteContent(input), null);
});

test("owner/public banner projections expose versioned app routes without object paths", () => {
  const content = parseCoachWebsiteContent({
    introduction: "Coach-supplied introduction",
  })!;
  const owner = projectCoachWebsite(content, 12, true, null),
    publicView = projectCoachWebsite(content, 12, true, "public-coach");
  assert.equal(owner.banner?.hero.url, "/api/coach/website/banner/hero?v=12");
  assert.equal(
    publicView.banner?.card.url,
    "/api/coaches/public-coach/website/banner/card?v=12",
  );
  assert.equal(publicView.banner?.hero.width, 1600);
  assert.doesNotMatch(
    JSON.stringify(publicView),
    /storage|avatar|authUser|runId/,
  );
});

test("legacy website requests drop retired profile fields without dropping the header", () => {
  const current = { brandLabel: "Coaching", introduction: "Supporting first-time athletes" };
  const older = {
    ...current,
    approach: "Old approach",
    experience: "Old qualifications",
    faqs: [{ question: "Old question", answer: "Old answer" }],
    focusLabels: ["Beginner"],
    links: [{ label: "More", url: "https://example.com/" }],
    languages: ["English"],
    socialLinks: { instagram: "https://instagram.com/example" },
    websiteUrl: "https://example.org/",
  };
  assert.deepEqual(parseCoachWebsiteContent(older), current);
  assert.equal(parseCoachWebsiteContent({ ...older, privateAvatar: "secret" }), null);
  assert.equal(parseCoachWebsiteContent({ ...older, introduction: null }), null);
});

test("website diagnostics report invalid fields while preserving the original draft", () => {
  const draft = { brandLabel: "😀".repeat(81), introduction: "one\ntwo" };
  const original = structuredClone(draft);
  const result = validateCoachWebsiteContent(draft);
  assert.equal(result.content, null);
  assert.deepEqual(result.issues.map((issue) => issue.field), ["brandLabel", "introduction"]);
  assert.match(result.issues[0].message, /80.*currently 81/);
  assert.match(result.issues[1].message, /one line/);
  assert.deepEqual(draft, original);
});
