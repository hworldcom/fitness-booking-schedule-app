type LocalVoice = Pick<
  SpeechSynthesisVoice,
  "lang" | "localService" | "default"
>;
export type DeviceSpeechPorts = {
  voices(): readonly LocalVoice[];
  speak(
    text: string,
    voice: LocalVoice,
    done: () => void,
    failed: () => void,
    started?: () => void,
  ): void;
  cancel(): void;
};

// Never fall back to a browser's remote voice service. This port carries no
// credentials and gives speech playback no assistant/domain-action capability.
export function createDeviceSpeech(ports: DeviceSpeechPorts) {
  let generation = 0;
  const voice = () =>
    ports
      .voices()
      .filter((v) => v.localService && /^en(?:[-_]|$)/i.test(v.lang))
      .sort((a, b) => Number(b.default) - Number(a.default))[0];
  return {
    available: () => !!voice(),
    stop() {
      generation++;
      ports.cancel();
    },
    play(
      text: string,
      done: () => void,
      failed: () => void,
      started?: () => void,
    ) {
      const selected = voice();
      if (!selected || !text.trim() || text.length > 2048) {
        failed();
        return false;
      }
      generation++;
      const epoch = generation;
      ports.cancel();
      try {
        ports.speak(
          text,
          selected,
          () => {
            if (epoch === generation) done();
          },
          () => {
            if (epoch === generation) failed();
          },
          () => {
            if (epoch === generation) started?.();
          },
        );
        return true;
      } catch {
        if (epoch === generation) failed();
        return false;
      }
    },
  };
}

export function browserDeviceSpeech() {
  if (
    typeof window === "undefined" ||
    !("speechSynthesis" in window) ||
    typeof SpeechSynthesisUtterance === "undefined"
  )
    return null;
  const synthesis = window.speechSynthesis;
  return createDeviceSpeech({
    voices: () => synthesis.getVoices(),
    cancel: () => synthesis.cancel(),
    speak: (text, voice, done, failed, started) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice as SpeechSynthesisVoice;
      utterance.lang = voice.lang;
      utterance.onstart = started ?? null;
      utterance.onend = done;
      utterance.onerror = failed;
      synthesis.speak(utterance);
    },
  });
}
