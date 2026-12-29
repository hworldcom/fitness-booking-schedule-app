import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import {
  assertLocalSupabaseConfiguration,
  LOCAL_SUPABASE_DATABASE_CONTAINER as container,
} from "./lib/local-supabase-project.mjs";

assertLocalSupabaseConfiguration(readFileSync("supabase/config.toml", "utf8"));
const database = `mov507_workspace_${randomUUID().replaceAll("-", "")}`;
const migration = [
  "20261228000100_personal_workspace_session_handoff.sql",
  "20261228000200_personal_workspace_browser_authority.sql",
]
  .map((name) => readFileSync(`supabase/migrations/${name}`, "utf8"))
  .join("\n");
const studioUpgrade = readFileSync(
  "supabase/migrations/20261228000300_studio_workspace_session_handoff.sql",
  "utf8",
);
const digest = () => randomBytes(32).toString("hex");

function docker(args, input) {
  return execFileSync(
    "docker",
    ["exec", ...(input === undefined ? [] : ["-i"]), container, ...args],
    { input, encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024 },
  );
}

function execute(input) {
  return docker(
    [
      "psql",
      "-XqAt",
      "-U",
      "supabase_admin",
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
    ],
    input,
  ).trim();
}

async function exercise(sql) {
  const asRuntime = (work) =>
    sql.begin(async (tx) => {
      await tx`set local role app_runtime`;
      return work(tx);
    });
  const issue = (subject, source, code, browser, workspace = "personal") =>
    asRuntime(
      async (tx) =>
        (
          await tx`select app.issue_workspace_session_handoff(
        ${subject}::uuid, ${source}::uuid, ${workspace}, ${code}, ${browser}
      ) as allowed`
        )[0].allowed,
    );
  const redeem = (code, browser, session, workspace = "personal") =>
    asRuntime(
      async (tx) =>
        (
          await tx`select app.redeem_workspace_session_handoff(
        ${workspace}, ${code}, ${browser}, ${session}
      ) as allowed`
        )[0].allowed,
    );
  const read = (session, workspace = "personal") =>
    asRuntime(
      async (tx) =>
        (
          await tx`select * from app.current_workspace_session(${workspace}, ${session})`
        )[0],
    );
  const readPersonal = (digest) =>
    asRuntime(
      async (tx) =>
        (
          await tx`select * from app.read_personal_workspace_session(${digest})`
        )[0],
    );
  const revokePersonal = (digest) =>
    asRuntime(
      (tx) => tx`select app.revoke_personal_workspace_session(${digest})`,
    );
  const readStudio = (digest) =>
    asRuntime(
      async (tx) =>
        (
          await tx`select * from app.read_studio_workspace_session(${digest})`
        )[0],
    );
  const revokeStudio = (digest) =>
    asRuntime(
      (tx) => tx`select app.revoke_studio_workspace_session(${digest})`,
    );
  const register = async (subject, purpose = "ordinary") => {
    const source = randomUUID();
    await sql`insert into auth.sessions (id, user_id, created_at, updated_at)
      values (${source}::uuid, ${subject}::uuid, statement_timestamp(), statement_timestamp())`;
    assert.equal(
      await asRuntime(
        async (tx) =>
          (
            await tx`select app.grant_application_auth_session(
          ${subject}::uuid, ${source}::uuid, ${purpose}
        ) as allowed`
          )[0].allowed,
      ),
      true,
    );
    return source;
  };
  const handoff = async (subject, source, workspace = "personal") => {
    const code = digest();
    const browser = digest();
    assert.equal(await issue(subject, source, code, browser, workspace), true);
    return { code, browser };
  };

  const [authority] = await sql`
    select relrowsecurity and relforcerowsecurity and relowner = 'app_owner'::regrole as restricted
    from pg_class where oid = 'app.workspace_session_handoffs'::regclass
  `;
  assert.equal(authority.restricted, true);
  for (const role of ["anon", "authenticated", "app_runtime"]) {
    const [privileges] = await sql`select
      has_table_privilege(${role}, 'app.workspace_session_handoffs', 'SELECT,INSERT,UPDATE,DELETE') as direct,
      has_function_privilege(${role}, 'app.workspace_source_session_active(uuid,uuid)', 'EXECUTE') as eligibility,
      has_function_privilege(${role}, 'app.issue_workspace_session_handoff(uuid,uuid,text,text,text)', 'EXECUTE') as issue,
      has_function_privilege(${role}, 'app.redeem_workspace_session_handoff(text,text,text,text)', 'EXECUTE') as redeem,
      has_function_privilege(${role}, 'app.current_workspace_session(text,text)', 'EXECUTE') as read,
      has_function_privilege(${role}, 'app.read_personal_workspace_session(text)', 'EXECUTE') as personal_read,
      has_function_privilege(${role}, 'app.revoke_personal_workspace_session(text)', 'EXECUTE') as personal_revoke
    `;
    const runtime = role === "app_runtime";
    assert.deepEqual(privileges, {
      direct: false,
      eligibility: false,
      issue: runtime,
      redeem: runtime,
      read: runtime,
      personal_read: runtime,
      personal_revoke: runtime,
    });
  }

  const owner = randomUUID();
  const other = randomUUID();
  for (const [subject, provider] of [
    [owner, "email"],
    [other, "google"],
  ]) {
    const email = `${subject}@fixture.test`;
    await sql`insert into auth.users (id, email, email_confirmed_at, is_sso_user, is_anonymous)
      values (${subject}::uuid, ${email}, statement_timestamp(), false, false)`;
    await sql`insert into auth.identities (provider_id, user_id, identity_data, provider)
      values (${subject}, ${subject}::uuid, ${sql.json({ sub: subject, email })}, ${provider})`;
  }
  const source = await register(owner);
  const secondDevice = await register(owner);
  const recovery = await register(owner, "recovery");
  const agedGrant = await register(owner);
  const providerExpired = await register(other);
  const [parent] =
    await sql`select expires_at from app.application_auth_sessions
    where session_id = ${source}::uuid`;
  const first = await handoff(owner, source);
  const otherDevice = await handoff(owner, secondDevice);
  const stale = await handoff(owner, source);
  const revokedProvider = await handoff(other, providerExpired);

  for (const [subject, parentId, workspace] of [
    [other, source, "personal"],
    [owner, recovery, "personal"],
    [owner, randomUUID(), "personal"],
    [owner, source, "studio"],
    [owner, source, null],
  ]) {
    assert.equal(
      await issue(subject, parentId, digest(), digest(), workspace),
      false,
    );
  }
  assert.equal(await issue(owner, source, null, digest()), false);
  assert.equal(await issue(owner, source, first.code, first.browser), false);
  assert.equal(await redeem(first.code, digest(), digest()), false);
  assert.equal(await redeem(first.code, first.browser, first.browser), false);
  assert.equal(
    await redeem(first.code, first.browser, digest(), "studio"),
    false,
  );
  assert.equal(await redeem(digest(), first.browser, digest()), false);

  const candidates = [digest(), digest()];
  const results = await Promise.all(
    candidates.map((session) => redeem(first.code, first.browser, session)),
  );
  assert.equal(
    results.filter(Boolean).length,
    1,
    "Parallel submissions must establish only one grant",
  );
  const won = candidates[results.indexOf(true)];
  const lost = candidates[results.indexOf(false)];
  assert.equal(await redeem(first.code, first.browser, won), true);
  assert.equal(await redeem(first.code, first.browser, lost), false);
  assert.deepEqual(await read(won), {
    auth_user_id: owner,
    expires_at: parent.expires_at,
  });
  assert.equal(await read(lost), undefined);
  assert.equal(await readPersonal(lost), undefined);
  assert.deepEqual(await readPersonal(won), {
    auth_user_id: owner,
    source_session_id: source,
    email: `${owner}@fixture.test`,
    expires_at: parent.expires_at,
  });
  assert.equal(await read(won, "studio"), undefined);

  // Rehearse the forward update over an ordinary session with a live Personal grant.
  const beforeUpgrade = await readPersonal(won);
  execute(`begin;\n${studioUpgrade}\nrollback;`);
  assert.equal(
    execute(
      "select to_regprocedure('app.read_studio_workspace_session(text)') is null",
    ),
    "t",
  );
  assert.deepEqual(await readPersonal(won), beforeUpgrade);
  execute(`begin;\n${studioUpgrade}\ncommit;`);
  assert.deepEqual(await readPersonal(won), beforeUpgrade);
  for (const role of ["anon", "authenticated", "service_role", "app_runtime"]) {
    const [studioPrivileges] = await sql`select
      has_table_privilege(${role}, 'app.workspace_session_handoffs', 'SELECT,INSERT,UPDATE,DELETE') as direct,
      has_function_privilege(${role}, 'app.read_studio_workspace_session(text)', 'EXECUTE') as studio_read,
      has_function_privilege(${role}, 'app.revoke_studio_workspace_session(text)', 'EXECUTE') as studio_revoke`;
    assert.deepEqual(studioPrivileges, {
      direct: false,
      studio_read: role === "app_runtime",
      studio_revoke: role === "app_runtime",
    });
  }

  assert.equal(
    await issue(owner, recovery, digest(), digest(), "studio"),
    false,
  );
  assert.equal(
    await issue(owner, source, digest(), digest(), "business"),
    false,
  );
  const studio = await handoff(owner, source, "studio");
  const studioOtherDevice = await handoff(owner, secondDevice, "studio");
  const studioSession = digest();
  const studioOtherSession = digest();
  assert.equal(await redeem(studio.code, studio.browser, studioSession), false);
  assert.equal(
    await redeem(studio.code, digest(), studioSession, "studio"),
    false,
  );
  assert.equal(
    await redeem(first.code, first.browser, studioSession, "studio"),
    false,
  );
  assert.equal(await redeem(studio.code, studio.browser, won, "studio"), false);
  assert.equal(
    await redeem(studio.code, studio.browser, studioSession, "studio"),
    true,
  );
  assert.equal(
    await redeem(studio.code, studio.browser, studioSession, "studio"),
    true,
  );
  assert.equal(
    await redeem(studio.code, studio.browser, digest(), "studio"),
    false,
  );
  assert.equal(
    await redeem(
      studioOtherDevice.code,
      studioOtherDevice.browser,
      studioOtherSession,
      "studio",
    ),
    true,
  );
  assert.equal(await readPersonal(studioSession), undefined);
  assert.equal(await readStudio(won), undefined);
  assert.deepEqual(await readStudio(studioSession), beforeUpgrade);

  // Expiry prevents redemption even for a retry, but leaves an active grant usable.
  await sql`update app.workspace_session_handoffs set handoff_expires_at = statement_timestamp() - interval '1 second'
    where handoff_digest in (${first.code}, ${stale.code})`;
  assert.equal(await redeem(first.code, first.browser, won), false);
  assert.equal(await redeem(stale.code, stale.browser, digest()), false);
  assert.deepEqual(await read(won), {
    auth_user_id: owner,
    expires_at: parent.expires_at,
  });
  const last = await handoff(owner, source);
  assert.equal(
    (
      await sql`select 1 from app.workspace_session_handoffs where handoff_digest = ${stale.code}`
    ).length,
    0,
  );

  const otherSession = digest();
  assert.equal(await redeem(otherDevice.code, otherDevice.browser, won), false);
  assert.equal(
    await redeem(otherDevice.code, otherDevice.browser, otherSession),
    true,
  );

  const aged = await handoff(owner, agedGrant);
  const agedSession = digest();
  assert.equal(await redeem(aged.code, aged.browser, agedSession), true);
  await sql`update app.application_auth_sessions set expires_at = statement_timestamp() - interval '1 second'
    where session_id = ${agedGrant}::uuid`;
  assert.equal(await read(agedSession), undefined);
  assert.equal(await issue(owner, agedGrant, digest(), digest()), false);
  assert.equal(await redeem(aged.code, aged.browser, agedSession), false);

  const providerGrant = digest();
  assert.equal(
    await redeem(revokedProvider.code, revokedProvider.browser, providerGrant),
    true,
  );
  assert.equal((await read(providerGrant)).auth_user_id, other);
  await sql`update auth.users set banned_until = statement_timestamp() + interval '1 minute'
    where id = ${other}::uuid`;
  assert.equal(await read(providerGrant), undefined);
  assert.equal(await issue(other, providerExpired, digest(), digest()), false);
  await sql`update auth.users set banned_until = null, deleted_at = statement_timestamp()
    where id = ${other}::uuid`;
  assert.equal(await read(providerGrant), undefined);
  await sql`update auth.users set deleted_at = null where id = ${other}::uuid`;
  const [unlinked] =
    await sql`delete from auth.identities where user_id = ${other}::uuid returning *`;
  assert.equal(await read(providerGrant), undefined);
  await sql`insert into auth.identities (provider_id, user_id, identity_data, provider)
    values (${unlinked.provider_id}, ${unlinked.user_id}::uuid, ${sql.json(unlinked.identity_data)}, ${unlinked.provider})`;
  await sql`update auth.sessions set not_after = statement_timestamp() - interval '1 second'
    where id = ${providerExpired}::uuid`;
  assert.equal(await read(providerGrant), undefined);
  assert.equal(await issue(other, providerExpired, digest(), digest()), false);
  await sql`delete from auth.sessions where id = ${providerExpired}::uuid`;
  assert.equal(
    (
      await sql`select 1 from app.workspace_session_handoffs
    where handoff_digest = ${revokedProvider.code}`
    ).length,
    0,
  );

  await revokePersonal(lost);
  await revokePersonal(studioSession);
  await revokeStudio(won);
  assert.equal((await readPersonal(won)).source_session_id, source);
  assert.equal((await readStudio(studioSession)).source_session_id, source);
  await revokeStudio(studioSession);
  await revokeStudio(studioSession);
  assert.equal(await read(won), undefined);
  assert.equal(await readPersonal(won), undefined);
  assert.equal(await readStudio(studioSession), undefined);
  assert.ok(await readPersonal(otherSession));
  assert.ok(await readStudio(studioOtherSession));
  assert.equal(await redeem(last.code, last.browser, digest()), false);
  assert.equal(
    (await read(otherSession)).auth_user_id,
    owner,
    "Signing out one device preserves the other device",
  );
  await asRuntime(
    (tx) =>
      tx`select app.revoke_auth_credentials(${owner}::uuid, statement_timestamp())`,
  );
  assert.equal(await read(otherSession), undefined);
  assert.equal(await readStudio(studioOtherSession), undefined);
  assert.equal(
    (
      await sql`select count(*)::int as remaining from app.workspace_session_handoffs`
    )[0].remaining,
    0,
  );
}

