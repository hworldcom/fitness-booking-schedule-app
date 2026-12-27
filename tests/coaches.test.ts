import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_BOOKING_SITE_NEW_LOCATIONS,
  parseBookingSiteLocationSelection,
} from "@/domain/booking-site-locations";
import {
  defaultCoachSlotLocalStart,
  isCoachPublicSlug,
  localDateTimeValue,
  normalizeCoachDirectoryFilters,
  validateCoachAvailabilityInput,
  validateCoachAvailabilityRuleInput,
  validateCoachAvailabilityRuleSetInput,
  validateCoachProfileInput,
  validateCoachTrainingLocationInput,
} from "@/domain/coaches";

test("booking site gym choices require a valid primary and valid locations throughout", () => {
  const savedId = "40000000-0000-4000-8000-000000000001";
  const gym = { kind: "gym", selectedGymId: savedId };
  const manual = {
    kind: "independent",
    publicName: "Training Hall",
    label: "Training Hall — Fixture Street 17",
    latitude: 52.51,
    longitude: 13.41,
    source: "manual",
    provider: null,
  };
  const parse = (primary: unknown, newLocations: unknown[]) =>
    parseBookingSiteLocationSelection(JSON.stringify({ primary, newLocations }));

  assert.deepEqual(parse(1, [gym, manual]), {
    primary: 1,
    newLocations: [gym, manual],
  });
  assert.deepEqual(parse(savedId, [gym]), {
    primary: savedId,
    newLocations: [gym],
  });
  assert.equal(parse(1, [gym]), null);
  assert.equal(parse(0, [gym, { ...manual, latitude: null }]), null);
  assert.equal(parse(savedId, [{ ...manual, provider: "geoapify" }]), null);
  assert.equal(parse(0, Array(MAX_BOOKING_SITE_NEW_LOCATIONS + 1).fill(gym)), null);
});

test("coach directory filters accept only bounded supported values", () => {
  assert.deepEqual(
    normalizeCoachDirectoryFilters({
      q: "  calm   fundamentals ",
      discipline: "Muay Thai",
      location: "  Kreuzberg ",
      service: "private-training",
    }),
    {
      query: "calm fundamentals",
      discipline: "Muay Thai",
      location: "Kreuzberg",
      serviceMode: "private-training",
    },
  );
  assert.deepEqual(
    normalizeCoachDirectoryFilters({
      discipline: "Yoga",
      service: "group-class",
    }),
    {
      query: "",
      discipline: null,
      location: "",
      serviceMode: null,
    },
  );
});

test("coach profile validation separates gym and independent locations", () => {
  const gym = validateCoachProfileInput({
    displayName: "  Coach   Riley ",
    bio: " Private coaching with clear fundamentals, patient feedback and an adaptable pace. ",
    disciplines: ["Boxing", "Muay Thai"],
    timezone: "Europe/Berlin",
    visibility: "visible",
    selectedGymId: "40000000-0000-4000-8000-000000000001",
  });
  assert.equal(gym.valid, true);
  if (gym.valid) {
    assert.equal(gym.value.displayName, "Coach Riley");
    assert.equal(gym.value.independentLocation, null);
  }

  const independent = validateCoachProfileInput({
    displayName: "Coach Morgan",
    bio: "Private wrestling sessions centered on position, balance and repeatable technical progress.",
    disciplines: ["Wrestling"],
    timezone: "Europe/Berlin",
    visibility: "hidden",
    selectedGymId: "",
    locationLabel: "Tempelhofer Feld — main entrance",
    latitude: "52.473086",
    longitude: "13.403665",
    locationSource: "manual",
    locationProvider: "",
    locationConfirmation: "confirmed",
  });
  assert.equal(independent.valid, true);
  if (independent.valid) {
    assert.equal(independent.value.independentLocation?.latitude, 52.473086);
    assert.equal(independent.value.visibility, "hidden");
  }
});

test("profile access distinguishes private, public link and marketplace without changing legacy saves", () => {
  const profile = {
    displayName: "Access Coach",
    bio: "Private coaching with patient feedback and a clear adaptable training plan.",
    disciplines: ["Boxing"],
    timezone: "Europe/Berlin",
    selectedGymId: "40000000-0000-4000-8000-000000000001",
  };
  for (const [value, visibility, listing] of [
    ["hidden", "hidden", undefined],
    ["visible", "visible", undefined],
    ["unlisted", "visible", false],
    ["marketplace", "visible", true],
  ] as const) {
    const result = validateCoachProfileInput({ ...profile, visibility: value });
    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.value.visibility, visibility);
      assert.equal(result.value.marketplaceListed, listing);
    }
  }
  assert.equal(
    validateCoachProfileInput({ ...profile, visibility: "anyone" }).valid,
    false,
  );
});

