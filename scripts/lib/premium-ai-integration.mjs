// MOV-317: owner CLI against the caller's exact disposable real Auth/SQL stack.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function rehearsePremiumOperator({
  checkout,
  project,
  dbUrl,
  runtimeUrl,
  database,
  coach,
  athlete,
  stranger,
  pass,
  output,
}) {
  assert.match(project, /^mov68-notification-qa-[a-f0-9]{10}$/);
  const u = new URL(dbUrl);
  assert.equal(u.hostname, "127.0.0.1");
  assert.equal(u.port, "55422");
  assert.equal(u.pathname, "/postgres");
  const config = await readFile(
    path.join(checkout, "supabase/config.toml"),
    "utf8",
  );
  assert.ok(config.includes(JSON.stringify(project)));
  const [coachBefore] =
    await database`select to_jsonb(u) auth,to_jsonb(p) profile,to_jsonb(m) membership from auth.users u join app.profiles p on p.auth_user_id=u.id join app.demo_run_participants m on m.profile_id=p.id and m.run_id=${coach.runId}::uuid where u.id=${coach.authId}::uuid`;
  const [athleteBefore] =
    await database`select to_jsonb(u) auth,to_jsonb(p) profile from auth.users u join app.profiles p on p.auth_user_id=u.id where u.id=${athlete.authId}::uuid`;
  const base = (person, operation = randomUUID(), enabled = true) => [
    "--environment",
    "rehearsal",
    "--rehearsal-project",
    project,
    "--target",
    "127.0.0.1:55422/postgres",
    "--email",
    person.email,
    "--enabled",
    String(enabled),
    "--operation-id",
    operation,
    "--reason",
    "Explicit disposable premium operator verification",
    "--operator",
    "mov317-integration",
  ];
  const run = (args, expected = 0, url = dbUrl) => {
    const result = spawnSync(
      process.execPath,
      ["scripts/manage-premium-ai.mjs", ...args],
      {
        cwd: checkout,
        encoding: "utf8",
        timeout: 15000,
        maxBuffer: 100000,
        env: { PATH: process.env.PATH, PREMIUM_AI_OPERATOR_DATABASE_URL: url },
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, expected, result.stdout + result.stderr);
    assert.equal((result.stdout + result.stderr).includes(dbUrl), false);
    assert.equal((result.stdout + result.stderr).includes(runtimeUrl), false);
    const value = JSON.parse((expected ? result.stderr : result.stdout).trim());
    return value;
  };
  const apply = (args, plan) => [
    ...args,
    "--expected-revision",
    String(plan.expectedRevision),
    "--auth-id",
    plan.identity.authId,
    "--profile-id",
    plan.identity.profileId,
    "--run-id",
    plan.identity.runId,
    "--apply",
    "--confirm",
    plan.confirmation,
  ];
  const rows = async () =>
    (
      await database`select (select count(*) from app.premium_ai_entitlements) entitlements,(select count(*) from app.premium_ai_access_events) events`
    )[0];
  const args = base(coach),
    before = await rows(),
    plan = run(args);
  assert.equal(plan.state, "dry-run");
  assert.equal(plan.current.premium, false);
  assert.equal(plan.current.ownerRevision, 0);
  assert.equal(plan.identity.coachEligible, true);
  assert.deepEqual(await rows(), before);
  assert.equal(run([...args, "--apply"], 1).state, "confirmation-required");
  const wrong = apply(args, plan);
  wrong[wrong.indexOf("--confirm") + 1] = "a".repeat(64);
  assert.equal(run(wrong, 1).state, "confirmation-mismatch");
  assert.deepEqual(await rows(), before);
  const wrongIdentity = apply(args, plan);
  wrongIdentity[wrongIdentity.indexOf("--auth-id") + 1] = athlete.authId;
  assert.equal(run(wrongIdentity, 1).state, "identity-mismatch");
  assert.deepEqual(await rows(), before);
  const wrongTarget = [...args];
  wrongTarget[wrongTarget.indexOf("--target") + 1] = "127.0.0.1:55322/postgres";
  assert.equal(run(wrongTarget, 1).state, "target-mismatch");
  const wrongEnvironment = [...args];
  wrongEnvironment[wrongEnvironment.indexOf("--environment") + 1] =
    "production";
  assert.equal(run(wrongEnvironment, 1).state, "invalid");
  assert.equal(run(args, 1, runtimeUrl).state, "owner-required");
  const committed = run(apply(args, plan));
  assert.equal(committed.state, "committed");
  assert.equal(committed.current.premium, true);
  assert.equal(committed.current.ownerRevision, 1);
  assert.equal(run(apply(args, plan)).state, "recovered");
  assert.deepEqual(await rows(), { entitlements: "1", events: "1" });
  const revokeArgs = base(coach, randomUUID(), false),
    revokePlan = run(revokeArgs);
  assert.equal(revokePlan.expectedRevision, 1);
  assert.equal(run(apply(revokeArgs, revokePlan)).current.premium, false);
  const historical = run(apply(args, plan));
  assert.equal(historical.state, "recovered");
  assert.equal(historical.historicalOutcome.premium, true);
  assert.equal(historical.current.premium, false);
  assert.equal(historical.current.ownerRevision, 2);
  assert.deepEqual(await rows(), { entitlements: "1", events: "2" });
  assert.equal(
    run([...base(coach), "--expected-revision", "0"], 1).state,
    "conflict",
  );
  const changed = [...apply(args, plan)];
  changed[changed.indexOf("--reason") + 1] =
    "Different operation payload must be refused";
  assert.equal(run(changed, 1).state, "conflict");
  assert.deepEqual(await rows(), { entitlements: "1", events: "2" });
  pass(
    "owner CLI dry-run has no writes; exact confirmed grant/revoke/replay, historical-vs-current recovery and stale/changed/unsafe target/runtime denials",
  );

  const missing = base({
    ...coach,
    email: `missing-${randomUUID()}@users.movx.test`,
  });
  assert.equal(run(missing, 1).state, "identity-missing");
  const original = coachBefore.auth;
  for (const field of ["email_confirmed_at", "banned_until", "deleted_at"]) {
    if (field === "email_confirmed_at")
      await database`update auth.users set email_confirmed_at=null where id=${coach.authId}::uuid`;
    if (field === "banned_until")
      await database`update auth.users set banned_until=now()+interval '1 day' where id=${coach.authId}::uuid`;
    if (field === "deleted_at")
      await database`update auth.users set deleted_at=now() where id=${coach.authId}::uuid`;
    try {
      assert.equal(run(base(coach), 1).state, "identity-unavailable");
    } finally {
      await database`update auth.users set email_confirmed_at=${original.email_confirmed_at}::text::timestamptz,banned_until=${original.banned_until}::text::timestamptz,deleted_at=${original.deleted_at}::text::timestamptz,updated_at=${original.updated_at}::text::timestamptz where id=${coach.authId}::uuid`;
    }
  }
  const duplicate = randomUUID();
  await database`insert into auth.users(id,email,email_confirmed_at,is_sso_user,is_anonymous) values(${duplicate}::uuid,${coach.email},now(),true,false)`;
  try {
    assert.equal(run(base(coach), 1).state, "identity-ambiguous");
  } finally {
    await database`delete from auth.users where id=${duplicate}::uuid`;
  }
  assert.deepEqual(await rows(), { entitlements: "1", events: "2" });
  // Premium stays independent of coach approval and app roles.
  const athleteArgs = base(athlete),
    athletePlan = run(athleteArgs);
  assert.equal(athletePlan.identity.coachEligible, false);
  const athleteGrant = run(apply(athleteArgs, athletePlan));
  assert.equal(athleteGrant.current.premium, true);
  assert.equal(athleteGrant.identity.coachEligible, false);
  const [coachAfter] =
    await database`select to_jsonb(u) auth,to_jsonb(p) profile,to_jsonb(m) membership from auth.users u join app.profiles p on p.auth_user_id=u.id join app.demo_run_participants m on m.profile_id=p.id and m.run_id=${coach.runId}::uuid where u.id=${coach.authId}::uuid`;
  const [athleteAfter] =
    await database`select to_jsonb(u) auth,to_jsonb(p) profile from auth.users u join app.profiles p on p.auth_user_id=u.id where u.id=${athlete.authId}::uuid`;
  assert.deepEqual(coachAfter, coachBefore);
  assert.deepEqual(athleteAfter, athleteBefore);
  pass(
    "missing/unverified/deleted/banned/ambiguous identities fail closed; premium does not approve coaches or alter original Auth/profile/membership",
  );

  const goneArgs = base(stranger),
    gonePlan = run(goneArgs);
  run(apply(goneArgs, gonePlan));
  const [membership] =
    await database`select to_jsonb(m) value from app.demo_run_participants m where run_id=${stranger.runId}::uuid and profile_id=${stranger.profileId}::uuid`;
  await database`delete from app.demo_run_participants where run_id=${stranger.runId}::uuid and profile_id=${stranger.profileId}::uuid`;
  assert.equal(run(base(stranger), 1).state, "identity-unavailable");
  await database`insert into app.demo_run_participants select (jsonb_populate_record(null::app.demo_run_participants,${database.json(membership.value)}::jsonb)).*`;
  const restoredArgs = base(stranger),
    restoredPlan = run(restoredArgs);
  assert.equal(restoredPlan.current.storedRevision, 0);
  assert.equal(restoredPlan.current.ownerRevision, 1);
  assert.equal(restoredPlan.expectedRevision, 1);
  assert.equal(run(apply(restoredArgs, restoredPlan)).current.ownerRevision, 2);
  await writeFile(
    path.join(output, "premium-operator-results.json"),
    JSON.stringify(
      {
        state: "passed",
        realAuthIds: [coach.authId, athlete.authId, stranger.authId],
        dryRunWrites: 0,
        coachRecoveryCurrent: false,
        athleteCoachEligible: false,
        auditRevisionAfterRecreate: 2,
        noProviderCalls: true,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  pass(
    "membership removal/recreation retains audit revision, exact operator commands are recoverable and no provider setup is needed",
  );
}
