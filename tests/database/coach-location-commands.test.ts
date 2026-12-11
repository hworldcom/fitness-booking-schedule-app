import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov318_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
type Actor = { auth: string; profile: string; run: string; role: string };
type Payload = Record<string, unknown>;
type Receipt = {
  state: string;
  operationId: string;
  action: string;
  location: { id: string; updatedAt: string; status: string; primary: boolean };
  primary: { id: string; updatedAt: string } | null;
};
const errorCode =
  (...codes: string[]) =>
  (error: unknown) =>
    error instanceof postgres.PostgresError && codes.includes(error.code);

test(
  "owned location commands preserve atomicity, authority and canonical scheduling",
  { skip: !allowed },
  async (t) => {
    const urls = JSON.parse(process.env.LOCATION_COMMAND_TEST_URLS!) as Record<
      string,
      string
    >;
    for (const value of Object.values(urls)) {
      const parsed = new URL(value);
      assert.equal(parsed.hostname, "127.0.0.1");
      assert.equal(parsed.port, "55322");
      assert.equal(parsed.pathname, new URL(url!).pathname);
      assert.match(parsed.username, /^mov318_[a-z_]+_[a-f0-9]{12}$/);
    }
    const connect = (value: string) =>
      postgres(value, {
        max: 12,
        prepare: false,
        onnotice() {},
        connection: { statement_timeout: 10000 },
      });
    const admin = connect(url!),
      clients = Object.fromEntries(
        Object.entries(urls).map(([role, value]) => [role, connect(value)]),
      ),
      runtime = clients.app_runtime;
    const work = <T>(
      actor: Actor,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_auth_user_id',${actor.auth},true),set_config('app.current_profile_id',${actor.profile},true),set_config('app.current_run_id',${actor.run},true),set_config('app.current_run_role',${actor.role},true)`;
        return fn(tx);
      }) as Promise<T>;
    const command = (actor: Actor, operation: string, args: Payload) =>
      work(
        actor,
        async (tx) =>
          (
            await tx`select app.coach_location_command(${operation}::uuid,${tx.json(args as postgres.JSONValue)}::jsonb) value`
          )[0].value as Receipt,
      );
    const recover = (actor: Actor, operation: string, args: Payload) =>
      work(
        actor,
        async (tx) =>
          (
            await tx`select app.current_coach_location_command(${operation}::uuid,${tx.json(args as postgres.JSONValue)}::jsonb) value`
          )[0].value as Receipt | null,
      );
    const details = (name = "Owned command venue"): Payload => ({
      publicName: name,
      gymId: null,
      publicLocationLabel: "Disposable Berlin fixture",
      latitude: 52.51,
      longitude: 13.4,
      locationSource: "manual",
      locationProvider: null,
    });
    const create = (name?: string): Payload => ({
      action: "create",
      ...details(name),
    });
    const location = async (id: string) =>
      (
        await admin`select id,to_jsonb(updated_at)#>>'{}' stamp,status,is_primary from app.coach_training_locations where id=${id}::uuid`
      )[0];
    const counts = async (actor: Actor) =>
      (
        await admin`select (select count(*) from app.coach_training_locations where run_id=${actor.run}::uuid and profile_id=${actor.profile}::uuid) venues,(select count(*) from app.coach_location_commands where run_id=${actor.run}::uuid and profile_id=${actor.profile}::uuid) receipts`
      )[0];
    async function enroll(coach = true): Promise<Actor> {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov318-${auth}@example.test`},now(),false,false)`;
      const [r] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Location fixture','Location fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        auth,
        profile: r.identity_profile_id as string,
        run: r.identity_run_id as string,
        role: "member",
      };
      if (coach)
        await work(actor, async (tx) => {
          await tx`select app.submit_owned_coach_application()`;
          await tx`select app.save_owned_coach_application_contact(0,'{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`;
          await tx`select app.upsert_owned_coach_profile('Location fixture','A disposable coach profile for isolated location authority and recovery checks.',array['Boxing'],'Europe/Berlin','hidden',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`;
        });
      return actor;
    }
    async function approve(actor: Actor) {
      await admin`select app.review_coach_application(${actor.profile}::uuid,'pending','approved','Isolated location fixture approval.','database-test','movx-identity-application-v1')`;
      await work(
        actor,
        (tx) =>
          tx`select app.upsert_owned_coach_profile('Location fixture','A disposable coach profile for isolated location authority and recovery checks.',array['Boxing'],'Europe/Berlin','visible',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`,
      );
    }
    try {
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"mov318-" + randomUUID()},'Location command fixture','active','public',current_date,now(),now()+interval '30 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const owner = await enroll(),
        other = await enroll(),
        athlete = await enroll(false);
      await approve(owner);
      const first = (
        await admin`select id from app.coach_training_locations where profile_id=${owner.profile}::uuid and is_primary`
      )[0].id as string;
      let original!: Receipt;
      const originalOp = randomUUID(),
        originalArgs = create();

      await t.test(
        "only trusted runtime wrappers are executable; flags and raw tables confer no authority",
        async () => {
          for (const [role, client] of Object.entries(clients)) {
            await assert.rejects(
              client`select * from app.coach_location_commands`,
              errorCode("42501"),
            );
            await assert.rejects(
              client`select app.lock_owned_coach_location_commands()`,
              errorCode("42501"),
            );
            await assert.rejects(
              client`select app.coach_location_payload_digest('{}'::jsonb)`,
              errorCode("42501"),
            );
            if (role !== "app_runtime") {
              await assert.rejects(
                client`select app.coach_location_command(${randomUUID()}::uuid,'{}'::jsonb)`,
                errorCode("42501"),
              );
              await assert.rejects(
                client`select app.current_coach_location_command(${randomUUID()}::uuid,'{}'::jsonb)`,
                errorCode("42501"),
              );
            }
          }
          await assert.rejects(
            runtime`select app.coach_location_command(${randomUUID()}::uuid,'{}'::jsonb)`,
            errorCode("42501"),
          );
          await assert.rejects(
            work(
              athlete,
              (tx) =>
                tx`select app.coach_location_command(${randomUUID()}::uuid,${tx.json(create() as postgres.JSONValue)}::jsonb)`,
            ),
            errorCode("42501"),
          );
          await assert.rejects(
            work(owner, async (tx) => {
              await tx`select set_config('app.location_command_management','on',true)`;
              return tx`select * from app.coach_location_commands`;
            }),
            errorCode("42501"),
          );
        },
      );
      await t.test(
        "same and concurrent creates commit once; JSON key order recovers; changed input conflicts",
        async () => {
          const outcomes = await Promise.all(
            Array.from({ length: 8 }, () =>
              command(owner, originalOp, originalArgs),
            ),
          );
          original = outcomes[0];
          assert.equal(original.state, "committed");
          assert.equal(original.operationId, originalOp);
          for (const r of outcomes) assert.deepEqual(r, original);
          assert.deepEqual(
            await command(
              owner,
              originalOp,
              Object.fromEntries(Object.entries(originalArgs).reverse()),
            ),
            original,
          );
          assert.deepEqual(
            await recover(owner, originalOp, originalArgs),
            original,
          );
          const equivalent = JSON.stringify(originalArgs)
            .replace('"latitude":52.51', '"latitude":52.5100000')
            .replace('"longitude":13.4', '"longitude":13.4000000');
          assert.deepEqual(
            await work(
              owner,
              async (tx) =>
                (
                  await tx`select app.coach_location_command(${originalOp}::uuid,${equivalent}::text::jsonb) value`
                )[0].value,
            ),
            original,
          );
          await assert.rejects(
            command(owner, originalOp, {
              ...originalArgs,
              publicName: "Changed payload",
            }),
            errorCode("P0001"),
          );
          await assert.rejects(
            recover(owner, originalOp, {
              ...originalArgs,
              publicName: "Changed payload",
            }),
            errorCode("P0001"),
          );
          assert.deepEqual(await counts(owner), { venues: "2", receipts: "1" });
          const [stored] =
            await admin`select * from app.coach_location_commands where operation_id=${originalOp}::uuid`;
          assert.equal(
            JSON.stringify(stored).includes("Disposable Berlin fixture"),
            false,
          );
          assert.equal(
            JSON.stringify(stored).includes("Owned command venue"),
            false,
          );
          assert.deepEqual(
            await recover(owner, randomUUID(), originalArgs),
            null,
          );
        },
      );
      await t.test(
        "schema/type/version/identity errors never create a location or receipt",
        async () => {
          const before = await counts(owner);
          const bad: unknown[] = [
            {},
            [],
            { ...originalArgs, actor: owner.profile },
            { ...originalArgs, action: ["create"] },
            { ...originalArgs, latitude: "52" },
            { ...originalArgs, gymId: "invalid" },
            { ...originalArgs, publicName: "X" },
            { ...originalArgs, publicName: "x".repeat(5000) },
            {
              action: "update",
              ...details(),
              locationId: original.location.id,
              expectedUpdatedAt: null,
            },
            {
              action: "update",
              ...details(),
              locationId: original.location.id,
              expectedUpdatedAt: "infinity",
            },
            {
              action: "update",
              ...details(),
              locationId: original.location.id,
              expectedUpdatedAt: "2026-11-28",
            },
            {
              action: "set-primary",
              locationId: original.location.id,
              expectedUpdatedAt: original.location.updatedAt,
              primaryLocationId: first,
              primaryUpdatedAt: null,
            },
            {
              action: "deactivate",
              locationId: original.location.id,
              expectedUpdatedAt: original.location.updatedAt,
              replacementId: first,
              replacementUpdatedAt: null,
            },
          ];
          for (const args of bad)
            await assert.rejects(
              command(owner, randomUUID(), args as Payload),
              errorCode(
                "22023",
                "P0001",
                "22007",
                "22008",
                "22P02",
                "23502",
                "23514",
              ),
            );
          await assert.rejects(
            command(
              owner,
              "00000000-0000-0000-0000-000000000001",
              originalArgs,
            ),
            errorCode("22023"),
          );
          assert.deepEqual(await counts(owner), before);
        },
      );
      await t.test(
        "wrong owner/Auth/run/role cannot read or reuse another command",
        async () => {
          assert.equal(await recover(other, originalOp, originalArgs), null);
          await assert.rejects(
            command(other, originalOp, originalArgs),
            errorCode("42501"),
          );
          for (const actor of [
            { ...owner, auth: other.auth },
            { ...owner, run: randomUUID() },
            { ...owner, role: "operator" },
          ]) {
            await assert.rejects(
              recover(actor, originalOp, originalArgs),
              errorCode("42501"),
            );
            await assert.rejects(
              command(actor, randomUUID(), originalArgs),
              errorCode("42501"),
            );
          }
          const foreign = await command(
            other,
            randomUUID(),
            create("Other private venue"),
          );
          await assert.rejects(
            command(owner, randomUUID(), {
              action: "update",
              ...details(),
              locationId: foreign.location.id,
              expectedUpdatedAt: foreign.location.updatedAt,
            }),
            errorCode("P0001"),
          );
        },
      );
      await t.test(
        "stale/concurrent updates reject without overwriting, and receipts survive later legacy edits",
        async () => {
          const args = {
            action: "update",
            ...details("First edited name"),
            locationId: original.location.id,
            expectedUpdatedAt: original.location.updatedAt,
          };
          const op = randomUUID();
          const updated = await command(owner, op, args);
          await work(
            owner,
            (tx) =>
              tx`select app.update_owned_coach_training_location(${updated.location.id}::uuid,${updated.location.updatedAt}::text::timestamptz,'Later ordinary edit',null,'Disposable later label',52.52,13.41,'manual',null)`,
          );
          assert.deepEqual(await command(owner, op, args), updated);
          assert.deepEqual(await recover(owner, op, args), updated);
          assert.notEqual(
            (await location(updated.location.id)).stamp,
            updated.location.updatedAt,
          );
          await assert.rejects(
            command(owner, randomUUID(), args),
            errorCode("P0001"),
          );
          const current = await location(updated.location.id),
            a = { ...args, expectedUpdatedAt: current.stamp };
          const outcomes = await Promise.allSettled([
            command(owner, randomUUID(), { ...a, publicName: "Race one" }),
            command(owner, randomUUID(), { ...a, publicName: "Race two" }),
          ]);
          assert.equal(
            outcomes.filter((o) => o.status === "fulfilled").length,
            1,
          );
          const rejected = outcomes.find(
            (o) => o.status === "rejected",
          ) as PromiseRejectedResult;
          assert.ok(errorCode("P0001")(rejected.reason));
          assert.deepEqual(
            await recover(owner, originalOp, originalArgs),
            original,
          );
        },
      );
      await t.test(
        "primary and deactivation recovery preserves historical outcomes after newer state",
        async () => {
          const target = await location(original.location.id),
            primary = await location(first);
          const setArgs = {
            action: "set-primary",
            locationId: target.id,
            expectedUpdatedAt: target.stamp,
            primaryLocationId: primary.id,
            primaryUpdatedAt: primary.stamp,
          };
          const op = randomUUID();
          const switched = await command(owner, op, setArgs);
          assert.equal(switched.primary?.id, target.id);
          const old = await location(first);
          await work(
            owner,
            (tx) =>
              tx`select app.set_owned_coach_primary_location(${first}::uuid,${old.stamp}::text::timestamptz,${target.id}::uuid,${switched.location.updatedAt}::text::timestamptz)`,
          );
          assert.deepEqual(await command(owner, op, setArgs), switched);
          assert.deepEqual(await recover(owner, op, setArgs), switched);
          const newest = await location(first);
          const deadArgs = {
            action: "deactivate",
            locationId: first,
            expectedUpdatedAt: newest.stamp,
            replacementId: null,
            replacementUpdatedAt: null,
          };
          const before = await counts(owner);
          await assert.rejects(
            command(owner, randomUUID(), deadArgs),
            errorCode("P0001"),
          );
          assert.deepEqual(await counts(owner), before);
          const replacement = await location(target.id);
          const deactivate = {
            ...deadArgs,
            replacementId: replacement.id,
            replacementUpdatedAt: replacement.stamp,
          };
          const deadOp = randomUUID();
          const deactivated = await command(owner, deadOp, deactivate);
          assert.equal(deactivated.location.status, "inactive");
          assert.equal(deactivated.primary?.id, target.id);
          const next = await location(target.id);
          await work(
            owner,
            (tx) =>
              tx`select app.update_owned_coach_training_location(${target.id}::uuid,${next.stamp}::text::timestamptz,'Later primary edit',null,'Disposable changed primary',52.52,13.41,'manual',null)`,
          );
          assert.deepEqual(
            await recover(owner, deadOp, deactivate),
            deactivated,
          );
          assert.deepEqual(
            await command(owner, deadOp, deactivate),
            deactivated,
          );
          assert.equal(
            (
              await admin`select count(*) n from app.coach_training_locations where profile_id=${owner.profile}::uuid and status='active' and is_primary`
            )[0].n,
            "1",
          );
          await assert.rejects(
            command(owner, randomUUID(), deactivate),
            errorCode("P0001"),
          );
          assert.equal((await location(first)).status, "inactive");
        },
      );
      await t.test(
        "transaction rollback and failed receipt insertion leave no orphaned successful mutation",
        async () => {
          const before = await counts(owner),
            op = randomUUID();
          await assert.rejects(
            work(owner, async (tx) => {
              await tx`select app.coach_location_command(${op}::uuid,${tx.json(create() as postgres.JSONValue)}::jsonb)`;
              throw Error("fixture rollback");
            }),
            /fixture rollback/,
          );
          assert.deepEqual(await counts(owner), before);
          assert.equal(await recover(owner, op, create()), null);
          await admin.unsafe(
            `create function app._mov318_fail_receipt() returns trigger language plpgsql as $$begin raise exception 'fixture receipt failure';end$$; create trigger _mov318_fail_receipt before insert on app.coach_location_commands for each row execute function app._mov318_fail_receipt();`,
          );
          try {
            await assert.rejects(
              command(owner, op, create()),
              errorCode("P0001"),
            );
            assert.deepEqual(await counts(owner), before);
          } finally {
            await admin.unsafe(
              "drop trigger _mov318_fail_receipt on app.coach_location_commands;drop function app._mov318_fail_receipt();",
            );
          }
          assert.equal(await recover(owner, op, create()), null);
          const flag = await work(owner, async (tx) => {
            await tx`select set_config('app.location_command_management','prior-value',true)`;
            await tx`select app.coach_location_command(${op}::uuid,${tx.json(create() as postgres.JSONValue)}::jsonb)`;
            return (
              await tx`select current_setting('app.location_command_management') flag`
            )[0].flag;
          });
          assert.equal(flag, "prior-value");
        },
      );
      await t.test(
        "receipts cannot be updated, deleted or truncated, including by the owner",
        async () => {
          await assert.rejects(
            admin`update app.coach_location_commands set action='update' where operation_id=${originalOp}::uuid`,
            errorCode("P0001"),
          );
          await assert.rejects(
            admin`delete from app.coach_location_commands where operation_id=${originalOp}::uuid`,
            errorCode("P0001"),
          );
          await assert.rejects(
            admin`truncate app.coach_location_commands`,
            errorCode("P0001"),
          );
        },
      );
      await t.test(
        "reviewed gyms still require the current dataset and active venue",
        async () => {
          const gym = randomUUID();
          await admin`insert into app.gyms(id,run_id,slug,name,description,public_location_label,area,city,country_code,timezone,latitude,longitude,location_source,location_confirmed_at,status,record_source) values(${gym}::uuid,${owner.run}::uuid,${"mov318-" + gym},'Fixture reviewed gym','Owned disposable fixture','Reviewed Berlin venue','Mitte','Berlin','DE','Europe/Berlin',52.5,13.4,'manual',now(),'active','user')`;
          const args = {
            action: "create",
            publicName: null,
            gymId: gym,
            publicLocationLabel: null,
            latitude: null,
            longitude: null,
            locationSource: null,
            locationProvider: null,
          };
          const op = randomUUID(),
            saved = await command(owner, op, args);
          const [venue] =
            await admin`select public_name,selected_gym_id from app.coach_training_locations where id=${saved.location.id}::uuid`;
          assert.equal(venue.public_name, "Fixture reviewed gym");
          assert.equal(venue.selected_gym_id, gym);
          await admin`update app.gyms set status='inactive' where id=${gym}::uuid`;
          const before = await counts(owner);
          await assert.rejects(
            command(owner, randomUUID(), args),
            errorCode("P0001"),
          );
          assert.deepEqual(await counts(owner), before);
          assert.deepEqual(await recover(owner, op, args), saved);
        },
      );
      await t.test(
        "deactivating a venue reconciles open capacity and preserves booked snapshots and ordinary editing",
        async () => {
          const coach = await enroll();
          await approve(coach);
          const [first] =
            await admin`select id,to_jsonb(updated_at)#>>'{}' stamp from app.coach_training_locations where profile_id=${coach.profile}::uuid and is_primary`;
          const [clock] =
            await admin`select (((clock_timestamp() at time zone 'Europe/Berlin')::date)+3)::text date`;
          const availability = {
            kind: "dates",
            operationId: randomUUID(),
            expectedRevision: 0,
            dates: [
              {
                date: clock.date,
                mode: "custom",
                hours: ["20:00", "21:00"].map((localStartTime) => ({
                  locationId: first.id,
                  locationUpdatedAt: first.stamp,
                  localStartTime,
                })),
              },
            ],
          };
          const saved = await work(
            coach,
            async (tx) =>
              (
                await tx`select app.save_owned_effective_coach_availability(${tx.json(availability)}::jsonb) value`
              )[0].value,
          );
          assert.equal(saved.outcome, "saved");
          const slots =
            await admin`select id from app.coach_availability_slots where profile_id=${coach.profile}::uuid and status='open' order by starts_at`;
          assert.equal(slots.length, 2);
          const request = await work(
            athlete,
            async (tx) =>
              (
                await tx`select * from app.create_coach_booking_request(${slots[0].id}::uuid)`
              )[0],
          );
          const accepted = await work(
            coach,
            async (tx) =>
              (
                await tx`select * from app.accept_coach_booking_request(${request.request_id}::uuid)`
              )[0],
          );
          const snapshot = async () =>
            (
              await admin`select to_jsonb(b) booking,to_jsonb(s) slot from app.coach_private_bookings b join app.coach_availability_slots s on s.id=b.slot_id where b.id=${accepted.booking_id}::uuid`
            )[0];
          const before = await snapshot();
          assert.ok(before);
          const newVenue = await command(
            coach,
            randomUUID(),
            create("Replacement snapshot venue"),
          );
          const current = await location(first.id);
          const args = {
            action: "deactivate",
            locationId: first.id,
            expectedUpdatedAt: current.stamp,
            replacementId: newVenue.location.id,
            replacementUpdatedAt: newVenue.location.updatedAt,
          };
          const op = randomUUID(),
            closed = await command(coach, op, args);
          assert.equal(closed.primary?.id, newVenue.location.id);
          assert.deepEqual(await snapshot(), before);
          assert.equal(
            (
              await admin`select status from app.coach_availability_slots where id=${slots[1].id}::uuid`
            )[0].status,
            "withdrawn",
          );
          assert.equal(
            (
              await admin`select count(*) n from app.coach_availability_slots where profile_id=${coach.profile}::uuid and coach_training_location_id=${first.id}::uuid and status='open'`
            )[0].n,
            "0",
          );
          assert.deepEqual(await command(coach, op, args), closed);
          const currentNew = await location(newVenue.location.id);
          await work(
            coach,
            (tx) =>
              tx`select app.update_owned_coach_training_location(${currentNew.id}::uuid,${currentNew.stamp}::text::timestamptz,'Ordinary still works',null,'Disposable ordinary label',52.5,13.4,'manual',null)`,
          );
          assert.deepEqual(await snapshot(), before);
        },
      );
      await t.test(
        "receipt Auth and membership-role binding outlives valid later actor changes",
        async () => {
          const pending = await enroll(),
            op = randomUUID(),
            args = create("Actor binding venue");
          await command(pending, op, args);
          await admin`update app.demo_run_participants set role='operator' where run_id=${pending.run}::uuid and profile_id=${pending.profile}::uuid`;
          try {
            assert.equal(
              await recover({ ...pending, role: "operator" }, op, args),
              null,
            );
            await assert.rejects(
              command({ ...pending, role: "operator" }, op, args),
              errorCode("42501"),
            );
          } finally {
            await admin`update app.demo_run_participants set role='member' where run_id=${pending.run}::uuid and profile_id=${pending.profile}::uuid`;
          }
          const auth = randomUUID();
          await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov318-${auth}@example.test`},now(),false,false)`;
          // Only this disposable fixture simulates a rebind; normal product identities are never rewritten.
          const bind = (id: string) =>
            admin.begin(async (tx) => {
              await tx`set local session_replication_role='replica'`;
              await tx`update app.profiles set auth_user_id=${id}::uuid where id=${pending.profile}::uuid`;
            });
          await bind(auth);
          try {
            assert.equal(await recover({ ...pending, auth }, op, args), null);
            await assert.rejects(
              command({ ...pending, auth }, op, args),
              errorCode("42501"),
            );
          } finally {
            await bind(pending.auth);
          }
          await admin`select app.review_coach_application(${pending.profile}::uuid,'pending','rejected','Disposable rejected draft.','database-test','movx-identity-application-v1')`;
          assert.equal(
            (
              await command(
                pending,
                randomUUID(),
                create("Rejected hidden draft"),
              )
            ).state,
            "committed",
          );
        },
      );
      await t.test(
        "current membership/account/capability are rechecked before old receipt recovery",
        async () => {
          const owner = await enroll();
          await approve(owner);
          const originalOp = randomUUID(),
            originalArgs = create("Revocation fixture venue");
          await command(owner, originalOp, originalArgs);
          for (const [revoke, restore] of [
            [
              () =>
                admin`update app.demo_run_participants set status='revoked',revoked_at=now() where run_id=${owner.run}::uuid and profile_id=${owner.profile}::uuid`,
              () =>
                admin`update app.demo_run_participants set status='active',revoked_at=null where run_id=${owner.run}::uuid and profile_id=${owner.profile}::uuid`,
            ],
            [
              () =>
                admin`update auth.users set banned_until=now()+interval '1 day' where id=${owner.auth}::uuid`,
              () =>
                admin`update auth.users set banned_until=null where id=${owner.auth}::uuid`,
            ],
            [
              () =>
                admin`update auth.users set email_confirmed_at=null where id=${owner.auth}::uuid`,
              () =>
                admin`update auth.users set email_confirmed_at=now() where id=${owner.auth}::uuid`,
            ],
            [
              () =>
                admin`update auth.users set deleted_at=now() where id=${owner.auth}::uuid`,
              () =>
                admin`update auth.users set deleted_at=null where id=${owner.auth}::uuid`,
            ],
          ]) {
            await revoke();
            try {
              await assert.rejects(
                recover(owner, originalOp, originalArgs),
                errorCode("42501"),
              );
              await assert.rejects(
                command(owner, randomUUID(), create()),
                errorCode("42501"),
              );
            } finally {
              await restore();
            }
          }
          await admin`select app.review_coach_application(${owner.profile}::uuid,'approved','suspended','Disposable capability revocation.','database-test','movx-identity-application-v1')`;
          await assert.rejects(
            recover(owner, originalOp, originalArgs),
            errorCode("42501"),
          );
          // The other coach remains a pending hidden applicant and can prepare a private venue.
          assert.equal(
            (await command(other, randomUUID(), create("Pending draft venue")))
              .state,
            "committed",
          );
        },
      );
      await t.test(
        "an explicitly prepared disposable demo coach retains location capability",
        async () => {
          const demo = await enroll(false);
          await admin`insert into app.coach_profiles select (jsonb_populate_record(null::app.coach_profiles,to_jsonb(c)||jsonb_build_object('profile_id',${demo.profile}::text,'run_id',${demo.run}::text,'public_slug',${"mov318-demo-" + randomUUID()}::text,'is_demo',true,'visibility','hidden'))).* from app.coach_profiles c where c.profile_id=${owner.profile}::uuid and c.run_id=${owner.run}::uuid`;
          const op = randomUUID(),
            args = create("Disposable demo venue"),
            saved = await command(demo, op, args);
          assert.deepEqual(await recover(demo, op, args), saved);
        },
      );
      await t.test(
        "membership revocation serializes with the protected command transaction",
        async () => {
          const actor = await enroll(),
            op = randomUUID(),
            args = create("Revocation race venue");
          let release!: () => void, entered!: () => void;
          const gate = new Promise<void>((r) => (release = r)),
            ready = new Promise<void>((r) => (entered = r));
          const write = work(actor, async (tx) => {
            const r = (
              await tx`select app.coach_location_command(${op}::uuid,${tx.json(args as postgres.JSONValue)}::jsonb) value`
            )[0].value;
            entered();
            await gate;
            return r;
          });
          await ready;
          let pid = 0,
            revokeEntered!: () => void;
          const revokeReady = new Promise<void>((r) => (revokeEntered = r));
          const revoking = admin.begin(async (tx) => {
            pid = (await tx`select pg_backend_pid() pid`)[0].pid;
            revokeEntered();
            await tx`update app.demo_run_participants set status='revoked',revoked_at=now() where run_id=${actor.run}::uuid and profile_id=${actor.profile}::uuid`;
          });
          await revokeReady;
          try {
            let waiting = false;
            for (let i = 0; i < 50; i++) {
              waiting = (
                await admin`select exists(select 1 from pg_stat_activity where pid=${pid} and wait_event_type='Lock') yes`
              )[0].yes;
              if (waiting) break;
              await new Promise((r) => setTimeout(r, 10));
            }
            assert.equal(waiting, true);
          } finally {
            release();
          }
          assert.equal((await write).state, "committed");
          await revoking;
          await assert.rejects(recover(actor, op, args), errorCode("42501"));
          await assert.rejects(command(actor, op, args), errorCode("42501"));
        },
      );
      await t.test(
        "recovery waits for a concurrent transaction and cannot observe a false missing receipt",
        async () => {
          const op = randomUUID(),
            args = create("Concurrent recovery venue");
          let release!: () => void, entered!: () => void;
          const gate = new Promise<void>((r) => (release = r)),
            ready = new Promise<void>((r) => (entered = r));
          const writing = work(owner, async (tx) => {
            const r = (
              await tx`select app.coach_location_command(${op}::uuid,${tx.json(args as postgres.JSONValue)}::jsonb) value`
            )[0].value;
            entered();
            await gate;
            return r;
          });
          await ready;
          let readingPid = 0,
            readingEntered!: () => void;
          const readingReady = new Promise<void>((r) => (readingEntered = r));
          const reading = work(owner, async (tx) => {
            readingPid = (await tx`select pg_backend_pid() pid`)[0].pid;
            readingEntered();
            return (
              await tx`select app.current_coach_location_command(${op}::uuid,${tx.json(args as postgres.JSONValue)}::jsonb) value`
            )[0].value;
          });
          await readingReady;
          try {
            let waiting = false;
            for (let i = 0; i < 50; i++) {
              waiting = (
                await admin`select exists(select 1 from pg_locks where pid=${readingPid} and locktype='advisory' and not granted) yes`
              )[0].yes;
              if (waiting) break;
              await new Promise((r) => setTimeout(r, 10));
            }
            assert.equal(waiting, true);
          } finally {
            release();
          }
          assert.deepEqual(await reading, await writing);
        },
      );
      await t.test(
        "a later valid dataset cannot recover or reuse the original dataset command",
        async () => {
          const dataset = randomUUID();
          // The product permits one active public dataset: retire the old owned fixture first.
          await admin`update app.demo_runs set status='retired',retired_at=now() where id=${owner.run}::uuid`;
          await admin`insert into app.demo_runs(id,slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) values(${dataset}::uuid,${"mov318-" + dataset},'Second owned dataset','active','public',current_date,now(),now()+interval '30 days')`;
          await admin`insert into app.demo_run_participants(run_id,profile_id,role,status,joined_at) values(${dataset}::uuid,${owner.profile}::uuid,'member','active',now())`;
          await admin`insert into app.coach_profiles select (jsonb_populate_record(null::app.coach_profiles,to_jsonb(c)||jsonb_build_object('run_id',${dataset}::text,'public_slug',${"mov318-second-" + randomUUID()}::text,'visibility','hidden'))).* from app.coach_profiles c where c.profile_id=${owner.profile}::uuid and c.run_id=${owner.run}::uuid`;
          const actor = { ...owner, run: dataset },
            op = randomUUID(),
            args = create("Second dataset venue");
          const saved = await command(actor, op, args);
          assert.equal(saved.state, "committed");
          assert.equal(await recover(actor, originalOp, originalArgs), null);
          const before = await counts(actor);
          await assert.rejects(
            command(actor, originalOp, originalArgs),
            errorCode("42501"),
          );
          assert.deepEqual(await counts(actor), before);
          await admin`update app.demo_runs set status='retired',retired_at=now() where id=${dataset}::uuid`;
          await assert.rejects(recover(actor, op, args), errorCode("42501"));
          await assert.rejects(
            command(actor, randomUUID(), args),
            errorCode("42501"),
          );
        },
      );
    } finally {
      await Promise.all([
        admin.end(),
        ...Object.values(clients).map((client) => client.end()),
      ]);
    }
  },
);
