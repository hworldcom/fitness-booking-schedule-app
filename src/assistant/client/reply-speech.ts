import { validSpeechText } from "../speech-output";
import type { SpeechPlaybackHandle } from "./cloud-speech";
export type ReplySpeechMode =
  "preparing" | "starting" | "ready" | "device-preparing" | "cloud" | "local";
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
    resume() {
      resume?.();
    },
    async play(
      scope: string,
      text: string,
      cloud: boolean,
      mode: (value: ReplySpeechMode) => void,
      done: () => void,
      failed: (denied: boolean) => void,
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
      const fallback = () => {
        if (!active()) return;
        resume = null;
        mode("device-preparing");
        if (
          !ports.local(
            text,
            end,
            () => {
              if (active()) {
                stop();
                failed(false);
              }
            },
            () => {
              if (active()) mode("local");
            },
          )
        ) {
          if (active()) {
            stop();
            failed(false);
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
          } else fallback();
        }
      }
      return true;
    },
  };
}
export class SpeechPlaybackError extends Error {
  constructor(readonly denied = false) {
    super("speech unavailable");
  }
}
