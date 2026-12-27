import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import {
  groupPriceMode,
  parseGroupSessionResult,
  type GroupDraftInput,
} from "@/domain/group-sessions";
import type { AuthorizedActor } from "@/server/authorization/contracts";

const url = process.env.DATABASE_TEST_URL;
const isolated =
  !!url &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov493_[a-f0-9]{12}_(fresh|upgrade)$/.test(
    url,
  );

test(
  "coach event donations and capacity use the real registration and publication authority",
  { skip: !isolated },
  async () => {
    const db = postgres(url!, { max: 8, prepare: false, onnotice() {} });

    async function enroll(name: string): Promise<AuthorizedActor> {
      const authUserId = randomUUID();
      await db`insert into auth.users(id,is_sso_user,is_anonymous)
      values(${authUserId}::uuid,false,false)`;
      const [identity] =
        await db`select * from app.enroll_application_identity(${authUserId}::uuid,${name})`;
      return {
        authUserId,
        profileId: identity.identity_profile_id,
        runId: identity.identity_run_id,
        runRole: "member",
      };
    }

    function asActor<T>(
      actor: AuthorizedActor,
      work: (tx: postgres.TransactionSql) => Promise<T>,
    ) {
      return db.begin(async (tx) => {
        await tx.unsafe("set local role app_runtime");
        await tx`select set_config('app.current_auth_user_id',${actor.authUserId},true),
        set_config('app.current_profile_id',${actor.profileId},true),
        set_config('app.current_run_id',${actor.runId},true),
        set_config('app.current_run_role','member',true)`;
        return work(tx);
      }) as Promise<T>;
    }

    const command = (
      actor: AuthorizedActor,
      action: string,
      args: Record<string, unknown>,
    ) =>
      asActor(
        actor,
        async (tx) =>
          (
            await tx`select app.group_session_command(${action},${tx.json(args as postgres.JSONValue)}) result`
          )[0].result,
      );

    try {
      const coach = await enroll("Donation Event Coach");
      const [first, second] = await Promise.all([
        enroll("Event First Athlete"),
        enroll("Event Second Athlete"),
      ]);
      await asActor(coach, async (tx) => {
        await tx`select app.submit_owned_coach_application()`;
        await tx`select app.save_owned_coach_application_contact(
        0, '{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb
      )`;
        await tx`select app.upsert_owned_coach_profile(
        'Donation Event Coach','Disposable coach for real event terms and registration checks.',
        array['Boxing'],'Europe/Berlin','hidden','40000000-0000-4000-8000-000000000001'::uuid,
        null,null,null,null,null
      )`;
      });
      await db`select app.review_coach_application(${coach.profileId}::uuid,
      'pending','approved','Disposable fixture approval','database-test','movx-identity-application-v1')`;
      await db`update app.coach_profiles set visibility='visible' where profile_id=${coach.profileId}::uuid`;
      const [venue] =
        await db`select id from app.coach_training_locations where profile_id=${coach.profileId}::uuid and is_primary`;
      const start = new Date();
      start.setUTCDate(start.getUTCDate() + 8);
      start.setUTCHours(12, 0, 0, 0);
      const hour = 3600000;
      const input: GroupDraftInput = {
        id: randomUUID(),
        expectedRevision: null,
        title: "Donation and no capacity limit",
        description: "",
        discipline: "Boxing",
        intendedLevel: "All levels",
        locationId: venue.id,
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + hour).toISOString(),
        decisionDeadlineAt: new Date(start.getTime() - hour).toISOString(),
        minimumParticipants: 2,
        maximumParticipants: null,
        priceCents: 0,
        priceMode: "donation",
      };

      const saved = await command(coach, "save-draft", input);
      assert.equal(saved.session.priceMode, "donation");
      assert.equal(saved.session.maximumParticipants, null);
      assert.equal(
        (await command(coach, "save-draft", input)).session.revision,
        saved.session.revision,
      );
      await assert.rejects(
        command(coach, "save-draft", { ...input, priceMode: "free" }),
      );
      await assert.rejects(command(first, "save-draft", input));
      const minimum = await command(coach, "save-draft", {
        ...input,
        expectedRevision: saved.session.revision,
        priceCents: 1250,
      });
      assert.equal(minimum.session.priceCents, 1250);
      const publish = (id: string, revision: number) =>
        asActor(
          coach,
          async (tx) =>
            (
              await tx`select app.publish_group_session(${id}::uuid,${revision}) result`
            )[0].result,
        );
      assert.equal(
        (await publish(input.id, minimum.session.revision)).outcome,
        "published",
      );

      const detail = await db.begin(async (tx) => {
        await tx.unsafe("set local role app_runtime");
        return (
          await tx`select app.public_group_sessions('detail', ${tx.json({ slug: minimum.session.slug })}) result`
        )[0].result;
      });
      const parsed = parseGroupSessionResult("public-detail", detail).session;
      assert.ok(parsed);
      assert.equal(parsed.maximumParticipants, null);
      assert.equal(parsed.canJoin, true);
      assert.equal(parsed.priceMode, "donation");
      assert.equal(parsed.priceCents, 1250);
      await assert.rejects(
        db`update app.coach_group_sessions set is_donation=false where id=${input.id}`,
      );
      const join = (actor: AuthorizedActor, id: string) =>
        command(actor, "join", { id, registrationId: randomUUID() });
      assert.equal(
        (await join(first, input.id)).registration.status,
        "pending",
      );
      assert.equal(
        (await join(second, input.id)).registration.status,
        "pending",
      );
      assert.equal(
        (await command(coach, "detail", { id: input.id })).session.canConfirm,
        false,
      );

      // Check an unlimited event past the previous 100-person projection ceiling.
      for (let index = 2; index < 101; index++) {
        const athlete = await enroll("Donation Test Athlete " + index);
        await join(athlete, input.id);
      }
      const after = parseGroupSessionResult(
        "detail",
        await command(coach, "detail", { id: input.id }),
      ).session;
      assert.equal(after.participantCount, 101);
      assert.equal(after.approvedParticipantCount, 0);

      const finite = {
        ...input,
        id: randomUUID(),
        minimumParticipants: 1,
        maximumParticipants: 1,
        startsAt: new Date(start.getTime() + 3 * hour).toISOString(),
        endsAt: new Date(start.getTime() + 4 * hour).toISOString(),
        priceCents: 2200,
        priceMode: "paid",
      };
      const limited = await command(coach, "save-draft", finite);
      assert.equal(
        groupPriceMode(limited.session.priceCents, limited.session.priceMode),
        "paid",
      );
      assert.equal(
        (await publish(finite.id, limited.session.revision)).outcome,
        "published",
      );
      const attempts = await Promise.allSettled([
        join(first, finite.id),
        join(second, finite.id),
      ]);
      assert.equal(
        attempts.filter((attempt) => attempt.status === "fulfilled").length,
        1,
      );
      assert.equal(
        (await command(coach, "detail", { id: finite.id })).session
          .participantCount,
        1,
      );
    } finally {
      await db.end();
    }
  },
);
