import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import postgres from "postgres";

const appointmentPhotos = process.env.MOVX_VERIFY_APPOINTMENT_PHOTOS === "1";
const activityPhotos = process.env.MOVX_VERIFY_ACTIVITY_PHOTOS === "1";
const databaseUrl = process.env.DATABASE_TEST_URL;
if (
  !databaseUrl ||
  !["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname) ||
  !/^\/mov488_[a-f0-9]+_(fresh|upgrade)$/.test(new URL(databaseUrl).pathname)
)
  throw new Error("Requires an owned MOV-488 scratch database.");

test("exact event photo authority, public references, gallery limit, and replacement recovery", async () => {
  const db = postgres(databaseUrl, { max: 1, prepare: false, onnotice() {} });
  const rollback = new Error("Discard event photo fixtures");
  await assert
    .rejects(
      db.begin(async (tx) => {
        const [bucket] =
          await tx`select public, file_size_limit, allowed_mime_types
      from storage.buckets where id='event-photos'`;
        assert.equal(bucket.public, false);
        assert.deepEqual(bucket.allowed_mime_types, ["image/webp"]);
        assert.equal(Number(bucket.file_size_limit), 1048576);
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
        const coach = await actor("Event photo coach");
        const gymOwner = await actor("Event photo gym owner");
        const outsider = await actor("Event photo visitor");
        const reset = () => tx.unsafe("reset role");
        const as = async (person: typeof coach) => {
          await tx.unsafe("set local role app_runtime");
          await tx`select set_config('app.current_auth_user_id',${person.auth},true),
        set_config('app.current_profile_id',${person.profile},true),
        set_config('app.current_run_id',${person.run},true),
        set_config('app.current_run_role','member',true)`;
        };
        const storage = async (person: typeof coach | null) => {
          await tx.unsafe(
            person ? "set local role authenticated" : "set local role anon",
          );
          await tx`select set_config('request.jwt.claim.sub',${person?.auth ?? ""},true),
        set_config('storage.allow_delete_query','true',true)`;
        };
        await as(coach);
        await tx`select app.submit_owned_coach_application()`;
        await tx`select app.save_owned_coach_application_contact(0,
      '{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb)`;
        await tx`select app.upsert_owned_coach_profile('Event photo coach','A disposable coach with a confirmed Berlin venue for events.',
      array['Boxing'],'Europe/Berlin','hidden',null,'Berlin-Mitte',52.52,13.4,'manual',null)`;
        await reset();
        await tx`select app.review_coach_application(${coach.profile}::uuid,'pending','approved',
      'Isolated event photo approval.','database-test','movx-identity-application-v1')`;
        const [{ id: venue }] =
          await tx`select id from app.coach_training_locations where profile_id=${coach.profile}::uuid and is_primary`;
        const [{ day, starts, ends, deadline }] = await tx`select
      ((now() at time zone 'Europe/Berlin')::date+5)::text as day,
      (((now() at time zone 'Europe/Berlin')::date+5)+time '09:00') at time zone 'Europe/Berlin' as starts,
      (((now() at time zone 'Europe/Berlin')::date+5)+time '10:00') at time zone 'Europe/Berlin' as ends,
      (((now() at time zone 'Europe/Berlin')::date+4)+time '09:00') at time zone 'Europe/Berlin' as deadline`;
        const gym = randomUUID();
        await tx`insert into app.gym_community_applications(id,run_id,profile_id,status,published,name,
      description,disciplines,location_label,latitude,longitude,phone_number)
      values(${gym}::uuid,${gymOwner.run}::uuid,${gymOwner.profile}::uuid,'approved',true,
        'Fixture Event Gym','Disposable gym profile for an event photo rehearsal.',array['Boxing'],'Berlin',52.52,13.4,'+12025550129')`;
        const coachId = randomUUID(),
          communityId = randomUUID(),
          gymId = randomUUID(),
          classId = randomUUID();
        await as(coach);
        await tx`select app.upsert_owned_coach_profile('Event photo coach','A disposable coach with a confirmed Berlin venue for events.',
      array['Boxing'],'Europe/Berlin','visible',null,'Berlin-Mitte',52.52,13.4,'manual',null)`;
        for (const [id, audience, offset] of [
          [coachId, "everyone", 0],
          [communityId, "community", 86400000],
        ] as const) {
          const command = {
            id,
            expectedRevision: null,
            title: "Berlin track session",
            description: "Bring running shoes.",
            discipline: "Boxing",
            intendedLevel: "All levels",
            locationId: venue,
            audience,
            startsAt: new Date(+new Date(starts) + offset).toISOString(),
            endsAt: new Date(+new Date(ends) + offset).toISOString(),
            decisionDeadlineAt: new Date(
              +new Date(deadline) + offset,
            ).toISOString(),
            minimumParticipants: 1,
            maximumParticipants: 10,
            priceCents: 0,
          };
          await tx`select app.group_session_command('save-draft',${tx.json(command)})`;
        }
        const seriesId = randomUUID();
        if (activityPhotos) {
          const start = new Date(+new Date(starts) + 2 * 86400000);
          const later = new Date(+start + 86400000);
          const command = {
            id: seriesId,
            expectedRevision: null,
            title: "Two coach classes with one gallery",
            description: "Practice in small groups.",
            discipline: "Boxing",
            intendedLevel: "All levels",
            locationId: venue,
            audience: "everyone",
            startsAt: start.toISOString(),
            endsAt: new Date(+start + 3600000).toISOString(),
            decisionDeadlineAt: new Date(+start - 3600000).toISOString(),
            minimumParticipants: 1,
            maximumParticipants: 10,
            priceCents: 0,
            recurrence: {
              weekdays: [start.getUTCDay() || 7, later.getUTCDay() || 7].sort(
                (a, b) => a - b,
              ),
              deadlineHours: 1,
              until: later.toISOString().slice(0, 10),
            },
          };
          const [{ result }] =
            await tx`select app.group_session_command('save-draft',${tx.json(command)}) as result`;
          assert.equal(result.outcome, "saved");
        }
        await as(gymOwner);
        const instructor = randomUUID();
        await tx`select app.mutate_gym_workspace(${gym}::uuid,${randomUUID()}::uuid,
      jsonb_build_object('action','add-team','id',${instructor}::text,'name','Event instructor'))`;
        const changeGym = (
          id: string,
          kind: string,
          published: boolean,
          revision: number,
        ) =>
          tx`select app.mutate_owned_gym_class(${gym}::uuid,${randomUUID()}::uuid,${tx.json(
            {
              action: "class",
              id,
              revision,
              kind,
              published,
              name: "Gym track session",
              localStart: day + (kind === "event" ? "T13:00" : "T15:00"),
              instructorId: instructor,
              durationMinutes: 60,
              amountCents: 0,
              capacity: 10,
            },
          )})`;
        await changeGym(gymId, "event", false, 0);
        await changeGym(classId, "class", !activityPhotos, 0);

        const photoPath = (person: typeof coach) =>
          `${person.profile}/${randomUUID()}.webp`;
        async function upload(person: typeof coach) {
          const path = photoPath(person);
          await storage(person);
          await tx`insert into storage.objects(bucket_id,name,metadata)
        values('event-photos',${path},'{"mimetype":"image/webp","size":100}')`;
          return path;
        }
        const raw = async (path: string) =>
          (
            await tx`select name from storage.objects where bucket_id='event-photos' and name=${path}`
          ).length;
        const set = (
          gymRef: string | null,
          id: string,
          slot: number,
          version: number,
          path: string | null,
        ) =>
          tx.savepoint(
            (sub) =>
              sub`select app.set_owned_event_photo(${gymRef}::uuid,${id}::uuid,${slot}::smallint,${version},${path}) previous`,
          );
        const get = async (
          gymRef: string | null,
          id: string,
          ownerView = false,
        ) =>
          (
            await tx`select app.event_photo_snapshot(${gymRef}::uuid,${id}::uuid,${ownerView}) as media`
          )[0].media;
        const mainPhoto = await upload(coach);
        const secondPhoto = await upload(coach);
        const thirdPhoto = await upload(coach);
        const communityPhoto = await upload(coach);
        const nextPhoto = await upload(coach);
        const gymCover = await upload(gymOwner);
        const gymGallery = await upload(gymOwner);
        const classPhoto = activityPhotos ? await upload(gymOwner) : null;
        const seriesPhoto = activityPhotos ? await upload(coach) : null;
        const communityCover = photoPath(coach);
        const communityCard = photoPath(coach);
        await storage(coach);
        await tx`insert into storage.objects(bucket_id,name,metadata) values
      ('event-banners',${communityCover},'{"mimetype":"image/webp","size":100}'),
      ('event-banners',${communityCard},'{"mimetype":"image/webp","size":100}')`;
        await as(coach);
        assert.deepEqual(await get(null, coachId, true), {
          editable: true,
          photos: [],
        });
        assert.equal(await get(null, coachId), null);
        await set(null, coachId, 1, 0, mainPhoto);
        await set(null, coachId, 2, 0, secondPhoto);
        await set(null, coachId, 3, 0, thirdPhoto);
        await set(null, communityId, 1, 0, communityPhoto);
        await tx`select app.mutate_owned_group_session_banner(${communityId}::uuid,0,${communityCard},${communityCover})`;
        if (seriesPhoto) {
          await set(null, seriesId, 1, 0, seriesPhoto);
          assert.equal(await get(null, seriesId), null);
          const [{ result }] =
            await tx`select app.publish_group_session(${seriesId}::uuid,1) as result`;
          assert.equal(result.outcome, "published");
          await reset();
          const [{ occurrence_id: occurrenceId }] =
            await tx`select occurrence_id
            from app.coach_group_series_occurrences
            where series_id=${seriesId}::uuid and occurrence_id<>${seriesId}::uuid`;
          await as(outsider);
          assert.deepEqual((await get(null, occurrenceId)).photos, [
            { slot: 1, path: seriesPhoto, revision: 1 },
          ]);
          await assert.rejects(set(null, occurrenceId, 1, 0, null), {
            code: "42501",
          });
          await storage(null);
          assert.equal(await raw(seriesPhoto), 1);
          await as(coach);
        }
        await assert.rejects(set(null, coachId, 4, 0, nextPhoto), {
          code: "22023",
        });
        await assert.rejects(set(null, coachId, 0, 0, nextPhoto), {
          code: "22023",
        });
        await assert.rejects(set(null, coachId, 1, 0, nextPhoto), {
          code: "40001",
        });
        await assert.rejects(set(null, coachId, 1, 1, gymCover), {
          code: "22023",
        });
        await assert.rejects(
          tx.savepoint((sub) => sub`select * from app.event_photos`),
          { code: "42501" },
        );

        await as(outsider);
        await assert.rejects(set(null, coachId, 1, 1, null), { code: "42501" });
        await assert.rejects(set(gym, gymId, 0, 0, null), { code: "42501" });
        await storage(outsider);
        assert.equal(await raw(mainPhoto), 0);
        assert.equal(await raw(gymCover), 0);

        if (appointmentPhotos) {
          const coachAppointment = randomUUID();
          const linkedAppointment = randomUUID();
          const managedAppointment = randomUUID();
          const appointmentCover = await upload(coach);
          const linkedCover = await upload(gymOwner);
          const managedCover = await upload(gymOwner);
          await as(gymOwner);
          await tx`select app.mutate_gym_workspace(${gym}::uuid,${randomUUID()}::uuid,
            jsonb_build_object('action','invite','id',${instructor}::text,'revision',1,'email',${coach.auth + "@fixture.test"}::text))`;
          const [{ invitation }] =
            await tx`select value->>'invitationId' as invitation
            from jsonb_array_elements(app.current_gym_workspace()->'team')
            where value->>'id'=${instructor}`;
          await as(coach);
          await tx`select app.respond_to_gym_team_invitation(${invitation}::uuid,true)`;
          const command = {
            action: "save",
            id: coachAppointment,
            expectedRevision: -1,
            format: "private",
            name: "Coach appointment with photos",
            description: "Private training details",
            color: "#2563eb",
            durationMinutes: 60,
            defaultLocationId: venue,
            bookable: false,
          };
          const saveCoach = (payload: typeof command) =>
            tx`select app.mutate_owned_coach_session_type(${randomUUID()}::uuid,${tx.json(payload)})`;
          await saveCoach(command);
          await reset();
          await tx`insert into app.gym_appointments(id,gym_id,name,description)
            values(${linkedAppointment}::uuid,${gym}::uuid,'Linked appointment','A private draft')`;
          await as(gymOwner);
          const gymPayload = {
            action: "save",
            id: managedAppointment,
            revision: 0,
            memberId: instructor,
            name: "Gym appointment with a cover",
            description: "Private details",
            durationMinutes: 60,
            amountCents: 0,
            published: false,
            weeklyWindows: [],
            dateOverrides: [],
          };
          await tx`select app.save_owned_gym_managed_appointment(${gym}::uuid,${randomUUID()}::uuid,${tx.json(gymPayload)})`;
          const attach = (
            gymRef: string | null,
            id: string,
            linked: boolean,
            version: number,
            path: string | null,
          ) =>
            tx.savepoint(
              (sub) =>
                sub`select app.set_owned_appointment_photo(${gymRef}::uuid,${id}::uuid,${linked},0::smallint,${version},${path})`,
            );
          const read = async (
            gymRef: string | null,
            id: string,
            linked: boolean,
            owned = false,
          ) =>
            (
              await tx`select app.appointment_photo_snapshot(${gymRef}::uuid,${id}::uuid,${linked},${owned}) media`
            )[0].media;
          await attach(gym, linkedAppointment, true, 0, linkedCover);
          await attach(gym, managedAppointment, false, 0, managedCover);
          assert.equal(
            (await read(gym, linkedAppointment, true, true)).photos[0].path,
            linkedCover,
          );
          assert.equal(
            (await read(gym, managedAppointment, false, true)).photos[0].path,
            managedCover,
          );
          assert.equal(await read(gym, linkedAppointment, true), null);
          assert.equal(await read(gym, managedAppointment, false), null);
          await assert.rejects(attach(gym, managedAppointment, true, 0, null), {
            code: "42501",
          });
          await assert.rejects(attach(gym, linkedAppointment, true, 0, null), {
            code: "40001",
          });
          await as(outsider);
          await assert.rejects(
            attach(gym, managedAppointment, false, 1, null),
            { code: "42501" },
          );
          await assert.rejects(attach(null, coachAppointment, false, 0, null), {
            code: "42501",
          });
          await as(coach);
          assert.equal(await read(null, coachAppointment, false), null);
          await attach(null, coachAppointment, false, 0, appointmentCover);
          await storage(null);
          assert.equal(await raw(appointmentCover), 0);
          assert.equal(await raw(linkedCover), 0);
          assert.equal(await raw(managedCover), 0);
          await as(coach);
          await saveCoach({ ...command, expectedRevision: 1, bookable: true });
          assert.equal(
            (await read(null, coachAppointment, false)).photos[0].path,
            appointmentCover,
          );
          await storage(null);
          assert.equal(await raw(appointmentCover), 1);
          await as(coach);
          await attach(null, coachAppointment, false, 1, null);
          assert.deepEqual(
            (await read(null, coachAppointment, false)).photos,
            [],
          );
          await storage(null);
          assert.equal(await raw(appointmentCover), 0);
        }

        await as(gymOwner);
        assert.equal(await get(gym, gymId), null);
        if (classPhoto) {
          assert.equal(await get(gym, classId), null);
          await set(gym, classId, 1, 0, classPhoto);
          assert.deepEqual((await get(gym, classId, true)).photos, [
            { slot: 1, path: classPhoto, revision: 1 },
          ]);
          assert.equal(await get(gym, classId), null);
          await as(outsider);
          await assert.rejects(set(gym, classId, 1, 1, null), {
            code: "42501",
          });
          await storage(null);
          assert.equal(await raw(classPhoto), 0);
          await as(gymOwner);
          await changeGym(classId, "class", true, 1);
          assert.deepEqual((await get(gym, classId)).photos, [
            { slot: 1, path: classPhoto, revision: 1 },
          ]);
          assert.equal(await get(randomUUID(), classId), null);
          await storage(null);
          assert.equal(await raw(classPhoto), 1);
          await as(gymOwner);
        } else {
          await assert.rejects(set(gym, classId, 0, 0, gymCover), {
            code: "42501",
          });
        }
        await set(gym, gymId, 0, 0, gymCover);
        await set(gym, gymId, 1, 0, gymGallery);
        await reset();
        const [savedGym] =
          await tx`select revision from app.gym_group_classes where id=${gymId}::uuid`;
        await as(gymOwner);
        await changeGym(gymId, "event", true, savedGym.revision);
        assert.deepEqual(
          (await get(gym, gymId)).photos.map(
            ({ slot }: { slot: number }) => slot,
          ),
          [0, 1],
        );
        await as(coach);
        for (const id of [coachId, communityId])
          await tx`select app.publish_group_session(${id}::uuid,1)`;
        assert.deepEqual(
          (await get(null, coachId)).photos.map(
            ({ slot }: { slot: number }) => slot,
          ),
          [1, 2, 3],
        );
        assert.equal(await get(null, communityId), null);
        await storage(null);
        assert.equal(await raw(mainPhoto), 1);
        assert.equal(await raw(gymCover), 1);
        assert.equal(await raw(communityPhoto), 0);
        const communityMedia = () =>
          tx`select app.event_photo_snapshot(null,${communityId}::uuid,false,true) as media`;
        const memberCanReadCover = async () =>
          (
            await tx`select name from storage.objects where bucket_id='event-banners' and name=${communityCover}`
          ).length;
        assert.equal(await memberCanReadCover(), 0);
        await as(outsider);
        assert.equal((await communityMedia())[0].media, null);
        await reset();
        await tx`insert into app.coach_community_memberships(run_id,coach_profile_id,member_profile_id,active,revision,last_expected_revision,last_operation,request_status)
      values(${coach.run}::uuid,${coach.profile}::uuid,${outsider.profile}::uuid,false,1,0,${randomUUID()}::uuid,'pending')`;
        await storage(outsider);
        assert.equal(await raw(communityPhoto), 0);
        await reset();
        await tx`update app.coach_community_memberships set active=true, request_status=null
      where run_id=${coach.run}::uuid and coach_profile_id=${coach.profile}::uuid and member_profile_id=${outsider.profile}::uuid`;
        await as(outsider);
        assert.deepEqual(
          (await communityMedia())[0].media.photos.map(
            ({ path }: { path: string }) => path,
          ),
          [communityCover, communityPhoto],
        );
        await storage(outsider);
        assert.equal(await raw(communityPhoto), 1);
        assert.equal(await memberCanReadCover(), 1);
        await reset();
        await tx`update app.coach_community_memberships set active=false
      where run_id=${coach.run}::uuid and coach_profile_id=${coach.profile}::uuid and member_profile_id=${outsider.profile}::uuid`;
        await storage(outsider);
        assert.equal(await raw(communityPhoto), 0);
        assert.equal(await memberCanReadCover(), 0);

        await storage(coach);
        assert.equal(
          (
            await tx`delete from storage.objects where bucket_id='event-photos' and name=${mainPhoto} returning name`
          ).length,
          0,
        );
        await as(coach);
        assert.equal(
          (await set(null, coachId, 1, 1, nextPhoto))[0].previous,
          mainPhoto,
        );
        await set(null, coachId, 2, 1, null);
        assert.deepEqual(
          (await get(null, coachId)).photos.map(
            ({ slot, revision }: { slot: number; revision: number }) => [
              slot,
              revision,
            ],
          ),
          [
            [1, 2],
            [3, 1],
          ],
        );
        await storage(null);
        assert.equal(await raw(mainPhoto), 0);
        assert.equal(await raw(secondPhoto), 0);
        assert.equal(await raw(nextPhoto), 1);
        await storage(coach);
        assert.equal(
          (
            await tx`delete from storage.objects where bucket_id='event-photos' and name=${mainPhoto} returning name`
          ).length,
          1,
        );
        await reset();
        await tx`update app.gym_community_applications set published=false where id=${gym}::uuid`;
        await storage(null);
        assert.equal(await raw(gymCover), 0);
        throw rollback;
      }),
      (error) => error === rollback,
    )
    .finally(() => db.end());
});