test("Wellness is a selectable profile category and a bounded directory filter", () => {
  const result = validateCoachProfileInput({
    displayName: "Wellness Coach",
    bio: "Private wellness and recovery sessions with an adaptable pace.",
    disciplines: ["Wellness", "Fitness"],
    timezone: "Europe/Berlin",
    visibility: "hidden",
    selectedGymId: "40000000-0000-4000-8000-000000000001",
  });
  assert.ok(result.valid);
  assert.deepEqual(result.value.disciplines, ["Wellness", "Fitness"]);
  assert.equal(
    normalizeCoachDirectoryFilters({ discipline: "Wellness" }).discipline,
    "Wellness",
  );
  for (const discipline of ["Massage", "Sauna", "Recovery"])
    assert.equal(
      normalizeCoachDirectoryFilters({ discipline }).discipline,
      null,
    );
});

test("permanent coach locations accept current and legacy confirmed providers", () => {
  const input = {
    displayName: "Coach Morgan",
    bio: "Private wrestling sessions centered on position, balance and repeatable technical progress.",
    disciplines: ["Wrestling"],
    timezone: "Europe/Berlin",
    visibility: "visible",
    selectedGymId: "",
    locationLabel: "Tempelhofer Damm 104, 12099 Berlin, Germany",
    latitude: "52.473086",
    longitude: "13.403665",
    locationSource: "permanent-geocoding",
    locationProvider: "geoapify",
    locationConfirmation: "confirmed",
  };
  assert.equal(validateCoachProfileInput(input).valid, true);
  assert.equal(
    validateCoachProfileInput({ ...input, locationProvider: "mapbox" }).valid,
    true,
  );
  assert.equal(
    validateCoachProfileInput({ ...input, locationProvider: "search-box" })
      .valid,
    false,
  );
  assert.equal(
    validateCoachProfileInput({ ...input, locationConfirmation: "" }).valid,
    false,
  );
});

test("coach profile validation rejects fabricated or malformed discovery data", () => {
  const result = validateCoachProfileInput({
    displayName: "X",
    bio: "Too short",
    disciplines: ["Boxing", "Yoga", "Boxing"],
    timezone: "Berlin",
    visibility: "published",
    selectedGymId: "",
    locationLabel: "",
    latitude: "91",
    longitude: "not-a-number",
    locationSource: "temporary-search-result",
  });
  assert.equal(result.valid, false);
  if (!result.valid) {
    assert.ok(result.errors.length >= 7);
    assert.match(result.errors.join(" "), /supported disciplines/);
    assert.match(result.errors.join(" "), /Latitude/);
  }
});

test("training locations validate reviewed gyms and confirmed provider-neutral snapshots", () => {
  assert.deepEqual(
    validateCoachTrainingLocationInput({
      kind: "gym",
      selectedGymId: "40000000-0000-4000-8000-000000000001",
    }),
    {
      valid: true,
      value: {
        kind: "gym",
        selectedGymId: "40000000-0000-4000-8000-000000000001",
      },
    },
  );

  const independent = validateCoachTrainingLocationInput({
    kind: "independent",
    publicName: "  Outdoor   boxing spot ",
    locationLabel: "Tempelhofer Feld — north entrance",
    latitude: "52.473086",
    longitude: "13.403665",
    locationSource: "permanent-geocoding",
    locationProvider: "geoapify",
    locationConfirmation: "confirmed",
  });
  assert.equal(independent.valid, true);
  if (independent.valid && independent.value.kind === "independent") {
    assert.equal(independent.value.publicName, "Outdoor boxing spot");
    assert.equal(independent.value.latitude, 52.473086);
  }

  assert.equal(
    validateCoachTrainingLocationInput({
      kind: "independent",
      publicName: "Unconfirmed place",
      locationLabel: "Somewhere",
      latitude: 52.5,
      longitude: 13.4,
      locationSource: "manual",
      locationProvider: "geoapify",
    }).valid,
    false,
  );
});

test("public coach slugs are constrained", () => {
  assert.equal(isCoachPublicSlug("nora-klein"), true);
  assert.equal(isCoachPublicSlug("Nora Klein"), false);
  assert.equal(isCoachPublicSlug("../coach"), false);
});

