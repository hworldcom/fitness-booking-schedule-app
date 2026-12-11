// MOV-317: operator authority only, no runtime/provider/coach authority changes.
import { createHash } from "node:crypto";
import postgres from "postgres";
import { assertLocalSupabaseConfiguration } from "./local-supabase-project.mjs";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const v4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export class PremiumOperatorError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = (code) => {
  throw new PremiumOperatorError(code);
};
export function parsePremiumArgs(argv) {
  if (argv.length === 1 && argv[0] === "--help") return { help: true };
  const allowed = new Set([
    "environment",
    "target",
    "email",
    "enabled",
    "expected-revision",
    "operation-id",
    "reason",
    "operator",
    "auth-id",
    "profile-id",
    "run-id",
    "confirm",
    "rehearsal-project",
  ]);
  const values = new Map();
  let apply = false;
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name === "--apply") {
      if (apply) fail("invalid");
      apply = true;
      continue;
    }
    const key = name.startsWith("--") ? name.slice(2) : "";
    if (
      !allowed.has(key) ||
      values.has(key) ||
      !argv[i + 1] ||
      argv[i + 1].startsWith("--")
    )
      fail("invalid");
    values.set(key, argv[++i]);
  }
  const environment = values.get("environment"),
    target = values.get("target"),
    email = values.get("email")?.trim().toLowerCase(),
    enabled = values.get("enabled"),
    operation = values.get("operation-id"),
    reason = values.get("reason")?.trim(),
    operator = values.get("operator")?.trim();
  const expectedRaw = values.get("expected-revision"),
    expected = expectedRaw === undefined ? undefined : Number(expectedRaw);
  const auth = values.get("auth-id"),
    profile = values.get("profile-id"),
    run = values.get("run-id"),
    confirm = values.get("confirm"),
    project = values.get("rehearsal-project");
  if (
    !["local", "rehearsal"].includes(environment) ||
    typeof target !== "string" ||
    target.length > 200 ||
    !email ||
    email.length > 254 ||
    !/^[-a-z0-9.!#$%&'*+/=?^_`{|}~]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email) ||
    !["true", "false"].includes(enabled) ||
    !v4.test(operation ?? "") ||
    !reason ||
    reason.length < 10 ||
    reason.length > 500 ||
    !operator ||
    operator.length < 3 ||
    operator.length > 120 ||
    /[\u0000-\u001f\u007f]/u.test(reason + operator)
  )
    fail("invalid");
  if (
    expectedRaw !== undefined &&
    (!/^(0|[1-9][0-9]{0,5})$/.test(expectedRaw) ||
      !Number.isInteger(expected) ||
      expected > 999999)
  )
    fail("invalid");
  const ids = [auth, profile, run];
  if (ids.some((x) => x !== undefined) && !ids.every((x) => uuid.test(x ?? "")))
    fail("invalid");
  if (
    apply
      ? !ids.every(Boolean) ||
        expected === undefined ||
        !/^[a-f0-9]{64}$/.test(confirm ?? "")
      : confirm !== undefined
  )
    fail("confirmation-required");
  if (
    environment === "rehearsal"
      ? !/^mov68-notification-qa-[a-f0-9]{10}$/.test(project ?? "")
      : project !== undefined
  )
    fail("target-mismatch");
  return {
    help: false,
    environment,
    target,
    email,
    enabled: enabled === "true",
    operation,
    reason,
    operator,
    expected,
    auth,
    profile,
    run,
    confirm,
    project,
    apply,
  };
}

export function premiumTarget(raw, input, config) {
  if (typeof raw !== "string" || raw.length > 4096) fail("configuration");
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail("configuration");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    !url.username ||
    !url.password ||
    url.search ||
    url.hash
  )
    fail("target-mismatch");
  const target = `${url.hostname}:${url.port}${url.pathname}`;
  if (input.target !== target || url.pathname !== "/postgres")
    fail("target-mismatch");
  if (input.environment === "local") {
    if (url.port !== "55322") fail("target-mismatch");
    try {
      assertLocalSupabaseConfiguration(config);
    } catch {
      fail("target-mismatch");
    }
  } else {
    if (url.port !== "55422") fail("target-mismatch");
    const found = new Map();
    let section = "";
    for (const line of config.split(/\r?\n/)) {
      const h = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
      if (h) section = h[1];
      const a = /^\s*([a-z_]+)\s*=\s*(.*?)\s*(?:#.*)?$/.exec(line);
      if (a) {
        const k = section + "." + a[1];
        if (found.has(k)) fail("target-mismatch");
        found.set(k, a[2]);
      }
    }
    if (
      found.get(".project_id") !== JSON.stringify(input.project) ||
      found.get("db.port") !== "55422" ||
      found.get("api.port") !== "55421" ||
      found.get("local_smtp.port") !== "55424"
    )
      fail("target-mismatch");
  }
  return { raw, target };
}

