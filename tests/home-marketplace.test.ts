/* eslint-disable react/no-children-prop -- Nested provider props keep this server-rendered fixture typed. */
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  normalizeCoachDirectoryFilters,
  type CoachDirectoryState,
} from "@/domain/coaches";
import { CompactCoachCard } from "@/features/coaches/compact-coach-card";
import { CoachDirectory } from "@/features/coaches/coach-discovery";
import { HomeStory } from "@/features/public/home-story";
import { legacyHomeDestination } from "@/features/coaches/home-marketplace-contract";
import { directoryEntry } from "./fixtures/coach-directory";
import { ActorProvider } from "@/auth/client/actor-provider";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { PREVIEW_ACTOR } from "@/auth/actor-contracts";
import { DISABLED_AUTH_SESSION } from "@/auth/contracts";

function renderExplore(state: CoachDirectoryState) {
  return renderToStaticMarkup(
    createElement(AuthSessionProvider, {
      initialSession: DISABLED_AUTH_SESSION,
      children: createElement(ActorProvider, {
        initialActor: PREVIEW_ACTOR,
        children: createElement(CoachDirectory, { state }),
      }),
    }),
  );
}

const filters = normalizeCoachDirectoryFilters({});
const entries = Object.freeze([
  directoryEntry(1, "Amina Ali", {
    portraitUrl: "/images/coaches/amina-ali.webp",
    trustKind: "verified",
    withAvailability: true,
  }),
  directoryEntry(2, "Bao Bui"),
  directoryEntry(3, "Carla Costa"),
  directoryEntry(4, "Dario Diaz"),
]);

test("legacy Home discipline links open the corresponding Explore filter", () => {
  assert.equal(legacyHomeDestination({}), null);
  assert.equal(legacyHomeDestination({ q: "footwork", view: "map" }), "/");
  assert.equal(legacyHomeDestination({ discipline: "constructor" }), "/");
  assert.equal(
    legacyHomeDestination({
      discipline: [" bjj ", "MMA"],
      location: "Berlin",
      page: "2",
    }),
    "/explore?discipline=Brazilian+Jiu-Jitsu",
  );
});

test("Home renders a bounded Berlin GET search and decorative collage without coach data", () => {
  const html = renderToStaticMarkup(createElement(HomeStory));
  assert.match(
    html,
    /Discover what.s next <span>in fitness &amp; wellness<\/span>/,
  );
  assert.match(html, /<p>find trainings and events near you<\/p>/);
  assert.match(
    html,
    /<form[^>]*action="\/explore\/communities"[^>]*method="get"/,
  );
  const searchInput = html.match(/<input[^>]*type="search"[^>]*>/)?.[0] ?? "";
  assert.match(searchInput, /name="query"/);
  assert.match(searchInput, /maxLength="80"/i);
  assert.match(searchInput, /placeholder="Search Boxing, wellness \.\.\."/);
  assert.match(searchInput, /aria-describedby="home-search-area"/);
  assert.match(html, /<input type="hidden" name="area" value="Berlin"\/>/);
  assert.match(html, /<button[^>]*type="submit"[^>]*>[\s\S]*Search<\/button>/);
  assert.match(html, /class="movx-backdrop" aria-hidden="true"/);
  assert.doesNotMatch(
    html,
    /home-coach-grid|name="location"|name="discipline"/,
  );
});

test("compact result card exposes truthful comparison and selection boundaries", () => {
  const entry = entries[1]!;
  const markup = renderToStaticMarkup(
    createElement(CompactCoachCard, {
      entry,
      variant: "result",
      selected: true,
      onShowOnMap: () => undefined,
    }),
  );

  assert.match(markup, /compact-coach-card result selected/);
  assert.match(markup, /data-selected="true"/);
  assert.match(markup, /tabindex="-1"/);
  assert.match(markup, />BB<\/span>/);
  assert.doesNotMatch(markup, /Bao Bui teaches focused private training/);
  assert.match(markup, /<h3>Bao Bui<\/h3>/);
  assert.match(markup, /Primary training location/);
  assert.match(markup, /No availability today/);
  assert.match(markup, /aria-label="Show Bao Bui on the map"/);
  assert.match(markup, /aria-pressed="true"/);
  assert.match(markup, /href="\/coaches\/bao-bui"/);
});

test("Explore keeps explicit empty and unavailable directory states", () => {
  const empty = renderExplore(
    Object.freeze({
      status: "ready" as const,
      entries: Object.freeze([]),
      filters,
    }),
  );
  assert.match(empty, /No coaches match these filters/);
  assert.match(empty, /Clear filters/);
  assert.doesNotMatch(empty, /coach-map-panel|compact-coach-card result/);

  const unavailable = renderExplore(
    Object.freeze({ status: "unavailable" as const, filters }),
  );
  assert.match(unavailable, /Coach discovery is temporarily unavailable/);
  assert.match(unavailable, /Coach profiles could not be loaded/);
  assert.doesNotMatch(unavailable, /coach-map-panel|compact-coach-card result/);
});

test("Explore distinguishes today's actual venue from the primary training place", () => {
  const original = entries[0]!;
  const slot = original.todaySlots[0]!;
  const entry = {
    ...original,
    todaySlots: [
      {
        ...slot,
        location: {
          ...slot.location,
          name: "Another dojo",
          label: "24 Actual Venue Street, Berlin",
        },
      },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(CompactCoachCard, { entry, variant: "result" }),
  );
  assert.match(html, /Amina Ali training base/);
  assert.match(html, /Another dojo/);
  assert.match(html, /24 Actual Venue Street, Berlin/);
  assert.match(html, /1 open time/);
  assert.doesNotMatch(html, /Amina Ali teaches focused private training/);
});
