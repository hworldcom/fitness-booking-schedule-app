import {
  assistantRecord,
  assistantUuid,
  parseAssistantToolResult,
  type AssistantEvent,
  type AssistantMessage,
  type AssistantRequest,
  type AssistantToolResult,
} from "@/domain/assistant";
import { sessionUuid } from "@/domain/session-types";
import type { WorkspaceView } from "@/auth/workspace-view";
import {
  assistantCapabilities,
  validEligibilityTimestamp,
  type AssistantCapabilities,
  type EligibilityHint,
} from "./eligibility-hint";

export type ChatItem = Readonly<{
  id: string;
  role: "user" | "assistant";
  text: string;
  requestText?: string;
  results: readonly AssistantToolResult[];
}>;
export type ChatState = Readonly<{
  open: boolean;
  scope: string | null;
  readiness: "unavailable" | "ready" | "exhausted";
  capabilities: AssistantCapabilities | null;
  eligibilityCheckedAt: number;
  access:
    | "checking"
    | "verified"
    | "premium-required"
    | "coach-required"
    | "pilot-required"
    | "sign-in-required"
    | "denied"
    | "unavailable";
  resetsAt?: string;
  items: readonly ChatItem[];
  draft: string;
  draftChannel: AssistantRequest["channel"];
  busy: boolean;
  activity: "idle" | "reply" | "apply" | "verify" | "discard";
  notice: string;
  replyComplete: boolean;
  pending: AssistantToolResult | null;
}>;
const initial = (): ChatState => ({
  open: false,
  scope: null,
  readiness: "unavailable",
  capabilities: null,
  eligibilityCheckedAt: 0,
  access: "checking",
  items: [],
  draft: "",
  draftChannel: "chat",
  busy: false,
  activity: "idle",
  notice: "",
  replyComplete: false,
  pending: null,
});
const bytes = (text: string) => new TextEncoder().encode(text).length;
// Display-only recovery for the app-generated immutable address summary. This
// never verifies a candidate or supplies command authority.
export function assistantAddressMapPoint(summary: unknown) {
  if (
    typeof summary !== "string" ||
    !/^(?:Create|Update address for) location /.test(summary)
  )
    return null;
  const match = summary.match(
    /Selected map pin: (-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)\. Apply confirms this address and pin\. Existing booked venue snapshots are retained\.$/,
  );
  if (!match) return null;
  const latitude = Number(match[1]),
    longitude = Number(match[2]);
  return Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
}
export function assistantHistory(
  items: readonly ChatItem[],
): AssistantMessage[] {
  const history = items
    .map(({ role, text, requestText, results }) => {
      if (role === "user") return { role, text: requestText ?? text };
      const questions = results.flatMap((result) => {
        if (
          result.state !== "needs-input" ||
          result.operationId ||
          !assistantRecord(result.data) ||
          typeof result.data.message !== "string"
        )
          return [];
        const labels = Array.isArray(result.data.choices)
          ? result.data.choices
              .slice(0, 10)
              .flatMap((choice) =>
                assistantRecord(choice) && typeof choice.label === "string"
                  ? [choice.label.slice(0, 120)]
                  : [],
              )
          : [];
        return [result.data.message.slice(0, 2048), ...labels];
      });
      return {
        role,
        text: [...questions, text]
          .filter((value) => value.trim())
          .join("\n")
          .slice(0, 4000),
      };
    })
    .filter((item) => item.text.trim());
  while (
    history.length > 1 &&
    (history.length > 20 || bytes(history.map((i) => i.text).join("")) > 12000)
  )
    history.shift();
  return history;
}
function eventValue(
  value: unknown,
  scope: string,
  turnId: string,
): AssistantEvent {
  if (
    !assistantRecord(value) ||
    value.scope !== scope ||
    value.turnId !== turnId ||
    Object.keys(value).some(
      (k) => !["type", "scope", "turnId", "text", "result", "code"].includes(k),
    )
  )
    throw Error("Invalid assistant response");
  if (
    value.type === "text" &&
    typeof value.text === "string" &&
    Object.keys(value).length === 4
  )
    return value as AssistantEvent;
  if (
    ["start", "done"].includes(String(value.type)) &&
    Object.keys(value).length === 3
  )
    return value as AssistantEvent;
  if (
    value.type === "error" &&
    [
      "denied",
      "unavailable",
      "invalid",
      "limit",
      "budget",
      "cancelled",
      "conflict",
      "unknown",
    ].includes(String(value.code)) &&
    Object.keys(value).length === 4
  )
    return value as AssistantEvent;
  if (
    value.type === "tool" &&
    Object.keys(value).length === 4 &&
    assistantRecord(value.result)
  ) {
    const result = parseAssistantToolResult(
      value.result,
      assistantUuid(value.result.operationId)
        ? value.result.operationId
        : undefined,
    );
    if (result) return { type: "tool", scope, turnId, result };
  }
  throw Error("Invalid assistant response");
}
const failures: Record<string, string> = {
  limit:
    "This request reached an assistant processing or request-rate limit. Try a shorter request, or wait a minute before trying again.",
  budget:
    "The remaining shared monthly AI allowance cannot cover this request’s maximum reserved cost. You can still use the coach workspace. A shorter message or a new chat may require less allowance.",
  denied:
    "Your assistant access changed. Sign in again or use the coach workspace.",
  conflict:
    "This request cannot continue. Review the current state before making another change.",
  unknown:
    "A submitted change could not be verified. Check its outcome before requesting it again.",
};
// One in-memory instance per authorized tab identity. Never persist this state.
export function createAssistantChat(
  transport: typeof fetch = fetch,
  committed: () => void = () => {},
  uuid: () => string = () => crypto.randomUUID(),
  workspace?: WorkspaceView,
) {
  let state = initial(),
    generation = 0,
    statusGeneration = 0;
  let turn: AbortController | undefined,
    statusRequest: AbortController | undefined,
    pendingRequest: AbortController | undefined;
  let pendingGeneration = 0,
    commandActive = false;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<ChatState>) => {
    state = {
      ...state,
      ...patch,
      ...(patch.busy === false ? { activity: "idle" as const } : {}),
    };
    listeners.forEach((fn) => fn());
  };
  const clear = () => {
    generation++;
    statusGeneration++;
    turn?.abort();
    statusRequest?.abort();
    pendingRequest?.abort();
    pendingGeneration++;
    state = initial();
    listeners.forEach((fn) => fn());
  };
  const denyAccess = () => {
    clear();
    publish({ access: "denied" });
  };
  const terminalResult = (result: AssistantToolResult) =>
    ["committed", "rejected", "conflict", "denied"].includes(result.state);
  const resultItems = (result: AssistantToolResult): readonly ChatItem[] => {
    let found = false;
    const items = state.items.map((item) => ({
      ...item,
      results: item.results.map((previous) => {
        if (previous.operationId !== result.operationId) return previous;
        found = true;
        return result;
      }),
    }));
    if (!found && terminalResult(result))
      items.push({
        id: uuid(),
        role: "assistant",
        text: "",
        results: [result],
      });
    return items;
  };
  const notifyCommit = () => {
    try {
      committed();
    } catch {
      publish({
        notice:
          "Saved. Open the coach workspace to reload its current information.",
      });
    }
  };
  async function acknowledge(
    result: AssistantToolResult,
    scope: string,
    epoch: number,
  ) {
    if (!result.operationId || !terminalResult(result)) return;
    try {
      const response = await transport("/api/assistant/commands", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope,
          operationId: result.operationId,
          action: "ack",
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw Error("Unverified acknowledgement");
      const value = parseAssistantToolResult(
        await response.json(),
        result.operationId,
      );
      if (
        !value ||
        !terminalResult(value) ||
        value.state !== result.state ||
        value.target !== result.target ||
        value.revision !== result.revision
      )
        throw Error("Unverified acknowledgement");
      if (
        epoch === generation &&
        state.scope === scope &&
        state.pending?.operationId === result.operationId
      )
        publish({ pending: null });
    } catch {
      if (epoch === generation)
        publish({
          notice:
            "The outcome is verified, but recovery could not be closed. Verify it again before making another change.",
        });
    }
  }
  async function pending() {
    if (!state.scope) return false;
    const scope = state.scope,
      epoch = generation,
      current = ++pendingGeneration;
    pendingRequest?.abort();
    const abort = new AbortController();
    pendingRequest = abort;
    try {
      const response = await transport(
        "/api/assistant/commands?scope=" + scope,
        {
          cache: "no-store",
          // Let the server's bounded recovery read finish before declaring
          // its outcome unknown; this never retries or executes a command.
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(35000)]),
        },
      );
      const value: unknown = await response.json();
      if (epoch !== generation || current !== pendingGeneration) return false;
      if (response.status === 403) {
        denyAccess();
        return false;
      }
      if (
        !response.ok ||
        !assistantRecord(value) ||
        value.state !== "ready" ||
        value.scope !== scope
      )
        throw Error("Unverified recovery");
      return await acceptPending(value.pending, scope, epoch);
    } catch {
      if (epoch === generation && current === pendingGeneration)
        publish({
          notice:
            "Pending changes could not be checked. Use the coach workspace and check again before requesting another change.",
        });
      return false;
    }
  }
  async function acceptPending(value: unknown, scope: string, epoch: number) {
    if (value === null) {
      if (!state.pending || terminalResult(state.pending))
        publish({ pending: null });
      return true;
    }
    if (!assistantRecord(value) || !assistantUuid(value.operationId))
      throw Error("Unverified recovery");
    const result = parseAssistantToolResult(value, value.operationId);
    if (!result) throw Error("Unverified recovery");
    const existing = state.pending;
    if (
      !existing ||
      existing.operationId !== result.operationId ||
      (existing.state !== "needs-input" && !terminalResult(existing))
    )
      publish({ pending: result });
    if (terminalResult(result)) {
      publish({ pending: result, items: resultItems(result) });
      if (result.state === "committed") notifyCommit();
      await acknowledge(result, scope, epoch);
    }
    return true;
  }
  async function action(
    action: "apply" | "verify" | "discard",
    operationId: string,
    parent?: AbortController,
  ) {
    if (!state.scope || commandActive || !assistantUuid(operationId)) return;
    commandActive = true;
    const scope = state.scope,
      epoch = generation,
      abort = parent ?? new AbortController();
    if (!parent) turn = abort;
    publish({ busy: true, activity: action, notice: "", replyComplete: false });
    const active = () =>
      epoch === generation && !abort.signal.aborted && state.scope === scope;
    const previous = state.pending;
    try {
      const response = await transport("/api/assistant/commands", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope, operationId, action }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
      });
      if (!active()) return;
      if (response.status === 403) {
        denyAccess();
        return;
      }
      if (!response.ok) throw Error("Unknown command outcome");
      const result = parseAssistantToolResult(
        await response.json(),
        operationId,
      );
      if (
        !result ||
        result.operationId !== operationId ||
        !["committed", "rejected", "conflict", "denied", "unknown"].includes(
          result.state,
        )
      )
        throw Error("Unknown command outcome");
      if (!active()) return;
      publish({
        pending: result,
        replyComplete: true,
        notice:
          result.state === "committed"
            ? "Saved. " +
              (assistantRecord(result.data) &&
              typeof result.data.message === "string"
                ? result.data.message
                : "")
            : result.state === "unknown"
              ? "The outcome is not yet verified."
              : "This change was not applied. Review the result before making a new request.",
        items: resultItems(result),
      });
      if (result.state === "committed") notifyCommit();
      if (response.headers.get("x-movx-assistant-refresh") === "unavailable")
        publish({
          notice:
            "Saved. Open the coach workspace to reload its current information.",
        });
      await acknowledge(result, scope, epoch);
    } catch {
      if (active()) {
        const result: AssistantToolResult =
          previous?.operationId === operationId && terminalResult(previous)
            ? previous
            : {
                state: "unknown",
                operationId,
                ...(previous?.data ? { data: previous.data } : {}),
              };
        publish({
          pending: result,
          notice:
            "The change’s outcome could not be verified. Verify it or retry this same change; do not request it as a new change.",
          items: state.items.map((item) => ({
            ...item,
            results: item.results.map((r) =>
              r.operationId === operationId ? result : r,
            ),
          })),
        });
      }
    } finally {
      commandActive = false;
      if (active()) {
        if (!parent) {
          turn = undefined;
          publish({ busy: false });
        } else publish({ activity: "reply" });
      }
    }
  }
  async function readiness({ recover = true }: { recover?: boolean } = {}) {
    const current = ++statusGeneration,
      epoch = generation,
      recoveryCurrent = recover ? ++pendingGeneration : pendingGeneration;
    if (recover) pendingRequest?.abort();
    statusRequest?.abort();
    const abort = new AbortController();
    statusRequest = abort;
    if (
      !state.scope &&
      !["premium-required", "coach-required", "pilot-required"].includes(
        state.access,
      )
    )
      publish({ access: "checking" });
    try {
      const search = new URLSearchParams();
      if (recover) search.set("recover", "1");
      if (workspace) search.set("workspace", workspace);
      const response = await transport(
        search.size ? `/api/assistant?${search}` : "/api/assistant",
        {
          cache: "no-store",
          // Hosted identity and budget reads can outlast a cold local route.
          // Keep this read bounded without discarding a valid slow scope.
          signal: AbortSignal.any([
            abort.signal,
            AbortSignal.timeout(recover ? 35000 : 30000),
          ]),
        },
      );
      const value: unknown = await response.json();
      if (
        current !== statusGeneration ||
        epoch !== generation ||
        (recover && recoveryCurrent !== pendingGeneration)
      )
        return false;
      if (response.status === 403) {
        denyAccess();
        return false;
      }
      if (!response.ok || !assistantRecord(value)) throw Error("Unavailable");
      if (
        [
          "denied",
          "premium-required",
          "coach-required",
          "pilot-required",
          "sign-in-required",
        ].includes(String(value.state))
      ) {
        clear();
        publish({ access: value.state as ChatState["access"] });
        return false;
      }
      if (recover && value.recovery === "unavailable") {
        publish({
          notice:
            "Pending changes could not be checked. Use the coach workspace and check again before requesting another change.",
        });
        throw Error("Unverified recovery");
      }
      if (
        !["ready", "exhausted", "unavailable"].includes(String(value.state)) ||
        typeof value.scope !== "string" ||
        !/^[a-f0-9]{64}$/.test(value.scope)
      )
        throw Error("Unavailable");
      if (state.scope && state.scope !== value.scope) {
        denyAccess();
        return false;
      }
      publish({
        access: "verified",
        scope: value.scope,
        capabilities: assistantCapabilities(value.capabilities),
        eligibilityCheckedAt: Date.now(),
        readiness: value.state as ChatState["readiness"],
        resetsAt:
          typeof value.resetsAt === "string" &&
          Number.isFinite(Date.parse(value.resetsAt))
            ? value.resetsAt
            : undefined,
      });
      let recovered = true;
      if (recover) {
        try {
          recovered = await acceptPending(value.pending, value.scope, epoch);
        } catch {
          publish({
            notice:
              "Pending changes could not be checked. Use the coach workspace and check again before requesting another change.",
          });
          recovered = false;
        }
      }
      return (
        recovered &&
        current === statusGeneration &&
        epoch === generation &&
        (!recover || recoveryCurrent === pendingGeneration) &&
        state.readiness === "ready"
      );
    } catch {
      if (current === statusGeneration && epoch === generation)
        publish({
          readiness: "unavailable",
          access: state.scope ? "verified" : "unavailable",
        });
      return false;
    }
  }
  async function send(
    context: AssistantRequest["context"],
    selection?: { id: string; label: string; addressProof?: string },
  ) {
    if (state.busy || (!selection && !state.draft.trim())) return;
    if (
      selection &&
      (!sessionUuid(selection.id) ||
        selection.label.length > 500 ||
        (selection.addressProof !== undefined &&
          (selection.addressProof.length > 3584 ||
            !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(
              selection.addressProof,
            ))))
    )
      return;
    const text = selection
      ? `Use ${selection.label} for that change.`
      : state.draft.trim();
    if (text.length > 4000 || bytes(text) > 12000) {
      publish({ notice: "Please shorten your message before sending." });
      return;
    }
    // Fence a second submit while the independent current-eligibility read runs.
    publish({
      busy: true,
      activity: "reply",
      notice: "",
      replyComplete: false,
    });
    const epoch = generation;
    if (!(await readiness()) || epoch !== generation || !state.scope) {
      if (epoch === generation)
        publish({
          busy: false,
          notice:
            state.notice ||
            "The assistant is unavailable. Your message is still here.",
        });
      return;
    }
    if (state.pending) {
      publish({
        busy: false,
        notice:
          "Resolve the pending change before sending another request. Your draft is still here.",
      });
      return;
    }
    const scope = state.scope,
      turnId = uuid(),
      answerId = uuid();
    const items = [
      ...state.items,
      {
        id: uuid(),
        role: "user" as const,
        text,
        results: [],
        ...(selection
          ? {
              requestText: `Use the exact record ${selection.id} for the previous requested change.${selection.addressProof ? "\nVerified address choice: " + selection.addressProof : ""}`,
            }
          : {}),
      },
    ];
    const request: AssistantRequest = {
      turnId,
      scope,
      channel: selection ? "chat" : state.draftChannel,
      view: workspace ?? "coach",
      context,
      messages: assistantHistory(items),
    };
    publish({
      items: [
        ...items,
        { id: answerId, role: "assistant", text: "", results: [] },
      ],
      draft: selection ? state.draft : "",
      draftChannel: selection ? state.draftChannel : "chat",
    });
    const abort = new AbortController();
    turn = abort;
    const active = () => epoch === generation && !abort.signal.aborted;
    const answer = (change: (item: ChatItem) => ChatItem) =>
      publish({
        items: state.items.map((i) => (i.id === answerId ? change(i) : i)),
      });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
      started = false,
      terminal = false,
      total = 0,
      textSize = 0;
    try {
      const response = await transport("/api/assistant", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(50000)]),
      });
      if (!active()) return;
      if (response.status === 403) {
        denyAccess();
        return;
      }
      if (
        !response.ok ||
        !response.body ||
        !response.headers
          .get("content-type")
          ?.startsWith("application/x-ndjson")
      )
        throw Error("Interrupted");
      reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let buffer = "";
      const accept = async (line: string) => {
        if (!active()) return;
        const event = eventValue(JSON.parse(line), scope, turnId);
        if (
          terminal ||
          (!started && event.type !== "start" && event.type !== "error") ||
          (started && event.type === "start")
        )
          throw Error("Invalid event order");
        if (event.type === "start") started = true;
        if (event.type === "text") {
          textSize += bytes(event.text!);
          if (textSize > 8192) throw Error("Reply too long");
          answer((i) => ({ ...i, text: i.text + event.text }));
        }
        if (event.type === "tool") {
          answer((i) => ({ ...i, results: [...i.results, event.result!] }));
          const result = event.result!;
          if (result.operationId) {
            publish({ pending: result });
            if (result.state === "committed") notifyCommit();
            if (terminalResult(result)) await acknowledge(result, scope, epoch);
            else if (
              result.state === "needs-input" &&
              assistantRecord(result.data) &&
              result.data.applyMode === "direct" &&
              active()
            )
              await action("apply", result.operationId, abort);
          }
        }
        if (event.type === "error") {
          terminal = true;
          publish({ replyComplete: false });
          if (event.code === "denied") {
            denyAccess();
            return;
          }
          publish({
            notice:
              failures[event.code!] ??
              "The reply could not finish. Review any result cards before trying again.",
          });
          if (event.code === "limit") publish({ readiness: "unavailable" });
        }
        if (event.type === "done") {
          terminal = true;
          publish({ replyComplete: true });
          if (!state.notice)
            publish({
              notice:
                state.pending?.state === "needs-input"
                  ? "Review the proposed change before applying it."
                  : "Reply ready.",
            });
        }
      };
      for (;;) {
        const next = await reader.read();
        if (!active()) return;
        if (next.done) {
          buffer += decoder.decode();
          break;
        }
        total += next.value.byteLength;
        if (total > 65536) throw Error("Reply too long");
        buffer += decoder.decode(next.value, { stream: true });
        for (
          let at = buffer.indexOf("\n");
          at !== -1;
          at = buffer.indexOf("\n")
        ) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          if (line.length > 16384) throw Error("Reply too long");
          if (line.trim()) await accept(line);
        }
        if (buffer.length > 16384) throw Error("Reply too long");
      }
      if (buffer.trim()) await accept(buffer);
      if (!terminal) throw Error("Interrupted");
    } catch {
      if (active())
        publish({
          replyComplete: false,
          notice:
            "The reply was interrupted. A submitted change may still complete; review its outcome before requesting it again.",
        });
    } finally {
      void reader?.cancel().catch(() => {});
      if (active()) {
        publish({ busy: false });
        turn = undefined;
      }
    }
  }
  const interruptOutcome = () => {
    if (
      commandActive &&
      state.pending?.operationId &&
      !terminalResult(state.pending)
    ) {
      const unknown: AssistantToolResult = {
        ...state.pending,
        state: "unknown",
      };
      publish({
        pending: unknown,
        items: state.items.map((i) => ({
          ...i,
          results: i.results.map((r) =>
            r.operationId === unknown.operationId ? unknown : r,
          ),
        })),
      });
    }
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    restoreEligibility(hint: EligibilityHint) {
      if (
        state.scope ||
        state.busy ||
        state.items.length ||
        state.draft ||
        state.pending ||
        !["checking", "unavailable"].includes(state.access) ||
        !/^[a-f0-9]{64}$/.test(hint.scope) ||
        !assistantCapabilities(hint.capabilities) ||
        !validEligibilityTimestamp(hint.checkedAt)
      )
        return false;
      publish({
        access: "verified",
        scope: hint.scope,
        readiness: "ready",
        capabilities: hint.capabilities,
        eligibilityCheckedAt: hint.checkedAt,
      });
      return true;
    },
    readiness,
    send,
    clear,
    denyAccess,
    action,
    pending,
    suspend: () => {
      interruptOutcome();
      generation++;
      statusGeneration++;
      turn?.abort();
      statusRequest?.abort();
      pendingRequest?.abort();
      pendingGeneration++;
      publish({
        busy: false,
        ...(state.busy
          ? {
              notice:
                "The reply was interrupted while checking access. Review any submitted change before requesting it again.",
            }
          : {}),
      });
    },
    open: () => publish({ open: true }),
    close: () => publish({ open: false }),
    draft: (draft: string) =>
      publish({ draft, draftChannel: draft ? state.draftChannel : "chat" }),
    // A capped turn can stage text alongside a pending command for review.
    // This never bypasses Send's fresh recovery/authority or pending-write gate.
    acceptVoiceDraft: (
      scope: string,
      text: string,
      forReview = false,
      baseline?: string,
    ) => {
      const combined = baseline?.trim()
        ? `${baseline.trimEnd()} ${text.trim()}`
        : text;
      if (
        state.scope !== scope ||
        state.readiness !== "ready" ||
        !state.open ||
        state.busy ||
        (state.pending && !forReview) ||
        (baseline === undefined
          ? state.draft.trim()
          : state.draft !== baseline) ||
        !text.trim() ||
        combined.length > 4000 ||
        bytes(combined) > 12000
      )
        return false;
      publish({ draft: combined, draftChannel: "voice" });
      return true;
    },
    stop: () => {
      interruptOutcome();
      generation++;
      turn?.abort();
      statusRequest?.abort();
      pendingRequest?.abort();
      pendingGeneration++;
      publish({
        busy: false,
        replyComplete: false,
        notice:
          "Reply stopped. This does not undo a submitted change; review its outcome before requesting it again.",
      });
    },
    newChat: () => {
      if (!state.busy)
        publish({ items: [], draft: "", draftChannel: "chat", notice: "" });
    },
  };
}
export type AssistantChat = ReturnType<typeof createAssistantChat>;
