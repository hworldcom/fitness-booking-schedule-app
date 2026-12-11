import { ArrowUp, AudioLines, Keyboard, Mic, MicOff, X } from "lucide-react";
import type { RefObject } from "react";
import type {
  createVoiceConversation,
  VoiceConversationState,
} from "./voice-conversation";
import type { VoiceState } from "./voice-controller";

type Actions = Pick<
  ReturnType<typeof createVoiceConversation>,
  "mute" | "resume" | "sendNow" | "interrupt" | "end" | "stopPlayback"
>;
export function VoiceProgress({
  recording,
  session,
  actions,
  busy,
  draft,
  playing,
  playReady,
  onPlay,
  onTyping,
  onCorrection,
  onStopReply,
  controlsRef,
}: {
  recording: VoiceState;
  session: VoiceConversationState;
  actions: Actions;
  busy: boolean;
  draft: boolean;
  playing: boolean;
  playReady: boolean;
  onPlay(): void;
  onTyping(): void;
  onCorrection(): void;
  onStopReply(): void;
  controlsRef: RefObject<HTMLDivElement | null>;
}) {
  const listening =
    session.phase === "listening" && recording.phase === "listening";
  const paused = session.phase === "paused";
  const level = recording.input?.level ?? null;
  const seconds = Math.floor((recording.input?.elapsedMillis ?? 0) / 1000);
  const heading =
    session.prompt === "greeting"
      ? "Welcome"
      : session.prompt === "no-speech"
        ? "Try again"
        : paused
          ? session.muted
            ? "Microphone muted"
            : "Conversation paused"
          : listening
            ? "Listening"
            : session.phase === "permission"
              ? recording.input?.detector === "loading"
                ? "Preparing speech detection"
                : "Opening microphone"
              : session.phase === "speaking"
                ? "Reply"
                : "Thinking";
  const interruptLabel =
    session.prompt === "greeting"
      ? "Skip greeting"
      : session.prompt === "no-speech"
        ? "Resume listening"
        : "Interrupt reply";
  return (
    <div
      className="assistant-live-dock"
      data-paused={paused}
      ref={controlsRef}
      role="region"
      aria-label="Voice conversation controls"
    >
      <div className="assistant-live-heading">
        <strong role="status" aria-live="polite">
          {heading}
        </strong>
        {listening && (
          <span aria-label={`${seconds} of 30 seconds recorded`}>
            {seconds}s / 30s
          </span>
        )}
        {session.phase === "speaking" && (
          <button
            type="button"
            className="assistant-live-interrupt"
            aria-label={interruptLabel}
            onClick={() => actions.interrupt()}
          >
            {session.prompt ? interruptLabel : "Tap to interrupt"}
          </button>
        )}
      </div>
      <div className="assistant-live-controls">
        <button
          type="button"
          aria-label="Use typing"
          title="Use typing"
          onClick={onTyping}
        >
          <Keyboard size={21} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="assistant-live-mic"
          aria-label={
            session.muted
              ? "Unmute microphone"
              : paused
                ? "Resume conversation"
                : "Mute microphone"
          }
          title={
            session.muted
              ? "Unmute microphone"
              : paused
                ? "Resume conversation"
                : "Mute microphone"
          }
          onClick={() =>
            session.muted || paused ? actions.resume() : actions.mute()
          }
          disabled={(session.muted || paused) && (busy || draft)}
        >
          {listening ? (
            <span
              className="assistant-live-meter"
              role={level === null ? "img" : "meter"}
              aria-label={
                level === null
                  ? "Microphone input level unavailable"
                  : "Microphone input level"
              }
              aria-valuemin={level === null ? undefined : 0}
              aria-valuemax={level === null ? undefined : 100}
              aria-valuenow={
                level === null ? undefined : Math.round(level * 100)
              }
            >
              {Array.from({ length: 12 }, (_, index) => (
                <i
                  key={index}
                  aria-hidden="true"
                  style={{
                    height: `${Math.max(3, Math.min(20, (level ?? 0) * 60 * (0.4 + 0.6 * Math.sin(index * 1.4) ** 2)))}px`,
                  }}
                />
              ))}
            </span>
          ) : (
            <AudioLines size={26} aria-hidden="true" />
          )}
          {session.muted ? (
            <MicOff size={21} aria-hidden="true" />
          ) : (
            <Mic size={21} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className="assistant-live-end"
          aria-label="End conversation"
          title="End conversation"
          onClick={() => actions.end()}
        >
          <X size={23} aria-hidden="true" />
        </button>
      </div>
      <div className="assistant-live-links">
        {listening && (
          <button type="button" onClick={() => actions.sendNow()}>
            <ArrowUp size={15} aria-hidden="true" />
            Send now
          </button>
        )}
        {playing && (session.phase !== "speaking" || !session.prompt) && (
          <button type="button" onClick={() => actions.stopPlayback()}>
            Stop playback
          </button>
        )}
        {playReady && session.prompt && (
          <button type="button" onClick={onPlay}>
            Play audio
          </button>
        )}
        {busy && !paused && (
          <button type="button" onClick={onStopReply}>
            Stop reply
          </button>
        )}
        {session.transcript && !paused && (
          <button type="button" disabled={busy} onClick={onCorrection}>
            Type a correction
          </button>
        )}
      </div>
      {!paused && (
        <p
          className={
            session.notice.startsWith(heading) && !session.prompt
              ? "assistant-sr-only"
              : "assistant-live-notice"
          }
          role="status"
        >
          {session.notice}
        </p>
      )}
      {listening && (
        <span className="assistant-sr-only">
          {level !== null && level > 0.025
            ? "Sound reaching microphone"
            : "Microphone is quiet"}
          .{" "}
          {recording.input?.detector === "manual"
            ? "Automatic detection unavailable. Choose Send now to finish."
            : "Pause when you finish, or choose Send now."}
        </span>
      )}
      {session.transcript && (
        <span className="assistant-sr-only">
          I heard: “{session.transcript}”
        </span>
      )}
    </div>
  );
}
