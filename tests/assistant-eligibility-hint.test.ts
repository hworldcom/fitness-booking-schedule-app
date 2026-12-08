import assert from "node:assert/strict";
import test from "node:test";
import {
  ASSISTANT_HINT_KEY,
  createEligibilityHints,
  eligibilityBinding,
  type EligibilityHint,
} from "@/assistant/client/eligibility-hint";
import { createAssistantChat } from "@/assistant/client/chat-controller";

function storage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}
const binding = "a".repeat(64),
  scope = "b".repeat(64),
  capabilities = { voiceInput: true, cloudSpeech: true };

test("a verified login restores metadata across hours without storing conversation or changing the original check time", () => {
  const s = storage();
  let now = 1700000000000;
  const hints = createEligibilityHints(s, () => now),
    checkedAt = now;
  assert.equal(
    hints.write(binding, {
      scope,
      capabilities,
      checkedAt,
      messages: ["private conversation"],
      transcript: "private recording",
    } as Parameters<typeof hints.write>[1]),
    true,
  );
  const saved = s.values.get(ASSISTANT_HINT_KEY)!;
  assert.equal(s.values.size, 1);
  assert.deepEqual(Object.keys(JSON.parse(saved)).sort(), [
    "binding",
    "capabilities",
    "checkedAt",
    "scope",
    "version",
  ]);
  assert.doesNotMatch(saved, /private|messages|transcript/);
  now += 60000;
  const restored = createEligibilityHints(s, () => now).read(binding)!;
  assert.equal(restored.checkedAt, checkedAt);
  hints.write(binding, restored);
  now = checkedAt + 8 * 60 * 60 * 1000;
  assert.equal(hints.read(binding)?.checkedAt, checkedAt);
  hints.clear();
  assert.equal(hints.read(binding), null);
  assert.equal(s.values.size, 0);
});

test("poisoned, old-version, future or foreign-account hints fail closed and are removed", () => {
  const now = Date.now(),
    good: EligibilityHint = {
      version: 3,
      binding,
      scope,
      capabilities,
      checkedAt: now,
    };
  for (const bad of [
    "{invalid",
    JSON.stringify({ ...good, binding: "c".repeat(64) }),
    JSON.stringify({ ...good, scope: "bad" }),
    JSON.stringify({ ...good, checkedAt: now + 1 }),
    JSON.stringify({ ...good, version: 1 }),
    JSON.stringify({ ...good, version: 2 }),
    JSON.stringify({ ...good, checkedAt: 0 }),
    JSON.stringify({ ...good, messages: "private" }),
    JSON.stringify({
      ...good,
      capabilities: { voiceInput: "true", cloudSpeech: true },
    }),
  ]) {
    const s = storage();
    s.values.set(ASSISTANT_HINT_KEY, bad);
    assert.equal(createEligibilityHints(s, () => now).read(binding), null);
    assert.equal(s.values.size, 0);
  }
});

test("blocked storage keeps an in-memory hint only and clear removes both forms", () => {
  const now = Date.now();
  const blocked = {
    getItem() {
      throw Error("blocked");
    },
    setItem() {
      throw Error("blocked");
    },
    removeItem() {
      throw Error("blocked");
    },
  };
  const hints = createEligibilityHints(blocked, () => now);
  assert.equal(
    hints.write(binding, { scope, capabilities, checkedAt: now }),
    true,
  );
  assert.equal(hints.read(binding)?.scope, scope);
  hints.clear();
  assert.equal(hints.read(binding), null);
  assert.equal(createEligibilityHints(blocked, () => now).read(binding), null);
});

test("an old five-minute hint is removed rather than promoted into the new session policy", () => {
  const s = storage();
  s.values.set(
    "movx.assistant.eligibility.v1",
    JSON.stringify({
      version: 1,
      binding,
      scope,
      capabilities,
      checkedAt: Date.now(),
    }),
  );
  assert.equal(createEligibilityHints(s).read(binding), null);
  assert.equal(s.values.size, 0);
});

