import {
  encodeVoiceWav,
  VOICE_MAX_SECONDS,
  VOICE_SAMPLE_RATE,
} from "../voice-audio";
import {
  VoiceError,
  type VoiceCapture,
  type VoiceCaptureEnd,
  type VoiceInput,
} from "./voice-controller";
import {
  prepareSpeechDetector,
  type LocalSpeechDetector,
} from "./speech-detector";
const MAX_COMPRESSED_BYTES = 4 * 1024 * 1024;

export async function captureBrowserVoice(
  signal: AbortSignal,
  limit: (reason?: VoiceCaptureEnd) => void,
  input: (value: VoiceInput) => void,
  detectSpeech = true,
): Promise<VoiceCapture> {
  if (
    !globalThis.isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === "undefined" ||
    typeof AudioContext === "undefined"
  )
    throw new VoiceError("unsupported");
  let context: AudioContext | undefined,
    detector: LocalSpeechDetector | null = null;
  let stream: MediaStream | undefined,
    source: MediaStreamAudioSourceNode | undefined,
    analyser: AnalyserNode | undefined;
  let meterTimer: ReturnType<typeof setInterval> | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  let detectorReady = false,
    probability: number | null = null,
    probabilityAt = 0;
  const release = () => {
    clearInterval(meterTimer);
    clearTimeout(timer);
    detector?.close();
    try {
      source?.disconnect();
      analyser?.disconnect();
    } catch {}
    stream?.getTracks().forEach((track) => track.stop());
    if (context && context.state !== "closed")
      void context.close().catch(() => {});
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    // Create/resume within the explicit Start gesture, with the mic still off.
    context = new AudioContext();
    void context.resume().catch(() => {});
    if (detectSpeech) {
      input({
        level: null,
        elapsedMillis: 0,
        detector: "loading",
        speech: null,
      });
      detector = await prepareSpeechDetector(signal);
    }
    if (signal.aborted) {
      release();
      throw new VoiceError("recording");
    }
    input({
      level: null,
      elapsedMillis: 0,
      detector: detector ? "ready" : "manual",
      speech: null,
    });
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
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
      release();
      throw new VoiceError("recording");
    }
    try {
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      await context.resume();
      if (detector) {
        await detector.attach(source, context, (value) => {
          probability = value;
          probabilityAt = Date.now();
          if (value === null) {
            detectorReady = false;
            detector?.close();
            detector = null;
          }
        });
        detectorReady = true;
      }
    } catch {
      detector?.close();
      detector = null;
      // Meter/model failure never turns volume into a speech classifier.
    }
    if (signal.aborted) {
      release();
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
      recorder = new MediaRecorder(
        stream,
        mime ? { mimeType: mime } : undefined,
      );
    } catch {
      throw new VoiceError("unsupported");
    }
    let chunks: Blob[] = [],
      size = 0,
      cancelled = false,
      failed = false,
      stopped = false,
      finishing = false;
    const started = Date.now(),
      samples = new Float32Array(1024);
    let completeStop = () => {};
    const ended = () => {
      if (!finishing && !cancelled) {
        failed = true;
        limit("device");
      }
    };
    stream
      .getTracks()
      .forEach((track) => track.addEventListener("ended", ended));
    const detach = () => {
      signal.removeEventListener("abort", release);
      signal.removeEventListener("abort", cancel);
      stream
        ?.getTracks()
        .forEach((track) => track.removeEventListener("ended", ended));
    };
    const end = new Promise<void>((resolve) => {
      completeStop = resolve;
      recorder.onstop = () => {
        stopped = true;
        release();
        resolve();
        if (!finishing && !cancelled) {
          failed = true;
          limit("device");
        }
      };
    });
    const cancel = () => {
      cancelled = true;
      release();
      chunks = [];
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {}
      completeStop();
      detach();
    };
    recorder.ondataavailable = (event) => {
      if (cancelled || !event.data.size) return;
      size += event.data.size;
      if (size > MAX_COMPRESSED_BYTES) {
        failed = true;
        limit("device");
        return;
      }
      chunks.push(event.data);
    };
    recorder.onerror = () => {
      if (cancelled || stopped) return;
      failed = true;
      limit("device");
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      recorder.start(250);
    } catch {
      cancel();
      throw new VoiceError("recording");
    }
    timer = setTimeout(() => limit("limit"), VOICE_MAX_SECONDS * 1000);
    meterTimer = setInterval(() => {
      let level: number | null = null;
      if (analyser && context?.state === "running")
        try {
          analyser.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(
            samples.reduce((sum, value) => sum + value * value, 0) /
              samples.length,
          );
          level = Math.min(1, rms * 8);
        } catch {}
      const fresh =
        detectorReady &&
        context?.state === "running" &&
        Date.now() - probabilityAt < 500;
      input({
        level,
        elapsedMillis: Date.now() - started,
        detector: detectorReady ? "ready" : "manual",
        speech: fresh ? probability : null,
      });
    }, 100);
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
          throw new VoiceError(failed ? "capture-ended" : "recording");
        }
        if (recorder.state !== "inactive") recorder.stop();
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
        release();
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
        let decoder: AudioContext | undefined;
        try {
          decoder = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
          const decoded = await decoder.decodeAudioData(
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
          await decoder?.close().catch(() => {});
          detach();
        }
      },
    };
  } catch (error) {
    release();
    signal.removeEventListener("abort", release);
    throw error instanceof VoiceError ? error : new VoiceError("recording");
  }
}
