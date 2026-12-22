import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeStory } from "@/features/public/home-story";
import { legacyHomeDestination } from "@/features/coaches/home-marketplace-contract";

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
    "/explore/communities?category=Brazilian+Jiu-Jitsu&host=coach",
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
