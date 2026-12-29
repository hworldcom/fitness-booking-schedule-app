import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";
import { parseGroupSessionResult } from "@/domain/group-sessions";
import { publicGroupSessionRecord } from "@/server/db/group-sessions/repository";
import {
  publicCatalogBatch,
  publicSessionCatalogRecord,
} from "@/server/db/coaches/public-session-catalog-repository";
import {
  privateSummaryBatch,
  typedPrivateScheduleSummaryRecord,
} from "@/server/db/coaches/private-schedule-summary-repository";

const url = process.env.DATABASE_TEST_URL;
if (
  !url ||
  !/^postgresql:\/\/[^/]+@127\.0\.0\.1:55322\/mov427_[a-f0-9]{32}$/.test(url) ||
  !process.env.DATABASE_URL ||
  new URL(url).pathname !== new URL(process.env.DATABASE_URL).pathname ||
  new URL(process.env.DATABASE_URL).host !== "127.0.0.1:55322"
)
  throw Error("Run the isolated current database suite.");

test("the public website selects six events after filtering audience, expiry, classes and 421 earlier unrelated events", async () => {
  const db = postgres(url, { max: 1, prepare: false, onnotice() {} });
  const slug = "sam-lee";
  try {
    await db.begin(async (tx) => {
      await tx`
      with dates as materialized (
        select gen_random_uuid() id, p.run_id, p.profile_id, l.id as venue, n,
          ((current_date + case when n<0 then 3 when n<=3 then 4 else 5 end) + time '12:00') at time zone 'UTC' as starts
        from generate_series(-421,11) n
        join app.coach_profiles p on p.public_slug = case when n<0 then 'daniel-park' else 'sam-lee' end
        join app.coach_training_locations l on l.profile_id=p.profile_id and l.run_id=p.run_id and l.is_primary
      )
      insert into app.coach_group_sessions(id,run_id,coach_profile_id,slug,title,description,discipline,intended_level,
        training_location_id,venue_snapshot,starts_at,ends_at,decision_deadline_at,minimum_participants,maximum_participants,price_cents,status,published_at,audience)
      select id,run_id,profile_id,'group-'||replace(id::text,'-',''),'Test event '||n,'Fixture','Boxing','All',
        venue,jsonb_build_object('id',venue,'name','Gym','label','Berlin','kind','gym','latitude',52,'longitude',13),
        starts,starts+interval '1 hour',case when n=1 then now()-interval '1 hour' else starts-interval '1 day' end,
        1,10,2500,case when n=2 then 'draft' else 'open' end,case when n<>2 then now()-interval '2 hours' end,
        case when n=0 then 'community' else 'everyone' end
      from dates`;
      await tx`insert into app.coach_group_series(id,weekdays,until_date,deadline_hours)
      select id,array[1]::smallint[],current_date+10,24 from app.coach_group_sessions where title='Test event 3'`;
    });
    const expected =
      await db`select slug from app.coach_group_sessions where title like 'Test event %' and split_part(title,' ',3)::int>=4 order by starts_at,slug collate "C" limit 6`;
    assert.equal(expected.length, 6);
    const guest = await publicGroupSessionRecord({ action: "website", slug });
    assert.ok(guest && "items" in guest);
    assert.deepEqual(
      guest.items.map((item) => item.slug),
      expected.map((row) => row.slug),
    );
    assert.equal(guest.nextCursor, null);
    assert.equal(
      (
        await db`select count(*)::int as count from app.coach_group_sessions where title like 'Test event -%'`
      )[0].count,
      421,
    );
    await db.begin(async (tx) => {
      const auth = randomUUID();
      await tx`insert into auth.users(id,is_sso_user,is_anonymous) values(${auth}::uuid,false,false)`;
      const [actor] =
        await tx`select * from app.enroll_application_identity(${auth}::uuid,'Test Member')`;
      await tx`insert into app.coach_community_memberships(run_id,coach_profile_id,member_profile_id,active,revision,last_expected_revision,last_operation)
      select run_id,profile_id,${actor.identity_profile_id},true,1,0,gen_random_uuid() from app.coach_profiles where public_slug=${slug}`;
      await tx`set local role app_runtime`;
      await tx`set local app.group_session_management = 'off'`;
      await tx`select set_config('app.current_auth_user_id',${auth},true),set_config('app.current_profile_id',${actor.identity_profile_id},true),set_config('app.current_run_id',${actor.identity_run_id},true),set_config('app.current_run_role','member',true)`;
      const [member] =
        await tx`select app.public_coach_events(${slug}) as page`;
      const page = parseGroupSessionResult("public-list", member.page);
      assert.equal(page.items[0].audience, "community");
      assert.equal(page.items.length, 6);
      assert.equal(
        (
          await tx`select current_setting('app.group_session_management',true) as flag`
        )[0].flag,
        "off",
      );
    });
    await db`update app.coach_profiles set visibility='hidden' where public_slug=${slug}`;
    assert.deepEqual(
      await publicGroupSessionRecord({ action: "website", slug }),
      { items: [], nextCursor: null },
    );
  } finally {
    await db.end();
  }
});

test("batched public catalogs and private day counts match authorized single-coach reads", async () => {
  const slugs = ["daniel-park", "nora-klein"];
  const catalogs = await publicCatalogBatch(slugs);
  const [summaries, reversed] = await Promise.all([
    privateSummaryBatch(slugs),
    privateSummaryBatch([...slugs].reverse()),
  ]);
  assert.deepEqual(reversed, summaries);
  for (const slug of slugs) {
    assert.deepEqual(
      catalogs.get(slug),
      await publicSessionCatalogRecord(slug),
    );
    assert.deepEqual(
      summaries.get(slug),
      await typedPrivateScheduleSummaryRecord(slug),
    );
  }
});
