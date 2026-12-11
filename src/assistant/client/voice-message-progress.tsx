import type { VoiceState } from "./voice-controller";

export function VoiceMessageProgress({ recording }: { recording: VoiceState }) {
  const listening = recording.phase === "listening";
  const level = recording.input?.level ?? null;
  const seconds = Math.floor((recording.input?.elapsedMillis ?? 0) / 1000);
  return (
    <div className="assistant-recording">
      <div className="assistant-recording-label">
        <span role="status" aria-live="polite">
          {listening
            ? "Listening…"
            : recording.phase === "permission"
              ? "Opening microphone…"
              : recording.phase === "preparing"
                ? "Preparing recording…"
                : "Transcribing…"}
        </span>
        {listening && (
          <span aria-label={`${seconds} of 30 seconds recorded`}>
            {seconds}s / 30s
          </span>
        )}
      </div>
      {listening && (
        <div
          className="assistant-recording-wave"
          role={level === null ? "img" : "meter"}
          aria-label={
            level === null
              ? "Microphone input level unavailable"
              : "Microphone input level"
          }
          aria-valuemin={level === null ? undefined : 0}
          aria-valuemax={level === null ? undefined : 100}
          aria-valuenow={level === null ? undefined : Math.round(level * 100)}
        >
          {Array.from({ length: 28 }, (_, i) => (
            <i
              key={i}
              aria-hidden="true"
              data-active={level !== null && level > 0.025}
              style={{
                height: `${Math.max(3, Math.min(30, (level ?? 0) * 70 * (0.35 + 0.65 * Math.sin((i + 1) * 1.3) ** 2)))}px`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
