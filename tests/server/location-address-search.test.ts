import assert from "node:assert/strict";
import test from "node:test";
import { createLocationAddressSearch } from "@/server/location-address-search";
const key = "fixture_server_geoapify_key_12345";
const feature = (extra: Record<string, unknown> = {}) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [13.41, 52.52] },
  properties: {
    place_id: "fixture",
    formatted: "Spandauer Straße 4, 10178 Berlin, Germany",
    street: "Spandauer Straße",
    housenumber: "4",
    city: "Berlin",
    country_code: "de",
    result_type: "building",
    ...extra,
  },
});
test("server address search retains Berlin scope and rejects broad/no-address/foreign results", async () => {
  let calls = 0;
  const search = createLocationAddressSearch({
    key: () => key,
    transport: async (input, init) => {
      calls++;
      const u = new URL(String(input));
      assert.equal(u.origin, "https://api.geoapify.com");
      assert.equal(u.pathname, "/v1/geocode/search");
      assert.equal(u.searchParams.get("text"), "Spandauer Straße 4");
      assert.match(u.searchParams.get("filter")!, /countrycode:de/);
      assert.equal(init?.redirect, "error");
      return Response.json({
        type: "FeatureCollection",
        features: [
          feature(),
          feature({ result_type: "city" }),
          feature({ street: undefined }),
          feature({ city: "Potsdam" }),
          feature({ country_code: "us" }),
        ],
      });
    },
  });
  const result = await search(
    "Spandauer Straße 4",
    new AbortController().signal,
  );
  assert.equal(result.status, "ready");
  if (result.status === "ready") {
    assert.equal(result.candidates.length, 1);
    assert.equal(result.candidates[0].provider, "geoapify");
  }
  assert.equal(calls, 1);
});
test("missing key, no result, quota, malformed data and cancellation never become location writes", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(
    await createLocationAddressSearch({ key: () => undefined })(
      "Street 4",
      signal,
    ),
    { status: "unavailable", reason: "configuration" },
  );
  const empty = createLocationAddressSearch({
    key: () => key,
    transport: async () => Response.json({ features: [] }),
  });
  assert.deepEqual(await empty("Street 4", signal), {
    status: "ready",
    candidates: [],
  });
  const quota = createLocationAddressSearch({
    key: () => key,
    transport: async () => new Response(null, { status: 429 }),
  });
  assert.deepEqual(await quota("Street 4", signal), {
    status: "unavailable",
    reason: "quota",
  });
  const malformed = createLocationAddressSearch({
    key: () => key,
    transport: async () => Response.json({ results: [] }),
  });
  assert.deepEqual(await malformed("Street 4", signal), {
    status: "unavailable",
    reason: "response",
  });
  let sent = false;
  const abort = new AbortController();
  abort.abort();
  const cancelled = createLocationAddressSearch({
    key: () => key,
    transport: async () => {
      sent = true;
      return Response.json({ features: [] });
    },
  });
  assert.deepEqual(await cancelled("Street 4", abort.signal), {
    status: "unavailable",
    reason: "cancelled",
  });
  assert.equal(sent, false);
  let gotAbort = false;
  const pendingAbort = new AbortController();
  const inFlight = createLocationAddressSearch({
    key: () => key,
    transport: async (_u, init) => {
      await new Promise((_, reject) =>
        init?.signal?.addEventListener(
          "abort",
          () => {
            gotAbort = true;
            reject(Error("Stopped"));
          },
          { once: true },
        ),
      );
      return Response.json({ features: [] });
    },
  });
  const pending = inFlight("Street 4", pendingAbort.signal);
  pendingAbort.abort();
  assert.deepEqual(await pending, {
    status: "unavailable",
    reason: "cancelled",
  });
  assert.equal(gotAbort, true);
});
