import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import {
  suggestedBookingSiteUsername,
  suggestedBookingSiteUsernameFromName,
} from "../../src/domain/booking-site-import";
import {
  importCoachBookingSiteDetails,
  mergeBookingSiteDetails,
  parseBookingSiteImportRequest,
  parseBookingSiteImportSource,
  readBookingSiteMetadata,
  readInstagramBookingDetails,
} from "../../src/server/coaches/booking-site-import";
import {
  isPublicImportAddress,
  publicImportUrl,
  readBookingSiteImportThumbnail,
  readBookingSiteWebpage,
} from "../../src/server/coaches/booking-site-webpage";

const websiteWithPhotos = `
  <meta property="og:image" content="/cover.webp">
  <script type="application/ld+json">
    {"@type":"ExerciseGym","name":"Fixture Studio","logo":"/logo.webp"}
  </script>`;

test("manual booking site links suggest valid MovX usernames from public names", () => {
  assert.equal(suggestedBookingSiteUsernameFromName(" MóvX Training Berlin "), "movx_training_berlin");
  assert.equal(suggestedBookingSiteUsernameFromName("24 Strong"), "coach_24_strong");
  assert.equal(suggestedBookingSiteUsernameFromName("!"), "");
});

test("booking site usernames prefer the website domain and fall back to the Instagram handle", () => {
  assert.equal(
    suggestedBookingSiteUsername({
      website: new URL("https://www.krutigermuaythai.de/en"),
      instagram: "kru.tiger",
    }),
    "krutigermuaythai",
  );
  assert.equal(
    suggestedBookingSiteUsername({ instagram: "Kru.Tiger" }),
    "kru_tiger",
  );
  assert.equal(
    suggestedBookingSiteUsername({
      website: new URL("https://ab.example"),
      instagram: "fixture_studio",
    }),
    "fixture_studio",
  );
  assert.equal(
    suggestedBookingSiteUsername({ instagram: "24fitness" }),
    "coach_24fitness",
  );
  assert.equal(suggestedBookingSiteUsername({}), "");
});

test("booking site import respects the selected source and keeps URL-only requests working", () => {
  for (const url of [
    " @fixture_studio ",
    "fixture_studio",
    "https://www.instagram.com/fixture_studio/?igsh=share",
  ])
    assert.deepEqual(
      parseBookingSiteImportSource({ source: "instagram", url }),
      {
        source: "instagram",
        username: "fixture_studio",
      },
    );
  assert.deepEqual(
    parseBookingSiteImportSource({ url: "instagram.com/fixture_studio/" }),
    { source: "instagram", username: "fixture_studio" },
  );
  for (const source of ["website", undefined])
    assert.deepEqual(
      parseBookingSiteImportSource({ source, url: "coach.example.com/about" }),
      { source: "website", url: new URL("https://coach.example.com/about") },
    );

  for (const request of [
    { source: "instagram", url: "https://coach.example.com/" },
    { source: "instagram", url: "https://instagram.com/p/post_id/" },
    { source: "website", url: "instagram.com/fixture_studio" },
    { source: "website", url: "@fixture.studio" },
    { source: "other", url: "https://coach.example.com/" },
  ])
    assert.equal(parseBookingSiteImportSource(request), null);
  assert.deepEqual(
    parseBookingSiteImportRequest({
      website: "coach.example.com",
      instagram: "@fixture_studio",
    }),
    {
      website: new URL("https://coach.example.com/"),
      instagram: "fixture_studio",
    },
  );
  assert.equal(
    parseBookingSiteImportRequest({
      website: "instagram.com/fixture_studio",
      instagram: "@fixture_studio",
    }),
    null,
  );
});

