import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import {
  currentAccountDetailsRecord,
  saveAccountDetailsRecord,
} from "@/server/db/account/repository";
import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import { saveOwnedCoachApplicationContact } from "@/server/db/coaches/application-contact-repository";
import { submitOwnedCoachApplicationRecord } from "@/server/db/coaches/application-repository";
import {
  confirmCoachPublicHandleRecord,
  ownedCoachPublicHandleRecord,
  publicCoachHandleRecord,
} from "@/server/db/coaches/public-url-repository";
import { upsertOwnedCoachProfileRecord } from "@/server/db/coaches/repository";
import { completeApplicationRegistration } from "@/server/db/identity/repository";

const connection = process.env.DATABASE_TEST_URL;
const isolated =
  connection &&
  new URL(connection).hostname === "127.0.0.1" &&
  /^\/dev0331_[0-9a-f]{12}_upgrade$/.test(new URL(connection).pathname);

test(
  "a confirmed coach keeps only the replacement username and releases the previous claim",
  { skip: !isolated },
  async () => {
    const admin = postgres(connection!, { max: 1, prepare: false, ssl: false });
    const runtimeUrl = new URL(connection!);
    runtimeUrl.username = "repx_runtime_login";
    runtimeUrl.password = "postgres";
    process.env.DATABASE_URL = runtimeUrl.toString();
    const work = <T>(
      actor: AuthorizedActor,
      fn: Parameters<typeof withActorDatabaseContext<T>>[1],
    ) => withActorDatabaseContext(actor, fn);

    async function enroll(username: string) {
      const authUserId = randomUUID();
      await admin`insert into auth.users(id, is_sso_user, is_anonymous) values(${authUserId}::uuid, false, false)`;
      const result = await completeApplicationRegistration(authUserId, {
        username,
        fullName: "Private Rename Fixture",
        displayName: "Rename Fixture Coach",
      });
      assert.ok(result);
      return {
        authUserId,
        profileId: result.profileId,
        runId: result.runId,
        runRole: "member",
      } satisfies AuthorizedActor;
    }

    async function rename(actor: AuthorizedActor, username: string | null) {
      const current = await work(actor, currentAccountDetailsRecord);
      assert.equal(current.status, "ready");
      return work(actor, (tx) =>
        saveAccountDetailsRecord(tx, {
          section: "login-security",
          username,
          revision: current.details.revision,
        }),
      );
    }

    try {
      const owner = await enroll("mov407_original");
      const other = await enroll("mov407_taken");
      const another = await enroll("mov407_another");
      await work(owner, submitOwnedCoachApplicationRecord);
      await work(owner, (tx) =>
        saveOwnedCoachApplicationContact(
          tx,
          {
            phoneNumber: "+4915123456789",
            instagramUrl: null,
            facebookUrl: null,
            linkedinUrl: null,
          },
          0,
        ),
      );
      const slug = await work(owner, (tx) =>
        upsertOwnedCoachProfileRecord(tx, {
          displayName: "Rename Fixture Coach",
          bio: "Private training with tailored feedback for every athlete.",
          disciplines: ["Boxing"],
          timezone: "Europe/Berlin",
          visibility: "hidden",
          selectedGymId: "40000000-0000-4000-8000-000000000001",
          independentLocation: null,
        }),
      );
      await admin`select app.review_coach_application(${owner.profileId}::uuid, 'pending', 'approved', 'Rename fixture approval.', 'database-test', 'movx-identity-application-v1')`;
      await admin`update app.coach_profiles set visibility = 'visible' where profile_id = ${owner.profileId}::uuid`;
      const before = await work(owner, ownedCoachPublicHandleRecord);
      assert.equal(before.status, "ready");
      assert.equal(before.confirmed, false);
      assert.equal(await publicCoachHandleRecord("mov407_original"), null);
      const confirmed = await work(owner, (tx) =>
        confirmCoachPublicHandleRecord(tx, "mov407_original", before.revision),
      );
      assert.equal(confirmed.status === "ready" && confirmed.confirmed, true);

      assert.deepEqual(await rename(owner, "mov407_taken"), {
        status: "username-taken",
      });
      assert.deepEqual(await publicCoachHandleRecord("mov407_original"), {
        slug,
        publicPath: "/@mov407_original",
      });
      assert.equal((await rename(owner, "mov407_replacement")).status, "ready");
      assert.equal(await publicCoachHandleRecord("mov407_original"), null);
      const handles =
        await admin`select username from app.coach_public_handles where profile_id = ${owner.profileId}::uuid`;
      assert.deepEqual(
        Array.from(handles, ({ username }) => username),
        ["mov407_replacement"],
      );
      assert.deepEqual(await publicCoachHandleRecord("mov407_replacement"), {
        slug,
        publicPath: "/@mov407_replacement",
      });
      assert.deepEqual(await publicCoachHandleRecord(slug, true), {
        slug,
        publicPath: "/@mov407_replacement",
      });
      assert.deepEqual(await rename(owner, null), {
        status: "username-required",
      });

      const claims = await Promise.all([
        rename(other, "mov407_original"),
        rename(another, "mov407_original"),
      ]);
      assert.deepEqual(claims.map(({ status }) => status).sort(), [
        "ready",
        "username-taken",
      ]);
      assert.equal(await publicCoachHandleRecord("mov407_original"), null);
      await admin`update app.coach_profiles set visibility = 'hidden' where profile_id = ${owner.profileId}::uuid`;
      assert.equal(await publicCoachHandleRecord("mov407_replacement"), null);
      assert.equal(await publicCoachHandleRecord(slug, true), null);
    } finally {
      await admin.end();
    }
  },
);
