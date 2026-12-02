import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov322_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
type Actor = { auth: string; profile: string; run: string; role: string };
type Outcome = {
  state: string;
  operationId: string;
  revision?: number | string;
  target?: string;
  data?: Record<string, unknown>;
};
const code =
  (...codes: string[]) =>
  (e: unknown) =>
    e instanceof postgres.PostgresError && codes.includes(e.code);
test(
  "isolated assistant command admission, canonical execution and history recovery",
  { skip: !allowed },
  async (t) => {
    const urls = JSON.parse(process.env.ASSISTANT_COMMAND_TEST_URLS!) as Record<
      string,
      string
    >;
    for (const value of Object.values(urls)) {
      const u = new URL(value);
      assert.equal(u.hostname, "127.0.0.1");
      assert.equal(u.port, "55322");
      assert.equal(u.pathname, new URL(url!).pathname);
      assert.match(u.username, /^mov322_[a-z_]+_[a-f0-9]{12}$/);
    }
    const connect = (value: string) =>
      postgres(value, {
        max: 8,
        prepare: false,
        onnotice() {},
        connection: { statement_timeout: 10000 },
      });
    const admin = connect(url!),
      clients = Object.fromEntries(
        Object.entries(urls).map(([role, v]) => [role, connect(v)]),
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
    const command = (
      actor: Actor,
      mode: string,
      operation: string | null = null,
      family: string | null = null,
      args: object | null = null,
    ) =>
      work(
        actor,
        async (tx) =>
          (
            await tx`select app.assistant_coach_command(${mode},${operation}::uuid,${family},${args === null ? null : tx.json(args as postgres.JSONValue)}::jsonb) value`
          )[0].value as Outcome | null,
      );
    const digest = "a".repeat(64);
    const bind = (actor: Actor, id: string, family: string, payload: object) =>
      command(actor, "bind", id, family, {
        intentDigest: digest,
        summary: "Apply " + family + " change",
        command: payload,
      });
    async function premium(actor: Actor, enabled = true, revision = 0) {
      return admin`select app.set_premium_ai_access(${actor.profile}::uuid,${actor.run}::uuid,${actor.auth}::uuid,${randomUUID()}::uuid,${revision},${enabled},'Disposable command fixture','MOV-322 SQL rehearsal')`;
    }
    async function enroll(approved = true): Promise<Actor> {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov322-${auth}@example.test`},now(),false,false)`;
      const [row] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Assistant fixture','Assistant fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        auth,
        profile: String(row.identity_profile_id),
        run: String(row.identity_run_id),
        role: "member",
      };
      await work(actor, async (tx) => {
        await tx`select app.submit_owned_coach_application()`;
        await tx`select app.save_owned_coach_application_contact(0,'{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`;
        await tx`select app.upsert_owned_coach_profile('Assistant fixture','A disposable approved coach for command authority and recovery checks.',array['Boxing'],'Europe/Berlin','hidden',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`;
      });
      if (approved) {
        await admin`select app.review_coach_application(${actor.profile}::uuid,'pending','approved','Isolated assistant fixture approval.','database-test','movx-identity-application-v1')`;
        await work(
          actor,
          (tx) =>
            tx`select app.upsert_owned_coach_profile('Assistant fixture','A disposable approved coach for command authority and recovery checks.',array['Boxing'],'Europe/Berlin','visible',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`,
        );
      }
      return actor;
    }
    const contact = (id: string, name = "Lena") => ({
      action: "create",
      operationId: id,
      name,
      email: null,
    });
    const execute = async (
      actor: Actor,
      family: string,
      payload: (id: string) => object,
    ) => {
      const id = randomUUID();
      assert.equal(await bind(actor, id, family, payload(id)), null);
      const result = await command(actor, "execute", id);
      assert.equal(result?.state, "committed");
      assert.equal(result?.data?.summary, "Apply " + family + " change");
      assert.deepEqual(await command(actor, "verify", id), result);
      await command(actor, "ack", id);
      return result!;
    };
    try {
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) select ${"mov322-" + randomUUID()},'Assistant fixture','active','public',current_date,now(),now()+interval '30 days' where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const owner = await enroll(),
        other = await enroll(),
        pending = await enroll(false);
      await premium(owner);
      await premium(other);
      await premium(pending);
      await t.test(
        "only verified premium approved runtime actors can access the journal",
        async () => {
          for (const [role, db] of Object.entries(clients)) {
            await assert.rejects(
              db`select * from app.assistant_coach_commands`,
              code("42501"),
            );
            if (role !== "app_runtime")
              await assert.rejects(
                db`select app.assistant_coach_command('pending',null,null,null)`,
                code("42501"),
              );
          }
          await assert.rejects(
            runtime`select app.assistant_coach_command('pending',null,null,null)`,
            code("42501"),
          );
          await assert.rejects(command(pending, "pending"), code("42501"));
          assert.equal(await command(owner, "pending"), null);
        },
      );
      let original!: Outcome;
      const operation = randomUUID(),
        payload = contact(operation);
      await t.test(
        "pending discovery fences another turn/tab and changed intent cannot bind",
        async () => {
          assert.equal(
            await bind(owner, operation, "external-athletes", payload),
            null,
          );
          const found = await command(owner, "pending");
          assert.equal(found?.operationId, operation);
          assert.equal(found?.state, "unknown");
          const next = randomUUID();
          assert.equal(
            (await bind(owner, next, "external-athletes", contact(next)))
              ?.state,
            "conflict",
          );
          assert.equal(
            (await command(owner, "ack", operation))?.state,
            "unknown",
          );
          await assert.rejects(
            bind(owner, next, "external-athletes", {
              ...contact(next),
              messages: [],
            }),
            code("22023"),
          );
        },
      );
      await t.test(
        "concurrent exact execution commits one contact and returns one historical result",
        async () => {
          const results = await Promise.all(
            Array.from({ length: 6 }, () =>
              command(owner, "execute", operation),
            ),
          );
          original = results[0]!;
          assert.equal(original.state, "committed");
          results.forEach((r) => assert.deepEqual(r, original));
          const [row] =
            await admin`select count(*)::int n from app.coach_external_clients where coach_profile_id=${owner.profile}::uuid and name='Lena'`;
          assert.equal(row.n, 1);
          assert.deepEqual(await command(owner, "verify", operation), original);
          await assert.rejects(
            bind(owner, operation, "external-athletes", {
              ...payload,
              name: "Different",
            }),
            code("P0001"),
          );
          await assert.rejects(
            command(owner, "verify", operation, "external-athletes", {
              intentDigest: "b".repeat(64),
            }),
            code("P0001"),
          );
          await assert.rejects(
            command(other, "verify", operation),
            code("42501"),
          );
          await assert.rejects(
            command({ ...owner, role: "operator" }, "verify", operation),
            code("42501"),
          );
          assert.deepEqual(
            await command(owner, "discard", operation),
            original,
          );
          await command(owner, "ack", operation);
          await command(owner, "ack", operation);
          assert.equal(await command(owner, "pending"), null);
          assert.deepEqual(
            await command(owner, "execute", operation),
            original,
          );
        },
      );
      await t.test(
        "discard retires a pending command before delayed execution and cannot undo a commit",
        async () => {
          const op = randomUUID();
          await bind(owner, op, "external-athletes", contact(op, "Discarded"));
          const rejected = await command(owner, "discard", op);
          assert.equal(rejected?.state, "rejected");
          assert.deepEqual(await command(owner, "execute", op), rejected);
          assert.equal(
            (
              await admin`select count(*)::int n from app.coach_external_clients where name='Discarded'`
            )[0].n,
            0,
          );
          assert.equal(await command(owner, "pending"), null);
        },
      );
      await t.test(
        "session-type create/edit/archive/restore use canonical revisions",
        async () => {
          const id = randomUUID(),
            base = {
              action: "save",
              id,
              expectedRevision: -1,
              format: "private",
              name: "Strength",
              description: "",
              color: "#2563eb",
              durationMinutes: 75,
              defaultLocationId: null,
              bookable: true,
            };
          const saved = await execute(owner, "session-types", () => base);
          assert.equal(saved.revision, 1);
          await execute(owner, "session-types", () => ({
            ...base,
            expectedRevision: 1,
            durationMinutes: 90,
          }));
          await execute(owner, "session-types", () => ({
            action: "archive",
            id,
            expectedRevision: 2,
          }));
          await execute(owner, "session-types", () => ({
            action: "restore",
            id,
            expectedRevision: 3,
          }));
          const stale = randomUUID();
          await bind(owner, stale, "session-types", {
            action: "archive",
            id,
            expectedRevision: 1,
          });
          assert.equal(
            (await command(owner, "execute", stale))?.state,
            "conflict",
          );
          await command(owner, "ack", stale);
        },
      );
      await t.test(
        "location receipts retain SQL timestamp precision and exact outcome recovery",
        async () => {
          const result = await execute(owner, "locations", () => ({
            action: "create",
            publicName: "Second studio",
            gymId: null,
            publicLocationLabel: "Disposable Berlin venue",
            latitude: 52.52,
            longitude: 13.41,
            locationSource: "manual",
            locationProvider: null,
          }));
          assert.equal(typeof result.revision, "string");
          const location = result.data?.location as {
            id: string;
            updatedAt: string;
          };
          assert.equal(result.revision, location.updatedAt);
          await execute(owner, "locations", () => ({
            action: "update",
            locationId: location.id,
            expectedUpdatedAt: location.updatedAt,
            publicName: "Updated studio",
            gymId: null,
            publicLocationLabel: "Disposable Berlin venue",
            latitude: 52.52,
            longitude: 13.41,
            locationSource: "manual",
            locationProvider: null,
          }));
        },
      );
      await t.test(
        "availability date edits and restoration retain canonical revision behavior",
        async () => {
          const [row] =
            await admin`select (clock_timestamp() at time zone 'Europe/Berlin')::date::text today`;
          const from = String(row.today);
          const policy = await work(
            owner,
            async (tx) =>
              (
                await tx`select app.owned_effective_coach_availability(${from}::date,${from}::date) value`
              )[0].value,
          );
          const saved = await execute(owner, "availability", (op) => ({
            operationId: op,
            expectedRevision: policy.revision,
            kind: "dates",
            dates: [{ date: from, mode: "unavailable", hours: [] }],
          }));
          assert.equal(saved.revision, policy.revision + 1);
          assert.equal(saved.data?.retainedSessionCount, 0);
          await execute(owner, "availability", (op) => ({
            operationId: op,
            expectedRevision: saved.revision,
            kind: "dates",
            dates: [{ date: from, mode: "weekly", hours: [] }],
          }));
        },
      );
      await t.test(
        "hidden owners save weekly hours and date overrides without public inventory; retries and suspension stay authoritative",
        { skip: process.env.OWNER_AVAILABILITY_TEST !== "true" },
        async () => {
          const hidden = await enroll();
          await premium(hidden);
          await work(
            hidden,
            (tx) =>
              tx`select app.upsert_owned_coach_profile('Assistant fixture','A disposable approved coach for command authority and recovery checks.',array['Boxing'],'Europe/Berlin','hidden',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`,
          );
          const [venue] =
            await admin`select id,to_jsonb(updated_at)#>>'{}' stamp from app.coach_training_locations where profile_id=${hidden.profile}::uuid and is_primary`;
          const [clock] =
            await admin`select ((clock_timestamp() at time zone 'Europe/Berlin')::date+2)::text target_date`;
          const readPolicy = () =>
            work(
              hidden,
              async (tx) =>
                (
                  await tx`select app.owned_effective_coach_availability(${clock.target_date}::date,${clock.target_date}::date) value`
                )[0].value,
            );
          const base = {
            kind: "weekly",
            operationId: randomUUID(),
            expectedRevision: 0,
            hours: [
              {
                isoWeekday: 1,
                localStartTime: "09:00",
                locationId: venue.id,
                locationUpdatedAt: venue.stamp,
              },
            ],
          };
          const savePolicy = (actor: Actor, payload: object) =>
            work(
              actor,
              async (tx) =>
                (
                  await tx`select app.save_owned_effective_coach_availability(${tx.json(payload as postgres.JSONValue)}) value`
                )[0].value,
            );
          const saved = await savePolicy(hidden, base);
          assert.equal(saved.outcome, "saved");
          assert.deepEqual(await savePolicy(hidden, base), saved);
          assert.equal(
            (await savePolicy(hidden, { ...base, operationId: randomUUID() }))
              .outcome,
            "conflict",
          );
          assert.equal((await readPolicy()).weeklyHours.length, 1);
          const date = await execute(hidden, "availability", (op) => ({
            kind: "dates",
            operationId: op,
            expectedRevision: saved.revision,
            dates: [
              { date: clock.target_date, mode: "unavailable", hours: [] },
            ],
          }));
          assert.equal(date.state, "committed");
          assert.equal((await readPolicy()).dates[0].mode, "unavailable");
          assert.equal(
            (
              await admin`select visibility from app.coach_profiles where profile_id=${hidden.profile}::uuid`
            )[0].visibility,
            "hidden",
          );
          assert.equal(
            (
              await admin`select count(*)::int n from app.coach_availability_slots where profile_id=${hidden.profile}::uuid and status='open'`
            )[0].n,
            0,
          );
          const before = await readPolicy();
          await assert.rejects(
            savePolicy(pending, { ...base, operationId: randomUUID() }),
          );
          await assert.rejects(
            savePolicy(other, {
              ...base,
              operationId: randomUUID(),
              expectedRevision: 0,
            }),
          );
          await admin`select app.review_coach_application(${hidden.profile}::uuid,'approved','suspended','Isolated suspension checks.','database-test','movx-identity-application-v1')`;
          await assert.rejects(
            savePolicy(hidden, {
              ...base,
              operationId: randomUUID(),
              expectedRevision: before.revision,
            }),
          );
          await assert.rejects(command(hidden, "pending"), code("42501"));
          assert.deepEqual(await readPolicy(), before);
        },
      );
      await t.test(
        "invitation send/revoke keep saved recipient and canonical outbox identity",
        async () => {
          const created = await execute(owner, "external-athletes", (op) => ({
            ...contact(op, "Invited athlete"),
            email: "invited@example.invalid",
          }));
          const id = created.target!.split(":")[1];
          const sent = await execute(owner, "invitations", (op) => ({
            action: "send",
            operationId: op,
            externalClientId: id,
            clientRevision: 0,
            expectedInvitationId: null,
            expectedRevision: null,
          }));
          const invitation = sent.data?.invitation as {
            id: string;
            revision: number;
          };
          assert.equal(
            (
              await admin`select count(*)::int n from app.coach_invitation_emails where id=${invitation.id}::uuid`
            )[0].n,
            1,
          );
          await execute(owner, "invitations", (op) => ({
            action: "revoke",
            operationId: op,
            externalClientId: id,
            clientRevision: 0,
            expectedInvitationId: invitation.id,
            expectedRevision: invitation.revision,
          }));
        },
      );
      await t.test(
        "transport/infrastructure failure rolls back domain changes and retains exact pending recovery",
        async () => {
          const op = randomUUID();
          await bind(
            owner,
            op,
            "external-athletes",
            contact(op, "Retry after failure"),
          );
          await admin.unsafe(
            "create function app.mov322_fail_insert() returns trigger language plpgsql as $$begin raise exception 'isolated infrastructure failure' using errcode='XX000';end$$;create trigger mov322_fail_insert after insert on app.coach_external_clients for each row execute function app.mov322_fail_insert();",
          );
          try {
            await assert.rejects(command(owner, "execute", op), code("XX000"));
            assert.equal(
              (await command(owner, "verify", op))?.state,
              "unknown",
            );
            assert.equal(
              (
                await admin`select count(*)::int n from app.coach_external_clients where name='Retry after failure'`
              )[0].n,
              0,
            );
          } finally {
            await admin.unsafe(
              "drop trigger mov322_fail_insert on app.coach_external_clients;drop function app.mov322_fail_insert();",
            );
          }
          assert.equal(
            (await command(owner, "execute", op))?.state,
            "committed",
          );
          await command(owner, "ack", op);
        },
      );
      await t.test(
        "premium revocation denies recovery and immutable records cannot be deleted",
        async () => {
          await premium(owner, false, 1);
          await assert.rejects(
            command(owner, "verify", operation),
            code("42501"),
          );
          await premium(owner, true, 2);
          await assert.rejects(
            admin`delete from app.assistant_coach_commands where operation_id=${operation}::uuid`,
            code("P0001"),
          );
          assert.deepEqual(await command(owner, "verify", operation), original);
        },
      );
      await t.test(
        "retiring an absent operation prevents late admission and exact apply/discard races serialize",
        async () => {
          const missing = randomUUID();
          assert.equal(
            (await command(owner, "discard", missing))?.state,
            "rejected",
          );
          await assert.rejects(
            bind(owner, missing, "external-athletes", contact(missing)),
            code("P0001"),
          );
          assert.equal(
            (await command(owner, "execute", missing))?.state,
            "rejected",
          );
          const op = randomUUID();
          await bind(
            owner,
            op,
            "external-athletes",
            contact(op, "Racing Athlete"),
          );
          const [applied, discarded] = await Promise.all([
            command(owner, "execute", op),
            command(owner, "discard", op),
          ]);
          assert.deepEqual(applied, discarded);
          assert.ok(["committed", "rejected"].includes(applied!.state));
          assert.equal(
            (
              await admin`select count(*)::int n from app.coach_external_clients where name='Racing Athlete'`
            )[0].n,
            applied!.state === "committed" ? 1 : 0,
          );
          await command(owner, "ack", op);
        },
      );
      await t.test(
        "default types, contact edits and private token generation preserve existing authority",
        async () => {
          await admin`delete from app.coach_session_types where coach_profile_id=${other.profile}::uuid and run_id=${other.run}::uuid`;
          const defaults = await execute(other, "session-types", () => ({
            action: "defaults",
          }));
          assert.equal((defaults.data?.types as unknown[]).length, 2);
          const clientId = original.target!.split(":")[1];
          await execute(owner, "external-athletes", (op) => ({
            action: "update",
            operationId: op,
            id: clientId,
            revision: 0,
            name: "Lena edited",
            email: null,
          }));
          assert.deepEqual(await command(owner, "verify", operation), original);
          for (const db of Object.values(clients))
            await assert.rejects(
              db`select app.assistant_invitation_token()`,
              code("42501"),
            );
        },
      );
    } finally {
      for (const db of [...Object.values(clients), admin])
        await db.end({ timeout: 2 });
    }
  },
);
