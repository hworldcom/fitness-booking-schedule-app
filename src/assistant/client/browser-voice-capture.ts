import {
  encodeVoiceWav,
  VOICE_MAX_SECONDS,
  VOICE_SAMPLE_RATE,
} from "../voice-audio";
import {
  VoiceError,
  type VoiceCapture,
  type VoiceInput,
} from "./voice-controller";

const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;

export async function captureBrowserVoice(
  signal: AbortSignal,
  limit: () => void,
  input: (value: VoiceInput) => void,
): Promise<VoiceCapture> {
  if (
    !globalThis.isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === "undefined" ||
    typeof AudioContext === "undefined"
  )
    throw new VoiceError("unsupported");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
  } catch (error) {
    throw new VoiceError(
      error instanceof DOMException &&
        ["NotAllowedError", "SecurityError"].includes(error.name)
        ? "permission"
        : "recording",
    );
  }
  if (signal.aborted) {
    stream.getTracks().forEach((track) => track.stop());
    throw new VoiceError("recording");
  }
  const mime =
    typeof MediaRecorder.isTypeSupported === "function"
      ? ["audio/webm;codecs=opus", "audio/mp4"].find((value) =>
          MediaRecorder.isTypeSupported(value),
        )
      : undefined;
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    throw new VoiceError("unsupported");
  }
  let chunks: Blob[] = [],
    size = 0,
    cancelled = false,
    failed = false,
    stopped = false,
    finishing = false;
  let failureCode: VoiceError["code"] = "capture-ended";
  const started = Date.now();
  // Observe this same microphone stream locally; never connect it to speakers.
  // A suspended/unsupported analyser is unavailable, not proof of silence.
  let meterContext: AudioContext | undefined,
    source: MediaStreamAudioSourceNode | undefined,
    analyser: AnalyserNode | undefined;
  try {
    meterContext = new AudioContext();
    source = meterContext.createMediaStreamSource(stream);
    analyser = meterContext.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    void meterContext.resume().catch(() => {});
  } catch {
    analyser = undefined;
  }
  const samples = new Float32Array(1024);
  const meterTimer = setInterval(() => {
    let level: number | null = null;
    if (analyser && meterContext?.state === "running") {
      try {
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(
          samples.reduce((sum, value) => sum + value * value, 0) /
            samples.length,
        );
        // Fixed gain for a readable input meter; this is sound, not speech detection.
        level = Math.min(1, rms * 8);
      } catch {}
    }
    input({ level, elapsedMillis: Date.now() - started });
  }, 100);
  const stopMeter = () => {
    clearInterval(meterTimer);
    source?.disconnect();
    analyser?.disconnect();
    if (meterContext && meterContext.state !== "closed")
      void meterContext.close().catch(() => {});
  };
  const stopTracks = () => {
    stopMeter();
    stream.getTracks().forEach((track) => track.stop());
  };
  let completeStop = () => {};
  const end = new Promise<void>((resolve) => {
    completeStop = resolve;
    recorder.onstop = () => {
      stopped = true;
      stopTracks();
      resolve();
      if (!finishing && !cancelled) {
        failed = true;
        limit();
      }
    };
  });
  const ended = () => {
    if (!finishing && !cancelled) {
      failed = true;
      limit();
    }
  };
  stream.getTracks().forEach((track) => track.addEventListener("ended", ended));
  const timer = setTimeout(limit, VOICE_MAX_SECONDS * 1000);
  const cancel = () => {
    cancelled = true;
    clearTimeout(timer);
    stopTracks();
    chunks = [];
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {}
    completeStop();
    signal.removeEventListener("abort", cancel);
    stream
      .getTracks()
      .forEach((track) => track.removeEventListener("ended", ended));
  };
  recorder.ondataavailable = (event) => {
    if (cancelled || !event.data.size) return;
    size += event.data.size;
    if (size > MAX_COMPRESSED_BYTES) {
      failed = true;
      failureCode = "recording";
      limit();
      return;
    }
    chunks.push(event.data);
  };
  recorder.onerror = () => {
    failed = true;
    failureCode = "recording";
    limit();
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    recorder.start(250);
  } catch {
    cancel();
    throw new VoiceError("recording");
  }
  return {
    cancel,
    async finish() {
      finishing = true;
      clearTimeout(timer);
      if (
        cancelled ||
        failed ||
        Date.now() - started > (VOICE_MAX_SECONDS + 1) * 1000
      ) {
        cancel();
        throw new VoiceError(failed ? failureCode : "recording");
      }
      if (recorder.state !== "inactive") recorder.stop();
      // onstop follows the final dataavailable event. Keep tracks closed even
      // while decoding, and never retain chunks after this one conversion.
      let sealTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!stopped)
          await Promise.race([
            end,
            new Promise<never>((_, reject) => {
              sealTimer = setTimeout(
                () => reject(new VoiceError("recording")),
                5000,
              );
            }),
          ]);
      } catch {
        cancel();
        throw new VoiceError("recording");
      } finally {
        clearTimeout(sealTimer);
      }
      stopTracks();
      if (cancelled || failed || signal.aborted) {
        cancel();
        throw new VoiceError("recording");
      }
      const audio = new Blob(chunks, { type: recorder.mimeType });
      chunks = [];
      if (!audio.size) {
        cancel();
        throw new VoiceError("too-short");
      }
      let context: AudioContext | undefined;
      try {
        // Decode to a known supported rate, independent of a high-rate device.
        context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
        const decoded = await context.decodeAudioData(
          await audio.arrayBuffer(),
        );
        if (signal.aborted || cancelled || decoded.numberOfChannels > 2)
          throw new VoiceError("recording");
        if (decoded.length < decoded.sampleRate / 10)
          throw new VoiceError("too-short");
        return encodeVoiceWav(
          Array.from({ length: decoded.numberOfChannels }, (_, channel) =>
            decoded.getChannelData(channel),
          ),
          decoded.sampleRate,
        );
      } catch (error) {
        throw error instanceof VoiceError ? error : new VoiceError("decode");
      } finally {
        await context?.close().catch(() => {});
        signal.removeEventListener("abort", cancel);
        stream
          .getTracks()
          .forEach((track) => track.removeEventListener("ended", ended));
      }
    },
  };
}
