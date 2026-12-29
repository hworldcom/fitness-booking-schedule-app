import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { publicGroupSessionRecord } from "@/server/db/group-sessions/repository";
import { loadCoachPublicGroups } from "@/server/coaches/public-website-groups";
import { createCoachEventReader } from "@/server/group-sessions/service";
import type { withAuthorizedActor } from "@/server/authorization/service";
import type { GroupSession } from "@/domain/group-sessions";

const group = (slug: string, id: string, startsAt = "2026-10-19T17:00:00Z") =>
  ({
    id,
    slug: id,
    coach: { slug },
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 3600000).toISOString(),
    title: "Footwork",
    discipline: "Boxing",
    intendedLevel: "All levels",
    priceCents: 0,
    currency: "EUR",
    venue: { name: "Gym", label: "Berlin" },
  }) as GroupSession;
const dateSlugs = (
  result: Awaited<ReturnType<typeof loadCoachPublicGroups>>,
) =>
  result.status === "ready"
    ? result.sessions.map((session) => session.slug)
    : null;
test("coach groups match exact coach across public pages, never global or prefix matches", async () => {
  let calls = 0;
  const result = await loadCoachPublicGroups("mine", async (after) => {
    calls++;
    return after
      ? { items: [group("mine", "second")], nextCursor: null }
      : {
          items: [group("mine-other", "foreign"), group("mine", "first")],
          nextCursor: { at: "2026-10-20T00:00:00Z", id: "cursor" },
        };
  });
  assert.equal(calls, 2);
  assert.deepEqual(dateSlugs(result), ["first", "second"]);
});
test("coach groups deduplicate in public order and stop after six exact matches", async () => {
  let calls = 0;
  const result = await loadCoachPublicGroups("mine", async (after) => {
    calls++;
    if (!after)
      return {
        items: [group("mine", "first"), group("mine-other", "foreign")],
        nextCursor: { at: "2026-10-20T00:00:00Z", id: "cursor" },
      };
    return {
      items: [
        group("mine", "first"),
        ...Array.from({ length: 7 }, (_, i) => group("mine", `next-${i}`)),
      ],
      nextCursor: { at: "2026-10-21T00:00:00Z", id: "unread" },
    };
  });
  assert.equal(calls, 2);
  assert.deepEqual(dateSlugs(result), [
    "first",
    ...Array.from({ length: 5 }, (_, i) => `next-${i}`),
  ]);
});
test("only an exhausted successful scan is verified empty; partial reads never become success", async () => {
  assert.deepEqual(
    await loadCoachPublicGroups("mine", async () => ({
      items: [group("another", "foreign")],
      nextCursor: null,
    })),
    { status: "ready", sessions: [] },
  );
  for (const failure of ["missing", "throw"] as const) {
    let calls = 0;
    const result = await loadCoachPublicGroups("mine", async (after) => {
      calls++;
      if (!after)
        return {
          items: [group("mine", "partial")],
          nextCursor: { at: "2026-10-20T00:00:00Z", id: "cursor" },
        };
      if (failure === "throw") throw Error("offline");
      return null;
    });
    assert.equal(calls, 2);
    assert.deepEqual(result, { status: "unavailable" });
  }
});
test("group failed, repeated-cursor and bounded-incomplete reads cannot claim no groups", async () => {
  assert.deepEqual(await loadCoachPublicGroups("mine", async () => null), {
    status: "unavailable",
  });
  assert.deepEqual(
    await loadCoachPublicGroups("mine", async () => {
      throw Error("offline");
    }),
    { status: "unavailable" },
  );
  assert.deepEqual(
    await loadCoachPublicGroups("mine", async () => ({
      items: [],
      nextCursor: { at: "now", id: "same" },
    })),
    { status: "unavailable" },
  );
  let calls = 0;
  assert.deepEqual(
    await loadCoachPublicGroups("mine", async () => ({
      items: [],
      nextCursor: { at: "now", id: String(++calls) },
    })),
    { status: "unavailable" },
  );
  assert.equal(calls, 20);
});

test("coach events omit class series even when the coach teaches every occurrence", async () => {
  const root = group("mine", "anchor");
  const dates = [
    { slug: "anchor", startsAt: root.startsAt, endsAt: root.endsAt },
    {
      slug: "wednesday",
      startsAt: "2026-10-21T17:00:00Z",
      endsAt: "2026-10-21T18:00:00Z",
    },
  ];
  const result = await loadCoachPublicGroups("mine", async (cursor) =>
    cursor
      ? {
          items: [group("mine", "tuesday", "2026-10-20T17:00:00Z")],
          nextCursor: null,
        }
      : {
          items: [{ ...root, seriesId: "class-series", seriesDates: dates }],
          nextCursor: { id: root.id, at: root.startsAt },
        },
  );
  assert.deepEqual(dateSlugs(result), ["tuesday"]);
  assert.ok(result.status === "ready");
  assert.equal("participantCount" in result.sessions[0], false);
});

