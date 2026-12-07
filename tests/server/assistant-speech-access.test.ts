import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import {
  createSpeechAccess,
  type SpeechAccessPorts,
} from "@/server/assistant/speech-access";
import { withSpeechDependencies } from "@/server/assistant/speech-service";
import { createSpeechTiming } from "@/server/assistant/speech-timing";
import {
  usingDatabaseConnection,
  type DatabaseConnection,
} from "@/server/db/client";
import { withActorDatabaseContext } from "@/server/db/authorization/repository";
import { withAssistantBudget } from "@/server/db/assistant/repository";
import type { AssistantConfig } from "@/server/assistant/config";
import { AssistantError } from "@/server/assistant/contracts";
import type { VerifiedAuthContext } from "@/server/auth/session";
import type { ApplicationIdentitySnapshot } from "@/auth/identity-contracts";

function fixture() {
  const now = 1700000000000,
    subject = randomUUID(),
    profile = randomUUID(),
    run = randomUUID();
  const config: AssistantConfig = {
    provider: "openai",
    model: "gpt-6-luna",
    key: "fixture-not-used",
    profiles: [profile],
    scopeKey: Buffer.alloc(32, 1).toString("base64"),
    environment: "fixture",
    authority: randomUUID(),
    policy: randomUUID(),
    workerUrl: "postgresql://unused:unused@127.0.0.1:55322/unused",
  };
  let context: VerifiedAuthContext = {
    session: {
      status: "signed-in",
      subject,
      email: "fixture@example.invalid",
      expiresAt: now / 1000 + 3600,
    },
    authSessionId: randomUUID(),
    emailOtpAuthenticatedAt: null,
  };
  let identity: ApplicationIdentitySnapshot = {
    status: "enrolled",
    profile: { id: profile, slug: "fixture", displayName: "Fixture" },
    demoRun: { id: run, slug: "fixture", name: "Fixture" },
    role: "member",
  };
  let access = { coachStatus: "approved", premium: true, budgetState: "ready" };
  const calls: string[] = [];
  const ports: SpeechAccessPorts = {
    context: async () => {
      calls.push("session");
      return context;
    },
    identity: async () => {
      calls.push("identity");
      return identity;
    },
    inspect: async (actor, readiness) => {
      assert.equal(actor.authUserId, subject);
      calls.push(readiness ? "access-budget" : "access");
      return access;
    },
    now: () => now,
  };
  return {
    config,
    ports,
    calls,
    create: () => createSpeechAccess(config, ports),
    setContext: (value: VerifiedAuthContext) => {
      context = value;
    },
    context: () => context,
    setIdentity: (value: ApplicationIdentitySnapshot) => {
      identity = value;
    },
    identity: () => identity,
    setAccess: (value: Partial<typeof access>) => {
      access = { ...access, ...value };
    },
  };
}

test("speech combines initial eligibility/budget and only checks current identity/access at playback", async () => {
  const f = fixture(),
    access = f.create(),
    p = await access.authorize();
  assert.equal(await access.ready(p), "ready");
  assert.equal(await access.ready(p), "ready");
  assert.deepEqual(f.calls, ["session", "identity", "access-budget"]);
  assert.equal(await access.revalidate(p), p);
  assert.deepEqual(f.calls, [
    "session",
    "identity",
    "access-budget",
    "session",
    "identity",
    "access",
  ]);
  await assert.rejects(
    access.authorize(),
    (e) => e instanceof AssistantError && e.code === "invalid",
  );
});

