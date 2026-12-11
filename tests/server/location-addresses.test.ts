import assert from "node:assert/strict";
import test from "node:test";
import { createLocationAddressLookup } from "@/server/location-addresses";
const pin = { latitude: 52.52, longitude: 13.41 };
const key = "test_geoapify_key_123456789";
const value = {
  results: [
    {
      lat: pin.latitude,
      lon: pin.longitude,
      result_type: "building",
      street: "Teststraße",
      housenumber: "12",
      city: "Berlin",
      country: "Germany",
    },
  ],
};
const signal = () => new AbortController().signal;
test("address reads reuse in-flight/current coordinates, expire, separate keys and stay bounded", async () => {
  let calls = 0,
    clock = 0,
    currentKey = key;
  const lookup = createLocationAddressLookup({
    key: () => currentKey,
    now: () => clock,
    transport: async (input, init) => {
      calls++;
      const url = new URL(String(input));
      assert.equal(url.origin, "https://api.geoapify.com");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.cache, "no-store");
      return Response.json(value);
    },
  });
  const [first, second] = await Promise.all([
    lookup(pin, signal()),
    lookup(pin, signal()),
  ]);
  assert.equal(first.status, "approximate");
  assert.deepEqual(first, second);
  assert.equal(calls, 1);
  await lookup(pin, signal());
  assert.equal(calls, 1);
  currentKey += "_other";
  await lookup(pin, signal());
  assert.equal(calls, 2);
  clock = 86400001;
  await lookup(pin, signal());
  assert.equal(calls, 3);
  for (let i = 0; i < 19; i++)
    await lookup({ ...pin, longitude: 13.42 + i / 10000 }, signal());
  assert.deepEqual(await lookup({ ...pin, longitude: 13.7 }, signal()), {
    status: "unavailable",
    reason: "quota",
  });
  assert.equal(calls, 22);
});
test("missing configuration and provider failures remain distinct from an empty address result", async () => {
  let calls = 0;
  const unavailable = createLocationAddressLookup({
    key: () => undefined,
    transport: async () => {
      calls++;
      return Response.json(value);
    },
  });
  assert.deepEqual(await unavailable(pin, signal()), {
    status: "unavailable",
    reason: "configuration",
  });
  assert.equal(calls, 0);
  for (const [response, expected] of [
    [new Response(null, { status: 403 }), "configuration"],
    [new Response(null, { status: 429 }), "quota"],
    [new Response(null, { status: 500 }), "provider"],
    [Response.json({ unexpected: [] }), "response"],
    [
      new Response("x".repeat(32769), {
        headers: { "content-type": "application/json" },
      }),
      "response",
    ],
  ] as const) {
    const read = createLocationAddressLookup({
      key: () => key,
      transport: async () => response,
    });
    assert.deepEqual(await read(pin, signal()), {
      status: "unavailable",
      reason: expected,
    });
  }
  const empty = createLocationAddressLookup({
    key: () => key,
    transport: async () => Response.json({ results: [] }),
  });
  assert.deepEqual(await empty(pin, signal()), { status: "not-found" });
  const failed = createLocationAddressLookup({
    key: () => key,
    transport: async () => {
      throw new Error("Private key should never be returned");
    },
  });
  assert.deepEqual(await failed(pin, signal()), {
    status: "unavailable",
    reason: "provider",
  });
});
test("Stop and timeout cancel network work; a cancelled lookup cannot poison later reads", async () => {
  let calls = 0;
  const read = createLocationAddressLookup({
    key: () => key,
    timeoutMs: 20,
    transport: async (_url, init) => {
      calls++;
      if (calls > 2) return Response.json(value);
      await new Promise((_, reject) =>
        init?.signal?.addEventListener(
          "abort",
          () => reject(new Error("Aborted")),
          { once: true },
        ),
      );
      return Response.json(value);
    },
  });
  const controller = new AbortController();
  const pending = read(pin, controller.signal);
  controller.abort();
  assert.deepEqual(await pending, {
    status: "unavailable",
    reason: "cancelled",
  });
  // Keep a referenced timer while exercising AbortSignal.timeout's unref timer.
  const keeper = setTimeout(() => {}, 200);
  try {
    assert.deepEqual(await read(pin, signal()), {
      status: "unavailable",
      reason: "provider",
    });
  } finally {
    clearTimeout(keeper);
  }
  // An explicit cancellation evicts the brief unavailable entry for immediate retry.
  assert.equal(
    (await read({ ...pin, longitude: 13.42 }, signal())).status,
    "not-found",
  );
  assert.equal(calls, 3);
});
