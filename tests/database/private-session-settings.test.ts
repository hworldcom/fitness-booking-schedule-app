import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import postgres from "postgres";
import type { AuthorizedActor } from "@/server/authorization/contracts";
import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import { saveOwnedEffectiveAvailabilityRecord } from "@/server/db/coaches/effective-availability-repository";
import { ownedCoachCalendarRecord } from "@/server/db/coaches/calendar-repository";
import { groupSessionCommandRecord } from "@/server/db/group-sessions/repository";
import {
  addCalendarDays,
  calendarDate,
  type CalendarQuery,
} from "@/domain/coach-calendar";
import { publicSessionCatalogRecord } from "@/server/db/coaches/public-session-catalog-repository";
import { currentClientCoachBookingRequestRecord } from "@/server/db/coaches/booking-request-repository";
import {
  sessionBookingDetailRecord,
  typedSessionWeekRecord,
} from "@/server/db/coaches/typed-session-repository";
import {
  mutateSessionType,
  ownedSessionTypes,
} from "@/server/db/coaches/session-type-repository";
import type { SessionTypeCommand } from "@/domain/session-types";

const connection = process.env.DATABASE_TEST_URL;
const verifyStudioCalendar = process.env.MOVX_VERIFY_STUDIO_CALENDAR === "1";
const verifyScheduledOnly = process.env.MOVX_VERIFY_SCHEDULED_ONLY === "1";
const isolated =
  !!connection &&
  /^postgresql:\/\/postgres:postgres@127\.0\.0\.1:55322\/mov439_private_[a-f0-9]{12}$/.test(
    connection,
  );

