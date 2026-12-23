import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import postgres from "postgres";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseSessionNotesPage } from "@/notes/contracts";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { notesRecord } from "@/server/db/notes/repository";

const databaseUrl = process.env.DATABASE_TEST_URL;
const ownedDatabase =
  databaseUrl &&
  ["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname) &&
  /^\/mov480_[a-f0-9]+$/u.test(new URL(databaseUrl).pathname);

test(
  "retired data is protected and removable without changing the current booking notes or worker authority",
  {
    skip: ownedDatabase
      ? false
      : "Requires a migrated, owned MOV-480 database.",
  },
  async () => {
    const db = postgres(databaseUrl!, {
      max: 1,
      prepare: false,
      onnotice() {},
    });
    const rollback = new Error("Discard isolated retirement fixtures");
    const forbidden = { code: "42501" };
    try {
      await assert.rejects(
        db.begin(async (tx) => {
          async function person(name: string) {
            const authId = randomUUID();
            await tx`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous)
              values(${authId}::uuid,${authId + "@fixture.test"},now(),false,false)`;
            const [row] =
              await tx`select * from app.enroll_application_identity(${authId}::uuid,${name})`;
            return {
              authId,
              profileId: String(row.identity_profile_id),
              runId: String(row.identity_run_id),
            };
          }
          const coach = await person("Retention Coach");
          const athlete = await person("Retention Athlete");
          const stranger = await person("Retention Stranger");

          async function asActor(
            actor: typeof coach,
            query: string,
            args: postgres.JSONValue[] = [],
          ) {
            return tx.savepoint(async (connection) => {
              await connection.unsafe("set local role app_runtime");
              await connection`select set_config('app.current_auth_user_id',${actor.authId},true),
                set_config('app.current_profile_id',${actor.profileId},true),
                set_config('app.current_run_id',${actor.runId},true),
                set_config('app.current_run_role','member',true)`;
              const rows = await connection.unsafe(query, args);
              await connection.unsafe("reset role");
              return rows;
            });
          }
          await asActor(coach, "select app.submit_owned_coach_application()");
          await asActor(
            coach,
            "select app.save_owned_coach_application_contact(0,$1::jsonb)",
            [
              {
                phoneNumber: "+493012345678",
                instagramUrl: null,
                facebookUrl: null,
                linkedinUrl: null,
              },
            ],
          );
          await asActor(
            coach,
            `
            select app.upsert_owned_coach_profile('Retention Coach',
              'Fictional coach used to verify the retained booking notes.',
              array['Boxing'],'Europe/Berlin','hidden',
              '40000000-0000-4000-8000-000000000001'::uuid,null,null,null,null,null)`,
          );
          await tx`select app.review_coach_application(${coach.profileId}::uuid,
            'pending','approved','Disposable fixture approval','test','movx-identity-application-v1')`;
          await tx`update app.coach_profiles set visibility='visible' where profile_id=${coach.profileId}::uuid`;
          const [slot] = await asActor(
            coach,
            `
            select app.create_owned_coach_availability(
              (date_trunc('day',now())+interval '4 days 14 hours') at time zone 'Europe/Berlin',60) id`,
          );
          const [request] = await asActor(
            athlete,
            "select * from app.create_coach_booking_request($1::uuid)",
            [slot.id],
          );
          const [booking] = await asActor(
            coach,
            "select * from app.accept_coach_booking_request($1::uuid)",
            [request.request_id],
          );
          const bookingId = String(booking.booking_id);

          async function notes(
            actor: typeof coach,
            action: "read" | "save",
            args: { [key: string]: postgres.JSONValue },
          ) {
            const [result] = await asActor(
              actor,
              "select app.session_notes_command($1,$2::jsonb) value",
              [action, { bookingId, ...args }],
            );
            return result.value;
          }

          const sharedId = randomUUID();
          const privateText = "Private coaching preparation";
          const retired = {
            bookingId,
            kind: "shared",
            operationId: randomUUID(),
            body: "Historical shared note canary",
            revision: 0,
            videos: [
              {
                label: "Historical video",
                url: "https://www.instagram.com/reel/Notes_123/",
              },
            ],
          };
          const retiredResult = { id: sharedId, revision: 1 };
          await tx`insert into app.session_note_entries(id,booking_id,kind,author_id,body,videos,revision)
            values(${sharedId}::uuid,${bookingId}::uuid,'shared',${athlete.profileId}::uuid,
              ${retired.body},${tx.json(retired.videos)},1)`;
          await tx`insert into app.session_note_operations(booking_id,actor_id,kind,operation_id,payload,result)
            values(${bookingId}::uuid,${athlete.profileId}::uuid,'shared',${retired.operationId}::uuid,
              ${tx.json(retired)},${tx.json(retiredResult)})`;

          const plan = {
            kind: "plan",
            body: "Practise balance and stance",
            revision: 0,
            operationId: randomUUID(),
          };
          const privateNote = {
            kind: "private",
            body: privateText,
            revision: 0,
            operationId: randomUUID(),
          };
          const savedPlan = await notes(coach, "save", plan);
          const savedPrivate = await notes(coach, "save", privateNote);
          assert.deepEqual(await notes(coach, "save", plan), savedPlan);
          assert.deepEqual(
            await notes(coach, "save", privateNote),
            savedPrivate,
          );
          await assert.rejects(notes(athlete, "save", plan), forbidden);
          await assert.rejects(
            notes(stranger, "read", { kind: "shared" }),
            forbidden,
          );
          await assert.rejects(
            notes(athlete, "read", { kind: "private" }),
            forbidden,
          );
          await assert.rejects(notes(athlete, "save", retired), forbidden);
          await assert.rejects(
            notes(athlete, "save", { ...retired, operationId: randomUUID() }),
            forbidden,
          );

          const dialect = new PgDialect();
          for (const actor of [athlete, coach]) {
            const projection = await notes(actor, "read", { kind: "shared" });
            assert.deepEqual(projection.entries, []);
            assert.equal(projection.total, 0);
            assert.equal(projection.next, null);
            const repositoryTransaction = {
              execute(statement: SQL) {
                const query = dialect.sqlToQuery(statement);
                const [action, args] = query.params as [string, string];
                return asActor(actor, query.sql, [action, JSON.parse(args)]);
              },
            } as unknown as ActorDatabaseTransaction;
            const active = parseSessionNotesPage(
              await notesRecord(repositoryTransaction, {
                action: "read",
                args: { bookingId, kind: "plan" },
              }),
            );
            assert.equal(active.kind, "plan");
            assert.equal(active.plan?.body, plan.body);
            assert.equal(active.canWrite, actor === coach);
            assert.ok(!JSON.stringify(projection).includes(retired.body));
            assert.ok(!JSON.stringify(projection).includes(privateText));
          }
          const coachNotes = await notes(coach, "read", { kind: "private" });
          assert.equal(coachNotes.total, 1);
          assert.equal(coachNotes.entries[0].body, privateText);

          // Neither the function nor its RLS-visible owner query can recover
          // the retired text or its idempotent replay.
          const [restricted] = await tx.savepoint(async (connection) => {
            await connection.unsafe("set local role app_owner");
            const rows = await connection`select
              (select count(*)::int from app.session_note_entries where id=${sharedId}::uuid) entries,
              (select count(*)::int from app.session_note_operations
                where operation_id=${retired.operationId}::uuid) receipts`;
            await connection.unsafe("reset role");
            return rows;
          });
          assert.deepEqual(restricted, { entries: 0, receipts: 0 });
          const [stored] = await tx`select e.body,e.videos,o.payload,o.result
            from app.session_note_entries e join app.session_note_operations o
              on o.booking_id=e.booking_id and o.operation_id=${retired.operationId}::uuid
            where e.id=${sharedId}::uuid`;
          assert.deepEqual(stored, {
            body: retired.body,
            videos: retired.videos,
            payload: retired,
            result: retiredResult,
          });

          await assert.rejects(
            asActor(
              athlete,
              "select app.athlete_training_command('list','{}'::jsonb)",
            ),
            forbidden,
          );
          await assert.rejects(
            asActor(
              athlete,
              "select app.athlete_training_command('save','{}'::jsonb)",
            ),
            forbidden,
          );
          const [activeWorker] = await tx`select
            has_function_privilege('app_notification_worker','app.claim_notification_emails_v7(integer)','execute') allowed`;
          assert.equal(activeWorker.allowed, true);
          for (const call of [
            "app.claim_training_reminders()",
            "app.prepare_training_reminder(null,null)",
            "app.finish_training_reminder(null,null,'accepted',null)",
          ]) {
            await assert.rejects(
              tx.savepoint(async (connection) => {
                await connection.unsafe(
                  "set local role app_notification_worker",
                );
                await connection.unsafe("select " + call);
              }),
              forbidden,
            );
          }

          const trainingId = randomUUID();
          await tx`insert into app.athlete_training_entries
            (run_id,profile_id,occurrence_key,source,title,starts_at,ends_at,timezone,notes,videos)
            values(${athlete.runId}::uuid,${athlete.profileId}::uuid,
              ${"manual:" + trainingId},'personal','Retired training',now(),now()+interval '1 hour','UTC',
              ${retired.body},${tx.json(retired.videos)})`;
          await tx`insert into app.athlete_training_commands values(
            ${athlete.runId}::uuid,${athlete.profileId}::uuid,${trainingId}::uuid,${tx.json(retired)})`;
          await tx`insert into app.training_video_operations values(
            ${athlete.runId}::uuid,${athlete.profileId}::uuid,${trainingId}::uuid,${tx.json(retired.videos)})`;
          const purge = readFileSync(
            new URL(
              "../../scripts/sql/delete-retired-training-and-shared-notes.sql",
              import.meta.url,
            ),
            "utf8",
          );
          await assert.rejects(
            tx.savepoint(async (connection) => {
              await connection.unsafe("set local role app_runtime");
              await connection.unsafe(purge).simple();
            }),
            forbidden,
          );
          await tx.unsafe(purge).simple();
          await tx.unsafe("set local row_security = on");
          const [stillStored] = await tx`select
            (select count(*)::int from app.session_note_entries where kind='shared') entries,
            (select count(*)::int from app.session_note_operations where kind='shared') receipts,
            (select count(*)::int from app.athlete_training_entries) logs,
            (select count(*)::int from app.athlete_training_commands) commands,
            (select count(*)::int from app.training_video_operations) videos`;
          assert.deepEqual(stillStored, {
            entries: 0,
            receipts: 0,
            logs: 0,
            commands: 0,
            videos: 0,
          });
          assert.deepEqual(await notes(coach, "save", plan), savedPlan);
          assert.deepEqual(
            await notes(coach, "save", privateNote),
            savedPrivate,
          );
          assert.deepEqual(
            await notes(coach, "read", { kind: "private" }),
            coachNotes,
          );
          await assert.rejects(notes(athlete, "save", retired), forbidden);
          throw rollback;
        }),
        (error) => error === rollback,
      );
    } finally {
      await db.end({ timeout: 2 });
    }
  },
);