test("access detail timings are inclusive, content-free and preserve failures", async () => {
  const f = fixture();
  let clock = 0;
  const timing = createSpeechTiming("synthesis", {
    now: () => clock,
    report() {},
  });
  const access = createSpeechAccess(f.config, {
    ...f.ports,
    context: async () => {
      clock += 3;
      return f.ports.context();
    },
    identity: async (ctx) => {
      clock += 5;
      return f.ports.identity(ctx);
    },
    inspect: async (actor, readiness) => {
      clock += 7;
      return f.ports.inspect(actor, readiness);
    },
    measure: timing.measure,
  });
  const principal = await access.authorize();
  timing.mark("authorize-before-playback");
  await access.revalidate(principal);
  const snapshot = timing.snapshot();
  assert.equal(snapshot.totalMs, 30);
  assert.deepEqual(snapshot.phases, {
    authorize: 15,
    "authorize-before-playback": 15,
  });
  assert.deepEqual(snapshot.details, {
    "initial-auth": 3,
    "initial-identity": 5,
    "initial-access": 7,
    "playback-auth": 3,
    "playback-identity": 5,
    "playback-access": 7,
  });
  const response = timing.attach(new Response());
  assert.match(
    response.headers.get("server-timing")!,
    /detail-initial-access;dur=7/,
  );
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    new RegExp(principal.actor.authUserId),
  );
  const error = new AssistantError("unavailable");
  await assert.rejects(
    timing.measure("playback-auth", async () => {
      clock += 2;
      throw error;
    }),
    (e) => e === error,
  );
  assert.equal(timing.snapshot().details?.["playback-auth"], 5);
});

test("speech denies initial expired/unverified/foreign/nonpremium/unapproved identities before readiness", async () => {
  const changes = [
    (f: ReturnType<typeof fixture>) => f.setAccess({ premium: false }),
    (f: ReturnType<typeof fixture>) => f.setAccess({ coachStatus: "pending" }),
    (f: ReturnType<typeof fixture>) =>
      f.setContext({ ...f.context(), session: { status: "signed-out" } }),
    (f: ReturnType<typeof fixture>) =>
      f.setContext({
        ...f.context(),
        session: { status: "recovery-required" },
      }),
    (f: ReturnType<typeof fixture>) => {
      const ctx = f.context();
      assert.equal(ctx.session.status, "signed-in");
      if (ctx.session.status === "signed-in")
        f.setContext({ ...ctx, session: { ...ctx.session, expiresAt: 1 } });
    },
    (f: ReturnType<typeof fixture>) =>
      f.setIdentity({ status: "profile-required" }),
    (f: ReturnType<typeof fixture>) => {
      const id = f.identity();
      if (id.status === "enrolled")
        f.setIdentity({ ...id, profile: { ...id.profile, id: randomUUID() } });
    },
  ];
  for (const change of changes) {
    const f = fixture();
    change(f);
    await assert.rejects(f.create().authorize(), AssistantError);
  }
});

test("fresh playback denies revoked Premium, coach, provider session and changed actor mapping", async () => {
  const changes = [
    (f: ReturnType<typeof fixture>) => f.setAccess({ premium: false }),
    (f: ReturnType<typeof fixture>) =>
      f.setAccess({ coachStatus: "suspended" }),
    (f: ReturnType<typeof fixture>) =>
      f.setContext({ ...f.context(), session: { status: "signed-out" } }),
    (f: ReturnType<typeof fixture>) =>
      f.setContext({ ...f.context(), authSessionId: randomUUID() }),
    (f: ReturnType<typeof fixture>) => {
      const ctx = f.context();
      if (ctx.session.status === "signed-in")
        f.setContext({
          ...ctx,
          session: { ...ctx.session, subject: randomUUID() },
        });
    },
    (f: ReturnType<typeof fixture>) => {
      const id = f.identity();
      if (id.status === "enrolled")
        f.setIdentity({ ...id, demoRun: { ...id.demoRun, id: randomUUID() } });
    },
    (f: ReturnType<typeof fixture>) => {
      const id = f.identity();
      if (id.status === "enrolled") f.setIdentity({ ...id, role: "operator" });
    },
    (f: ReturnType<typeof fixture>) => {
      const id = f.identity();
      if (id.status === "enrolled")
        f.setIdentity({ ...id, profile: { ...id.profile, id: randomUUID() } });
    },
  ];
  for (const change of changes) {
    const f = fixture(),
      access = f.create(),
      p = await access.authorize();
    change(f);
    await assert.rejects(
      access.revalidate(p),
      (e) => e instanceof AssistantError && e.code === "denied",
    );
  }
});

