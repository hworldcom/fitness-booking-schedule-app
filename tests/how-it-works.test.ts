import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AthleteGuide, HostGuide } from "@/features/public/how-it-works";

const gyms = renderToStaticMarkup(
  createElement(HostGuide, { audience: "gyms" }),
);
const coaches = renderToStaticMarkup(
  createElement(HostGuide, { audience: "coaches" }),
);
const html = renderToStaticMarkup(createElement(AthleteGuide));
const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

function linksIn(page: string) {
  return [...page.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(
    ([, href, label]) => ({
      href: href.replaceAll("&amp;", "&"),
      label: label.replace(/<[^>]*>/g, "").trim(),
    }),
  );
}

test("athlete guide leads with discovery actions and explains the benefits", () => {
  assert.match(text, /Find classes, events and private training/);
  assert.match(text, /Find a session or a community that fits/);
  assert.match(text, /Start with a class or event/);
  assert.match(text, /See who’s hosting and what else they offer in Explore/);
  assert.match(text, /Find a gym or coach that matches your style/);
  assert.match(text, /an upbeat group, a beginner-friendly class/);
  assert.match(text, /Keep training with a community you like/);
  assert.match(
    text,
    /Start in Explore or open a booking link from your gym or coach/,
  );
  assert.match(text, /register for member-only events once approved/);
  assert.match(text, /Special offers we’re exploring/);
  assert.match(
    text,
    /could give followers an introductory offer to try a class/,
  );
  assert.match(
    text,
    /discounted workshop spots for approved community members/,
  );
  assert.deepEqual(linksIn(html).slice(0, 3), [
    {
      label: "Browse classes and events",
      href: "/explore?format=group&format=event",
    },
    { label: "Explore communities", href: "/explore/communities" },
    { label: "Booking questions", href: "#questions" },
  ]);
  assert.doesNotMatch(
    text,
    /Find free classes and events|Browse free sessions/,
  );
  assert.doesNotMatch(html, /Apply as a gym|Apply as a coach/);
  for (const fragment of ["gyms", "coaches", "athletes", "questions"]) {
    assert.match(html, new RegExp(`id="${fragment}"`));
  }
});

test("host guides have distinct application paths and the athlete FAQ has its settings link", () => {
  assert.match(gyms, /Run your gym’s schedule/);
  assert.match(gyms, /assign instructors/);
  assert.doesNotMatch(gyms, /Run your coaching business|<details>/);
  assert.match(coaches, /Run your coaching business/);
  assert.match(coaches, /Publish training events/);
  assert.doesNotMatch(coaches, /Run your gym’s schedule|<details>/);

  for (const page of [gyms, coaches, html]) {
    assert.equal((page.match(/<h1\b/g) ?? []).length, 1);
    assert.doesNotMatch(
      page,
      /data-preview|<dialog|<button|Design preview|TRY THE PREVIEW|\/sessions\/(calendar|routine)/,
    );
  }

  for (const [page, label, href] of [
    [gyms, "Apply as a gym", "/create-community/gym"],
    [coaches, "Apply as a coach", "/create-community/coach"],
    [html, "Connect Google Calendar", "/account?section=connected-calendars"],
  ]) {
    assert.deepEqual(
      linksIn(page).find((link) => link.label === label),
      { label, href },
    );
  }
});

test("booking guidance distinguishes gym reservations from coach group approval", () => {
  assert.match(
    text,
    /Gym classes and events confirm immediately when there’s space/,
  );
  assert.match(
    text,
    /For coach-led events, registering holds a spot while the coach reviews your request/,
  );
  assert.match(
    text,
    /confirms the event separately once it reaches its minimum number of approved participants/,
  );
  assert.match(
    text,
    /Events that miss the confirmation deadline show as Not confirmed/,
  );
  assert.match(
    text,
    /Once the coach approves your membership, you can see and register for their member-only events/,
  );
  assert.doesNotMatch(text, /\b100\b|instant booking/i);
});

test("native FAQs expose payment, cancellation and confirmation guidance without client state", () => {
  assert.equal((html.match(/<details>/g) ?? []).length, 6);
  assert.equal((html.match(/<summary>/g) ?? []).length, 6);
  assert.match(text, /Sign in with a verified MovX account/);
  assert.match(
    text,
    /A private session confirms when the coach accepts your request/,
  );
  assert.match(
    text,
    /Pay any listed fee directly to the gym or coach at the venue/,
  );
  assert.match(text, /cancel a gym reservation or confirmed private session/);
  assert.match(text, /leave a coach-led event/);
  assert.match(text, /sync for eligible upcoming confirmed bookings/);
});
