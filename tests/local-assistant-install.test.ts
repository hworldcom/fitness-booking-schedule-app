import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  parseAssistantInstallArgs,
  assistantConfirmation,
  assistantHistory,
  assertOriginalAuthority,
  assertVerbatimLedger,
  objectHash,
  assertPopulatedRestore,
  assertWorkerPorts,
} from "../scripts/lib/local-assistant-install.mjs";

test("worker accepts only budget ports and pinned pure PUBLIC validators", () => {
  const validators = [
    {
      name: "app.valid_coach_website_content(jsonb)",
      sourceHash: "1200c35a8f009590d09d184ab994abf5",
      security: false,
      volatility: "i",
    },
    {
      name: "app.valid_coach_website_text(text,integer,boolean)",
      sourceHash: "5e42075f811b0ed77183e24260f2bdcd",
      security: false,
      volatility: "i",
    },
  ];
  const ports = [
    "app.ai_budget_policy_terms(uuid,uuid,text)",
    "app.reserve_ai_budget(uuid,uuid,uuid,text,bigint,bigint)",
    "app.settle_ai_budget(uuid,uuid,jsonb)",
    ...validators.map((r) => r.name),
  ].sort();
  assert.doesNotThrow(() => assertWorkerPorts(ports, validators));
  assert.throws(() =>
    assertWorkerPorts([...ports, "app.owner_command()"].sort(), validators),
  );
  for (const change of [
    { security: true },
    { volatility: "v" },
    { sourceHash: "changed-to-read-private-data" },
  ])
    assert.throws(() =>
      assertWorkerPorts(ports, [
        { ...validators[0], ...change },
        validators[1],
      ]),
    );
});

test("populated restore permits default ACL representation only with identical effective privileges", () => {
  const before = {
    rows: { "app.data": "unchanged" },
    relations: [
      {
        name: "app.data",
        acl: ["owner=all/owner"],
        owner: "owner",
        forced: true,
      },
    ],
  };
  const restored = {
    ...before,
    relations: [{ ...before.relations[0], acl: null }],
  };
  const effective = [
    { name: "app.data", grantee: "owner", privilege: "SELECT" },
  ];
  assert.doesNotThrow(() =>
    assertPopulatedRestore(
      before,
      restored,
      effective,
      structuredClone(effective),
    ),
  );
  assert.throws(() =>
    assertPopulatedRestore(before, restored, effective, [
      ...effective,
      { name: "app.data", grantee: "PUBLIC", privilege: "SELECT" },
    ]),
  );
  assert.throws(() =>
    assertPopulatedRestore(
      before,
      { ...restored, rows: { "app.data": "changed" } },
      effective,
      effective,
    ),
  );
  assert.throws(() =>
    assertPopulatedRestore(
      before,
      { ...restored, relations: [{ ...restored.relations[0], forced: false }] },
      effective,
      effective,
    ),
  );
});

test("retained installer defaults to check and accepts only exact apply/recovery flags", () => {
  assert.deepEqual(parseAssistantInstallArgs([]), {
    apply: false,
    run: null,
    confirm: null,
  });
  const run = randomUUID(),
    confirm = "a".repeat(64);
  assert.deepEqual(
    parseAssistantInstallArgs(["--apply", "--confirm", confirm, "--run", run]),
    { apply: true, run, confirm },
  );
  assert.deepEqual(parseAssistantInstallArgs(["--check", "--run", run]), {
    apply: false,
    run,
    confirm: null,
  });
  for (const args of [
    ["--apply"],
    ["--confirm", confirm],
    ["--apply", "--confirm", "bad"],
    ["--run", "../postgres"],
    ["--run"],
    ["--check", "--apply", "--confirm", confirm],
    ["--check", "--check"],
    ["--target", "production"],
    ["--sql", "drop schema app"],
  ])
    assert.throws(() => parseAssistantInstallArgs(args));
});
test("confirmation binds actual container, cluster, DB, full historical statements and every source", () => {
  const identity = {
    container: "local-container",
    cluster: "cluster-a",
    database: "postgres",
    databaseId: "5",
  };
  const ledger = [
    { version: "old", name: "old", statements: ["select 1", "select 2"] },
  ];
  const sources = [{ file: "old.sql", source: "select 1; select 2" }];
  const confirmation = assistantConfirmation(identity, ledger, sources);
  assert.equal(
    assistantConfirmation(
      structuredClone(identity),
      structuredClone(ledger),
      structuredClone(sources),
    ),
    confirmation,
  );
  for (const changed of [
    { ...identity, container: "replacement" },
    { ...identity, cluster: "replacement" },
    { ...identity, databaseId: "other" },
  ])
    assert.notEqual(
      assistantConfirmation(changed, ledger, sources),
      confirmation,
    );
  assert.notEqual(
    assistantConfirmation(
      identity,
      [{ ...ledger[0], statements: ["select 1; select 2"] }],
      sources,
    ),
    confirmation,
  );
  assert.notEqual(
    assistantConfirmation(identity, ledger, [
      { ...sources[0], source: "changed" },
    ]),
    confirmation,
  );
});
test("history refuses gaps, unknown source versions and historical statement drift", () => {
  assert.throws(() => assistantHistory([], []));
  const sources = Array.from({ length: 74 }, (_, i) => ({
    file: String(i).padStart(14, "0") + "_unreviewed.sql",
    source: "select 1",
  }));
  assert.throws(() => assistantHistory([], sources));
  const original = [
    { version: "old", name: "old", statements: ["select 1", "select 2"] },
  ];
  assert.doesNotThrow(() =>
    assertVerbatimLedger(structuredClone(original), objectHash(original)),
  );
  for (const changed of [
    [],
    [{ ...original[0], statements: ["select 1; select 2"] }],
    [{ ...original[0], name: "renamed" }],
    [...original, { ...original[0], version: "unknown" }],
  ])
    assert.throws(() => assertVerbatimLedger(changed, objectHash(original)));
});
test("role preservation rejects credential changes, extra roles and privilege escalation", () => {
  const before = {
    roles: { app_owner: "original-password-and-attrs", app_runtime: "runtime" },
    members: [],
  };
  const member = {
    role: "app_ai_budget_worker",
    member: "owned_login",
    admin: false,
  };
  const after = {
    roles: {
      ...before.roles,
      app_ai_budget_worker: "no-login",
      owned_login: "random",
    },
    members: [member],
  };
  assert.doesNotThrow(() =>
    assertOriginalAuthority(before, after, "owned_login"),
  );
  for (const changed of [
    { ...after, roles: { ...after.roles, app_owner: "rotated" } },
    { ...after, roles: { ...after.roles, surprise_login: "other" } },
    { ...after, members: [{ ...member, admin: true }] },
    {
      ...after,
      members: [
        member,
        { role: "app_owner", member: "owned_login", admin: false },
      ],
    },
    {
      ...after,
      members: [
        member,
        { role: "app_owner", member: "app_runtime", admin: false },
      ],
    },
  ])
    assert.throws(() =>
      assertOriginalAuthority(before, changed, "owned_login"),
    );
  assert.doesNotThrow(() =>
    assertOriginalAuthority(before, structuredClone(before)),
  );
  assert.throws(() => assertOriginalAuthority(before, after));
});
test("unsafe invocation fails before SQL or private output and never echoes credentials", () => {
  const result = spawnSync(
    process.execPath,
    [
      "scripts/install-local-assistant-runtime.mjs",
      "--target",
      "postgresql://secret:password@hosted.invalid/db",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no credential or backup was created/i);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /password|hosted\.invalid/,
  );
});