test("website-only import accepts copied HTTP links and an empty Instagram field", () => {
  for (const website of [
    "coach.example.com/about?ref=public",
    "https://coach.example.com/about?ref=public",
    " HTTP://coach.example.com/about?ref=public#intro ",
  ]) {
    const expected = {
      website: new URL("https://coach.example.com/about?ref=public"),
    };
    assert.deepEqual(parseBookingSiteImportRequest({ website }), expected);
    for (const instagram of ["", " \n "])
      assert.deepEqual(parseBookingSiteImportRequest({ website, instagram }), expected);
    assert.deepEqual(
      parseBookingSiteImportRequest({ source: "website", url: website }),
      expected,
    );
  }
  assert.deepEqual(
    parseBookingSiteImportRequest({ website: "", instagram: "@fixture_studio" }),
    { instagram: "fixture_studio" },
  );
  for (const request of [
    { website: "", instagram: " " },
    { website: "coach.example.com", instagram: 42 },
    { website: "coach.example.com", instagram: "https://other.example.com/" },
    { website: "http://private.internal/", instagram: "@fixture_studio" },
    { website: "http://coach.example.com:8443/" },
    { website: "ftp://coach.example.com/" },
    { url: "http://instagram.com/fixture_studio" },
  ])
    assert.equal(parseBookingSiteImportRequest(request), null);
});

test("late website metadata leaves time to download both photos", async (t) => {
  const metadataDeadline = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms: number) =>
    ms === 6000 ? metadataDeadline.signal : timeout(ms),
  );
  const photos: string[] = [];
  const result = await importCoachBookingSiteDetails(
    { website: "http://coach.example.com", instagram: "" },
    new AbortController().signal,
    {
      readWebsite: async (url) => {
        queueMicrotask(() => metadataDeadline.abort());
        return { url, html: websiteWithPhotos };
      },
      readInstagram: async () => assert.fail("Instagram was blank"),
      readThumbnail: async (url, signal, _request, variant = "logo") => {
        assert.equal(metadataDeadline.signal.aborted, true);
        assert.equal(signal.aborted, false);
        photos.push(`${variant}:${url}`);
        return `fixture-${variant}`;
      },
    },
  );
  assert.deepEqual(photos, [
    "logo:https://coach.example.com/logo.webp",
    "cover:https://coach.example.com/cover.webp",
  ]);
  assert.equal(result.status, "ready");
  assert.equal(result.details.picturePreviewUrl, "fixture-logo");
  assert.equal(result.details.coverPreviewUrl, "fixture-cover");
});

test("closing the import cancels photo downloads and preserves the parsed details", async () => {
  const request = new AbortController();
  const signals: AbortSignal[] = [];
  const result = await importCoachBookingSiteDetails(
    { website: "coach.example.com" },
    request.signal,
    {
      readWebsite: async (url) => ({ url, html: websiteWithPhotos }),
      readInstagram: async () => assert.fail("Instagram was omitted"),
      readThumbnail: async (_url, signal) => {
        signals.push(signal);
        if (signals.length === 2) request.abort();
        await Promise.resolve();
        return signal.aborted ? null : "fixture-photo";
      },
    },
  );
  assert.equal(signals.length, 2);
  assert.ok(signals.every((signal) => signal.aborted));
  assert.equal(result.status, "ready");
  assert.equal(result.details.displayName, "Fixture Studio");
  assert.equal(result.details.picturePreviewUrl, undefined);
  assert.equal(result.details.coverPreviewUrl, undefined);
});

test("booking site reads published business details without running page scripts", () => {
  const details = readBookingSiteMetadata(
    `
    <meta property="og:title" content="Alternate title">
    <meta property="og:description" content="Coaching &amp; classes">
    <meta property="og:image" content="/coach.webp">
    <script type="application/ld+json">
      {"@graph": [{"@type":"WebPage","name":"Landing"},
        {"@type":"ExerciseGym","name":"Fixture Strength","address":{
          "streetAddress":"42 Main Street","postalCode":"10115","addressLocality":"Berlin"
        }}]}
    </script>
    <script>document.title = 'Script changed it'</script>
  `,
    new URL("https://coach.example.com/about"),
  );
  assert.deepEqual(details, {
    displayName: "Fixture Strength",
    bio: "Coaching & classes",
    address: "42 Main Street, 10115, Berlin",
    pictureUrl: null,
    coverCandidates: ["https://coach.example.com/coach.webp"],
  });
  assert.deepEqual(
    readBookingSiteMetadata(
      '<title>Fixture &amp; Friends</title><script type="application/ld+json">broken</script>',
      new URL("https://coach.example.com/"),
    ),
    {
      displayName: "Fixture & Friends",
      bio: null,
      address: null,
      pictureUrl: null,
    },
  );
});

