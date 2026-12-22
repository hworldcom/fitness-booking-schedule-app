import "server-only";

type Phase =
  | "body"
  | "http-authorize"
  | "runtime-authorize"
  | "provider-authorize"
  | "release-authorize"
  | "prepare"
  | "input-count"
  | "worker-readiness"
  | "admission"
  | "provider"
  | "settlement"
  | "tool-validation"
  | "tool-authorize"
  | "tool-bind"
  | "tool-execute"
  | "orchestration"
  | "connections-close";
type Milestone = "stream-start" | "first-text" | "first-tool";
type Outcome =
  | "ready"
  | "invalid"
  | "denied"
  | "limit"
  | "budget"
  | "unknown"
  | "conflict"
  | "cancelled"
  | "unavailable";
export type MessageTimingRecord = {
  kind: "message";
  outcome: Outcome;
  totalMs: number;
  phases: Partial<Record<Phase, number>>;
  milestones: Partial<Record<Milestone, number>>;
  counts: { authorizations: number; providerCalls: number; toolCalls: number };
};
export type MessageTiming = ReturnType<typeof createMessageTiming>;
const outcomes: readonly string[] = [
  "ready",
  "invalid",
  "denied",
  "limit",
  "budget",
  "unknown",
  "conflict",
  "cancelled",
  "unavailable",
];
const rounded = (n: number) => Math.round(Math.max(0, n) * 10) / 10;

// Fixed categories/durations only. A stream's final record is emitted on close,
// not when HTTP returns its headers. No message, tool args or identity is accepted.
export function createMessageTiming(
  ports = {
    now: () => performance.now(),
    report: (value: MessageTimingRecord) =>
      console.info("assistant-message-timing", JSON.stringify(value)),
  },
) {
  const started = ports.now(),
    phases: Partial<Record<Phase, number>> = {},
    milestones: Partial<Record<Milestone, number>> = {},
    counts = { authorizations: 0, providerCalls: 0, toolCalls: 0 };
  let phase: Phase = "body",
    since = started,
    finished = false,
    outcome: Outcome = "unavailable";
  const snapshot = () => {
    const at = ports.now();
    return {
      totalMs: rounded(at - started),
      phases: Object.fromEntries(
        Object.entries({
          ...phases,
          [phase]: (phases[phase] ?? 0) + at - since,
        }).map(([key, n]) => [key, rounded(n)]),
      ),
      milestones: { ...milestones },
      counts: { ...counts },
    };
  };
  return {
    mark(next: Phase) {
      if (finished) return;
      const at = ports.now();
      phases[phase] = (phases[phase] ?? 0) + at - since;
      phase = next;
      since = at;
      if (next.endsWith("-authorize")) counts.authorizations++;
      if (next === "provider") counts.providerCalls++;
      if (next === "tool-execute") counts.toolCalls++;
    },
    event(type: "start" | "text" | "tool" | "done" | "error", code?: string) {
      if (finished) return;
      const name =
        type === "start"
          ? "stream-start"
          : type === "text"
            ? "first-text"
            : type === "tool"
              ? "first-tool"
              : null;
      if (name && milestones[name] === undefined)
        milestones[name] = rounded(ports.now() - started);
      if (type === "done") outcome = "ready";
      if (type === "error")
        outcome = outcomes.includes(code ?? "")
          ? (code as Outcome)
          : "unavailable";
    },
    attach(response: Response) {
      const value = snapshot();
      response.headers.set(
        "server-timing",
        Object.entries(value.phases)
          .map(([name, n]) => `${name};dur=${n}`)
          .concat(`total;dur=${value.totalMs}`)
          .join(", "),
      );
      return response;
    },
    finish(final?: string) {
      if (finished) return;
      finished = true;
      const result =
        final && outcomes.includes(final) ? (final as Outcome) : outcome;
      try {
        ports.report({ kind: "message", outcome: result, ...snapshot() });
      } catch {}
    },
  };
}