test(
  "private offerings enforce one-off dates and total capacity while retaining accepted pricing",
  {
    skip: !isolated,
  },
  async () => {
    const admin = postgres(connection!, {
      max: 1,
      prepare: false,
      onnotice() {},
    });
    const runtime = new URL(connection!);
    runtime.username = "repx_runtime_login";
    process.env.DATABASE_URL = runtime.href;
    const run = (actor: AuthorizedActor, query: SQL) =>
      withActorDatabaseContext(actor, (tx) => tx.execute(query));

    async function enroll(name: string): Promise<AuthorizedActor> {
      const authUserId = randomUUID();
      await admin`insert into auth.users(id, is_sso_user, is_anonymous)
      values(${authUserId}::uuid, false, false)`;
      const [identity] =
        await admin`select * from app.enroll_application_identity(${authUserId}::uuid, ${name})`;
      return {
        authUserId,
        profileId: identity.identity_profile_id,
        runId: identity.identity_run_id,
        runRole: "member",
      };
    }

    try {
      const coach = await enroll("Private Offer Coach");
      const first = await enroll("Private Offer First Client");
      const second = await enroll("Private Offer Second Client");
      await run(coach, sql`select app.submit_owned_coach_application()`);
      await run(
        coach,
        sql`select app.save_owned_coach_application_contact(
        0, '{"phoneNumber":"+493012345678","instagramUrl":null,"facebookUrl":null,"linkedinUrl":null}'::jsonb
      )`,
      );
      await run(
        coach,
        sql`select app.upsert_owned_coach_profile(
      'Private Offer Coach','A disposable coach listing for real private scheduling and capacity checks.',
      array['Boxing'],'Europe/Berlin','hidden','40000000-0000-4000-8000-000000000001'::uuid,
      null,null,null,null,null
    )`,
      );
      await admin`select app.review_coach_application(${coach.profileId}::uuid,
      'pending','approved','Disposable fixture approval','database-test','movx-identity-application-v1')`;
      await admin`update app.coach_profiles set visibility='visible' where profile_id=${coach.profileId}::uuid`;
      const [{ public_slug: slug }] =
        await admin`select public_slug from app.coach_profiles where profile_id=${coach.profileId}::uuid`;
      const [venue] = await admin`select id, to_jsonb(updated_at)#>>'{}' stamp
      from app.coach_training_locations where profile_id=${coach.profileId}::uuid and is_primary`;
      const [clock] =
        await admin`select ((clock_timestamp() at time zone 'Europe/Berlin')::date+1)::text local_date`;
      const [times] = await admin<
        { morning: Date; extended: Date; afternoon: Date; evening: Date }[]
      >`select
      (${clock.local_date}::date+time '09:00') at time zone 'Europe/Berlin' morning,
      (${clock.local_date}::date+time '10:30') at time zone 'Europe/Berlin' extended,
      (${clock.local_date}::date+time '14:00') at time zone 'Europe/Berlin' afternoon,
      (${clock.local_date}::date+time '15:00') at time zone 'Europe/Berlin' evening`;
      const startsAt = times.morning.toISOString();
      const edit = (value: SessionTypeCommand, actor = coach) =>
        withActorDatabaseContext(actor, (tx) => mutateSessionType(tx, value));
      const fixed: SessionTypeCommand = {
        commandId: randomUUID(),
        action: "save",
        id: randomUUID(),
        expectedRevision: -1,
        format: "private",
        name: "Dated boxing coaching",
        description: "",
        durationMinutes: 15,
        color: "#2563eb",
        defaultLocationId: venue.id,
        bookable: true,
        privateSettings: {
          startsAt,
          priceMode: "paid",
          amountCents: 5200,
          totalCapacity: null,
        },
      };
      const [created] = await edit(fixed);
      assert.deepEqual(await edit(fixed), [created]);
      await assert.rejects(
        edit({
          ...fixed,
          privateSettings: { ...fixed.privateSettings!, amountCents: 5100 },
        }),
        /Session type operation failed/,
      );
      await assert.rejects(
        edit(
          {
            ...fixed,
            commandId: randomUUID(),
            expectedRevision: created.revision,
          },
          second,
        ),
        /Session type operation failed/,
      );
      const publicType = (await publicSessionCatalogRecord(slug))?.types.find(
        ({ id }) => id === fixed.id,
      );
      assert.deepEqual(publicType?.privateSettings, fixed.privateSettings);
      const [{ legacy }] =
        await admin`select app.public_session_type_catalog(${slug}) legacy`;
      assert.equal(
        legacy.types.find(({ id }: { id: string }) => id === fixed.id)
          .privateSettings,
        undefined,
      );
      const available = async (id: string) => {
        const [{ value }] =
          await admin`select app.public_session_type_times(${slug},${id}::uuid,${venue.id}::uuid,${clock.local_date}::date) value`;
        return (value as { startsAt: string }[]).map((t) =>
          new Date(t.startsAt).toISOString(),
        );
      };
      assert.deepEqual(await available(fixed.id!), [startsAt]);
      const [preview] =
        await admin`select open_slots from app.public_private_schedule_preview(${slug}) where local_date=${clock.local_date}::date`;
      assert.equal(preview.open_slots, 1);
      const request = async (
        athlete: AuthorizedActor,
        typeId: string,
        typeRevision: number,
        at: string,
      ) => {
        const [row] = await run(
          athlete,
          sql`select app.request_session_type(${randomUUID()}::uuid,
        ${JSON.stringify({ typeId, typeRevision, locationId: venue.id, startsAt: at })}::jsonb) result`,
        );
        return (row.result as { requestId: string }).requestId;
      };
      const accept = (id: string) =>
        run(
          coach,
          sql`select * from app.accept_coach_booking_request(${id}::uuid)`,
        );
      await assert.rejects(
        request(
          first,
          fixed.id!,
          created.revision,
          times.afternoon.toISOString(),
        ),
      );
      const fixedRequest = await request(
        first,
        fixed.id!,
        created.revision,
        startsAt,
      );
      const [fixedBooking] = await accept(fixedRequest);
      assert.ok(typeof fixedBooking.booking_id === "string");
      const [{ minutes: shortMinutes }] = await admin`
        select extract(epoch from scheduled_end_at - scheduled_start_at)::int / 60 as minutes
        from app.coach_private_bookings where id = ${fixedBooking.booking_id}::uuid`;
      assert.equal(shortMinutes, 15);
      const { privateSettings: savedSettings, ...legacyEdit } = fixed;
      const [updated] = await edit({
        ...legacyEdit,
        commandId: randomUUID(),
        expectedRevision: created.revision,
        name: "Revised title",
      });
      const owned = await withActorDatabaseContext(coach, (tx) =>
        ownedSessionTypes(tx, coach),
      );
      assert.deepEqual(
        owned.find(({ id }) => id === fixed.id)?.privateSettings,
        savedSettings,
      );
      await edit({
        ...fixed,
        commandId: randomUUID(),
        expectedRevision: updated.revision,
        privateSettings: {
          ...fixed.privateSettings!,
          priceMode: "donation",
          amountCents: 0,
        },
      });
      const [snapshot] = await run(
        first,
        sql`select app.current_training_session_type_with_settings(
      'booking',${fixedBooking.booking_id}::uuid) value`,
      );
      assert.deepEqual(
        (snapshot.value as { privateSettings: unknown }).privateSettings,
        fixed.privateSettings,
      );
      const [foreign] = await run(
        second,
        sql`select app.current_training_session_type_with_settings(
      'booking',${fixedBooking.booking_id}::uuid) value`,
      );
      assert.equal(foreign.value, null);

      const extended: SessionTypeCommand = {
        ...fixed,
        commandId: randomUUID(),
        id: randomUUID(),
        name: "Extended dated private session",
        durationMinutes: 195,
        privateSettings: {
          ...fixed.privateSettings!,
          startsAt: times.extended.toISOString(),
        },
      };
      for (const change of [
        { durationMinutes: 0 },
        { durationMinutes: 17 },
        { durationMinutes: 900 },
        { privateSettings: { ...extended.privateSettings!, startsAt: null } },
      ]) {
        await assert.rejects(
          edit({ ...extended, ...change }),
          /Session type operation failed/,
        );
      }
      const [longType] = await edit(extended);
      const week = await typedSessionWeekRecord(
        slug,
        longType.id,
        venue.id,
        clock.local_date,
      );
      const start = times.extended.toISOString();
      const end = new Date(
        times.extended.getTime() + 195 * 60_000,
      ).toISOString();
      const availableRange = week.days.find(
        ({ date }) => date === clock.local_date,
      )?.times[0];
      assert.equal(new Date(availableRange!.startsAt).toISOString(), start);
      assert.equal(new Date(availableRange!.endsAt).toISOString(), end);
      const readCalendar = (
        overrides: Partial<CalendarQuery> = {},
        actor = coach,
      ) =>
        withActorDatabaseContext(actor, (tx) =>
          ownedCoachCalendarRecord(tx, {
            from: clock.local_date,
            through: clock.local_date,
            type: "all",
            venueId: null,
            sessionTypeId: longType.id,
            history: false,
            after: null,
            ...overrides,
          }),
        );
      if (verifyScheduledOnly) {
        const [ordinary] = await run(
          coach,
          sql`select app.create_owned_coach_availability(
            ${clock.local_date}::date + time '18:00', 60
          ) id`,
        );
        const ordinaryId = ordinary?.id;
        assert.ok(typeof ordinaryId === "string");
        const page = await readCalendar({ sessionTypeId: null, history: true });
        assert.ok(page.items.some((item) => item.id === longType.id));
        assert.ok(page.items.every((item) => item.id !== ordinaryId));
        assert.ok(
          page.days.every((day) =>
            day.previews.every((item) => item.id !== ordinaryId),
          ),
        );
        assert.equal(page.total, page.items.length);
        const [kept] =
          await admin`select status from app.coach_availability_slots where id=${ordinaryId}::uuid`;
        assert.equal(kept.status, "open");
      }
      if (verifyStudioCalendar) {
        const page = await readCalendar();
        assert.equal(page.total, 1);
        const [offering] = page.items;
        assert.equal(offering.id, longType.id);
        assert.equal(offering.source, "offering");
        assert.equal(offering.status, "available");
        assert.equal(offering.title, longType.name);
        assert.equal(new Date(offering.startsAt).toISOString(), start);
        assert.equal(new Date(offering.endsAt).toISOString(), end);
        assert.deepEqual(page.days, [
          { date: clock.local_date, total: 1, previews: [offering] },
        ]);
        const [{ count: slots }] =
          await admin`select count(*)::int from app.coach_availability_slots where session_type_id=${longType.id}::uuid`;
        assert.equal(slots, 0);
        assert.equal((await readCalendar({ type: "group" })).total, 0);
        assert.equal((await readCalendar({ venueId: randomUUID() })).total, 0);
        await assert.rejects(readCalendar({}, second));
      }
      const longRequest = await request(
        first,
        longType.id,
        longType.revision,
        start,
      );
      const requestDetail = await withActorDatabaseContext(first, (tx) =>
        currentClientCoachBookingRequestRecord(tx, longRequest),
      );
      assert.equal(requestDetail?.scheduledEndAt, end);
      assert.equal(requestDetail?.sessionType?.durationMinutes, 195);
      if (verifyStudioCalendar) {
        const page = await readCalendar();
        assert.equal(page.total, 1);
        assert.equal(page.items[0].source, "availability");
        assert.equal(page.items[0].pendingCount, 1);
        assert.equal(new Date(page.items[0].endsAt).toISOString(), end);
      }
      const [longBooking] = await accept(longRequest);
      assert.equal(longBooking.request_status, "accepted");
      if (verifyStudioCalendar) {
        const page = await readCalendar();
        assert.equal(page.total, 1);
        assert.equal(page.items[0].source, "booking");
        assert.equal(page.items[0].id, longBooking.booking_id);
      }
      const [longSnapshot] = await run(
        first,
        sql`select app.current_training_session_type_with_settings('booking',${longBooking.booking_id}::uuid) value`,
      );
      assert.equal(
        (longSnapshot.value as { durationMinutes: number }).durationMinutes,
        195,
      );
      const reschedule = {
        action: "override",
        bookingId: longBooking.booking_id,
        expectedRevision: 0,
        typeId: longType.id,
        typeRevision: longType.revision,
        locationId: venue.id,
        startsAt: new Date(
          times.extended.getTime() + 15 * 60_000,
        ).toISOString(),
        durationMinutes: 195,
      };
      const [review] = await run(
        coach,
        sql`select app.review_owned_booking_change(${JSON.stringify(reschedule)}::jsonb) value`,
      );
      assert.deepEqual(review.value, { outsideWorkingHours: true });
      const saveReschedule = (commandId: string, durationMinutes: number) =>
        run(
          coach,
          sql`select app.coach_session_booking(${commandId}::uuid,${JSON.stringify({ ...reschedule, durationMinutes, outsideHoursConfirmed: true })}::jsonb) value`,
        );
      await assert.rejects(saveReschedule(randomUUID(), 210));
      const rescheduleId = randomUUID();
      const result = await saveReschedule(rescheduleId, 195);
      assert.deepEqual(await saveReschedule(rescheduleId, 195), result);
      const detail = await withActorDatabaseContext(coach, (tx) =>
        sessionBookingDetailRecord(tx, String(longBooking.booking_id)),
      );
      assert.equal(
        new Date(detail.startsAt).toISOString(),
        reschedule.startsAt,
      );
      assert.equal(detail.sessionType?.durationMinutes, 195);
      await run(
        first,
        sql`select app.cancel_direct_private_booking(${longBooking.booking_id}::uuid)`,
      );
      assert.deepEqual(await available(longType.id), [start]);

      if (verifyStudioCalendar) {
        const firstDate = addCalendarDays(clock.local_date, 7);
        const lastDate = addCalendarDays(firstDate, 7);
        const [
          {
            starts_at: seriesStart,
            ends_at: seriesEnd,
            deadline_at: seriesDeadline,
          },
        ] = await admin`
          select (${firstDate}::date+time '17:00') at time zone 'Europe/Berlin' starts_at,
            (${firstDate}::date+time '18:00') at time zone 'Europe/Berlin' ends_at,
            (${firstDate}::date+time '16:00') at time zone 'Europe/Berlin' deadline_at`;
        const group = await withActorDatabaseContext(coach, (tx) =>
          groupSessionCommandRecord(tx, {
            action: "save-draft",
            args: {
              id: randomUUID(),
              expectedRevision: null,
              title: "Weekly calendar event",
              description:
                "A disposable event series for calendar projection verification.",
              discipline: "Boxing",
              intendedLevel: "All levels",
              locationId: venue.id,
              startsAt: seriesStart.toISOString(),
              endsAt: seriesEnd.toISOString(),
              decisionDeadlineAt: seriesDeadline.toISOString(),
              minimumParticipants: 1,
              maximumParticipants: 8,
              priceCents: 0,
              recurrence: {
                weekdays: [new Date(`${firstDate}T00:00Z`).getUTCDay() || 7],
                until: lastDate,
                deadlineHours: 1,
              },
            },
          }),
        );
        assert.ok(group.session);
        const groupPeriod: Partial<CalendarQuery> = {
          from: firstDate,
          through: lastDate,
          type: "group",
          sessionTypeId: null,
        };
        assert.equal((await readCalendar(groupPeriod)).total, 0);
        const { id, revision } = group.session;
        const published = await withActorDatabaseContext(coach, (tx) =>
          groupSessionCommandRecord(tx, {
            action: "publish",
            args: { id, expectedRevision: revision },
          }),
        );
        assert.equal(published.outcome, "published");
        const entries = (await readCalendar(groupPeriod)).items;
        assert.deepEqual(
          entries.map((entry) => calendarDate(entry.startsAt)),
          [firstDate, lastDate],
        );
        assert.ok(
          entries.every(
            (entry) =>
              entry.source === "group" &&
              entry.title === "Weekly calendar event",
          ),
        );
        assert.equal(new Set(entries.map((entry) => entry.id)).size, 2);
      }

      await withActorDatabaseContext(coach, (tx) =>
        saveOwnedEffectiveAvailabilityRecord(tx, {
          kind: "dates",
          operationId: randomUUID(),
          expectedRevision: 0,
          dates: [
            {
              date: clock.local_date,
              mode: "custom",
              hours: ["14:00", "15:00"].map((localStartTime) => ({
                localStartTime,
                locationId: venue.id,
                locationUpdatedAt: venue.stamp,
              })),
            },
          ],
        }),
      );
      const limited = await edit({
        ...fixed,
        durationMinutes: 60,
        commandId: randomUUID(),
        id: randomUUID(),
        privateSettings: {
          startsAt: null,
          priceMode: "free",
          amountCents: null,
          totalCapacity: 1,
        },
      });
      const { id, revision } = limited[0];
      const lateA = await request(
        first,
        id,
        revision,
        times.afternoon.toISOString(),
      );
      const lateB = await request(
        second,
        id,
        revision,
        times.evening.toISOString(),
      );
      const decisions = await Promise.allSettled([
        accept(lateA),
        accept(lateB),
      ]);
      const acceptedIndex = decisions.findIndex(
        (decision) => decision.status === "fulfilled",
      );
      assert.notEqual(acceptedIndex, -1);
      assert.equal(
        decisions.filter((decision) => decision.status === "fulfilled").length,
        1,
      );
      assert.deepEqual(await available(id), []);
      const decision = decisions[acceptedIndex];
      assert.equal(decision.status, "fulfilled");
      const bookingId = decision.value[0].booking_id;
      await run(
        acceptedIndex === 0 ? first : second,
        sql`
      select app.cancel_direct_private_booking(${bookingId}::uuid)`,
      );
      const [secondBooking] = await accept(acceptedIndex === 0 ? lateB : lateA);
      assert.ok(secondBooking.booking_id);
    } finally {
      await admin.end();
    }
  },
);
