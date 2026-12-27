import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PUBLIC_SCHEDULE_COACH as coach } from "./fixtures/public-schedule-data";
import { PublicCoachWebsite } from "@/features/coaches/website/public-coach-website";
import {
  EMPTY_COACH_WEBSITE_CONTENT,
  projectCoachWebsite,
} from "@/domain/coach-website";
import { publicCoachStartingRate } from "@/domain/coach-starting-rate";
import { publicWebsiteIdentity } from "@/coaches/public-website";
import type { SessionType } from "@/domain/session-types";

const content = {
  ...EMPTY_COACH_WEBSITE_CONTENT,
  brandLabel: "Deliberate practice",
  introduction: "Find a rhythm that works for you.",
  approach: "Build confidence, one session at a time.",
  experience: "Coach-supplied qualification claim",
  focusLabels: ["Beginners"],
  faqs: [{ question: "What should I bring?", answer: "Comfortable shoes." }],
  links: [{ label: "My coaching story", url: "https://example.org/coaching" }],
};
const website = projectCoachWebsite(
  content,
  2,
  true,
  coach.slug,
  publicCoachStartingRate(4500),
);
const page = (
  options: Partial<Parameters<typeof PublicCoachWebsite>[0]> = {},
) =>
  renderToStaticMarkup(
    createElement(PublicCoachWebsite, {
      state: { status: "ready", coach, slots: [], website },
      marketplace: createElement(
        "section",
        { id: "private-schedule" },
        "Existing booking engine",
      ),
      origin: "https://movx.test",
      ...options,
    }),
  );
test("explicit public social links and languages render only when supplied; legacy website links survive", () => {
  const html = page({
    state: {
      status: "ready",
      coach,
      slots: [],
      website: {
        ...website,
        content: {
          ...content,
          languages: ["English", "Tiếng Việt"],
          websiteUrl: "https://coach.example.com/",
          socialLinks: {
            instagram: "https://instagram.com/example",
            facebook: "https://facebook.com/example",
            linkedin: "https://linkedin.com/in/example",
          },
        },
      },
    },
  });
  for (const text of [
    "Languages spoken",
    "English",
    "Tiếng Việt",
    "Connect with me",
    "Instagram",
    "Facebook",
    "LinkedIn",
    "Website",
    content.links[0].label,
  ])
    assert.ok(html.includes(text), text);
  assert.match(
    html,
    /href="https:\/\/instagram.com\/example" target="_blank" rel="noopener noreferrer"/,
  );
  assert.match(html, /opens in a new tab/);
  assert.match(html, /href="https:\/\/coach.example.com\/"/);
  assert.equal(
    (html.match(/class="[^"]*\bwebsite-platform-icon\b[^"]*"/g) ?? []).length,
    5,
  );
  assert.match(html, /href="https:\/\/example.org\/coaching"/);
  assert.doesNotMatch(page(), /Languages spoken|Connect with me|Add Instagram/);
  const owner = page({ onEdit: () => {} });
  assert.match(owner, /Edit languages spoken/);
  assert.match(owner, /Edit social profiles/);
});

test("training media stays within the About section with no separate media navigation", () => {
  const id = "93290000-0000-4000-8000-000000000001";
  const html = page({
    media: {
      status: "ready",
      media: {
        photos: [
          {
            id,
            alt: "Partner pad work",
            width: 1200,
            height: 800,
            thumbnailUrl: `/api/coaches/${coach.slug}/media/photos/${id}/thumbnail`,
            fullUrl: `/api/coaches/${coach.slug}/media/photos/${id}/full`,
          },
        ],
        video: null,
      },
    },
  });
  assert.ok(html.indexOf(coach.bio) < html.indexOf('<section id="about"'));
  assert.ok(
    html.indexOf('<section id="about"') < html.indexOf("Training with me"),
  );
  assert.ok(html.indexOf("Training with me") < html.indexOf('id="services"'));
  assert.match(html, /<section id="about"/);
  assert.doesNotMatch(html, /href="#(?:media|approach|experience)"/);
  assert.match(html, /loading="lazy"/);
});