test("website values take priority and Instagram fills missing or unusable fields", () => {
  const website = {
    displayName: "Website studio",
    bio: null,
    address: "42 Main Street, Berlin",
    pictureUrl: "https://coach.example.com/missing.webp",
    coverPreviewUrl: "website-cover",
  };
  const instagram = {
    displayName: "Instagram studio",
    bio: "Classes for beginners.",
    address: null,
    pictureUrl: "https://photos.example.com/logo.webp",
    picturePreviewUrl: "instagram-logo",
    coverPreviewUrl: "instagram-cover",
  };
  assert.deepEqual(mergeBookingSiteDetails(website, instagram), {
    displayName: "Website studio",
    bio: "Classes for beginners.",
    address: "42 Main Street, Berlin",
    pictureUrl: instagram.pictureUrl,
    picturePreviewUrl: "instagram-logo",
    coverPreviewUrl: "website-cover",
  });
  assert.equal(
    mergeBookingSiteDetails(null, instagram).coverPreviewUrl,
    "instagram-cover",
  );
  assert.equal(mergeBookingSiteDetails(website, null).bio, null);
});

test("booking site transport only accepts publicly routable HTTPS destinations", () => {
  for (const url of [
    "https://localhost/",
    "https://private.internal/",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://coach.example.com:8443/",
    "https://user@coach.example.com/",
    "http://coach.example.com/",
  ])
    assert.equal(publicImportUrl(url), null);
  for (const address of [
    "10.0.0.1",
    "127.0.0.1",
    "169.254.10.1",
    "192.168.10.1",
    "100.64.10.1",
    "198.51.100.1",
    "::ffff:192.168.10.1",
    "fd00::1",
    "2001:db8::1",
    "2002::1",
  ])
    assert.equal(isPublicImportAddress(address), false);
  for (const address of ["8.8.8.8", "2606:4700::1111"])
    assert.equal(isPublicImportAddress(address), true);
});

function pageResponse(
  statusCode: number,
  headers: IncomingMessage["headers"],
  body: string | Buffer = "",
) {
  return Object.assign(
    Readable.from([typeof body === "string" ? Buffer.from(body) : body]),
    {
      statusCode,
      headers,
    },
  ) as IncomingMessage;
}

test("import thumbnails are small rasters and fall back when a source image is unavailable", async () => {
  const pictureUrl = "https://photos.example.com/coach.png";
  const signal = AbortSignal.timeout(1000);
  const picture = await sharp({
    create: { width: 400, height: 200, channels: 3, background: "#7927b4" },
  })
    .png()
    .toBuffer();
  const preview = await readBookingSiteImportThumbnail(
    pictureUrl,
    signal,
    async (url, _signal, accept) => {
      assert.equal(url.href, pictureUrl);
      assert.match(accept, /image\/png/);
      return pageResponse(200, { "content-type": "image/png" }, picture);
    },
  );
  assert.ok(preview);
  assert.ok(preview.startsWith("data:image/webp;base64,"));
  const thumbnail = await sharp(
    Buffer.from(preview.split(",")[1]!, "base64"),
  ).metadata();
  assert.deepEqual(
    [thumbnail.format, thumbnail.width, thumbnail.height],
    ["webp", 192, 96],
  );
  const cover = await readBookingSiteImportThumbnail(
    pictureUrl,
    signal,
    async () => pageResponse(200, { "content-type": "image/png" }, picture),
    "cover",
  );
  assert.ok(cover);
  const coverImage = await sharp(
    Buffer.from(cover.split(",")[1]!, "base64"),
  ).metadata();
  assert.deepEqual(
    [coverImage.format, coverImage.width, coverImage.height],
    ["webp", 1600, 600],
  );

  assert.equal(
    await readBookingSiteImportThumbnail(pictureUrl, signal, async () =>
      pageResponse(200, { "content-type": "image/svg+xml" }, "<svg/>"),
    ),
    null,
  );
  assert.equal(
    await readBookingSiteImportThumbnail(pictureUrl, signal, async () =>
      pageResponse(200, {
        "content-type": "image/png",
        "content-length": "3145728",
      }),
    ),
    null,
  );

  const request = new AbortController();
  const slowPreview = readBookingSiteImportThumbnail(
    pictureUrl,
    request.signal,
    async (_url, thumbnailSignal) => {
      await delay(5000, undefined, { signal: thumbnailSignal });
      return pageResponse(200, { "content-type": "image/png" }, picture);
    },
  );
  request.abort();
  assert.equal(await slowPreview, null);
});

