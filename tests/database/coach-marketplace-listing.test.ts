import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import {
  currentOwnedCoachProfileRecord,
  publicCoachProfileRecord,
  publicCoachDirectoryRecords,
  upsertOwnedCoachProfileRecord,
} from "@/server/db/coaches/repository";
import { publicCoachHandleRecord } from "@/server/db/coaches/public-url-repository";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov322_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
test(
  "private, link-only and marketplace coaches preserve consent, normal booking and owner isolation",
  { skip: !allowed },
  async () => {
    const urls = JSON.parse(process.env.ASSISTANT_COMMAND_TEST_URLS!) as Record<
      string,
      string
    >;
    assert.equal(new URL(urls.app_runtime).pathname, new URL(url!).pathname);
    process.env.DATABASE_URL = urls.app_runtime;
    const admin = postgres(url!, { max: 1, onnotice() {} });
    const work = <T>(
      actor: AuthorizedActor,
      fn: Parameters<typeof withActorDatabaseContext<T>>[1],
    ) => withActorDatabaseContext(actor, fn);
    const input = {
      displayName: "Unlisted fixture coach",
      bio: "An isolated coach for public profile, listing and booking boundary verification.",
      disciplines: ["Boxing"] as const,
      timezone: "Europe/Berlin",
      visibility: "hidden" as const,
      selectedGymId: null,
      independentLocation: {
        label: "Disposable Berlin venue",
        latitude: 52.51,
        longitude: 13.4,
        source: "manual" as const,
        provider: null,
      },
    };
    async function enroll(coach: boolean, approved = true) {
      const auth = randomUUID(),
        username = "list_" + auth.replaceAll("-", "").slice(0, 12);
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth}::uuid,${username + "@example.test"},now(),false,false)`;
      const [row] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Listing fixture','Private identity canary',${username})`;
      const actor: AuthorizedActor = {
        authUserId: auth,
        profileId: row.identity_profile_id,
        runId: row.identity_run_id,
        runRole: "member",
      };
      if (coach) {
        await work(actor, (tx) =>
          tx.execute(sql`select app.submit_owned_coach_application()`),
        );
        await work(actor, (tx) =>
          tx.execute(
            sql`select app.save_owned_coach_application_contact(0,'{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`,
          ),
        );
        await work(actor, (tx) => upsertOwnedCoachProfileRecord(tx, input));
        if (approved)
          await admin`select app.review_coach_application(${actor.profileId}::uuid,'pending','approved','Isolated listing test approval.','database-test','movx-identity-application-v1')`;
      }
      return { actor, username };
    }
    try {
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"listing-" + randomUUID()},'Listing fixture','active','public',current_date,now(),now()+interval '30 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const { actor: owner, username } = await enroll(true),
        { actor: athlete } = await enroll(false),
        { actor: pending } = await enroll(true, false);
      const original = await work(owner, (tx) =>
        currentOwnedCoachProfileRecord(tx, owner),
      );
      assert.ok(original);
      assert.equal(original.visibility, "hidden");
      assert.equal(original.marketplaceListed, true);
      assert.equal(await publicCoachProfileRecord(original.slug), null);
      assert.equal(await publicCoachHandleRecord(username), null);
      const [handle] = await work(owner, (tx) =>
        tx.execute<{ value: { revision: number } }>(
          sql`select app.owned_coach_public_handle() value`,
        ),
      );
      await work(owner, (tx) =>
        tx.execute(
          sql`select app.confirm_owned_coach_public_handle(${username},${handle.value.revision})`,
        ),
      );
      assert.equal(
        await publicCoachHandleRecord(username),
        null,
        "Alias confirmation alone must keep private profiles private",
      );
      const filters = {
        query: input.displayName,
        discipline: null,
        location: "",
        serviceMode: null,
      };
      const listed = async (extra = {}) =>
        (await publicCoachDirectoryRecords({ ...filters, ...extra })).some(
          (row) => row.coach.profileId === owner.profileId,
        );
      const save = (
        visibility: "visible" | "hidden",
        marketplaceListed?: boolean,
      ) =>
        work(owner, (tx) =>
          upsertOwnedCoachProfileRecord(tx, {
            ...input,
            visibility,
            ...(marketplaceListed === undefined ? {} : { marketplaceListed }),
          }),
        );
      await save("visible", false);
      assert.equal(
        (await publicCoachProfileRecord(original.slug))?.marketplaceListed,
        false,
      );
      assert.equal(
        (await publicCoachHandleRecord(username))?.publicPath,
        "/@" + username,
      );
      for (const extra of [
        {},
        { disciplines: ["Boxing"], sessionFormat: "private" },
        { savedOnly: true },
        { query: "" },
      ])
        assert.equal(await listed(extra), false);
      // Older profile consumers preserve the listing choice when the new field is omitted.
      await save("visible");
      assert.equal(
        (await work(owner, (tx) => currentOwnedCoachProfileRecord(tx, owner)))
          ?.marketplaceListed,
        false,
      );
      const [venue] =
        await admin`select id,to_jsonb(updated_at)#>>'{}' stamp from app.coach_training_locations where profile_id=${owner.profileId}::uuid and is_primary`;
      const [clock] =
        await admin`select ((clock_timestamp() at time zone 'Europe/Berlin')::date+2)::text target_date`;
      await work(owner, (tx) =>
        tx.execute(
          sql`select app.save_owned_effective_coach_availability(${JSON.stringify({ kind: "weekly", operationId: randomUUID(), expectedRevision: 0, hours: Array.from({ length: 7 }, (_, i) => ({ isoWeekday: i + 1, localStartTime: "10:00", locationId: venue.id, locationUpdatedAt: venue.stamp })) })}::jsonb)`,
        ),
      );
      const typeId = randomUUID();
      await work(owner, (tx) =>
        tx.execute(
          sql`select app.mutate_owned_coach_session_type(${randomUUID()}::uuid,${JSON.stringify({ action: "save", id: typeId, expectedRevision: -1, format: "private", name: "Link lesson", description: "", color: "#2563eb", durationMinutes: 60, defaultLocationId: venue.id, bookable: true })}::jsonb)`,
        ),
      );
      const [times] = await work(athlete, (tx) =>
        tx.execute<{ value: { startsAt: string }[] }>(
          sql`select app.public_session_type_times(${original.slug},${typeId}::uuid,${venue.id}::uuid,${clock.target_date}::date) value`,
        ),
      );
      assert.ok(
        times.value.length > 0,
        "Unlisted coach has bookable actual hours",
      );
      const requestId = randomUUID(),
        payload = {
          typeId,
          typeRevision: 1,
          locationId: venue.id,
          startsAt: times.value[0].startsAt,
        };
      const request = () =>
        work(athlete, (tx) =>
          tx.execute<{ value: { requestId: string; requestStatus: string } }>(
            sql`select app.request_session_type(${requestId}::uuid,${JSON.stringify(payload)}::jsonb) value`,
          ),
        );
      const requested = await request();
      assert.equal(requested[0].value.requestStatus, "pending");
      assert.deepEqual(await request(), requested);
      const accepted = await work(owner, (tx) =>
        tx.execute<{ request_status: string }>(
          sql`select * from app.accept_coach_booking_request(${requested[0].value.requestId}::uuid)`,
        ),
      );
      assert.equal(accepted[0].request_status, "accepted");
      const bookingBefore =
        await admin`select to_jsonb(b) value from app.coach_private_bookings b where coach_profile_id=${owner.profileId}::uuid`;
      assert.equal(bookingBefore.length, 1);
      assert.equal(bookingBefore[0].value.status, "confirmed");
      await save("visible", true);
      assert.equal(await listed(), true);
      await save("visible", false);
      assert.equal(await listed(), false);
      assert.ok(await publicCoachHandleRecord(username));
      // Listing changes retain the accepted request and frozen confirmed booking.
      assert.equal(
        (
          await admin`select count(*)::int n from app.coach_booking_requests where coach_profile_id=${owner.profileId}::uuid`
        )[0].n,
        1,
      );
      assert.equal(
        (
          await admin`select count(*)::int n from app.coach_private_bookings where coach_profile_id=${owner.profileId}::uuid`
        )[0].n,
        1,
      );
      assert.deepEqual(
        await admin`select to_jsonb(b) value from app.coach_private_bookings b where coach_profile_id=${owner.profileId}::uuid`,
        bookingBefore,
      );
      assert.equal(
        (
          await admin`select status from app.coach_booking_requests where id=${requested[0].value.requestId}::uuid`
        )[0].status,
        "accepted",
      );
      const pendingBefore = await work(pending, (tx) =>
        currentOwnedCoachProfileRecord(tx, pending),
      );
      await assert.rejects(
        work(pending, (tx) =>
          upsertOwnedCoachProfileRecord(tx, {
            ...input,
            displayName: "This draft must roll back",
            marketplaceListed: false,
          }),
        ),
      );
      assert.deepEqual(
        await work(pending, (tx) =>
          currentOwnedCoachProfileRecord(tx, pending),
        ),
        pendingBefore,
        "Rejected listing change must roll back the accompanying profile edit",
      );
      await assert.rejects(
        work(pending, (tx) =>
          tx.execute(
            sql`select app.set_owned_coach_marketplace_listing(false)`,
          ),
        ),
      );
      await assert.rejects(
        work(athlete, (tx) =>
          tx.execute(sql`select app.set_owned_coach_marketplace_listing(true)`),
        ),
      );
      await assert.rejects(
        work(athlete, (tx) =>
          tx.execute(
            sql`update app.coach_profiles set marketplace_listed=true where profile_id=${owner.profileId}::uuid`,
          ),
        ),
      );
      await assert.rejects(
        work({ ...owner, runId: randomUUID() }, (tx) =>
          tx.execute(sql`select app.set_owned_coach_marketplace_listing(true)`),
        ),
      );
      await save("hidden");
      assert.deepEqual(
        await admin`select to_jsonb(b) value from app.coach_private_bookings b where coach_profile_id=${owner.profileId}::uuid`,
        bookingBefore,
      );
      assert.equal(await publicCoachHandleRecord(username), null);
      assert.equal(await publicCoachProfileRecord(original.slug), null);
      assert.equal(await listed(), false);
      const [privateTimes] = await work(athlete, (tx) =>
        tx.execute<{ value: unknown[] }>(
          sql`select app.public_session_type_times(${original.slug},${typeId}::uuid,${venue.id}::uuid,${clock.target_date}::date) value`,
        ),
      );
      assert.deepEqual(privateTimes.value, []);
      await assert.rejects(
        work(athlete, (tx) =>
          tx.execute(
            sql`select app.request_session_type(${randomUUID()}::uuid,${JSON.stringify({ ...payload, startsAt: times.value.at(-1)!.startsAt })}::jsonb)`,
          ),
        ),
      );
      await admin`select app.review_coach_application(${owner.profileId}::uuid,'approved','suspended','Isolated listing suspension.','database-test','movx-identity-application-v1')`;
      await assert.rejects(
        work(owner, (tx) =>
          tx.execute(sql`select app.set_owned_coach_marketplace_listing(true)`),
        ),
      );
    } finally {
      await admin.end();
    }
  },
);
