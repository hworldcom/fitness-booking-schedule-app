// Bounded presentation contract; no tools, permissions or saved-state authority.
export const SPEECH_MAX_TEXT = 2048;
export const SPEECH_MAX_TEXT_BYTES = 6144;
export const SPEECH_INPUT_LIMIT = 8192;
export const SPEECH_OUTPUT_LIMIT = 2048;
export const SPEECH_MAX_PCM_BYTES = 24000 * 2 * 45;
export const SPEECH_MAX_WAV_BYTES = SPEECH_MAX_PCM_BYTES + 44;
export function validSpeechText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !!value.trim() &&
    value.length <= SPEECH_MAX_TEXT &&
    new TextEncoder().encode(value).length <= SPEECH_MAX_TEXT_BYTES &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  );
}
// Allow typography/punctuation differences only. Numbers, negation and words
// must match before any generated audio can reach playback.
export function sameSpeechTranscript(expected: string, actual: unknown) {
  const key = (value: string) =>
    value
      .normalize("NFKC")
      .toLocaleLowerCase("en")
      .replace(/[^\p{L}\p{N}]/gu, "");
  return (
    typeof actual === "string" &&
    actual.length <= 4096 &&
    key(expected) === key(actual)
  );
}
export function speechWav(pcm: Uint8Array) {
  if (!pcm.length || pcm.length % 2 || pcm.length > SPEECH_MAX_PCM_BYTES)
    throw new Error("invalid speech audio");
  const wav = new Uint8Array(44 + pcm.length),
    v = new DataView(wav.buffer);
  const label = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) wav[at + i] = value.charCodeAt(i);
  };
  label(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  label(8, "WAVE");
  label(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 24000, true);
  v.setUint32(28, 48000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  label(36, "data");
  v.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return wav;
}
