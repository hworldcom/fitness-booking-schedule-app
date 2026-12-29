import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import postgres from "postgres";
import type { CoachProfileInput } from "@/domain/coaches";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import { submitOwnedCoachApplicationRecord } from "@/server/db/coaches/application-repository";
import {
  CoachProfileConflictError,
  CoachTrainingLocationConflictError,
  createOwnedCoachTrainingLocationRecord,
  currentOwnedCoachProfileRecord,
  deactivateOwnedCoachTrainingLocationRecord,
  publicCoachDirectoryRecords,
  publicCoachProfileRecord,
  setOwnedCoachPrimaryLocationRecord,
  updateOwnedCoachTrainingLocationRecord,
  upsertOwnedCoachProfileRecord,
} from "@/server/db/coaches/repository";
import { enrollApplicationProfile } from "@/server/db/identity/repository";
import { saveFixtureContact } from "./coach-contact-fixture";

const adminConnectionString = process.env.DATABASE_TEST_URL;
if (
  !adminConnectionString ||
  !/^postgresql:\/\/[^/]+@127\.0\.0\.1:55322\/mov427_[a-f0-9]{32}$/.test(
    adminConnectionString,
  )
) {
  throw new Error("Run the isolated current database suite.");
}

const runtimeUrl = new URL(adminConnectionString);
runtimeUrl.username = "repx_runtime_login";
runtimeUrl.password = "postgres";
process.env.DATABASE_URL = runtimeUrl.toString();

const firstAuthUserId = "95000000-0000-4000-8000-000000000001";
const secondAuthUserId = "95000000-0000-4000-8000-000000000002";
const fixtureGymId = "40000000-0000-4000-8000-000000000001";

const admin = postgres(adminConnectionString, {
  max: 1,
  prepare: false,
  ssl: false,
});
const runtime = postgres(runtimeUrl.toString(), {
  max: 1,
  prepare: false,
  ssl: false,
});

let firstActor: AuthorizedActor;
let secondActor: AuthorizedActor;

function actorFromRecord(
  authUserId: string,
  record: NonNullable<Awaited<ReturnType<typeof enrollApplicationProfile>>>,
): AuthorizedActor {
  assert.equal(record.role, "member");
  return Object.freeze({
    authUserId,
    profileId: record.profileId,
    runId: record.runId,
    runRole: "member",
  });
}

async function removeFixtures() {
  await admin`
    delete from app.coach_profile_disciplines
    where profile_id in (
      select id from app.profiles
      where auth_user_id in (
        ${firstAuthUserId}::uuid,
        ${secondAuthUserId}::uuid
      )
    )
  `;
  await admin`
    delete from app.coach_profiles
    where profile_id in (
      select id from app.profiles
      where auth_user_id in (
        ${firstAuthUserId}::uuid,
        ${secondAuthUserId}::uuid
      )
    )
  `;
  await admin`
    delete from app.coach_application_review_events
    where profile_id in (
      select id from app.profiles
      where auth_user_id in (
        ${firstAuthUserId}::uuid,
        ${secondAuthUserId}::uuid
      )
    )
  `;
  await admin`
    delete from app.coach_applications
    where profile_id in (
      select id from app.profiles
      where auth_user_id in (
        ${firstAuthUserId}::uuid,
        ${secondAuthUserId}::uuid
      )
    )
  `;
  await admin`
    delete from app.demo_run_participants
    where profile_id in (
      select id from app.profiles
      where auth_user_id in (
        ${firstAuthUserId}::uuid,
        ${secondAuthUserId}::uuid
      )
    )
  `;
  await admin`
    delete from app.profiles
    where auth_user_id in (
      ${firstAuthUserId}::uuid,
      ${secondAuthUserId}::uuid
    )
  `;
  await admin`
    delete from auth.users
    where id in (
      ${firstAuthUserId}::uuid,
      ${secondAuthUserId}::uuid
    )
  `;
}

before(async () => {
  await removeFixtures();
  await admin`
    insert into auth.users (id, is_sso_user, is_anonymous)
    values
      (${firstAuthUserId}::uuid, false, false),
      (${secondAuthUserId}::uuid, false, false)
  `;
  const first = await enrollApplicationProfile(firstAuthUserId, "Coach Owner");
  const second = await enrollApplicationProfile(
    secondAuthUserId,
    "Other Owner",
  );
  assert.ok(first);
  assert.ok(second);
  firstActor = actorFromRecord(firstAuthUserId, first);
  secondActor = actorFromRecord(secondAuthUserId, second);
  for (const actor of [firstActor, secondActor]) {
    await withActorDatabaseContext(actor, submitOwnedCoachApplicationRecord);
    await saveFixtureContact(actor);
  }
  await withActorDatabaseContext(firstActor, (transaction) =>
    upsertOwnedCoachProfileRecord(transaction, {
      ...gymProfile,
      visibility: "hidden",
    }),
  );
  await admin`
    select app.review_coach_application(
      ${firstActor.profileId}::uuid,
      'pending',
      'approved',
      'Database test reviewed this complete coach profile.',
      'database-test',
      'movx-identity-application-v1'
    )
  `;
});

