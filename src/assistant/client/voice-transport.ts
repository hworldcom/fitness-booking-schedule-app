import { assistantRecord } from "@/domain/assistant";
import { VoiceError } from "./voice-controller";

export async function voiceReadiness(
  scope: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
) {
  try {
    const response = await transport("/api/assistant/voice", {
      cache: "no-store",
      credentials: "same-origin",
      headers: { "x-assistant-scope": scope },
      signal,
    });
    if (response.status === 403) throw new VoiceError("denied");
    const value: unknown = await response.json();
    return (
      response.ok &&
      assistantRecord(value) &&
      value.state === "ready" &&
      value.scope === scope
    );
  } catch (error) {
    if (error instanceof VoiceError && error.code === "denied") throw error;
    return false;
  }
}
export async function transcribeBrowserVoice(
  audio: Uint8Array,
  scope: string,
  requestId: string,
  parent: AbortSignal,
  transport: typeof fetch = fetch,
) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(35000)]);
  let response: Response;
  try {
    response = await transport("/api/assistant/voice", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: {
        "content-type": "audio/wav",
        "x-assistant-scope": scope,
        "x-assistant-request": requestId,
      },
      body: new Blob([Uint8Array.from(audio).buffer], { type: "audio/wav" }),
    });
  } catch {
    throw new VoiceError("unknown");
  }
  if (
    !response.body ||
    !response.headers.get("content-type")?.startsWith("application/json")
  ) {
    void response.body?.cancel().catch(() => {});
    throw new VoiceError("unknown");
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      if (signal.aborted) throw new VoiceError("unknown");
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 16384) throw new VoiceError("unknown");
      text += decoder.decode(next.value, { stream: true });
    }
    if (signal.aborted) throw new VoiceError("unknown");
    text += decoder.decode();
    const value: unknown = JSON.parse(text);
    if (!assistantRecord(value)) throw new VoiceError("unknown");
    if (!response.ok)
      throw new VoiceError(
        value.state === "denied"
          ? "denied"
          : value.state === "budget"
            ? "budget"
            : value.state === "limit"
              ? "limit"
              : value.state === "invalid"
                ? "invalid"
                : value.state === "unknown"
                  ? "unknown"
                  : "unavailable",
      );
    if (
      value.state !== "ready" ||
      value.scope !== scope ||
      value.requestId !== requestId ||
      typeof value.text !== "string" ||
      Object.keys(value).some(
        (key) => !["state", "scope", "requestId", "text"].includes(key),
      ) ||
      value.text.length > 4000 ||
      new TextEncoder().encode(value.text).length > 12000
    )
      throw new VoiceError("invalid");
    return value.text;
  } catch (error) {
    throw error instanceof VoiceError ? error : new VoiceError("unknown");
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
    signal.removeEventListener("abort", cancel);
  }
}