test("coach availability accepts only explicit 15-minute bounded slots", () => {
  assert.deepEqual(
    validateCoachAvailabilityInput({
      localStart: "2026-10-05T14:15",
      durationMinutes: "60",
      refreshLocation: true,
    }),
    {
      valid: true,
      value: {
        localStart: "2026-10-05T14:15",
        durationMinutes: 60,
        refreshLocation: true,
      },
    },
  );

  for (const input of [
    { localStart: "2026-10-05T14:07", durationMinutes: 60 },
    { localStart: "2026-02-30T14:15", durationMinutes: 60 },
    { localStart: "2026-10-05T14:15", durationMinutes: 15 },
    { localStart: "2026-10-05T14:15", durationMinutes: 181 },
  ]) {
    assert.equal(validateCoachAvailabilityInput(input).valid, false);
  }
});

test("weekly coach availability accepts exact non-cross-midnight hours", () => {
  const locationId = "60000000-0000-4000-8000-000000000001";
  const locationUpdatedAt = "2026-10-10T10:00:00.123456+00:00";
  assert.deepEqual(
    validateCoachAvailabilityRuleInput({
      locationId,
      locationUpdatedAt,
      isoWeekday: "1",
      localStartTime: "18:00",
    }),
    {
      valid: true,
      value: {
        locationId,
        locationUpdatedAt,
        isoWeekday: 1,
        localStartTime: "18:00",
      },
    },
  );

  for (const input of [
    { isoWeekday: 0, localStartTime: "18:00" },
    { isoWeekday: 8, localStartTime: "18:00" },
    { isoWeekday: 1.5, localStartTime: "18:00" },
    { isoWeekday: 1, localStartTime: "18:30" },
    { isoWeekday: 1, localStartTime: "23:00" },
    { isoWeekday: 1, localStartTime: "24:00" },
  ]) {
    assert.equal(
      validateCoachAvailabilityRuleInput({
        locationId,
        locationUpdatedAt,
        ...input,
      }).valid,
      false,
    );
  }
});

test("complete working-week payloads are bounded, unique and canonical", () => {
  const locationId = "60000000-0000-4000-8000-000000000001";
  const otherLocationId = "60000000-0000-4000-8000-000000000002";
  const locationUpdatedAt = "2026-10-10T10:00:00.123456+00:00";
  const rule = (
    isoWeekday: number,
    localStartTime: string,
    selectedLocationId = locationId,
  ) => ({
    locationId: selectedLocationId,
    locationUpdatedAt,
    isoWeekday,
    localStartTime,
  });
  assert.deepEqual(
    validateCoachAvailabilityRuleSetInput(
      JSON.stringify([rule(7, "22:00"), rule(1, "09:00"), rule(1, "08:00")]),
    ),
    {
      valid: true,
      value: {
        keys: [
          `${locationId}|1|08:00`,
          `${locationId}|1|09:00`,
          `${locationId}|7|22:00`,
        ],
        rules: [rule(1, "08:00"), rule(1, "09:00"), rule(7, "22:00")],
      },
    },
  );

  for (const payload of [
    "not-json",
    JSON.stringify({ rule: rule(1, "09:00") }),
    JSON.stringify([rule(1, "09:00"), rule(1, "09:00", otherLocationId)]),
    JSON.stringify([rule(0, "09:00")]),
    JSON.stringify([rule(1, "09:30")]),
    JSON.stringify([rule(1, "23:00")]),
    JSON.stringify(
      Array.from({ length: 162 }, (_, index) =>
        rule((index % 7) + 1, `${String(index % 23).padStart(2, "0")}:00`),
      ),
    ),
  ]) {
    assert.equal(validateCoachAvailabilityRuleSetInput(payload).valid, false);
  }
  assert.equal(
    validateCoachAvailabilityRuleSetInput(
      `${JSON.stringify([rule(1, "09:00")])}${" ".repeat(33 * 1024)}`,
    ).valid,
    false,
  );
});

test("coach slot values are rendered in the reviewed profile timezone", () => {
  assert.equal(
    localDateTimeValue("2026-10-03T12:00:00.000Z", "Europe/Berlin"),
    "2026-10-03T14:00",
  );
  assert.equal(
    localDateTimeValue("2026-12-03T12:00:00.000Z", "Europe/Berlin"),
    "2026-12-03T13:00",
  );
  assert.equal(
    defaultCoachSlotLocalStart(
      "Europe/Berlin",
      new Date("2026-10-03T12:01:00.000Z"),
    ),
    "2026-10-03T14:45",
  );
});