after(async () => {
  await removeFixtures();
  await runtime.end();
  await admin.end();
});

const gymProfile: CoachProfileInput = Object.freeze({
  displayName: "Coach Owner",
  bio: "Private boxing and Muay Thai coaching with careful fundamentals, adaptable drills and useful feedback.",
  disciplines: Object.freeze(["Boxing", "Muay Thai"] as const),
  timezone: "Europe/Berlin",
  visibility: "visible",
  selectedGymId: fixtureGymId,
  independentLocation: null,
});

const independentProfile: CoachProfileInput = Object.freeze({
  displayName: "Other Owner",
  bio: "Private wrestling coaching with structured positional practice and a calm pace for developing athletes.",
  disciplines: Object.freeze(["Wrestling"] as const),
  timezone: "Europe/Berlin",
  visibility: "hidden",
  selectedGymId: null,
  independentLocation: Object.freeze({
    label: "Tempelhofer Feld — north entrance",
    latitude: 52.473086,
    longitude: 13.403665,
    source: "manual",
    provider: null,
  }),
});

test("runtime writes only through the verified owner function", async () => {
  await assert.rejects(
    runtime`update app.coach_profiles set visibility = 'hidden'`,
    /permission denied for table coach_profiles/,
  );

  const slug = await withActorDatabaseContext(firstActor, (transaction) =>
    upsertOwnedCoachProfileRecord(transaction, gymProfile),
  );
  assert.match(slug, /^coach-owner-/);

  const ownerRecord = await withActorDatabaseContext(
    firstActor,
    (transaction) => currentOwnedCoachProfileRecord(transaction, firstActor),
  );
  assert.equal(ownerRecord?.selectedGymId, fixtureGymId);
  assert.equal(ownerRecord?.gymName, "Northside Combat");
  assert.equal(
    ownerRecord?.location.label,
    "Near Amerika-Gedenkbibliothek — Blücherplatz 1, 10961 Berlin",
  );
  assert.deepEqual(ownerRecord?.disciplines, ["Boxing", "Muay Thai"]);

  const otherOwnerRecord = await withActorDatabaseContext(
    secondActor,
    (transaction) => currentOwnedCoachProfileRecord(transaction, secondActor),
  );
  assert.equal(otherOwnerRecord, null);
});

test("public discovery filters visible database records without fixture fallback", async () => {
  await withActorDatabaseContext(secondActor, (transaction) =>
    upsertOwnedCoachProfileRecord(transaction, independentProfile),
  );

  const ownerSearch = await publicCoachDirectoryRecords({
    query: "Coach Owner",
    discipline: "Boxing",
    location: "Northside",
    serviceMode: "private-training",
  });
  assert.equal(ownerSearch.length, 1);
  assert.equal(ownerSearch[0]?.coach.displayName, "Coach Owner");
  assert.equal(
    ownerSearch[0]?.primaryLocation.id,
    ownerSearch[0]?.coach.primaryLocationId,
  );
  assert.deepEqual(ownerSearch[0]?.todaySlots, []);

  const hiddenSearch = await publicCoachDirectoryRecords({
    query: "Other Owner",
    discipline: null,
    location: "",
    serviceMode: null,
  });
  assert.deepEqual(hiddenSearch, []);
  assert.equal(
    await publicCoachProfileRecord("other-owner-950000000000"),
    null,
  );
});

test("inactive or unknown gyms fail closed without partial profile changes", async () => {
  await admin`
    update app.gyms set status = 'inactive' where id = ${fixtureGymId}::uuid
  `;
  try {
    await assert.rejects(
      withActorDatabaseContext(firstActor, (transaction) =>
        upsertOwnedCoachProfileRecord(transaction, gymProfile),
      ),
      CoachProfileConflictError,
    );
  } finally {
    await admin`
      update app.gyms set status = 'active' where id = ${fixtureGymId}::uuid
    `;
  }

  const unchanged = await withActorDatabaseContext(firstActor, (transaction) =>
    currentOwnedCoachProfileRecord(transaction, firstActor),
  );
  assert.equal(unchanged?.visibility, "visible");
  assert.equal(unchanged?.selectedGymId, fixtureGymId);
});

