import "server-only";

type Phase =
  | "authorize"
  | "readiness"
  | "body"
  | "authorize-before-admission"
  | "admission"
  | "generation"
  | "settlement"
  | "authorize-before-playback"
  | "settlement-recovery"
  | "connections-close";
export type SpeechTimingRecord = {
  kind: "status" | "synthesis";
  outcome: string;
  totalMs: number;
  phases: Partial<Record<Phase, number>>;
};
type Timing = SpeechTimingRecord;
const outcomes = [
  "ready",
  "invalid",
  "denied",
  "limit",
  "unknown",
  "unavailable",
  "exhausted",
];
const rounded = (value: number) => Math.round(Math.max(0, value) * 10) / 10;

// Durations and fixed labels only. No request identity, narration or audio.
export function createSpeechTiming(
  kind: Timing["kind"],
  ports: { now(): number; report(value: Timing): void } = {
    now: () => performance.now(),
    report: (value) =>
      console.info("assistant-speech-timing", JSON.stringify(value)),
  },
) {
  const started = ports.now(),
    phases: Partial<Record<Phase, number>> = {};
  let phase: Phase = "authorize",
    since = started,
    reported = false;
  const snapshot = () => {
    const at = ports.now();
    const values = { ...phases, [phase]: (phases[phase] ?? 0) + at - since };
    return {
      totalMs: rounded(at - started),
      phases: Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, rounded(value)]),
      ),
    };
  };
  return {
    snapshot,
    mark(next: Phase) {
      const at = ports.now();
      phases[phase] = (phases[phase] ?? 0) + at - since;
      phase = next;
      since = at;
    },
    attach(response: Response) {
      const value = snapshot();
      response.headers.set(
        "server-timing",
        [
          ...Object.entries(value.phases).map(
            ([name, duration]) => `${name};dur=${duration}`,
          ),
          `total;dur=${value.totalMs}`,
        ].join(", "),
      );
      return response;
    },
    report(outcome: string) {
      if (reported) return;
      reported = true;
      // Diagnostics must never turn a verified operation into a failure.
      try {
        ports.report({
          kind,
          outcome: outcomes.includes(outcome) ? outcome : "unavailable",
          ...snapshot(),
        });
      } catch {}
    },
  };
}