test("the public profile keeps schedule and sessions without reviews", () => {
  const html = page();
  for (const text of [
    content.brandLabel,
    coach.bio,
    content.focusLabels[0],
    "Sessions start from",
    "45",
  ])
    assert.ok(html.includes(text), text);
  assert.match(
    html,
    /class="coach-website-private-panel"><strong class="coach-website-rate">Sessions start from/,
  );
  assert.match(html, /rel="noopener noreferrer"/);
  assert.equal((html.match(/id="private-schedule"/g) ?? []).length, 1);
  for (const markup of [html, page({ ownerPreview: true })]) {
    assert.match(markup, /<h2>Training with /);
    assert.doesNotMatch(markup, /id="reviews"|href="#reviews"|public reviews/i);
  }
  for (const id of ["about", "services", "locations", "groups", "membership"]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.doesNotMatch(html, /aria-label="Coach website sections"/);
  assert.doesNotMatch(
    html,
    /Booking information|MEET YOUR COACH|WAYS TO TRAIN|ATHLETE EXPERIENCES|Good to know|id="questions"/,
  );
  assert.ok(!html.includes(content.faqs[0].question));
  assert.ok(!page({ ownerPreview: true }).includes(content.faqs[0].answer));
  const editor = page({ ownerPreview: true, onEdit: () => {} });
  assert.match(editor, /data-edit-field="faqs"/);
  assert.ok(editor.includes(content.faqs[0].question));
  assert.match(html, /Existing booking engine/);
  assert.doesNotMatch(html, /api\/coach\/website/);
});

test("the public profile and Saved preview show the complete setup description once", () => {
  const bio = `${"A description saved in Get Started. ".repeat(10)}Last line.`;
  const state = {
    status: "ready" as const,
    coach: { ...coach, bio },
    website,
    slots: [],
  };
  for (const options of [{}, { ownProfile: true, ownerPreview: true }]) {
    const html = page({ state, ...options });
    assert.equal(html.split(bio).length, 2);
    for (const previous of [
      content.introduction,
      content.approach,
      content.experience,
    ]) {
      assert.ok(!html.includes(previous), previous);
    }
  }
  const editing = page({
    state,
    ownProfile: true,
    ownerPreview: true,
    onEdit: () => {},
  });
  assert.ok(editing.includes(content.introduction));
  assert.ok(editing.includes(content.approach));
  assert.ok(editing.includes(content.experience));
  assert.equal(
    publicWebsiteIdentity(state.coach, website, null).description,
    bio.slice(0, 220),
  );
});
test("old profiles keep biography and omit empty optional sections, nav, images and amounts", () => {
  const html = page({
    state: {
      status: "ready",
      coach: { ...coach, portraitUrl: null },
      slots: [],
    },
  });
  assert.ok(html.includes(coach.bio));
  for (const id of ["approach", "experience", "questions"])
    assert.ok(!html.includes(`href="#${id}"`) && !html.includes(`id="${id}"`));
  assert.doesNotMatch(html, /Sessions start from|<img|undefined|NaN/);
  assert.match(html, /coach-website-cover-brand.*brand-stacked.*MovX/);
});
test("zero rate remains Free; hidden rate never enters rendered content or share identity", () => {
  const hidden = projectCoachWebsite(content, 3, false, coach.slug);
  const html = page({
    state: { status: "ready", coach, slots: [], website: hidden },
  });
  assert.doesNotMatch(html, /4500|45\.00|Sessions start from/);
  const zero = projectCoachWebsite(
    content,
    4,
    false,
    coach.slug,
    publicCoachStartingRate(0),
  );
  assert.match(
    page({ state: { status: "ready", coach, slots: [], website: zero } }),
    /Free/,
  );
  assert.deepEqual(
    publicWebsiteIdentity(coach, hidden, "https://movx.test"),
    publicWebsiteIdentity(coach, zero, "https://movx.test"),
  );
});
test("canonical share identity uses confirmed path or legacy fallback without date/query or rates", () => {
  const confirmed = { ...coach, publicPath: "/@public_coach" };
  const identity = publicWebsiteIdentity(
    confirmed,
    website,
    "https://movx.test",
  );
  assert.equal(identity.url, "https://movx.test/@public_coach");
  assert.equal(identity.description, coach.bio);
  assert.ok(identity.image?.startsWith("https://movx.test/api/coaches/"));
  assert.equal(publicWebsiteIdentity(coach, undefined, null).url, null);
  assert.equal(
    publicWebsiteIdentity(
      { ...coach, publicPath: "https://evil.test" },
      undefined,
      "https://movx.test",
    ).path,
    `/coaches/${coach.slug}`,
  );
});
test("only actual active bookable types render with real duration; no default offer is invented", () => {
  const type = {
    id: "x",
    format: "private",
    name: "Actual 75 minute session",
    description: "Real description",
    durationMinutes: 75,
    archived: false,
    bookable: true,
    revision: 1,
    color: "#61417b",
    defaultLocationId: null,
  } as SessionType;
  const catalog = {
    enabled: true,
    types: [
      type,
      { ...type, id: "hidden", name: "HiddenTypeCanary", bookable: false },
      { ...type, id: "archived", name: "ArchivedTypeCanary", archived: true },
    ],
    locations: [],
  };
  const html = page({ catalog });
  assert.match(html, /Actual 75 minute session/);
  assert.match(html, /75(?:<!-- -->)? min/);
  assert.doesNotMatch(html, /HiddenTypeCanary|ArchivedTypeCanary/);
  const serviceImage = (markup: string) => {
    const services = markup.match(/<section id="services"[\s\S]*?<\/section>/)?.[0];
    assert.ok(services);
    assert.match(services, /<article class="explore-card">/);
    assert.equal((services.match(/<img\b/g) ?? []).length, 1);
    assert.match(services, /href="#private-schedule"/);
    return services;
  };
  assert.match(serviceImage(html), /src="\/images\/default-appointment-cover.webp"/);
  const withCover = page({
    catalog,
    appointmentCovers: {
      [type.id]: { url: "/images/coach-appointment-cover.webp", width: 1200, height: 800 },
    },
  });
  assert.match(serviceImage(withCover), /src="\/images\/coach-appointment-cover.webp"/);
  assert.match(
    page({ catalog: { enabled: true, types: [], locations: [] } }),
    /No publicly bookable private sessions/,
  );
  assert.match(
    page({ catalog: { enabled: false, types: [], locations: [] } }),
    /Check the schedule for this coach/,
  );
  assert.match(page(), /Session types are unavailable/);
});
test("event empty and failure states stay stable and self-profile never offers self messaging", () => {
  assert.doesNotMatch(page({ ownProfile: true }), /href="\/messages/);
  assert.match(
    page({ groups: { status: "ready", sessions: [] } }),
    /No upcoming events/,
  );
  assert.match(page(), /couldn’t load this coach’s events/);
});

test("Memberships links to the Membership placeholder without opening a signup", () => {
  const html = page();
  assert.match(html, /href="#membership">Memberships<\/a>/);
  const match = html.match(
    /<section id="membership"[^>]*>([\s\S]*?)<\/section>/,
  );
  assert.match(match?.[1] ?? "", /Membership.*Coming soon/);
  assert.doesNotMatch(match?.[1] ?? "", /<a |<button|<form/);
});

test("the public header reports a verified total, including zero, beside the public training location", () => {
  const header = (memberCount: number | null) =>
    page({ memberCount }).match(
      /<header class="coach-website-identity">([\s\S]*?)<\/header>/,
    )?.[1] ?? "";
  assert.match(header(0), /0 members/);
  assert.match(header(1), /1 member<\/span>/);
  assert.match(header(1234), /1,234 members/);
  assert.ok(header(0).includes(coach.location.label));
  assert.doesNotMatch(header(null), /\d+ members?/);
  assert.match(header(0), /More profile options.*Share profile.*Copy link/);
});

test("the public header offers one Message link to the exact coach and hides it in owner views", () => {
  const destination = `href="/messages?coach=${coach.profileId}"`;
  const html = page();
  const header = html.match(
    /<header class="coach-website-identity">([\s\S]*?)<\/header>/,
  )?.[1];
  assert.ok(header?.includes(`${destination}>Message</a>`));
  assert.equal(html.split(destination).length, 2);
  assert.ok(!page({ ownProfile: true }).includes(destination));
  assert.ok(!page({ ownerPreview: true }).includes(destination));
});
