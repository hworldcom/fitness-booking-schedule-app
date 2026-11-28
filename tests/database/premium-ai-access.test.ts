import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const url = process.env.DATABASE_TEST_URL;
const allowed =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov315_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );
type Actor = { auth: string; profile: string; run: string; role?: string };
type Receipt = { operationId: string; premium: boolean; revision: number };
const code = (expected: string) => (error: unknown) =>
  error instanceof postgres.PostgresError && error.code === expected;

test(
  "premium AI identity, authority, recovery and revocation",
  { skip: !allowed },
  async (t) => {
    const urls = JSON.parse(process.env.PREMIUM_AI_TEST_URLS!) as Record<
      string,
      string
    >;
    for (const value of Object.values(urls)) {
      const parsed = new URL(value);
      assert.equal(parsed.hostname, "127.0.0.1");
      assert.equal(parsed.port, "55322");
      assert.equal(parsed.pathname, new URL(url!).pathname);
      assert.match(parsed.username, /^mov315_[a-z_]+_[a-f0-9]{12}$/);
    }
    const connect = (value: string) =>
      postgres(value, {
        max: 4,
        prepare: false,
        onnotice() {},
        connection: { statement_timeout: 10000 },
      });
    const admin = connect(url!);
    const clients = Object.fromEntries(
      Object.entries(urls).map(([role, value]) => [role, connect(value)]),
    );
    const runtime = clients.app_runtime;
    const work = <T>(
      a: Actor,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_auth_user_id',${a.auth},true),set_config('app.current_profile_id',${a.profile},true),set_config('app.current_run_id',${a.run},true),set_config('app.current_run_role',${a.role ?? "member"},true)`;
        return fn(tx);
      }) as Promise<T>;
    const enroll = async (): Promise<Actor> => {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov315-${auth}@example.test`},statement_timestamp(),false,false)`;
      const [r] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Premium fixture','Premium fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      return { auth, profile: r.identity_profile_id, run: r.identity_run_id };
    };
    const assign = async (
      a: Actor,
      revision = 0,
      enabled = true,
      operation: string = randomUUID(),
      reason = "Owner approved premium access",
      operator = "fixture-operator",
    ) =>
      (
        await admin`select app.set_premium_ai_access(${a.profile}::uuid,${a.run}::uuid,${a.auth}::uuid,${operation}::uuid,${revision},${enabled},${reason},${operator}) result`
      )[0].result as Receipt;
    const access = async (a: Actor) =>
      (
        await work(a, (tx) => tx`select app.current_premium_ai_access() result`)
      )[0].result;
    const count = async (a: Actor) =>
      Number(
        (
          await admin`select count(*) n from app.premium_ai_access_events where profile_id=${a.profile}::uuid and run_id=${a.run}::uuid`
        )[0].n,
      );
    try {
      // Fresh mode needs only an empty catalogue, never demo coach provisioning.
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at)
      select ${"premium-" + randomUUID()},'Premium isolated catalogue','active','public',current_date,statement_timestamp(),statement_timestamp()+interval '365 days'
      where not exists(select 1 from app.demo_runs where status='active' and catalogue_visibility='public')`;
      const owner = await enroll(),
        other = await enroll();
      await t.test(
        "default denies; actor context cannot borrow another identity or dataset",
        async () => {
          assert.deepEqual(await access(owner), {
            premium: false,
            revision: 0,
          });
          await assert.rejects(
            runtime`select app.current_premium_ai_access()`,
            code("42501"),
          );
          for (const actor of [
            { ...owner, auth: other.auth },
            { ...owner, profile: other.profile },
            { ...owner, run: randomUUID() },
            { ...owner, role: "operator" },
            { ...owner, auth: "malformed" },
          ]) {
            await assert.rejects(access(actor), code("42501"));
          }
        },
      );
      await t.test(
        "real restricted logins cannot read private tables or assign access even with forged management flags",
        async () => {
          const statements = [
            "select * from app.premium_ai_entitlements",
            "select * from app.premium_ai_access_events",
            "insert into app.premium_ai_entitlements(run_id,profile_id,auth_user_id,enabled,revision) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),true,1)",
            "update app.premium_ai_entitlements set enabled=true",
            "delete from app.premium_ai_entitlements",
            "truncate app.premium_ai_entitlements",
            "insert into app.premium_ai_access_events(operation_id) values(gen_random_uuid())",
            "update app.premium_ai_access_events set enabled=true",
            "delete from app.premium_ai_access_events",
            "truncate app.premium_ai_access_events",
            "select app.set_premium_ai_access(null,null,null,null,0,true,'Self assignment attempt','forged')",
            "select app.staff_account_active(null,null)",
            "select * from auth.users",
          ];
          for (const [role, client] of Object.entries(clients)) {
            for (const statement of statements)
              await assert.rejects(
                client.begin(async (tx) => {
                  await tx`select set_config('app.premium_ai_management','on',true)`;
                  return tx.unsafe(statement);
                }),
                code("42501"),
                `${role}: ${statement}`,
              );
            if (role !== "app_runtime")
              await assert.rejects(
                client`select app.current_premium_ai_access()`,
                code("42501"),
                role,
              );
          }
          const [tables] =
            await admin`select bool_and(c.relrowsecurity and c.relforcerowsecurity and pg_get_userbyid(c.relowner)='app_owner') protected from pg_class c where c.oid in('app.premium_ai_entitlements'::regclass,'app.premium_ai_access_events'::regclass)`;
          assert.equal(tables.protected, true);
        },
      );
      let original: Receipt;
      await t.test(
        "owner assignment binds exact Auth identity without changing roles or staff/coach approval",
        async () => {
          const before =
            await admin`select to_jsonb(p) p,to_jsonb(m) m,(select count(*) from app.coach_applications where profile_id=p.id) applications from app.profiles p join app.demo_run_participants m on m.profile_id=p.id where p.id=${owner.profile}::uuid`;
          await assert.rejects(
            assign({ ...owner, auth: other.auth }),
            code("22023"),
          );
          await assert.rejects(
            assign({ ...owner, run: randomUUID() }),
            code("22023"),
          );
          await assert.rejects(
            assign(owner, 0, true, randomUUID(), "short"),
            code("22023"),
          );
          original = await assign(owner);
          assert.deepEqual(original, {
            operationId: original.operationId,
            premium: true,
            revision: 1,
          });
          assert.deepEqual(await access(owner), { premium: true, revision: 1 });
          assert.deepEqual(await access(other), {
            premium: false,
            revision: 0,
          });
          const after =
            await admin`select to_jsonb(p) p,to_jsonb(m) m,(select count(*) from app.coach_applications where profile_id=p.id) applications from app.profiles p join app.demo_run_participants m on m.profile_id=p.id where p.id=${owner.profile}::uuid`;
          assert.deepEqual(after, before);
          await assert.rejects(
            work(owner, (tx) => tx`select app.current_platform_staff()`),
            code("42501"),
          );
          // A regular member may hold premium: coach approval and budget are independent gates.
          assert.equal(before[0].m.role, "member");
          assert.equal(Number(before[0].applications), 0);
        },
      );
      await t.test(
        "exact receipt recovery, changed-payload conflict and replay after revocation",
        async () => {
          assert.deepEqual(
            await assign(owner, 0, true, original.operationId),
            original,
          );
          for (const retry of [
            () => assign(owner, 0, false, original.operationId),
            () => assign(owner, 1, true, original.operationId),
            () => assign(other, 0, true, original.operationId),
            () =>
              assign(
                { ...owner, auth: other.auth },
                0,
                true,
                original.operationId,
              ),
            () =>
              assign(
                owner,
                0,
                true,
                original.operationId,
                "Changed operation justification",
              ),
            () =>
              assign(
                owner,
                0,
                true,
                original.operationId,
                "Owner approved premium access",
                "another-operator",
              ),
          ])
            await assert.rejects(retry(), code("40001"));
          await assert.rejects(assign(owner), code("40001"));
          const revoked = await assign(owner, 1, false);
          assert.equal(revoked.revision, 2);
          assert.deepEqual(
            await assign(owner, 0, true, original.operationId),
            original,
          );
          assert.deepEqual(await access(owner), {
            premium: false,
            revision: 2,
          });
          assert.equal(await count(owner), 2);
          await admin.begin(async (tx) => {
            await tx`set local role app_owner`;
            for (const statement of [
              "update app.premium_ai_access_events set reason='Rewritten owner evidence'",
              "delete from app.premium_ai_access_events",
              "truncate app.premium_ai_access_events",
            ]) {
              await assert.rejects(
                tx.savepoint((save) => save.unsafe(statement)),
                /immutable/,
              );
            }
          });
          assert.equal(await count(owner), 2);
        },
      );
      await t.test(
        "rolled-back command leaves neither entitlement nor receipt",
        async () => {
          const actor = await enroll(),
            operation = randomUUID();
          await assert.rejects(
            admin.begin(async (tx) => {
              await tx`select app.set_premium_ai_access(${actor.profile}::uuid,${actor.run}::uuid,${actor.auth}::uuid,${operation}::uuid,0,true,'Transactional rollback fixture','fixture-operator')`;
              throw Error("rollback fixture");
            }),
            /rollback fixture/,
          );
          assert.deepEqual(await access(actor), {
            premium: false,
            revision: 0,
          });
          assert.equal(await count(actor), 0);
        },
      );
      await t.test(
        "concurrent identical commands execute once; competing stale revisions cannot both win",
        async () => {
          const actor = await enroll(),
            operation = randomUUID();
          const same = await Promise.all([
            assign(actor, 0, true, operation),
            assign(actor, 0, true, operation),
          ]);
          assert.deepEqual(same[0], same[1]);
          assert.equal(await count(actor), 1);
          const race = await Promise.allSettled([
            assign(actor, 1, true),
            assign(actor, 1, false),
          ]);
          assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
          const rejected = race.find(
            (r) => r.status === "rejected",
          ) as PromiseRejectedResult;
          assert.ok(code("40001")(rejected.reason));
          assert.equal(await count(actor), 2);
          assert.equal((await access(actor)).revision, 2);
          // The globally unique command also rejects a race targeting a different account.
          const first = await enroll(),
            second = await enroll(),
            shared = randomUUID();
          const cross = await Promise.allSettled([
            assign(first, 0, true, shared),
            assign(second, 0, true, shared),
          ]);
          assert.equal(cross.filter((r) => r.status === "fulfilled").length, 1);
          assert.ok(
            code("40001")(
              (
                cross.find(
                  (r) => r.status === "rejected",
                ) as PromiseRejectedResult
              ).reason,
            ),
          );
          assert.equal((await count(first)) + (await count(second)), 1);
        },
      );
      await t.test(
        "Auth verification, bans/deletion, membership and dataset suspension fence current access",
        async () => {
          const actor = await enroll();
          await assign(actor);
          for (const state of ["unverified", "banned", "deleted"]) {
            await admin`update auth.users set email_confirmed_at=${state === "unverified" ? null : new Date()},banned_until=${state === "banned" ? new Date(Date.now() + 86400000) : null},deleted_at=${state === "deleted" ? new Date() : null} where id=${actor.auth}::uuid`;
            assert.deepEqual(await access(actor), {
              premium: false,
              revision: 1,
            });
            await assert.rejects(assign(actor, 1), code("22023"));
          }
          // Revocation remains possible after account suspension.
          await assign(actor, 1, false);
          await admin`update auth.users set email_confirmed_at=statement_timestamp(),banned_until=null,deleted_at=null where id=${actor.auth}::uuid`;
          await assign(actor, 2);
          await admin`update app.demo_run_participants set status='revoked',revoked_at=statement_timestamp() where profile_id=${actor.profile}::uuid and run_id=${actor.run}::uuid`;
          await assert.rejects(access(actor), code("42501"));
          await assert.rejects(assign(actor, 3), code("22023"));
          await assign(actor, 3, false);
          await admin`update app.demo_run_participants set status='active',revoked_at=null where profile_id=${actor.profile}::uuid and run_id=${actor.run}::uuid`;
          await assign(actor, 4);
          await admin`update app.demo_runs set catalogue_visibility='private' where id=${actor.run}::uuid`;
          await assert.rejects(access(actor), code("42501"));
          await assert.rejects(assign(actor, 5), code("22023"));
          await admin`update app.demo_runs set catalogue_visibility='public' where id=${actor.run}::uuid`;
          assert.deepEqual(await access(actor), { premium: true, revision: 5 });
        },
      );
      await t.test(
        "entitlement is dataset scoped and never transfers to a rebound Auth identity",
        async () => {
          const actor = await enroll(),
            auth = randomUUID(),
            run = randomUUID();
          await assign(actor);
          await admin`insert into app.demo_runs(id,slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) values(${run},${"private-" + run},'Isolated dataset','active','private',current_date,statement_timestamp(),statement_timestamp()+interval '1 day')`;
          await admin`insert into app.demo_run_participants(run_id,profile_id,role,status,joined_at) values(${run},${actor.profile},'member','active',statement_timestamp())`;
          await assert.rejects(assign({ ...actor, run }), code("22023"));
          // Temporarily switch catalogue authority inside this scratch DB to exercise a valid other dataset.
          await admin`update app.demo_runs set catalogue_visibility='private' where id=${actor.run}::uuid`;
          await admin`update app.demo_runs set catalogue_visibility='public' where id=${run}::uuid`;
          assert.deepEqual(await access({ ...actor, run }), {
            premium: false,
            revision: 0,
          });
          await admin`update app.demo_runs set catalogue_visibility='private' where id=${run}::uuid`;
          await admin`update app.demo_runs set catalogue_visibility='public' where id=${actor.run}::uuid`;
          await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov315-${auth}@example.test`},statement_timestamp(),false,false)`;
          await admin`update app.profiles set auth_user_id=${auth}::uuid where id=${actor.profile}::uuid`;
          await assert.rejects(access(actor), code("42501"));
          assert.deepEqual(await access({ ...actor, auth }), {
            premium: false,
            revision: 1,
          });
          await assert.rejects(assign(actor, 1), code("22023"));
          await assign({ ...actor, auth }, 1);
          assert.deepEqual(await access({ ...actor, auth }), {
            premium: true,
            revision: 2,
          });
        },
      );
      await t.test(
        "membership deletion removes access without erasing receipts or allowing old grants to replay",
        async () => {
          const actor = await enroll(),
            receipt = await assign(actor);
          await admin`delete from app.demo_run_participants where run_id=${actor.run}::uuid and profile_id=${actor.profile}::uuid`;
          assert.equal(
            Number(
              (
                await admin`select count(*) n from app.premium_ai_entitlements where profile_id=${actor.profile}::uuid`
              )[0].n,
            ),
            0,
          );
          assert.equal(await count(actor), 1);
          await admin`insert into app.demo_run_participants(run_id,profile_id,role,status,joined_at) values(${actor.run},${actor.profile},'member','active',statement_timestamp())`;
          assert.deepEqual(
            await assign(actor, 0, true, receipt.operationId),
            receipt,
          );
          assert.deepEqual(await access(actor), {
            premium: false,
            revision: 0,
          });
          await assert.rejects(assign(actor, 0), code("40001"));
          await assign(actor, 1);
          assert.deepEqual(await access(actor), { premium: true, revision: 2 });
        },
      );
      await t.test(
        "a protected transaction fences owner revocation; subsequent work sees revoked access",
        async () => {
          const actor = await enroll();
          await assign(actor);
          const locked = Promise.withResolvers<void>(),
            release = Promise.withResolvers<void>();
          const held = work(actor, async (tx) => {
            assert.deepEqual(
              (await tx`select app.current_premium_ai_access() result`)[0]
                .result,
              { premium: true, revision: 1 },
            );
            locked.resolve();
            await release.promise;
          });
          await locked.promise;
          let finished = false;
          const revoke = assign(actor, 1, false).then((value) => {
            finished = true;
            return value;
          });
          try {
            // Observe a real SQL lock wait, rather than relying on a short timer.
            let waiting = false;
            const deadline = Date.now() + 5000;
            while (!waiting && Date.now() < deadline) {
              const [r] =
                await admin`select exists(select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%app.set_premium_ai_access%') waiting`;
              waiting = r.waiting;
              if (!waiting)
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            assert.equal(
              waiting,
              true,
              "revoke must wait on the admitted transaction",
            );
            assert.equal(finished, false);
          } finally {
            release.resolve();
            await held;
          }
          assert.equal((await revoke).revision, 2);
          assert.deepEqual(await access(actor), {
            premium: false,
            revision: 2,
          });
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
