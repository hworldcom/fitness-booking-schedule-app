import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_TEST_URL;
if (
  !databaseUrl ||
  !["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname)
)
  throw new Error("Gym engagement tests require loopback DATABASE_TEST_URL.");

test("gym following, approval and messages stay within their owner and visitor scope", async () => {
  const db = postgres(databaseUrl, { max: 1, prepare: false, onnotice() {} });
  const rollback = new Error("Discard owned gym fixtures");
  try {
    await db.begin(async (tx) => {
      async function actor(name: string) {
        const auth = randomUUID();
        await tx`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${auth}::uuid,${auth + "@fixture.test"},now(),false,false)`;
        const [p] =
          await tx`select * from app.enroll_application_identity(${auth}::uuid,${name})`;
        return {
          auth,
          profile: p.identity_profile_id as string,
          run: p.identity_run_id as string,
        };
      }
      const owner = await actor("Gym owner fixture"),
        visitor = await actor("Gym visitor fixture"),
        other = await actor("Unrelated visitor fixture");
      const gym = randomUUID();
      await tx`insert into app.gym_community_applications(id,run_id,profile_id,status,published,name,description,disciplines,location_label,latitude,longitude,phone_number)
        values(${gym}::uuid,${owner.run}::uuid,${owner.profile}::uuid,'approved',true,'Gym engagement fixture','Disposable Berlin gym profile used to prove membership and message privacy.',array['Boxing'],'Berlin',52.52,13.4,'+12025550129')`;
      const as = async (person: typeof owner) => {
        await tx.unsafe("set local role app_runtime");
        await tx`select set_config('app.current_auth_user_id',${person.auth},true),set_config('app.current_profile_id',${person.profile},true),set_config('app.current_run_id',${person.run},true),set_config('app.current_run_role','member',true)`;
      };
      const state = async () =>
        (await tx`select app.gym_community_state(${gym}::uuid) value`)[0].value;
      const change = async (
        intent: string,
        revision: number,
        member: string | null = null,
        command = randomUUID(),
      ) =>
        (
          await tx`select app.change_gym_community(${gym}::uuid,${member}::uuid,${intent},${revision},${command}::uuid) value`
        )[0].value;
      const roster = async () =>
        (await tx`select app.gym_community_roster(${gym}::uuid) value`)[0]
          .value;
      const thread = async (member: string | null = null) =>
        (
          await tx`select app.gym_message_thread(${gym}::uuid,${member}::uuid) value`
        )[0].value;
      const chats = async () =>
        (await tx`select app.current_gym_chat_contacts() value`)[0].value;
      const send = async (
        text: string,
        member: string | null = null,
        id = randomUUID(),
      ) =>
        (
          await tx`select app.send_gym_message(${gym}::uuid,${member}::uuid,${id}::uuid,${text}) value`
        )[0].value;

      await tx.unsafe("set local role app_runtime");
      assert.equal(await state(), null);
      assert.equal(await chats(), null);
      assert.equal(await send("Guest message"), "unavailable");
      await as(visitor);
      assert.deepEqual(await state(), {
        owner: false,
        following: false,
        membership: "none",
        revision: 0,
      });
      const follow = randomUUID();
      assert.equal(await change("follow", 0, null, follow), "saved");
      assert.equal(await change("follow", 0, null, follow), "saved");
      assert.equal(await change("unfollow", 0, null, follow), "conflict");
      assert.equal(await change("request", 1), "saved");
      assert.deepEqual(await state(), {
        owner: false,
        following: true,
        membership: "pending",
        revision: 2,
      });
      assert.equal(await roster(), null);
      assert.equal(await change("approve", 2, visitor.profile), "unavailable");
      assert.equal(
        (await chats()).some((chat: { gymId: string }) => chat.gymId === gym),
        false,
      );
      const question = randomUUID();
      assert.equal(
        await send("Is boxing suitable for a first class?", null, question),
        "saved",
      );
      assert.equal(
        await send("Is boxing suitable for a first class?", null, question),
        "saved",
      );
      assert.equal(await send("Different text", null, question), "conflict");
      assert.equal((await thread()).messages.length, 1);
      const visitorChat = (await chats()).find(
        (chat: { gymId: string }) => chat.gymId === gym,
      );
      assert.equal(visitorChat.memberId, null);
      assert.equal(visitorChat.name, "Gym engagement fixture");
      assert.deepEqual(Object.keys(visitorChat).sort(), [
        "gymId",
        "lastAt",
        "memberId",
        "name",
      ]);
      await as(other);
      assert.equal(await roster(), null);
      assert.deepEqual((await thread()).messages, []);
      assert.equal(await thread(visitor.profile), null);
      assert.equal(
        (await chats()).some((chat: { gymId: string }) => chat.gymId === gym),
        false,
      );
      await as(owner);
      assert.equal((await roster())[0].id, visitor.profile);
      assert.equal(await change("approve", 2, visitor.profile), "saved");
      assert.equal(
        await send("Unrequested owner outreach", other.profile),
        "unavailable",
      );
      assert.equal(
        await send("Yes, the class welcomes beginners.", visitor.profile),
        "saved",
      );
      const [inbox] =
        await tx`select app.gym_message_inbox(${gym}::uuid) value`;
      assert.equal(inbox.value[0].id, visitor.profile);
      const ownerChat = (await chats()).find(
        (chat: { gymId: string }) => chat.gymId === gym,
      );
      assert.equal(ownerChat.memberId, visitor.profile);
      assert.equal(ownerChat.name, "Gym visitor fixture");
      await as(visitor);
      assert.equal((await thread()).messages[1].fromOwner, true);
      assert.deepEqual(await state(), {
        owner: false,
        following: true,
        membership: "approved",
        revision: 3,
      });
      assert.equal(await change("unfollow", 3), "saved");
      assert.equal((await state()).membership, "approved");
      assert.equal(await change("leave", 4), "saved");
      assert.equal((await state()).membership, "none");
      await tx.unsafe("reset role");
      await tx`update app.gym_community_applications set published=false where id=${gym}::uuid`;
      await as(visitor);
      assert.equal(await thread(), null);
      assert.equal(await state(), null);
      assert.equal(
        (await chats()).some((chat: { gymId: string }) => chat.gymId === gym),
        false,
      );
      await as(owner);
      assert.equal((await thread(visitor.profile)).messages.length, 2);
      assert.equal(
        (await chats()).some((chat: { gymId: string }) => chat.gymId === gym),
        true,
      );
      const [grants] =
        await tx`select has_table_privilege('app_runtime','app.gym_private_messages','select') direct_read,
        has_function_privilege('anon','app.gym_message_thread(uuid,uuid)','execute') guest_thread,
        has_function_privilege('anon','app.current_gym_chat_contacts()','execute') guest_inbox`;
      assert.deepEqual(grants, {
        direct_read: false,
        guest_thread: false,
        guest_inbox: false,
      });
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await db.end({ timeout: 1 });
  }
});
