import { validSpeechText } from "../speech-output";
import type { SpeechPlaybackHandle } from "./cloud-speech";
export type ReplySpeechMode =
  | "preparing"
  | "starting"
  | "ready"
  | "device-preparing"
  | "cloud"
  | "local"
  | "fallback-preparing"
  | "fallback";
export type SpeechFailure =
  "transcript" | "incomplete" | "unavailable" | "budget" | "limit" | "unknown";
export function speechFailureNotice(reason: SpeechFailure) {
  return {
    transcript:
      "OpenAI's narration did not match the reply, so it was not played.",
    incomplete: "OpenAI did not finish the narration.",
    unavailable: "OpenAI speech could not play.",
    budget:
      "The remaining shared monthly AI allowance cannot cover OpenAI speech.",
    limit: "OpenAI speech reached a request-rate or processing limit.",
    unknown:
      "The OpenAI speech attempt could not be verified. It will not be retried automatically.",
  }[reason];
}
export type ReplySpeechPorts = {
  cloud(
    scope: string,
    text: string,
    requestId: string,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
  play(
    audio: Uint8Array,
    started: () => void,
    done: () => void,
    failed: (blocked: boolean) => void,
  ): SpeechPlaybackHandle;
  local(
    text: string,
    done: () => void,
    failed: () => void,
    started: () => void,
  ): boolean;
  stopLocal(): void;
  id(): string;
};
// Cancellation invalidates every asynchronous completion before touching playback.
export function createReplySpeech(ports: ReplySpeechPorts) {
  let generation = 0,
    controller: AbortController | null = null,
    stopAudio: (() => void) | null = null,
    resume: (() => void) | null = null;
  const stop = () => {
    generation++;
    controller?.abort();
    controller = null;
    stopAudio?.();
    stopAudio = null;
    resume = null;
    ports.stopLocal();
  };
  return {
    stop,
    active: () => controller !== null,
    resume() {
      resume?.();
    },
    async play(
      scope: string,
      text: string,
      cloud: boolean,
      mode: (value: ReplySpeechMode) => void,
      done: () => void,
      failed: (denied: boolean, reason?: SpeechFailure) => void,
      fallbackNotice?: (reason: SpeechFailure) => void,
    ) {
      stop();
      if (!scope || !validSpeechText(text)) return false;
      const current = ++generation,
        c = new AbortController();
      controller = c;
      const active = () => generation === current && !c.signal.aborted;
      const end = () => {
        if (active()) {
          stop();
          done();
        }
      };
      const fallback = (reason: SpeechFailure = "unavailable") => {
        if (!active()) return;
        resume = null;
        if (cloud) fallbackNotice?.(reason);
        mode(cloud ? "fallback-preparing" : "device-preparing");
        if (
          !ports.local(
            text,
            end,
            () => {
              if (active()) {
                stop();
                failed(false, reason);
              }
            },
            () => {
              if (active()) mode(cloud ? "fallback" : "local");
            },
          )
        ) {
          if (active()) {
            stop();
            failed(false, reason);
          }
        }
      };
      if (!cloud) {
        fallback();
        return true;
      }
      mode("preparing");
      try {
        const bytes = await ports.cloud(scope, text, ports.id(), c.signal);
        if (!active()) return false;
        mode("starting");
        const handle = ports.play(
          bytes,
          () => {
            if (active()) {
              resume = null;
              mode("cloud");
            }
          },
          end,
          (blocked) => {
            if (!active()) return;
            if (blocked) {
              mode("ready");
              resume = () => {
                if (active()) {
                  mode("starting");
                  handle.retry();
                }
              };
            } else {
              // The player releases failed media before reporting failure.
              fallback();
            }
          },
        );
        if (active()) stopAudio = handle.stop;
        else handle.stop();
      } catch (error) {
        if (active()) {
          if (error instanceof SpeechPlaybackError && error.denied) {
            stop();
            failed(true);
          } else
            fallback(
              error instanceof SpeechPlaybackError
                ? error.reason
                : "unavailable",
            );
        }
      }
      return true;
    },
  };
}
export class SpeechPlaybackError extends Error {
  constructor(
    readonly denied = false,
    readonly reason: SpeechFailure = "unavailable",
  ) {
    super("speech unavailable");
  }
}
