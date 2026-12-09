import type { VoiceConversationState } from "./voice-conversation";
import type { VoiceState } from "./voice-controller";

const steps = [
  { phase: "listening", label: "Listen" },
  { phase: "thinking", label: "Think" },
  { phase: "speaking", label: "Reply" },
] as const;

export function VoiceProgress({
  recording,
  session,
}: {
  recording: VoiceState;
  session: VoiceConversationState;
}) {
  if (session.phase === "off") return null;
  const phase = ["preparing", "transcribing"].includes(session.phase)
    ? "thinking"
    : session.phase;
  const current = session.prompt
    ? -1
    : steps.findIndex((step) => step.phase === phase);
  const input = recording.input;
  const listening =
    session.phase === "listening" && recording.phase === "listening";
  const level = input?.level;
  const seconds = Math.floor((input?.elapsedMillis ?? 0) / 1000);
  return (
    <div className="assistant-voice-progress">
      <p role="status" aria-live="polite">
        <strong>
          {session.prompt === "greeting"
            ? "Welcome"
            : session.prompt === "no-speech"
              ? "Try again"
              : session.phase === "listening"
                ? "Listening"
                : session.phase === "speaking"
                  ? "Reply"
                  : session.phase === "paused"
                    ? session.muted
                      ? "Microphone muted"
                      : "Conversation paused"
                    : session.phase === "permission"
                      ? recording.input?.detector === "loading"
                        ? "Preparing speech detection"
                        : "Opening microphone"
                      : "Thinking"}
        </strong>
        {" · "}
        {session.notice}
      </p>
      <ol aria-label="Conversation progress">
        {steps.map((step, index) => (
          <li
            key={step.phase}
            aria-current={index === current ? "step" : undefined}
            data-state={
              index === current && session.phase === "paused"
                ? "error"
                : index === current
                  ? "current"
                  : index < current
                    ? "complete"
                    : "waiting"
            }
          >
            <span aria-hidden="true">{index < current ? "✓" : index + 1}</span>
            {step.label}
          </li>
        ))}
      </ol>
      {listening && (
        <div className="assistant-microphone">
          <div className="assistant-microphone-label">
            <strong>
              {level == null
                ? "Microphone open · level unavailable"
                : level > 0.025
                  ? "Sound reaching microphone"
                  : seconds < 2
                    ? "Microphone open · speak now"
                    : "Microphone is quiet · check your input"}
            </strong>
            <span aria-label={`${seconds} of 30 seconds recorded`}>
              {seconds}s / 30s
            </span>
          </div>
          <div
            role={level == null ? "img" : "meter"}
            aria-label={
              level == null
                ? "Microphone input level unavailable"
                : "Microphone input level"
            }
            aria-valuemin={level == null ? undefined : 0}
            aria-valuemax={level == null ? undefined : 100}
            aria-valuenow={level == null ? undefined : Math.round(level * 100)}
            aria-valuetext={
              level == null
                ? "Level unavailable"
                : `${Math.round(level * 100)} percent`
            }
            className="assistant-input-meter"
          >
            {Array.from({ length: 24 }, (_, index) => (
              <i key={index} data-lit={level != null && level > index / 24} />
            ))}
          </div>
          <small>
            {input?.detector === "manual"
              ? "Automatic detection unavailable. Choose Send now to finish."
              : input?.speech == null
                ? "Waiting for speech detection. Send now is also available."
                : input.speech >= 0.6
                  ? "Speech detected. Pause when you finish, or choose Send now."
                  : "Listening for speech. Background sound alone does not finish a turn."}
          </small>
        </div>
      )}
      {recording.phase === "error" && (
        <strong className="assistant-voice-failure">
          {recording.failureAt === "transcribing"
            ? "Transcription did not complete"
            : "Recording did not reach transcription"}
        </strong>
      )}
    </div>
  );
}