const member = {
  authUserId: "user",
  profileId: "profile",
  runId: "dataset",
  runRole: "member",
} as const;
const tx = {} as ActorDatabaseTransaction;
const asMember: typeof withAuthorizedActor = async (work) => ({
  status: "authorized",
  actor: member,
  value: await work(tx, member),
});
const firstPage = {
  items: [group("mine", "first")],
  nextCursor: { at: "2026-10-20T00:00:00Z", id: "cursor" },
};

test("coach directory pagination keeps signed-out reads public and member reads authorized", async () => {
  for (const signedIn of [false, true]) {
    const calls: unknown[] = [];
    const reader = createCoachEventReader("mine", {
      authorize: signedIn ? asMember : async () => ({ status: "signed-out" }),
      read: async (request, transaction) => {
        calls.push([request, transaction]);
        return request.action === "website"
          ? firstPage
          : { items: [group("mine", "second")], nextCursor: null };
      },
    });
    const result = await loadCoachPublicGroups("mine", reader);
    assert.deepEqual(dateSlugs(result), ["first", "second"]);
    assert.deepEqual(calls, [
      [{ action: "website", slug: "mine" }, signedIn ? tx : undefined],
      [
        { action: "list", args: { after: firstPage.nextCursor } },
        signedIn ? tx : undefined,
      ],
    ]);
  }
});

test("a failed identity check cannot establish an empty public schedule", async () => {
  let reads = 0;
  for (const status of ["unavailable", "signed-out"] as const) {
    const reader = createCoachEventReader("mine", {
      authorize: async () => ({ status }),
      read: async () => {
        reads++;
        return { items: [], nextCursor: null };
      },
    });
    const result = await loadCoachPublicGroups("mine", reader);
    assert.deepEqual(
      result,
      status === "unavailable"
        ? { status: "unavailable" }
        : { status: "ready", sessions: [] },
    );
  }
  assert.equal(reads, 1);
});

test("failed member pagination discards earlier results without a guest retry", async () => {
  const reads: string[] = [];
  const reader = createCoachEventReader("mine", {
    authorize: asMember,
    read: async (request, transaction) => {
      reads.push(transaction ? "member" : "guest");
      if (!transaction) return { items: [], nextCursor: null };
      if (request.action === "website") return firstPage;
      throw Error("database offline");
    },
  });
  assert.deepEqual(await loadCoachPublicGroups("mine", reader), {
    status: "unavailable",
  });
  assert.deepEqual(reads, ["member", "member"]);
});

test("failed verification and changed access never mix two coach schedule audiences", async () => {
  for (const status of [
    "unavailable",
    "signed-out",
    "forbidden",
    "changed-run",
  ] as const) {
    let attempts = 0;
    let reads = 0;
    const reader = createCoachEventReader("mine", {
      authorize: async (work) => {
        if (++attempts === 1) return asMember(work);
        if (status !== "changed-run") return { status };
        const actor = { ...member, runId: "another-dataset" };
        return { status: "authorized", actor, value: await work(tx, actor) };
      },
      read: async () => {
        reads++;
        return firstPage;
      },
    });
    assert.deepEqual(
      await loadCoachPublicGroups("mine", reader),
      { status: "unavailable" },
      status,
    );
    assert.equal(reads, 1, status);
  }
});

test("only a confirmed absent website projection permits the directory fallback", async () => {
  const dialect = new PgDialect();
  for (const scoped of [false, true, undefined]) {
    const statements: string[] = [];
    const tx = {
      execute: async (query: SQL) => {
        const { sql } = dialect.sqlToQuery(query);
        statements.push(sql);
        if (statements.length === 1) return [{ scoped, grouped: true }];
        if (scoped) throw Error("installed read failed");
        return [{ result: { items: [], nextCursor: null } }];
      },
    } as unknown as ActorDatabaseTransaction;
    const read = publicGroupSessionRecord(
      { action: "website", slug: "sam-lee" },
      tx,
    );
    if (scoped === false) {
      assert.deepEqual(await read, { items: [], nextCursor: null });
      assert.match(statements[1], /app\.grouped_public_group_sessions/);
    } else {
      await assert.rejects(read);
      if (scoped) assert.match(statements[1], /app\.public_coach_events/);
    }
    assert.equal(statements.length, scoped === undefined ? 1 : 2);
  }
});