test("refreshing known access guidance does not replace it with a Checking screen", async () => {
  let resolve!: (r: Response) => void;
  let reads = 0;
  const chat = createAssistantChat(async () => {
    if (++reads === 1) return Response.json({ state: "premium-required" });
    return new Promise<Response>((r) => {
      resolve = r;
    });
  });
  await chat.readiness({ recover: false });
  const refreshing = chat.readiness({ recover: false });
  assert.equal(chat.snapshot().access, "premium-required");
  resolve(Response.json({ state: "ready", scope, capabilities }));
  assert.equal(await refreshing, true);
  assert.equal(chat.snapshot().access, "verified");
});

test("binding changes with actual actor identity and contains no raw identity values", async () => {
  const identity = "subject:login-context:coach:dataset:member";
  const original = await eligibilityBinding(identity);
  assert.match(original!, /^[a-f0-9]{64}$/);
  assert.equal(original!.includes("subject"), false);
  for (const part of ["subject", "login-context", "coach", "dataset", "member"])
    assert.notEqual(
      await eligibilityBinding(identity.replace(part, "different")),
      original,
    );
});

test("a restored hint creates an empty UI and Send still requires a fresh authoritative preflight", async () => {
  let posts = 0,
    reads = 0;
  const chat = createAssistantChat(async (_url, init) => {
    if (init?.method === "POST") posts++;
    else reads++;
    return Response.json({ state: "premium-required" });
  });
  const hint: EligibilityHint = {
    version: 3,
    binding,
    scope,
    capabilities,
    checkedAt: Date.now(),
  };
  assert.equal(chat.restoreEligibility(hint), true);
  assert.equal(reads, 0);
  assert.deepEqual(chat.snapshot().items, []);
  assert.equal(chat.snapshot().draft, "");
  assert.equal(chat.snapshot().pending, null);
  chat.draft("A private request");
  await chat.send("general");
  assert.equal(reads, 1);
  assert.equal(posts, 0);
  assert.equal(chat.snapshot().scope, null);
  assert.equal(chat.snapshot().access, "premium-required");
  assert.equal(chat.restoreEligibility(hint), false);
});

test("known HTTP and stream denials clear private state and cannot restore an old positive hint", async () => {
  const hint: EligibilityHint = {
    version: 3,
    binding,
    scope,
    capabilities,
    checkedAt: Date.now(),
  };
  for (const boundary of [
    "readiness",
    "pending",
    "command",
    "message",
    "stream",
    "scope-change",
  ]) {
    const chat = createAssistantChat(async (url, init) => {
      if (
        (boundary === "readiness" && !init?.method) ||
        (boundary === "pending" && String(url).includes("/commands")) ||
        (boundary === "command" && init?.method === "POST") ||
        (boundary === "message" && init?.method === "POST")
      )
        return Response.json({ state: "denied" }, { status: 403 });
      if (init?.method === "POST") {
        const body = JSON.parse(init.body as string);
        return new Response(
          JSON.stringify({
            type: "error",
            code: "denied",
            scope,
            turnId: body.turnId,
          }) + "\n",
          {
            headers: { "content-type": "application/x-ndjson" },
          },
        );
      }
      return Response.json({
        state: "ready",
        scope: boundary === "scope-change" ? "c".repeat(64) : scope,
        capabilities,
        pending: null,
      });
    });
    assert.equal(chat.restoreEligibility(hint), true);
    chat.open();
    chat.draft("Private draft");
    if (boundary === "pending") await chat.pending();
    else if (boundary === "command")
      await chat.action("verify", crypto.randomUUID());
    else await chat.send("general");
    assert.equal(chat.snapshot().access, "denied", boundary);
    assert.equal(chat.snapshot().scope, null, boundary);
    assert.equal(chat.snapshot().draft, "", boundary);
    assert.deepEqual(chat.snapshot().items, [], boundary);
    assert.equal(chat.restoreEligibility(hint), false, boundary);
  }
});
