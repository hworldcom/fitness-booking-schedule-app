import assert from "node:assert/strict";
import test from "node:test";
import {
  gymProfilePath,
  parseOwnedGymApplication,
  parsePublicGymCommunity,
  validateGymApplication,
} from "@/domain/gym-community";

const gym = {
  id: "e45f0141-16c0-4b79-aac0-f4ae94744034",
  name: "City Studio",
  description:
    "A Berlin gym offering beginner-friendly boxing and strength classes.",
  disciplines: ["Boxing", "Fitness"],
  locationLabel: "Alexanderplatz, Berlin",
  latitude: 52.52,
  longitude: 13.41,
};

function applicationForm() {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    expectedRevision: "0",
    name: gym.name,
    description: gym.description,
    phoneNumber: "+49 151 23456789",
    locationLabel: gym.locationLabel,
    latitude: "52.52",
    longitude: "13.41",
    locationSource: "manual",
    locationProvider: "",
    locationConfirmation: "confirmed",
  }))
    form.set(key, value);
  form.append("discipline", "Fitness");
  form.append("discipline", "Boxing");
  return form;
}

test("gym applications require a valid phone, confirmed public location and bounded categories", () => {
  const form = applicationForm();
  const result = validateGymApplication(form);
  assert.equal(result.input?.phoneNumber, "+4915123456789");
  assert.deepEqual(result.input?.disciplines, ["Boxing", "Fitness"]);
  form.set("locationConfirmation", "");
  assert.match(
    validateGymApplication(form).errors?.join(" ") ?? "",
    /Confirm the public location/,
  );
  form.set("locationConfirmation", "confirmed");
  form.append("discipline", "Boxing");
  assert.match(
    validateGymApplication(form).errors?.join(" ") ?? "",
    /valid training categories/,
  );
  form.append("expectedRevision", "1");
  assert.equal(validateGymApplication(form).input, undefined);
});

test("public gym projections drop private fields and owned states require approval to publish", () => {
  const owner = {
    ...gym,
    status: "pending",
    revision: 1,
    published: false,
    phoneNumber: "+4915123456789",
    decisionReason: null,
  };
  assert.deepEqual(parsePublicGymCommunity(owner), gym);
  assert.equal(
    gymProfilePath(parsePublicGymCommunity(owner)),
    `/gyms/${gym.id}`,
  );
  assert.equal(
    gymProfilePath(
      parsePublicGymCommunity({ ...owner, publicSlug: "city-studio-2" }),
    ),
    "/gyms/city-studio-2",
  );
  assert.equal(
    gymProfilePath(
      parsePublicGymCommunity({ ...owner, publicSlug: "../../account" }),
    ),
    `/gyms/${gym.id}`,
  );
  assert.equal(parseOwnedGymApplication(owner)?.phoneNumber, owner.phoneNumber);
  assert.throws(() => parseOwnedGymApplication({ ...owner, published: true }));
  assert.throws(() => parsePublicGymCommunity({ ...gym, latitude: NaN }));
});
