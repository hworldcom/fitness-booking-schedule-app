import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const databaseUrl = process.env.DATABASE_TEST_URL;
const ownedDatabase = Boolean(
  databaseUrl &&
  ["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname) &&
  /^\/mov476_[a-f0-9]+$/u.test(new URL(databaseUrl).pathname),
);

test(
  "linked instructors, gym events and gym reservations use the published activity type",
  {
    skip: ownedDatabase
      ? false
      : "Requires a migrated, owned loopback MOV-476 database.",
  },
  async () => {
    const db = postgres(databaseUrl!, {
      max: 1,
      prepare: false,
      onnotice() {},
    });
    const rollback = new Error("Discard isolated gym activities");
    try {
      await assert.rejects(
        db.begin(async (tx) => {
          async function actor(name: string) {
            const auth = randomUUID();
            await tx`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
          values(${auth}::uuid,${auth + "@fixture.test"},now(),false,false)`;
            const [row] =
              await tx`select * from app.enroll_application_identity(${auth}::uuid,${name})`;
            return {
              auth,
              profile: String(row.identity_profile_id),
              run: String(row.identity_run_id),
            };
          }

          const owner = await actor("Gym owner fixture");
          const otherOwner = await actor("Second gym owner fixture");
          const coach = await actor("Instructor fixture");
          const member = await actor("Gym visitor fixture");
          const as = async (person: typeof owner) => {
            await tx.unsafe("set local role app_runtime");
            await tx`select set_config('app.current_auth_user_id',${person.auth},true),
          set_config('app.current_profile_id',${person.profile},true),
          set_config('app.current_run_id',${person.run},true),
          set_config('app.current_run_role','member',true)`;
          };
          const elevated = () => tx.unsafe("reset role");
          await as(coach);
          await tx`select app.submit_owned_coach_application()`;
          await tx`select app.save_owned_coach_application_contact(0,
        '{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`;
          await tx`select app.upsert_owned_coach_profile('Instructor fixture','Fixture instructor offers training sessions in Berlin.',array['Boxing'],
        'Europe/Berlin','hidden',null,'Berlin-Mitte',52.52,13.4,'manual',null)`;
          await elevated();
          await tx`select app.review_coach_application(${coach.profile}::uuid,'pending','approved',
        'Isolated instructor approval.','database-test','movx-identity-application-v1')`;
          await as(coach);
          await tx`select app.upsert_owned_coach_profile('Instructor fixture','Fixture instructor offers training sessions in Berlin.',array['Boxing'],
        'Europe/Berlin','visible',null,'Berlin-Mitte',52.52,13.4,'manual',null)`;
          await elevated();

          async function gym(person: typeof owner, name: string) {
            const id = randomUUID();
            const instructor = randomUUID();
            await tx`insert into app.gym_community_applications(id,run_id,profile_id,status,published,name,
          description,disciplines,location_label,latitude,longitude,phone_number)
          values(${id}::uuid,${person.run}::uuid,${person.profile}::uuid,'approved',true,${name},
            'Disposable Berlin gym profile for an activities rehearsal.',array['Boxing'],'Berlin',52.52,13.4,'+12025550129')`;
            await as(person);
            await tx`select app.mutate_gym_workspace(${id}::uuid,${randomUUID()}::uuid,
          jsonb_build_object('action','add-team','id',${instructor}::text,'name','Instructor fixture'))`;
            await elevated();
            return { id, instructor, person };
          }
          const first = await gym(owner, "Fixture Gym One");
          const second = await gym(otherOwner, "Fixture Gym Two");
          const [{ berlin_date: day }] =
            await tx`select ((now() at time zone 'Europe/Berlin')::date + 5)::text as berlin_date`;
          const change = async (
            host: typeof first,
            payload: object,
            command = randomUUID(),
          ) =>
            tx`select app.mutate_owned_gym_class(${host.id}::uuid,${command}::uuid,${JSON.stringify(payload)}::text::jsonb)`;
          const listing = (host: typeof first, name: string, time: string) => ({
            action: "class",
            id: randomUUID(),
            revision: 0,
            name,
            instructorId: host.instructor,
            localStart: day + "T" + time,
            durationMinutes: 60,
            amountCents: 0,
            capacity: 1,
            published: true,
          });
          const group = listing(first, "Technique class", "18:00");
          const otherGroup = listing(second, "Sparring class", "19:00");
          const draft = {
            ...listing(first, "Private draft", "20:00"),
            published: false,
          };
          const event = {
            ...listing(first, "Berlin workshop", "21:00"),
            kind: "event",
            description: "Bring gloves.",
          };
          const coachSchedule = async () =>
            (
              await tx`select value from app.public_coach_gym_classes(${coach.profile}::uuid) value`
            ).map(({ value }) => value);
          const publicSchedule = async () =>
            (
              await tx`select app.public_gym_workspace(${first.id}::uuid) value`
            )[0].value;
          const discover = async (kind: string) =>
            (
              await tx`select value from app.public_gym_activities(array[${day}::date],
        array['Boxing'],0,null,null,null,${kind}) value`
            ).map(({ value }) => value);
          await as(owner);
          await change(first, group);
          await change(first, draft);
          const createCommand = randomUUID();
          await change(first, event, createCommand);
          await change(first, event, createCommand);
          await tx.savepoint(async (sub) => {
            await assert.rejects(
              sub.savepoint(
                (save) => save`select app.mutate_owned_gym_class(
          ${first.id}::uuid,${createCommand}::uuid,${JSON.stringify({ ...event, name: "Changed retry" })}::text::jsonb)`,
              ),
              { code: "40001" },
            );
          });
          assert.deepEqual(await coachSchedule(), []);
          assert.deepEqual(
            (await publicSchedule()).classes.map(
              ({ id }: { id: string }) => id,
            ),
            [group.id],
          );
          assert.deepEqual(
            (await publicSchedule()).events.map(({ id }: { id: string }) => id),
            [event.id],
          );
          assert.equal(
            (await discover("event")).some((item) => item.id === event.id),
            true,
          );
          assert.equal(
            (await discover("class")).some((item) => item.id === event.id),
            false,
          );
          assert.equal(
            (await discover("class")).some((item) => item.id === group.id),
            true,
          );
          assert.equal(
            (
              await tx`select value from app.public_gym_classes(array[${day}::date],
        array['Boxing'],0,null,null,null) value`
            ).some(({ value }) => value.id === event.id),
            false,
          );
          await as(otherOwner);
          await change(second, otherGroup);

          const link = async (host: typeof first) => {
            await as(host.person);
            await tx`select app.mutate_gym_workspace(${host.id}::uuid,${randomUUID()}::uuid,
          jsonb_build_object('action','invite','id',${host.instructor}::text,'revision',1,
            'email',${coach.auth + "@fixture.test"}::text))`;
            const pending = await tx`select app.current_gym_workspace() value`;
            const invitation = pending[0].value.team[0].invitationId;
            await as(coach);
            const [accepted] =
              await tx`select app.respond_to_gym_team_invitation(${invitation}::uuid,true) ok`;
            assert.equal(accepted.ok, true);
          };
          await link(first);
          await link(second);
          const schedule = await coachSchedule();
          assert.deepEqual(
            schedule.map(({ id }) => id),
            [group.id, otherGroup.id],
          );
          assert.equal(schedule[0].gymName, "Fixture Gym One");
          assert.equal(schedule[1].gymId, second.id);
          await as(otherOwner);
          await change(second, {
            ...otherGroup,
            action: "cancel-class",
            revision: 1,
          });
          assert.deepEqual(
            (await coachSchedule()).map(({ id }) => id),
            [group.id],
          );

          const reservation = randomUUID();
          const reserve = async (id: string) =>
            (
              await tx`select app.change_gym_class_reservation(${first.id}::uuid,${event.id}::uuid,
          ${id}::uuid,'reserve',1,null) value`
            )[0].value;
          await as(owner);
          assert.equal(await reserve(randomUUID()), "unavailable");
          await as(member);
          assert.equal(await reserve(reservation), "reserved");
          assert.equal(await reserve(reservation), "reserved");
          const [detail] =
            await tx`select app.gym_class_booking_detail(${first.id}::uuid,${event.id}::uuid) value`;
          assert.equal(detail.value.kind, "event");
          assert.equal(detail.value.description, "Bring gloves.");
          assert.equal(detail.value.reservation.id, reservation);
          await as(otherOwner);
          assert.equal(await reserve(randomUUID()), "full");
          await as(owner);
          await tx.savepoint(async (sub) => {
            await assert.rejects(
              sub.savepoint(
                (save) => save`select app.mutate_owned_gym_class(
          ${first.id}::uuid,${randomUUID()}::uuid,${JSON.stringify({ ...event, revision: 1, description: "Changed terms" })}::text::jsonb)`,
              ),
              { code: "40001" },
            );
          });
          await change(first, {
            ...event,
            action: "cancel-class",
            revision: 1,
          });
          assert.deepEqual((await publicSchedule()).events, []);
          await as(member);
          const [history] =
            await tx`select app.current_gym_class_bookings(null) value`;
          assert.equal(history.value.items[0].kind, "event");
          assert.equal(history.value.items[0].status, "gym-cancelled");
          await elevated();
          await tx`update app.gym_community_applications set published=false where id=${first.id}::uuid`;
          await as(member);
          assert.deepEqual(await coachSchedule(), []);
          throw rollback;
        }),
        (error) => error === rollback,
      );
    } finally {
      await db.end({ timeout: 2 });
    }
  },
);
