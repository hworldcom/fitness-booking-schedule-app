import { validSpeechText } from "../speech-output";
export type ReplySpeechMode = "preparing" | "cloud" | "local";
export type ReplySpeechPorts = {
  cloud(
    scope: string,
    text: string,
    requestId: string,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
  play(audio: Uint8Array, done: () => void, failed: () => void): () => void;
  local(text: string, done: () => void, failed: () => void): boolean;
  stopLocal(): void;
  id(): string;
};
// Cancellation invalidates every asynchronous completion before touching playback.
export function createReplySpeech(ports: ReplySpeechPorts) {
  let generation = 0,
    controller: AbortController | null = null,
    stopAudio: (() => void) | null = null;
  const stop = () => {
    generation++;
    controller?.abort();
    controller = null;
    stopAudio?.();
    stopAudio = null;
    ports.stopLocal();
  };
  return {
    stop,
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
        mode("local");
        if (
          !ports.local(text, end, () => {
            if (active()) {
              stop();
              failed(false);
            }
          })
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
        mode("cloud");
        const cleanup = ports.play(bytes, end, () => {
          if (active()) fallback();
        });
        if (active()) stopAudio = cleanup;
        else cleanup();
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
