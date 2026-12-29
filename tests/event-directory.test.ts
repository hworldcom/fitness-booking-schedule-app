import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GroupSession } from "@/domain/group-sessions";
import { eventSearchParams } from "@/events/queries";
import { compareEventCursors, parseEventDirectory } from "@/events/parsers";
import { visibleEventCover } from "@/components/activities/event-card-cover";
import { EventTerms } from "@/features/events/event-ui";

const id = (n: number) =>
  `93580000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function session(n: number): GroupSession {
  return {
    id: id(n),
    slug: "group-" + id(n).replaceAll("-", ""),
    title: `Public class ${n}`,
    description: "A meaningful public class.",
    discipline: "Boxing",
    intendedLevel: "All levels",
    venue: {
      id: id(99),
      name: "Published venue",
      label: "Berlin",
      kind: "independent",
      latitude: 52.5,
      longitude: 13.4,
    },
    startsAt: `2027-10-20T10:00:00.${String(n).padStart(6, "0")}+00:00`,
    endsAt: "2027-10-20T11:00:00+00:00",
    decisionDeadlineAt: "2027-10-19T10:00:00+00:00",
    minimumParticipants: 2,
    maximumParticipants: 8,
    participantCount: 2,
    approvedParticipantCount: 2,
    priceCents: 1550,
    currency: "EUR",
    status: "open",
    displayStatus: "open",
    revision: 1,
    createdAt: "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T10:00:00Z",
    publishedAt: "2026-10-16T10:00:00Z",
    confirmedAt: null,
    closedAt: null,
    coach: { name: "Public Coach", slug: "public-coach", trustKind: "demo" },
    canJoin: true,
    canConfirm: false,
    canCancel: false,
    canEdit: false,
  };
}
test("event view URLs preserve core filters/cursor and reject ambiguous queries", () => {
  const cursor = { at: session(20).startsAt, id: id(20) };
  const params = new URLSearchParams({
    discipline: "Boxing",
    location: "A&B / Berlin",
    afterAt: cursor.at,
    afterId: cursor.id,
    view: "map",
  });
  const directory = parseEventDirectory(eventSearchParams(params));
  assert.equal(directory?.filters.discipline, "Boxing");
  params.append("view", "list");
  assert.equal(parseEventDirectory(eventSearchParams(params)), null);
  assert.equal(directory?.view, "map");
  assert.equal(directory?.filters.location, "A&B / Berlin");
  assert.deepEqual(directory?.filters.after, cursor);
  for (const query of [
    { view: ["list", "map"] },
    { view: "other" },
    { secret: "x" },
    { afterAt: cursor.at },
  ])
    assert.equal(parseEventDirectory(query), null);
  assert.equal(parseEventDirectory({})?.explicitView, false);
  assert.equal(
    compareEventCursors(
      { at: "2027-10-20T12:00:00.000020+02:00", id: id(20) },
      cursor,
    ),
    0,
  );
  assert.equal(
    compareEventCursors({ at: session(21).startsAt, id: id(21) }, cursor),
    1,
  );
});
test("event details keep truthful terms and published image fallbacks", () => {
  const event = session(1);
  const coach = {
    url: "/api/coaches/public-coach/website/banner/card?v=3",
    width: 800,
    height: 300,
  };
  const image = { ...coach, url: `/api/events/${event.slug}/banner/card?v=2` };
  assert.equal(visibleEventCover(image, coach, [])?.url, image.url);
  assert.equal(visibleEventCover(image, coach, [image.url])?.url, coach.url);
  assert.equal(visibleEventCover(image, coach, [image.url, coach.url]), null);
  const html = renderToStaticMarkup(
    createElement(EventTerms, { session: event }),
  );
  assert.match(html, /Published venue/);
  assert.match(html, /Reserved seats/);
  assert.match(html, /2 of 8/);
  assert.match(html, /Pay at session/);
  assert.doesNotMatch(html, /account-avatars|participantId|storagePath/);
});