export function premiumConfirmation(input, identity, fingerprint, expected) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        environment: input.environment,
        target: input.target,
        fingerprint,
        email: input.email,
        auth: identity.authId,
        profile: identity.profileId,
        run: identity.runId,
        operation: input.operation,
        enabled: input.enabled,
        expected,
        reason: input.reason,
        operator: input.operator,
      }),
    )
    .digest("hex");
}

async function ownerAndTarget(tx) {
  const [r] =
    await tx`select current_user=session_user same,(rolsuper or(rolcreatedb and rolcreaterole and rolbypassrls)) allowed from pg_roles where rolname=session_user`;
  if (!r?.same || !r.allowed) fail("owner-required");
  const [p] =
    await tx`select (select system_identifier::text from pg_control_system()) cluster,(select oid::text from pg_database where datname=current_database()) database_id,current_database() database_name`;
  if (p.database_name !== "postgres") fail("target-mismatch");
  const [schema] =
    await tx`select to_regprocedure('app.set_premium_ai_access(uuid,uuid,uuid,uuid,integer,boolean,text,text)') is not null and to_regclass('app.premium_ai_access_events') is not null and to_regclass('app.premium_ai_entitlements') is not null ready`;
  if (!schema.ready) fail("prerequisite-missing");
  return { cluster: p.cluster, databaseId: p.database_id };
}

async function account(tx, input, lock) {
  const users = lock
    ? await tx`select id,email,email_confirmed_at is not null verified,deleted_at is not null deleted,coalesce(banned_until>clock_timestamp(),false) banned from auth.users where lower(email)=${input.email} limit 2 for share`
    : await tx`select id,email,email_confirmed_at is not null verified,deleted_at is not null deleted,coalesce(banned_until>clock_timestamp(),false) banned from auth.users where lower(email)=${input.email} limit 2`;
  if (users.length !== 1)
    fail(users.length ? "identity-ambiguous" : "identity-missing");
  const u = users[0];
  if (!u.verified || u.deleted || u.banned) fail("identity-unavailable");
  const profiles = lock
    ? await tx`select id,record_source,claimed_at is not null claimed from app.profiles where auth_user_id=${u.id}::uuid limit 2 for share`
    : await tx`select id,record_source,claimed_at is not null claimed from app.profiles where auth_user_id=${u.id}::uuid limit 2`;
  if (profiles.length !== 1)
    fail(profiles.length ? "identity-ambiguous" : "identity-missing");
  const p = profiles[0];
  if (!p.claimed || p.record_source !== "user") fail("identity-unavailable");
  const memberships =
    await tx`select m.run_id,m.role,m.status,d.status dataset_status,d.catalogue_visibility from app.demo_run_participants m join app.demo_runs d on d.id=m.run_id where m.profile_id=${p.id}::uuid and (${input.run ?? null}::uuid is null or m.run_id=${input.run ?? null}::uuid) and m.status='active' and d.status='active' and d.catalogue_visibility='public' limit 2`;
  if (memberships.length !== 1)
    fail(memberships.length ? "identity-ambiguous" : "identity-unavailable");
  const m = memberships[0];
  if (lock) {
    const d =
      await tx`select id from app.demo_runs where id=${m.run_id}::uuid and status='active' and catalogue_visibility='public' for share`;
    if (d.length !== 1) fail("identity-unavailable");
    const member =
      await tx`select run_id from app.demo_run_participants where run_id=${m.run_id}::uuid and profile_id=${p.id}::uuid and role=${m.role} and status='active' for share`;
    if (member.length !== 1) fail("identity-unavailable");
  }
  if (
    (input.auth && input.auth !== u.id) ||
    (input.profile && input.profile !== p.id) ||
    (input.run && input.run !== m.run_id)
  )
    fail("identity-mismatch");
  const [coach] =
    await tx`select c.is_demo,a.status from app.coach_profiles c left join app.coach_applications a on a.profile_id=c.profile_id where c.profile_id=${p.id}::uuid and c.run_id=${m.run_id}::uuid`;
  const coachStatus = coach?.is_demo ? "demo" : (coach?.status ?? "none");
  return {
    email: input.email,
    authId: u.id,
    profileId: p.id,
    runId: m.run_id,
    role: m.role,
    verified: true,
    coachStatus,
    coachEligible: ["approved", "demo"].includes(coachStatus),
  };
}