test("owners manage multiple locations with atomic primary and soft-deactivation semantics", async () => {
  const createdId = await withActorDatabaseContext(firstActor, (transaction) =>
    createOwnedCoachTrainingLocationRecord(transaction, {
      kind: "independent",
      publicName: "Outdoor boxing spot",
      label: "Tempelhofer Feld — north entrance",
      latitude: 52.473086,
      longitude: 13.403665,
      source: "manual",
      provider: null,
    }),
  );

  const afterCreate = await withActorDatabaseContext(
    firstActor,
    (transaction) => currentOwnedCoachProfileRecord(transaction, firstActor),
  );
  assert.ok(afterCreate);
  assert.equal(afterCreate.locations.length, 2);
  const originalPrimary = afterCreate.locations.find(
    (location) => location.id === afterCreate.primaryLocationId,
  );
  const created = afterCreate.locations.find(
    (location) => location.id === createdId,
  );
  assert.ok(originalPrimary);
  assert.ok(created);
  assert.equal(created.isPrimary, false);

  await assert.rejects(
    withActorDatabaseContext(secondActor, (transaction) =>
      updateOwnedCoachTrainingLocationRecord(
        transaction,
        created.id,
        created.updatedAt,
        {
          kind: "independent",
          publicName: "Cross-owner edit",
          label: "This must never be saved",
          latitude: 52.5,
          longitude: 13.4,
          source: "manual",
          provider: null,
        },
      ),
    ),
    CoachTrainingLocationConflictError,
  );

  await assert.rejects(
    withActorDatabaseContext(firstActor, (transaction) =>
      updateOwnedCoachTrainingLocationRecord(
        transaction,
        created.id,
        "2020-01-01T00:00:00.000Z",
        {
          kind: "independent",
          publicName: "Stale edit",
          label: "This must never be saved",
          latitude: 52.5,
          longitude: 13.4,
          source: "manual",
          provider: null,
        },
      ),
    ),
    CoachTrainingLocationConflictError,
  );

  await assert.rejects(
    withActorDatabaseContext(firstActor, (transaction) =>
      updateOwnedCoachTrainingLocationRecord(
        transaction,
        created.id,
        "not-a-timestamp",
        {
          kind: "independent",
          publicName: "Invalid-token edit",
          label: "This must never be saved",
          latitude: 52.5,
          longitude: 13.4,
          source: "manual",
          provider: null,
        },
      ),
    ),
    CoachTrainingLocationConflictError,
  );

  await withActorDatabaseContext(firstActor, (transaction) =>
    setOwnedCoachPrimaryLocationRecord(
      transaction,
      created.id,
      created.updatedAt,
      originalPrimary.id,
      originalPrimary.updatedAt,
    ),
  );

  const afterPrimaryChange = await withActorDatabaseContext(
    firstActor,
    (transaction) => currentOwnedCoachProfileRecord(transaction, firstActor),
  );
  assert.ok(afterPrimaryChange);
  assert.equal(afterPrimaryChange.primaryLocationId, created.id);
  assert.equal(afterPrimaryChange.selectedGymId, null);
  assert.equal(afterPrimaryChange.location.label, created.location.label);

  await withActorDatabaseContext(firstActor, (transaction) =>
    upsertOwnedCoachProfileRecord(transaction, {
      ...gymProfile,
      timezone: "Europe/Paris",
      selectedGymId: null,
      independentLocation: {
        label: created.location.label,
        latitude: created.location.latitude,
        longitude: created.location.longitude,
        source: "manual",
        provider: null,
      },
    }),
  );

  const afterLegacyProfileSave = await withActorDatabaseContext(
    firstActor,
    (transaction) => currentOwnedCoachProfileRecord(transaction, firstActor),
  );
  assert.ok(afterLegacyProfileSave);
  assert.equal(
    afterLegacyProfileSave.locations.find(
      (location) => location.id === created.id,
    )?.publicName,
    "Outdoor boxing spot",
  );
  assert.ok(
    afterLegacyProfileSave.locations.every(
      (location) => location.timezone === "Europe/Paris",
    ),
  );

  const currentPrimary = afterLegacyProfileSave.locations.find(
    (location) => location.id === created.id,
  );
  const formerPrimary = afterLegacyProfileSave.locations.find(
    (location) => location.id === originalPrimary.id,
  );
  assert.ok(currentPrimary);
  assert.ok(formerPrimary);

  await assert.rejects(
    withActorDatabaseContext(firstActor, (transaction) =>
      deactivateOwnedCoachTrainingLocationRecord(
        transaction,
        currentPrimary.id,
        currentPrimary.updatedAt,
        null,
      ),
    ),
    CoachTrainingLocationConflictError,
  );

  await withActorDatabaseContext(firstActor, (transaction) =>
    deactivateOwnedCoachTrainingLocationRecord(
      transaction,
      currentPrimary.id,
      currentPrimary.updatedAt,
      {
        id: formerPrimary.id,
        expectedUpdatedAt: formerPrimary.updatedAt,
      },
    ),
  );

  const ownerProjection = await withActorDatabaseContext(
    firstActor,
    (transaction) => currentOwnedCoachProfileRecord(transaction, firstActor),
  );
  assert.equal(ownerProjection?.locations.length, 2);
  assert.equal(
    ownerProjection?.locations.find(
      (location) => location.id === currentPrimary.id,
    )?.status,
    "inactive",
  );

  const publicProjection = await publicCoachProfileRecord(afterCreate.slug);
  assert.equal(publicProjection?.locations.length, 1);
  assert.equal(publicProjection?.primaryLocationId, formerPrimary.id);
});
