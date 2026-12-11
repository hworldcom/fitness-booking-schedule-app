// The same canonical format lets the server price audio from actual samples,
// without trusting a browser duration field or compressed-file metadata.
export const VOICE_SAMPLE_RATE = 16000;
export const VOICE_MAX_SECONDS = 30;
export const VOICE_MAX_WAV_BYTES =
  44 + VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS * 2;

const tag = (view: DataView, at: number, text: string) => {
  for (let i = 0; i < text.length; i++)
    view.setUint8(at + i, text.charCodeAt(i));
};
const hasTag = (view: DataView, at: number, text: string) =>
  [...text].every((char, i) => view.getUint8(at + i) === char.charCodeAt(0));

export function parseVoiceWav(bytes: Uint8Array) {
  if (bytes.byteLength < 44 + 3200 || bytes.byteLength > VOICE_MAX_WAV_BYTES)
    return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    !hasTag(view, 0, "RIFF") ||
    !hasTag(view, 8, "WAVE") ||
    !hasTag(view, 12, "fmt ") ||
    !hasTag(view, 36, "data") ||
    view.getUint32(4, true) !== bytes.byteLength - 8 ||
    view.getUint32(16, true) !== 16 ||
    view.getUint16(20, true) !== 1 ||
    view.getUint16(22, true) !== 1 ||
    view.getUint32(24, true) !== VOICE_SAMPLE_RATE ||
    view.getUint32(28, true) !== VOICE_SAMPLE_RATE * 2 ||
    view.getUint16(32, true) !== 2 ||
    view.getUint16(34, true) !== 16 ||
    view.getUint32(40, true) !== bytes.byteLength - 44 ||
    (bytes.byteLength - 44) % 2 !== 0
  )
    return null;
  const samples = (bytes.byteLength - 44) / 2;
  return {
    samples,
    durationMillis: Math.ceil((samples * 1000) / VOICE_SAMPLE_RATE),
  };
}

export function encodeVoiceWav(
  channels: readonly Float32Array[],
  sampleRate: number,
) {
  const frames = channels[0]?.length ?? 0;
  if (
    !Number.isInteger(sampleRate) ||
    sampleRate < 8000 ||
    sampleRate > 96000 ||
    channels.length < 1 ||
    channels.length > 2 ||
    frames < sampleRate / 10 ||
    frames > sampleRate * (VOICE_MAX_SECONDS + 1) ||
    channels.some((channel) => channel.length !== frames)
  )
    throw Error("Unsupported voice recording");
  // A recorder/codec can add a little trailing padding. Never upload more than30s.
  const count = Math.min(
    VOICE_SAMPLE_RATE * VOICE_MAX_SECONDS,
    Math.floor((frames * VOICE_SAMPLE_RATE) / sampleRate),
  );
  const bytes = new Uint8Array(44 + count * 2),
    view = new DataView(bytes.buffer);
  tag(view, 0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  tag(view, 8, "WAVE");
  tag(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(view, 36, "data");
  view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) {
    const position = (i * sampleRate) / VOICE_SAMPLE_RATE,
      left = Math.floor(position),
      right = Math.min(left + 1, frames - 1),
      fraction = position - left;
    let sample = 0;
    for (const channel of channels) {
      const a = channel[left],
        b = channel[right];
      if (!Number.isFinite(a) || !Number.isFinite(b))
        throw Error("Invalid voice samples");
      sample += (a * (1 - fraction) + b * fraction) / channels.length;
    }
    sample = Math.max(-1, Math.min(1, sample));
    view.setInt16(
      44 + i * 2,
      Math.round(sample * (sample < 0 ? 32768 : 32767)),
      true,
    );
  }
  return bytes;
}