test("unavailable access is never cached as permission, and principals cannot cross requests", async () => {
  const f = fixture(),
    a = f.create(),
    b = f.create(),
    p = await a.authorize(),
    other = await b.authorize();
  await assert.rejects(a.ready(other), AssistantError);
  await assert.rejects(
    a.revalidate({ ...p, scope: "foreign" }),
    AssistantError,
  );
  f.setContext({ ...f.context(), session: { status: "unavailable" } });
  await assert.rejects(
    a.revalidate(p),
    (e) => e instanceof AssistantError && e.code === "unavailable",
  );
  for (const state of ["exhausted", "unavailable"]) {
    const next = fixture();
    next.setAccess({ budgetState: state });
    const access = next.create();
    assert.equal(await access.ready(await access.authorize()), state);
  }
});

function runtimeClient() {
  let ends = 0,
    transactions = 0,
    active = false;
  const tx = { execute: async () => [{ is_valid: true }] };
  const client = {
    db: {
      transaction: async (work: (tx: unknown) => Promise<unknown>) => {
        assert.equal(active, false);
        active = true;
        transactions++;
        try {
          return await work(tx);
        } finally {
          active = false;
        }
      },
    },
    queryClient: {
      end: async () => {
        ends++;
      },
    },
  } as unknown as DatabaseConnection;
  return {
    client,
    ends: () => ends,
    transactions: () => transactions,
    active: () => active,
  };
}

test("borrowed runtime clients keep actor work in separate transactions and close only at request ownership", async () => {
  const r = runtimeClient(),
    f = fixture(),
    p = await f.create().authorize();
  assert.equal(
    await usingDatabaseConnection(async (c) => c === r.client, r.client),
    true,
  );
  for (let i = 0; i < 2; i++)
    await withActorDatabaseContext(
      p.actor,
      async () => {
        assert.equal(r.active(), true);
      },
      r.client,
    );
  await assert.rejects(
    usingDatabaseConnection(async () => {
      throw Error("fixture");
    }, r.client),
  );
  assert.equal(r.transactions(), 2);
  assert.equal(r.active(), false);
  assert.equal(r.ends(), 0);
});

test("borrowed budget client still proves its restricted role on every use", async () => {
  let proofs = 0,
    ends = 0,
    unsafe = false;
  const db = Object.assign(
    async () => {
      proofs++;
      return [{ worker: true, unsafe }];
    },
    {
      end: async () => {
        ends++;
      },
    },
  ) as unknown as postgres.Sql;
  const f = fixture();
  await withAssistantBudget(f.config, async () => 1, db);
  await withAssistantBudget(f.config, async () => 2, db);
  unsafe = true;
  await assert.rejects(
    withAssistantBudget(f.config, async () => 3, db),
    AssistantError,
  );
  assert.equal(proofs, 3);
  assert.equal(ends, 0);
});

test("speech request closes its two role-separated clients on success, error and worker setup failure", async () => {
  for (const fail of ["none", "work", "worker"]) {
    const r = runtimeClient();
    let workerEnds = 0;
    const worker = {
      end: async () => {
        workerEnds++;
      },
    } as unknown as postgres.Sql;
    const f = fixture();
    const response = await withSpeechDependencies(
      { assistant: f.config, policy: randomUUID() },
      async () => {
        assert.equal(r.ends(), 0);
        assert.equal(workerEnds, 0);
        if (fail === "work") throw Error("private fixture");
        return new Response("fixture");
      },
      "synthesis",
      {
        available: () => true,
        runtime: () => r.client,
        budget: () => {
          if (fail === "worker") throw Error("private fixture");
          return worker;
        },
      },
    );
    assert.equal(response.status, fail === "none" ? 200 : 503);
    assert.equal(r.ends(), 1);
    assert.equal(workerEnds, fail === "worker" ? 0 : 1);
    assert.match(
      response.headers.get("server-timing")!,
      /connections-close;dur=/,
    );
  }
});
