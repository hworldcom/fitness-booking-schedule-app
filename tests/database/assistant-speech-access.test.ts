import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { createDatabaseConnection } from "@/server/db/client";
import { parseDatabaseUrl } from "@/server/db/config";
import { currentSpeechAccess } from "@/server/db/assistant/speech-access-repository";
import {
  assistantBudgetStatus,
  assistantPremium,
} from "@/server/db/assistant/repository";
import {
  ActorContextRejectedError,
  currentActorProjection,
  withActorDatabaseContext,
} from "@/server/db/authorization/repository";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import {
  currentApplicationProfile,
  currentOrdinaryApplicationProfile,
} from "@/server/db/identity/repository";

const url = process.env.DATABASE_TEST_URL,
  allowed =
    !!url &&
    /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov354_[a-f0-9]{12}_access$/.test(
      url,
    );
test(
  "consolidated speech access matches existing SQL authority on a restricted runtime connection",
  { skip: !allowed },
  async (t) => {
    const runtimeUrl = new URL(process.env.SPEECH_ACCESS_TEST_URL!);
    assert.equal(runtimeUrl.hostname, "127.0.0.1");
    assert.equal(runtimeUrl.port, "55322");
    assert.equal(runtimeUrl.pathname, new URL(url!).pathname);
    assert.match(runtimeUrl.username, /^mov354_runtime_[a-f0-9]{12}$/);
    const admin = postgres(url!, { max: 1, prepare: false, onnotice() {} }),
      runtime = createDatabaseConnection(parseDatabaseUrl(runtimeUrl.href));
    const read = (actor: AuthorizedActor, readiness = true) =>
      withActorDatabaseContext(
        actor,
        (tx) => currentSpeechAccess(tx, actor, readiness),
        runtime,
      );
    const legacy = (actor: AuthorizedActor, readiness = true) =>
      withActorDatabaseContext(
        actor,
        async (tx) => ({
          coachStatus: (await currentActorProjection(tx, actor)).coachAccess
            .status,
          premium: await assistantPremium(tx),
          ...(readiness
            ? { budgetState: (await assistantBudgetStatus(tx)).state }
            : {}),
        }),
        runtime,
      );
    const enroll = async (approve = true): Promise<AuthorizedActor> => {
      const auth = randomUUID();
      await admin`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth},${`mov354-${auth}@example.test`},now(),false,false)`;
      const [row] =
        await admin`select * from app.enroll_application_identity(${auth}::uuid,'Speech access fixture','Speech access fixture',${"qa_" + auth.replaceAll("-", "").slice(0, 12)})`;
      const actor = {
        authUserId: auth,
        profileId: String(row.identity_profile_id),
        runId: String(row.identity_run_id),
        runRole: "member" as const,
      };
      await withActorDatabaseContext(
        actor,
        async (tx) => {
          await tx.execute(sql`select app.submit_owned_coach_application()`);
          await tx.execute(
            sql`select app.save_owned_coach_application_contact(0,'{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`,
          );
          await tx.execute(
            sql`select app.upsert_owned_coach_profile('Speech access fixture','A disposable coach for speech access query validation.',array['Boxing'],'Europe/Berlin','hidden',null,'Disposable Berlin fixture',52.51,13.4,'manual',null)`,
          );
        },
        runtime,
      );
      if (approve)
        await admin`select app.review_coach_application(${actor.profileId}::uuid,'pending','approved','Isolated speech access approval.','database-test','movx-identity-application-v1')`;
      return actor;
    };
    const premium = (
      actor: AuthorizedActor,
      revision: number,
      enabled: boolean,
    ) =>
      admin`select app.set_premium_ai_access(${actor.profileId}::uuid,${actor.runId}::uuid,${actor.authUserId}::uuid,${randomUUID()}::uuid,${revision},${enabled},'Disposable access fixture','MOV-354 rehearsal')`;
    try {
      // The schema-only clone intentionally has no retained control/policy rows.
      // Re-create the default control rows inside this exact disposable target.
      await admin`insert into app.ai_budget_control(singleton) values(true)`;
      const [currencySchema] = await admin`
        select to_regclass('app.ai_budget_currency_control') is not null as installed`;
      if (currencySchema.installed)
        await admin`insert into app.ai_budget_currency_control(singleton) values(true)`;
      await admin`insert into app.demo_runs(slug,name,status,catalogue_visibility,schedule_anchor_date,starts_at,ends_at) values(${"mov354-" + randomUUID()},'Isolated speech access catalogue','active','public',current_date,now(),now()+interval '30 days')`;
      const owner = await enroll(),
        other = await enroll(),
        pending = await enroll(false);
      await premium(owner, 0, true);
      await premium(other, 0, true);
      await premium(pending, 0, true);
      await t.test(
        "draft identity requires a current ordinary session for the enrolled account",
        async () => {
          const subject = owner.authUserId,
            ordinary = randomUUID(),
            recovery = randomUUID();
          for (const id of [ordinary, recovery])
            await admin`insert into auth.sessions(id,user_id,created_at,updated_at) values(${id}::uuid,${subject}::uuid,now(),now())`;
          const identity = (id: string, authUserId = subject) =>
            currentOrdinaryApplicationProfile(authUserId, id, runtime);
          const grant = async (id: string, purpose: string) => {
            const [row] = await runtime.queryClient`
              select app.grant_application_auth_session(${subject}::uuid,${id}::uuid,${purpose},'/sessions',null) result`;
            assert.equal(row.result, true);
          };
          assert.equal(await identity(ordinary), null);
          await grant(ordinary, "ordinary");
          await grant(recovery, "recovery");
          const profile = await currentApplicationProfile(subject, runtime);
          assert.equal(profile?.profileId, owner.profileId);
          assert.deepEqual(await identity(ordinary), profile);
          assert.equal(await identity(ordinary, other.authUserId), null);
          assert.equal(await identity(recovery), null);
          await runtime.queryClient`select app.revoke_application_auth_sessions(${subject}::uuid,${ordinary}::uuid)`;
          assert.equal(await identity(ordinary), null);
        },
      );
      await t.test(
        "initial/final results match the existing full projection and authority functions",
        async () => {
          for (const actor of [owner, other, pending])
            for (const readiness of [true, false])
              assert.deepEqual(
                await read(actor, readiness),
                await legacy(actor, readiness),
              );
          assert.equal((await read(owner)).coachStatus, "approved");
          assert.equal((await read(pending)).coachStatus, "pending");
          assert.equal((await read(owner)).premium, true);
          assert.equal((await read(owner)).budgetState, "unavailable");
        },
      );
      await t.test(
        "fresh reads observe Premium revocation and coach suspension",
        async () => {
          await premium(owner, 1, false);
          assert.deepEqual(await read(owner), await legacy(owner));
          assert.equal((await read(owner, false)).premium, false);
          assert.equal((await read(owner)).budgetState, "premium-required");
          await premium(owner, 2, true);
          await admin`select app.review_coach_application(${owner.profileId}::uuid,'approved','suspended','Isolated speech access suspension.','database-test','movx-identity-application-v1')`;
          assert.deepEqual(
            await read(owner, false),
            await legacy(owner, false),
          );
          assert.equal((await read(owner, false)).coachStatus, "suspended");
        },
      );
      await t.test(
        "forged subject/profile/dataset/role fail the actor boundary",
        async () => {
          for (const patch of [
            { authUserId: other.authUserId },
            { profileId: other.profileId },
            { runId: randomUUID() },
            { runRole: "operator" as const },
          ])
            await assert.rejects(
              read({ ...owner, ...patch }),
              ActorContextRejectedError,
            );
          const [state] =
            await runtime.queryClient`select nullif(current_setting('app.current_profile_id',true),'') profile`;
          assert.equal(state.profile, null);
        },
      );
      await t.test(
        "readiness uses current budget policy and final access does not depend on it",
        async () => {
          const [control] = await admin`select * from app.ai_budget_control`;
          const config = {
            enabled: true,
            environment: "local-test",
            provider: "fixture",
            model: "fixture-text",
            tier: "standard",
            currency: "USD",
            features: "text-tokens",
            inputPerMillion: 0.2,
            outputPerMillion: 0.4,
            eurPerCurrencyUnit: 2,
            extrasMultiplierPpm: 2000000,
            fixedNanoeur: 0,
            monthlyOverheadNanoeur: 0,
            validUntil: new Date(Date.now() + 3600000).toISOString(),
            reviewReference: "MOV-354 isolated access fixture",
            fxReference: "fixture-no-fx",
            extrasReference: "fixture-extras",
            fundingReference: "fixture-no-funding",
            topologyReference: "fixture-single-environment",
          };
          await admin`select app.set_ai_budget_policy(${randomUUID()}::uuid,${control.revision},${admin.json(config)}::jsonb)`;
          assert.equal((await read(other)).budgetState, "ready");
          assert.deepEqual(await read(other), await legacy(other));
          const [next] = await admin`select * from app.ai_budget_control`;
          await admin`select app.set_ai_budget_policy(${randomUUID()}::uuid,${next.revision},${admin.json({ ...config, monthlyOverheadNanoeur: 5000000000 })}::jsonb)`;
          assert.equal((await read(other)).budgetState, "exhausted");
          assert.deepEqual(await read(other), await legacy(other));
          const [exhausted] = await admin`select * from app.ai_budget_control`;
          await admin`select app.set_ai_budget_policy(${randomUUID()}::uuid,${exhausted.revision},${admin.json({ enabled: false })}::jsonb)`;
          assert.equal((await read(other)).budgetState, "unavailable");
          assert.deepEqual(await read(other, false), {
            coachStatus: "approved",
            premium: true,
          });
        },
      );
    } finally {
      await Promise.all([
        admin.end({ timeout: 1 }),
        runtime.queryClient.end({ timeout: 1 }),
      ]);
    }
  },
);
