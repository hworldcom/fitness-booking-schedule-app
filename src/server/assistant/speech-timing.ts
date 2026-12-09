import "server-only";
import type { SpeechProviderMilestone } from "./speech-contracts";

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
  | "transcription"
  | "authorize-before-transcript"
  | "connections-close";
export type SpeechAccessDetail =
  | "initial-auth"
  | "initial-identity"
  | "initial-access"
  | "playback-auth"
  | "playback-identity"
  | "playback-access";
export type SpeechAccessMeasure = <T>(
  name: SpeechAccessDetail,
  work: () => Promise<T>,
) => Promise<T>;
export type SpeechTimingRecord = {
  kind: "status" | "synthesis" | "voice-status" | "transcription";
  outcome: string;
  totalMs: number;
  phases: Partial<Record<Phase, number>>;
  // Inclusive substeps of authority phases; do not add these to phase totals.
  details?: Partial<Record<SpeechAccessDetail, number>>;
  providerMilestones?: Partial<Record<SpeechProviderMilestone, number>>;
};
type Timing = SpeechTimingRecord;
const outcomes = [
  "ready",
  "invalid",
  "denied",
  "limit",
  "budget",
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
      console.info(
        value.kind === "transcription" || value.kind === "voice-status"
          ? "assistant-voice-timing"
          : "assistant-speech-timing",
        JSON.stringify(value),
      ),
  },
) {
  const started = ports.now(),
    phases: Partial<Record<Phase, number>> = {},
    details: Partial<Record<SpeechAccessDetail, number>> = {},
    providerMilestones: Partial<Record<SpeechProviderMilestone, number>> = {};
  let providerStarted: number | undefined;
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
      ...(Object.keys(details).length ? { details: { ...details } } : {}),
      ...(Object.keys(providerMilestones).length
        ? { providerMilestones: { ...providerMilestones } }
        : {}),
    };
  };
  return {
    snapshot,
    providerEvent(name: SpeechProviderMilestone) {
      if (name === "connect-start" && providerStarted === undefined)
        providerStarted = ports.now();
      if (
        providerStarted !== undefined &&
        providerMilestones[name] === undefined
      )
        providerMilestones[name] = rounded(ports.now() - providerStarted);
    },
    async measure<T>(name: SpeechAccessDetail, work: () => Promise<T>) {
      const at = ports.now();
      try {
        return await work();
      } finally {
        details[name] = rounded((details[name] ?? 0) + ports.now() - at);
      }
    },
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
          ...Object.entries(value.details ?? {}).map(
            ([name, duration]) => `detail-${name};dur=${duration}`,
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