let created = false;
let sql;
try {
  const schema = docker([
    "pg_dump",
    "--schema-only",
    "-U",
    "supabase_admin",
    "-d",
    "postgres",
  ]);
  docker(["createdb", "-U", "supabase_admin", "-O", "postgres", database]);
  created = true;
  console.log(`Created disposable workspace session database ${database}`);
  execute(schema);
  assert.equal(
    execute("select to_regclass('app.workspace_session_handoffs') is null;"),
    "t",
  );
  execute(`begin;\n${migration}\nrollback;`);
  assert.equal(
    execute("select to_regclass('app.workspace_session_handoffs') is null;"),
    "t",
  );
  execute(`begin;\n${migration}\ncommit;`);
  sql = postgres(
    `postgresql://supabase_admin:postgres@127.0.0.1:55322/${database}`,
    {
      max: 3,
      prepare: false,
      onnotice() {},
    },
  );
  await exercise(sql);
  console.log(
    "Passed Personal compatibility, populated Studio migration rollback, role isolation, browser binding, workspace isolation, parallel redemption, expiry and linked-device revocation.",
  );
  execFileSync(
    process.execPath,
    ["--import", "tsx", "--test", "tests/database/application-auth.test.ts"],
    {
      env: {
        ...process.env,
        DATABASE_TEST_URL: `postgresql://supabase_admin:postgres@127.0.0.1:55322/${database}`,
      },
      stdio: "inherit",
    },
  );
} finally {
  await sql?.end();
  if (created) {
    docker(["dropdb", "-U", "supabase_admin", database]);
    console.log(`Removed disposable workspace session database ${database}`);
  }
}
