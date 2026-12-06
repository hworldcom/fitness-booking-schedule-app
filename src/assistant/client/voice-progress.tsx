import type { VoiceState } from "./voice-controller";

const steps = [
  { phase: "listening", label: "Record" },
  { phase: "preparing", label: "Prepare" },
  { phase: "transcribing", label: "Transcribe" },
  { phase: "review", label: "Review & send" },
] as const;

export function VoiceProgress({
  recording,
  review,
}: {
  recording: VoiceState;
  review: boolean;
}) {
  const phase = review
    ? "review"
    : recording.phase === "error"
      ? recording.failureAt
      : recording.phase;
  const current = steps.findIndex((step) => step.phase === phase);
  const input = recording.input;
  const listening = recording.phase === "listening";
  const level = input?.level;
  const seconds = Math.floor((input?.elapsedMillis ?? 0) / 1000);
  return (
    <div className="assistant-voice-progress">
      <ol aria-label="Voice message progress">
        {steps.map((step, index) => (
          <li
            key={step.phase}
            aria-current={index === current ? "step" : undefined}
            data-state={
              index === current && recording.phase === "error"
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
          <small>Listening on this device. Press Stop to transcribe.</small>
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
