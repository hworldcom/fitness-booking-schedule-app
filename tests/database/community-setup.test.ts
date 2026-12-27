import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_TEST_URL;
const ownedDatabase = Boolean(
  databaseUrl &&
  /^(?:postgresql|postgres):\/\/[^/]+@127\.0\.0\.1:55322\/mov484_setup_[a-f0-9]{12}$/u.test(
    databaseUrl,
  ),
);

test(
  "community setup writes and reads stay with the verified owner and dataset",
  {
    skip: ownedDatabase
      ? false
      : "Requires a migrated, owned community setup rehearsal database.",
  },
  async () => {
    const db = postgres(databaseUrl!, {
      max: 3,
      prepare: false,
      onnotice() {},
    });
    try {
      async function enroll(name: string) {
        const auth = randomUUID();
        await db`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
          values (${auth}::uuid,${auth + "@fixture.test"},now(),false,false)`;
        const [row] = await db`
          select identity_profile_id as profile, identity_run_id as run
          from app.enroll_application_identity(${auth}::uuid, ${name})
        `;
        return { auth, profile: String(row.profile), run: String(row.run) };
      }

      const owner = await enroll("Community owner fixture");
      const other = await enroll("Another member fixture");
      const isolatedRun = randomUUID();
      await db`insert into app.demo_runs
        (id,slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at)
        values (${isolatedRun}::uuid,${"setup-" + isolatedRun},'Private setup fixture',
          'active','private',current_date,now(),now()+interval '1 day')`;
      await db`insert into app.demo_run_participants
        select (jsonb_populate_record(null::app.demo_run_participants,
          to_jsonb(p) || jsonb_build_object('run_id',${isolatedRun}::text))).*
        from app.demo_run_participants p
        where p.run_id=${owner.run}::uuid and p.profile_id=${owner.profile}::uuid`;

      const asActor = (
        person: typeof owner,
        work: (tx: postgres.TransactionSql) => Promise<unknown>,
      ) =>
        db.begin(async (tx) => {
          await tx.unsafe("set local role app_runtime");
          await tx`select set_config('app.current_auth_user_id',${person.auth},true),
            set_config('app.current_profile_id',${person.profile},true),
            set_config('app.current_run_id',${person.run},true),
            set_config('app.current_run_role','member',true)`;
          return work(tx);
        });

      const id = randomUUID();
      const name = "New private community";
      const create = (
        kind = "coach",
        nameToSave = name,
        setupId = id,
        person = owner,
      ) =>
        asActor(person, async (tx) => {
          const [row] =
            await tx`select app.create_community_setup_with_workspace(${setupId}::uuid,${kind},${nameToSave}) as id`;
          return row.id;
        });
      const prepareWorkspace = (person: typeof owner, setupId: string) =>
        asActor(person, async (tx) => {
          const [row] =
            await tx`select app.prepare_community_booking_workspace(${setupId}::uuid) as id`;
          return row.id as string | null;
        }) as Promise<string | null>;
      const readWorkspace = (person: typeof owner, workspaceId: string) =>
        asActor(person, async (tx) => [
          ...(await tx`select * from app.current_owned_community_booking_workspace(${workspaceId}::uuid)`),
        ]);
      const read = (
        person: typeof owner,
        setupId: string | null,
        after: string | null = null,
      ) =>
        asActor(person, async (tx) => [
          ...(await tx`select * from app.current_community_setups(${setupId}::uuid,${after}::uuid)`),
        ]);

      assert.deepEqual(await read(owner, null), []);
      assert.deepEqual(await Promise.all([create(), create()]), [id, id]);
      assert.equal(await create("gym"), null);
      assert.deepEqual(await read(owner, id), [{ id, kind: "coach", name }]);
      assert.deepEqual(await read(owner, null), [{ id, kind: "coach", name }]);
      assert.deepEqual(await read(owner, null, id), []);
      assert.deepEqual(await read(other, id), []);
      assert.deepEqual(await read(other, null), []);
      assert.equal(await prepareWorkspace(other, id), null);
      const workspace = await prepareWorkspace(owner, id);
      assert.ok(workspace);
      assert.notEqual(workspace, id);
      assert.deepEqual(await readWorkspace(owner, workspace), [
        { workspace_id: workspace, setup_id: id, name, kind: "coach" },
      ]);
      assert.deepEqual(await readWorkspace(other, workspace), []);
      assert.equal(
        await create("coach", "Other owner's community", id, other),
        id,
      );
      const otherWorkspace = await prepareWorkspace(other, id);
      assert.ok(otherWorkspace);
      assert.notEqual(otherWorkspace, workspace);
      assert.deepEqual(await readWorkspace(owner, otherWorkspace), []);
      const ownerInAnotherDataset = { ...owner, run: isolatedRun };
      await assert.rejects(read(ownerInAnotherDataset, id), { code: "42501" });
      await assert.rejects(read({ ...owner, profile: other.profile }, id), {
        code: "42501",
      });

      const otherId = randomUUID();
      assert.equal(
        await create("gym", "Separate gym community", otherId),
        otherId,
      );
      const nextWorkspace = await prepareWorkspace(owner, otherId);
      assert.ok(nextWorkspace);
      assert.notEqual(nextWorkspace, workspace);
      assert.deepEqual(
        await Promise.all([
          prepareWorkspace(owner, id),
          prepareWorkspace(owner, id),
        ]),
        [workspace, workspace],
      );
      assert.equal(((await read(owner, null)) as unknown[]).length, 2);
      const savedBeforeWorkspace = randomUUID();
      await asActor(
        owner,
        async (tx) => tx`
        select app.create_community_setup(${savedBeforeWorkspace}::uuid, 'coach', 'Earlier community setup')
      `,
      );
      const [continued, retried] = await Promise.all([
        prepareWorkspace(owner, savedBeforeWorkspace),
        prepareWorkspace(owner, savedBeforeWorkspace),
      ]);
      assert.ok(continued);
      assert.equal(continued, retried);
      assert.notEqual(continued, workspace);
      await assert.rejects(create("other", name, randomUUID()), {
        code: "23514",
      });
      await assert.rejects(create("coach", "  ", randomUUID()), {
        code: "23514",
      });
      await assert.rejects(
        asActor(
          owner,
          async (tx) => tx`select * from app.community_setup_drafts`,
        ),
        { code: "42501" },
      );
      await assert.rejects(
        db.begin(async (tx) => {
          await tx.unsafe("set local role authenticated");
          return tx`select * from app.current_community_setups(null,null)`;
        }),
        { code: "42501" },
      );
      await assert.rejects(
        asActor(
          owner,
          async (tx) => tx`select * from app.community_booking_workspaces`,
        ),
        { code: "42501" },
      );

      const [legacy] = await db`select
        (select count(*)::int from app.coach_profiles where profile_id=${owner.profile}::uuid) as coaches,
        (select count(*)::int from app.gym_community_applications where profile_id=${owner.profile}::uuid) as gyms`;
      assert.deepEqual(legacy, { coaches: 0, gyms: 0 });

      await db`update app.demo_runs set status='retired',retired_at=now() where id=${owner.run}::uuid`;
      await db`update app.demo_runs set catalogue_visibility='public' where id=${isolatedRun}::uuid`;
      assert.deepEqual(await read(ownerInAnotherDataset, id), []);
      assert.deepEqual(await read(ownerInAnotherDataset, null), []);
      assert.deepEqual(
        await readWorkspace(ownerInAnotherDataset, workspace),
        [],
      );
      assert.equal(await prepareWorkspace(ownerInAnotherDataset, id), null);
      await assert.rejects(read(owner, id), { code: "42501" });
      await db`update app.demo_run_participants set status='revoked',revoked_at=now()
        where run_id=${isolatedRun}::uuid and profile_id=${owner.profile}::uuid`;
      await assert.rejects(read(ownerInAnotherDataset, id), { code: "42501" });
      await assert.rejects(create(), { code: "42501" });
      await assert.rejects(prepareWorkspace(ownerInAnotherDataset, id), {
        code: "42501",
      });
    } finally {
      await db.end();
    }
  },
);