test("website import rechecks redirects and stops oversized or non-HTML responses", async () => {
  const url = new URL("https://coach.example.com/");
  const signal = AbortSignal.timeout(1000);
  let requests = 0;
  assert.equal(
    await readBookingSiteWebpage(url, signal, async () => {
      requests++;
      return pageResponse(302, { location: "https://private.internal/about" });
    }),
    null,
  );
  assert.equal(requests, 1);
  await assert.rejects(
    readBookingSiteWebpage(url, signal, async () =>
      pageResponse(
        200,
        { "content-type": "text/html" },
        "x".repeat(513 * 1024),
      ),
    ),
    /too large/,
  );
  assert.equal(
    await readBookingSiteWebpage(url, signal, async () =>
      pageResponse(200, { "content-type": "application/json" }, "{}"),
    ),
    null,
  );
  const result = await readBookingSiteWebpage(url, signal, async (current) =>
    current.pathname === "/"
      ? pageResponse(301, { location: "/about" })
      : pageResponse(
          200,
          { "content-type": "text/html" },
          "<title>Fixture</title>",
        ),
  );
  assert.equal(result?.url.href, "https://coach.example.com/about");
  assert.equal(result?.html, "<title>Fixture</title>");
});

test("Instagram imports a matching professional profile through Meta and handles missing configuration", async () => {
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(
    await readInstagramBookingDetails("fixture_studio", signal, {}),
    {
      status: "instagram-unavailable",
    },
  );
  const settings = {
    MOVX_INSTAGRAM_DISCOVERY_ACCOUNT_ID: "123456789012345",
    MOVX_INSTAGRAM_DISCOVERY_TOKEN: "fixture-token",
    MOVX_INSTAGRAM_GRAPH_VERSION: "v25.0",
  };
  const result = await readInstagramBookingDetails(
    "fixture_studio",
    signal,
    settings,
    async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://graph.facebook.com");
      assert.equal(url.pathname, "/v25.0/123456789012345");
      assert.match(
        url.searchParams.get("fields") ?? "",
        /business_discovery\.username\(fixture_studio\)/,
      );
      assert.equal(url.searchParams.has("access_token"), false);
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer fixture-token",
      );
      assert.equal(init?.redirect, "error");
      return Response.json({
        business_discovery: {
          username: "fixture_studio",
          name: "Fixture Studio",
          biography: "Personal strength coaching with a focus on habits.",
          profile_picture_url: "https://photos.example.com/profile.jpg",
          media: {
            data: [
              {
                media_type: "VIDEO",
                media_url: "https://photos.example.com/clip.mp4",
                thumbnail_url: "https://photos.example.com/thumbnail.jpg",
              },
            ],
          },
        },
      });
    },
  );
  assert.deepEqual(result, {
    status: "ready",
    details: {
      displayName: "Fixture Studio",
      bio: "Personal strength coaching with a focus on habits.",
      address: null,
      pictureUrl: "https://photos.example.com/profile.jpg",
      coverCandidates: ["https://photos.example.com/thumbnail.jpg"],
    },
  });
});