async function current(tx, identity) {
  const [row] =
    await tx`select coalesce((select max(revision) from app.premium_ai_access_events where profile_id=${identity.profileId}::uuid and run_id=${identity.runId}::uuid),0)::integer owner_revision,e.auth_user_id,e.enabled,e.revision from (select true) one left join app.premium_ai_entitlements e on e.profile_id=${identity.profileId}::uuid and e.run_id=${identity.runId}::uuid`;
  if (row.revision && row.revision > row.owner_revision) fail("unavailable");
  return {
    ownerRevision: row.owner_revision,
    storedRevision: row.revision ?? 0,
    premium: !!row.enabled && row.auth_user_id === identity.authId,
  };
}

async function receipt(tx, input, identity) {
  const [r] =
    await tx`select * from app.premium_ai_access_events where operation_id=${input.operation}::uuid`;
  if (!r) return null;
  if (
    r.auth_user_id !== identity.authId ||
    r.profile_id !== identity.profileId ||
    r.run_id !== identity.runId ||
    r.enabled !== input.enabled ||
    r.reason !== input.reason ||
    r.operator_reference !== input.operator ||
    (input.expected !== undefined && r.expected_revision !== input.expected)
  )
    fail("conflict");
  return {
    operationId: r.operation_id,
    premium: r.enabled,
    revision: r.revision,
    expectedRevision: r.expected_revision,
  };
}

export async function runPremiumOperator(input, configuration) {
  const db = postgres(configuration.raw, {
    max: 1,
    prepare: false,
    ssl: false,
    connect_timeout: 5,
    onnotice() {},
    connection: { statement_timeout: 5000 },
  });
  let writeAttempted = false;
  try {
    return await db.begin(
      input.apply ? "read write" : "read only",
      async (tx) => {
        const fingerprint = await ownerAndTarget(tx),
          identity = await account(tx, input, input.apply),
          prior = await receipt(tx, input, identity),
          before = await current(tx, identity);
        const expected =
          input.expected ?? prior?.expectedRevision ?? before.ownerRevision;
        if (!prior && expected !== before.ownerRevision) fail("conflict");
        const confirm = premiumConfirmation(
          input,
          identity,
          fingerprint,
          expected,
        );
        const summary = {
          target: input.target,
          environment: input.environment,
          fingerprint,
          identity,
          current: before,
          requestedPremium: input.enabled,
          operationId: input.operation,
          expectedRevision: expected,
          confirmation: confirm,
        };
        if (!input.apply)
          return { state: "dry-run", ...summary, previousOutcome: prior };
        if (input.confirm !== confirm) fail("confirmation-mismatch");
        if (prior)
          return { state: "recovered", ...summary, historicalOutcome: prior };
        writeAttempted = true;
        const [saved] =
          await tx`select app.set_premium_ai_access(${identity.profileId}::uuid,${identity.runId}::uuid,${identity.authId}::uuid,${input.operation}::uuid,${expected},${input.enabled},${input.reason},${input.operator}) value`;
        const value = saved?.value;
        if (
          value?.operationId !== input.operation ||
          value.premium !== input.enabled ||
          value.revision !== expected + 1
        )
          fail("unknown");
        return {
          state: "committed",
          ...summary,
          historicalOutcome: value,
          current: await current(tx, identity),
        };
      },
    );
  } catch (error) {
    if (error instanceof PremiumOperatorError) throw error;
    if (
      error instanceof postgres.PostgresError &&
      ["40001", "23505"].includes(error.code)
    )
      fail("conflict");
    if (
      error instanceof postgres.PostgresError &&
      ["22023", "42501"].includes(error.code)
    )
      fail("rejected");
    fail(writeAttempted ? "unknown" : "unavailable");
  } finally {
    await db.end({ timeout: 1 }).catch(() => {});
  }
}

export function premiumError(error, operation) {
  const code =
    error instanceof PremiumOperatorError ? error.code : "unavailable";
  return {
    state: code,
    ...(v4.test(operation ?? "") ? { operationId: operation } : {}),
    message:
      code === "unknown"
        ? "Verify or retry this exact operation and payload; do not create a new operation ID."
        : "Premium operation did not complete. Inspect the dry run and current account before applying.",
  };
}
