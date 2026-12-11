// MOV-305: synthetic microphone + actual browser recording/codec, mocked API
// and local speech output. This is not real microphone/provider/Auth/SQL proof.
import assert from "node:assert/strict";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import {
  VOICE_GREETING,
  VOICE_NO_SPEECH,
} from "../../src/assistant/voice-prompts.ts";

export async function createVoiceFixture(output) {
  // Offline synthetic English plus uninterrupted hum/room noise. No real
  // person's microphone or paid provider generated this fixture.
  const speech = await readFile(
    new URL("../../tests/fixtures/assistant-speech.wav", import.meta.url),
  );
  const sampleRate = 16000,
    pad = sampleRate / 2;
  const speechSamples = (speech.length - 44) / 2;
  const samples = pad + speechSamples + sampleRate * 5;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  let seed = 1;
  for (let i = 0; i < samples; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise =
      0.03 * Math.sin((i * 2 * Math.PI * 220) / sampleRate) +
      (seed / 4294967296 - 0.5) * 0.012;
    const spoken =
      i >= pad && i < pad + speechSamples
        ? speech.readInt16LE(44 + (i - pad) * 2) / 32768
        : 0;
    wav.writeInt16LE(
      Math.max(-32768, Math.min(32767, Math.round((spoken + noise) * 32767))),
      44 + i * 2,
    );
  }
  const file = path.join(output, "synthetic-speech-and-noise.wav");
  await writeFile(file, wav);
  return file;
}
export async function instrumentVoicePage(page) {
  await page.addInitScript(
    ({ greeting, noSpeech }) => {
      window.__speechPlaybackBlocked = false;
      window.__speechPlayCalls = 0;
      window.__speechStarted = 0;
      window.__speechElements = [];
      window.__localSpeechUnavailable = false;
      const originalPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this.tagName === "AUDIO" && this.src.startsWith("blob:")) {
          window.__speechPlayCalls++;
          if (!window.__speechElements.includes(this))
            window.__speechElements.push(this);
          if (window.__speechPlaybackBlocked)
            return Promise.reject(
              new DOMException(
                "Fictional playback restriction",
                "NotAllowedError",
              ),
            );
          return originalPlay.call(this).then(() => {
            window.__speechStarted++;
          });
        }
        return originalPlay.call(this);
      };
      window.__voiceStreams = [];
      window.__voiceRequests = 0;
      window.__voiceDeny = false;
      window.__voiceStartQuiet = false;
      window.__spokenTexts = [];
      window.__voiceContexts = [];
      window.__voiceDecodeFail = false;
      window.__voiceDecodeWait = 0;
      const Audio = window.AudioContext;
      window.AudioContext = class extends Audio {
        constructor(options) {
          super(options);
          window.__voiceContexts.push(this);
        }
        async decodeAudioData(bytes) {
          if (window.__voiceDecodeWait)
            await new Promise((resolve) =>
              setTimeout(resolve, window.__voiceDecodeWait),
            );
          if (window.__voiceDecodeFail)
            throw new DOMException("Fictional codec failure", "EncodingError");
          return super.decodeAudioData(bytes);
        }
      };
      const original = navigator.mediaDevices?.getUserMedia.bind(
        navigator.mediaDevices,
      );
      if (original)
        navigator.mediaDevices.getUserMedia = async (options) => {
          window.__voiceRequests++;
          if (window.__voiceDeny)
            throw new DOMException("Fictional denial", "NotAllowedError");
          const stream = await original({
            ...options,
            audio: {
              ...options.audio,
              noiseSuppression: false,
              echoCancellation: false,
              autoGainControl: false,
            },
          });
          if (window.__voiceStartQuiet)
            stream.getAudioTracks().forEach((t) => {
              t.enabled = false;
            });
          window.__voiceStreams.push(stream);
          return stream;
        };
      const synthesis = new EventTarget();
      synthesis.getVoices = () =>
        window.__localSpeechUnavailable
          ? []
          : [
              {
                lang: "en-GB",
                name: "Local fixture",
                voiceURI: "fixture-local",
                localService: true,
                default: true,
              },
              { lang: "en-US", localService: false, default: false },
            ];
      synthesis.cancel = () => {};
      synthesis.speak = (utterance) => {
        if (!utterance.voice.localService) throw Error("Remote voice used");
        window.__spokenTexts.push(utterance.text);
        window.__spokenUtterance = utterance;
        utterance.onstart?.(new Event("start"));
        if (
          [greeting, noSpeech].includes(utterance.text) &&
          !window.__holdVoicePrompt
        )
          setTimeout(() => utterance.onend?.(new Event("end")), 40);
      };
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: synthesis,
      });
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
        }
      };
    },
    { greeting: VOICE_GREETING, noSpeech: VOICE_NO_SPEECH },
  );
}

export async function rehearseAssistantVoiceUI({
  page,
  base,
  entry,
  dialog,
  composer,
  fixture,
  output,
  pass,
}) {
  const startButton = () =>
    dialog().getByRole("button", { name: "Start conversation", exact: true });
  const allStopped = () =>
    page.evaluate(() =>
      window.__voiceStreams.every((s) =>
        s.getTracks().every((t) => t.readyState === "ended"),
      ),
    );
  const end = async () => {
    const button = dialog().getByRole("button", {
      name: "End conversation",
      exact: true,
    });
    if (await button.count()) await button.click();
  };
  const revealConversation = async () => {
    await expect(startButton()).toBeVisible();
  };
  const start = async () => {
    await revealConversation();
    await expect(startButton()).toBeEnabled();
    await startButton().focus();
    await page.keyboard.press("Enter");
    await expect(
      dialog().getByRole("meter", {
        name: "Microphone input level",
        exact: true,
      }),
    ).toBeVisible({ timeout: 15000 });
  };
  const quiet = async () => {
    // The speech phrase ends over continuing background noise; no track mute
    // supplies a fake silence boundary to the actual classifier.
    await page.waitForTimeout(2700);
  };
  const localDone = () =>
    page.evaluate(() => window.__spokenUtterance?.onend?.(new Event("end")));
  fixture.mode("spoken-hours");
  fixture.available(true);
  fixture.voiceMode("ready");
  // Main mic is deliberately manual and does not download a classifier.
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 852 });
    await page.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await entry().click();
    await expect(startButton()).toBeVisible();
    await expect(
      dialog().getByRole("button", { name: "More options", exact: true }),
    ).toHaveCount(0);
    const entryBounds = await startButton().boundingBox();
    const micBounds = await dialog()
      .getByRole("button", { name: "Record a voice message", exact: true })
      .boundingBox();
    assert.ok(
      entryBounds &&
        micBounds &&
        entryBounds.width >= 44 &&
        entryBounds.height >= 44 &&
        entryBounds.x > micBounds.x &&
        entryBounds.x + entryBounds.width <= width + 1,
    );
    const sends = fixture.posts(),
      uploads = fixture.voicePosts();
    fixture.voiceText("Show my working hours");
    await composer().fill("Please");
    await expect(startButton()).toBeDisabled();
    await page.screenshot({
      path: path.join(output, `composer-typing-${width}.png`),
    });
    let detectorRequests = 0;
    const request = (r) => {
      if (r.url().includes("/voice-vad/")) detectorRequests++;
    };
    page.on("request", request);
    await dialog()
      .getByRole("button", { name: "Record a voice message", exact: true })
      .evaluate((button) => {
        button.click();
        button.click();
      });
    await expect(
      dialog().getByRole("meter", {
        name: "Microphone input level",
        exact: true,
      }),
    ).toBeVisible();
    await page.waitForTimeout(3000);
    assert.equal(fixture.posts(), sends);
    assert.equal(fixture.voicePosts(), uploads);
    assert.equal(
      detectorRequests,
      0,
      "Manual capture skips classifier preparation",
    );
    page.off("request", request);
    await page.screenshot({
      path: path.join(output, `composer-recording-${width}.png`),
    });
    for (const name of [
      "Stop recording and edit",
      "Send voice message",
      "Cancel voice message",
    ]) {
      const box = await dialog()
        .getByRole("button", { name, exact: true })
        .boundingBox();
      assert.ok(
        box &&
          box.width >= 44 &&
          box.height >= 44 &&
          box.x >= 0 &&
          box.x + box.width <= width + 1,
      );
    }
    await dialog()
      .getByRole("button", { name: "Stop recording and edit", exact: true })
      .click();
    await expect(composer()).toHaveValue("Please Show my working hours");
    assert.equal(fixture.posts(), sends);
    assert.equal(fixture.voicePosts(), uploads + 1);
    assert.equal(await allStopped(), true);
    await composer().fill("Show my working hours on Tuesday");
    await expect(composer()).toBeFocused();
    await page.screenshot({
      path: path.join(output, `composer-review-${width}.png`),
    });
    await composer().press("Enter");
    await expect.poll(() => fixture.posts()).toBe(sends + 1);
    await expect(
      dialog().getByRole("button", { name: "Stop reply", exact: true }),
    ).toHaveCount(0);
    assert.equal(fixture.inputs().at(-1).channel, "voice");
    await expect(composer()).toHaveValue("");
    assert.equal(await allStopped(), true);
    await dialog().getByRole("button", { name: "Close dialog" }).click();
    pass(
      `${width}px unified mic Stop→editable appended draft→edited voice Send; no pause send/classifier/greeting, real meter/44px controls`,
    );
  }
  await entry().click();
  const immediatePosts = fixture.posts(),
    immediateUploads = fixture.voicePosts();
  await dialog()
    .getByRole("button", { name: "Record a voice message", exact: true })
    .click();
  await expect(
    dialog().getByRole("meter", {
      name: "Microphone input level",
      exact: true,
    }),
  ).toBeVisible();
  await page.waitForTimeout(1200);
  await dialog()
    .getByRole("button", { name: "Send voice message", exact: true })
    .click();
  await expect.poll(() => fixture.posts()).toBe(immediatePosts + 1);
  await expect(
    dialog().getByRole("button", { name: "Stop reply", exact: true }),
  ).toHaveCount(0);
  assert.equal(fixture.voicePosts(), immediateUploads + 1);
  await dialog()
    .getByRole("button", { name: "Record a voice message", exact: true })
    .click();
  await expect(
    dialog().getByRole("meter", {
      name: "Microphone input level",
      exact: true,
    }),
  ).toBeVisible();
  await dialog()
    .getByRole("button", { name: "Cancel voice message", exact: true })
    .click();
  assert.equal(fixture.voicePosts(), immediateUploads + 1);
  assert.equal(fixture.posts(), immediatePosts + 1);
  assert.equal(await allStopped(), true);
  await expect(composer()).toBeFocused();
  const failurePosts = fixture.posts(),
    failureUploads = fixture.voicePosts();
  await composer().fill("Keep this draft");
  await page.evaluate(() => {
    window.__voiceDeny = true;
  });
  await dialog()
    .getByRole("button", { name: "Record a voice message", exact: true })
    .click();
  await expect(dialog()).toContainText("Microphone access was denied");
  await expect(composer()).toHaveValue("Keep this draft");
  await expect(composer()).toBeFocused();
  assert.equal(fixture.voicePosts(), failureUploads);
  await page.evaluate(() => {
    window.__voiceDeny = false;
  });
  fixture.voiceMode("unknown");
  await dialog()
    .getByRole("button", { name: "Record a voice message", exact: true })
    .click();
  await expect(
    dialog().getByRole("meter", {
      name: "Microphone input level",
      exact: true,
    }),
  ).toBeVisible();
  await page.waitForTimeout(1200);
  await dialog()
    .getByRole("button", { name: "Send voice message", exact: true })
    .click();
  await expect(dialog()).toContainText("Transcription was interrupted");
  await expect(composer()).toHaveValue("Keep this draft");
  await expect(composer()).toBeFocused();
  assert.equal(fixture.posts(), failurePosts);
  assert.equal(fixture.voicePosts(), failureUploads + 1);
  await page.screenshot({ path: path.join(output, "composer-error-320.png") });
  fixture.voiceMode("ready");
  await composer().fill("");
  pass(
    "Manual permission and unknown transcription errors retain the draft, restore keyboard focus and never submit or retry",
  );
  const capPosts = fixture.posts(),
    capUploads = fixture.voicePosts();
  await dialog()
    .getByRole("button", { name: "Record a voice message", exact: true })
    .click();
  await expect(
    dialog().getByRole("meter", {
      name: "Microphone input level",
      exact: true,
    }),
  ).toBeVisible();
  await expect(composer()).toHaveValue("Show my working hours", {
    timeout: 40000,
  });
  await expect(dialog()).toContainText("30-second limit reached");
  assert.equal(fixture.posts(), capPosts);
  assert.equal(fixture.voicePosts(), capUploads + 1);
  await expect(composer()).toBeFocused();
  await page.screenshot({
    path: path.join(output, "composer-capped-review-320.png"),
  });
  await dialog().getByRole("button", { name: "Close dialog" }).click();
  pass(
    "Recording Send submits once; Cancel restores keyboard focus without upload; actual manual30s cap stages warned review with zero chat posts",
  );

  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 852 });
    await page.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await entry().click();
    await revealConversation();
    await expect(startButton()).toBeEnabled();
    assert.equal(await page.evaluate(() => window.__voiceRequests), 0);
    await expect(
      dialog().getByRole("button", { name: "Record message", exact: true }),
    ).toHaveCount(0);
    const sends = fixture.posts(),
      uploads = fixture.voicePosts();
    await start();
    await expect(composer()).not.toBeVisible();
    await expect(
      dialog().getByRole("log", { name: "Assistant conversation" }),
    ).toBeVisible();
    const endBounds = await dialog()
      .getByRole("button", { name: "End conversation", exact: true })
      .boundingBox();
    assert.ok(
      endBounds &&
        endBounds.width >= 44 &&
        endBounds.height >= 44 &&
        endBounds.x + endBounds.width <= width + 1 &&
        endBounds.y + endBounds.height <= 852,
    );
    await expect(dialog()).toContainText("Sound reaching microphone");
    assert.equal(fixture.voicePosts(), uploads);
    await page.screenshot({
      path: path.join(output, `conversation-listening-${width}.png`),
    });
    await quiet();
    await expect.poll(() => fixture.posts()).toBe(sends + 1);
    await expect(dialog()).toContainText(
      "Speaking reply with a local device voice",
    );
    assert.equal(fixture.voicePosts(), uploads + 1);
    assert.equal(fixture.inputs().at(-1).channel, "voice");
    assert.equal(await allStopped(), true);
    assert.match(
      await page.evaluate(() => window.__spokenTexts.at(-1)),
      /five p\.m\. to seven p\.m\./,
    );
    await expect(dialog()).toContainText("17:00–19:00");
    await dialog()
      .getByRole("button", { name: "Interrupt reply", exact: true })
      .click();
    await expect(dialog().getByRole("meter")).toBeVisible();
    fixture.voiceText("only next week");
    await quiet();
    await expect.poll(() => fixture.posts()).toBe(sends + 2);
    assert.match(
      JSON.stringify(fixture.inputs().at(-1).messages),
      /Show my working hours.*only next week/,
    );
    await expect(dialog()).toContainText("I heard: “only next week”");
    await page.screenshot({
      path: path.join(output, `conversation-reply-${width}.png`),
    });
    await end();
    await localDone();
    assert.equal(await allStopped(), true);
    await composer().fill("Show my session types");
    await composer().press("Enter");
    await expect(dialog()).toContainText("Reply ready");
    assert.equal(fixture.inputs().at(-1).channel, "chat");
    fixture.voiceText("Show my working hours");
    await page.keyboard.press("Escape");
    pass(
      `${width}px keyboard Start supports two automatic voice turns, verified spoken times, same-tab follow-up, End and typed fallback without legacy recorder`,
    );
  }
  await entry().click();
  await page.evaluate(() => {
    window.__holdVoicePrompt = true;
  });
  const beforeGreeting = await page.evaluate(() => window.__voiceRequests);
  const greetingPosts = fixture.posts(),
    greetingUploads = fixture.voicePosts();
  await revealConversation();
  await startButton().click();
  await expect(dialog()).toContainText(VOICE_GREETING);
  await expect(
    dialog().getByRole("button", { name: "Skip greeting", exact: true }),
  ).toBeVisible();
  assert.equal(
    await page.evaluate(() => window.__voiceRequests),
    beforeGreeting,
  );
  assert.equal(fixture.posts(), greetingPosts);
  assert.equal(fixture.voicePosts(), greetingUploads);
  await page.screenshot({ path: path.join(output, "voice-greeting-320.png") });
  await dialog()
    .getByRole("button", { name: "Skip greeting", exact: true })
    .click();
  await expect(dialog().getByRole("meter")).toBeVisible({ timeout: 15000 });
  await end();
  await localDone();
  assert.equal(await allStopped(), true);
  await page.evaluate(() => {
    window.__holdVoicePrompt = false;
  });
  pass(
    "Fixed greeting is visible/spoken with mic off; Skip begins capture and late End completion cannot restart it",
  );

  fixture.voiceText("");
  const emptyPosts = fixture.posts(),
    emptyUploads = fixture.voicePosts();
  await start();
  await quiet();
  await expect(dialog()).toContainText(VOICE_NO_SPEECH);
  await expect(
    dialog().getByRole("button", { name: "Resume conversation", exact: true }),
  ).toBeVisible();
  assert.equal(fixture.posts(), emptyPosts);
  assert.equal(fixture.voicePosts(), emptyUploads + 1);
  assert.equal(await allStopped(), true);
  assert.equal(
    await page.evaluate(
      (text) => window.__spokenTexts.includes(text),
      VOICE_NO_SPEECH,
    ),
    true,
  );
  await page.screenshot({
    path: path.join(output, "voice-empty-recovery-320.png"),
  });
  await end();
  fixture.voiceText("Show my working hours");
  pass(
    "Empty transcript speaks recovery and stays paused without a chat send or automatic paid retry",
  );

  await start();
  const uploads = fixture.voicePosts();
  await dialog()
    .getByRole("button", { name: "Mute microphone", exact: true })
    .click();
  await page.waitForTimeout(1800);
  assert.equal(fixture.voicePosts(), uploads);
  assert.equal(await allStopped(), true);
  await dialog()
    .getByRole("button", { name: "Unmute microphone", exact: true })
    .click();
  await expect(dialog().getByRole("meter")).toBeVisible();
  await dialog()
    .getByRole("button", { name: "Use typing", exact: true })
    .click();
  await expect(composer()).toBeFocused();
  await composer().fill("Unsent typed correction");
  assert.equal(await allStopped(), true);
  assert.equal(fixture.voicePosts(), uploads);
  await end();
  await composer().fill("");
  pass(
    "Mute and Use typing release capture, retain drafts and need explicit Resume; no upload or automatic retry",
  );

  await start();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(await allStopped(), true);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(dialog()).toContainText("Choose Resume when you return");
  await page.waitForTimeout(1800);
  assert.equal(fixture.voicePosts(), uploads);
  await end();
  pass(
    "Hidden tabs discard capture and returning never resumes or submits by itself",
  );

  await page.evaluate(() => {
    window.__voiceDeny = true;
  });
  await revealConversation();
  await startButton().click();
  await expect(dialog()).toContainText("Microphone access was denied");
  await end();
  await page.evaluate(() => {
    window.__voiceDeny = false;
  });
  pass("Microphone denial has actionable typing fallback with no upload");

  await page.evaluate(() => {
    window.__voiceStartQuiet = true;
  });
  await start();
  await expect(dialog()).toContainText("Sorry, I didn’t catch that", {
    timeout: 12000,
  });
  assert.equal(fixture.voicePosts(), uploads);
  await end();
  await page.evaluate(() => {
    window.__voiceStartQuiet = false;
  });
  pass(
    "Eight seconds of muted input speaks recovery, pauses and uses no transcription charge",
  );

  await page.evaluate(() => {
    window.__voiceDecodeFail = true;
  });
  await start();
  await quiet();
  await expect(dialog()).toContainText("could not read the recorded audio");
  assert.equal(fixture.voicePosts(), uploads);
  await end();
  await page.evaluate(() => {
    window.__voiceDecodeFail = false;
  });
  pass(
    "Browser codec failure releases tracks and never uploads or sends a command",
  );

  fixture.voiceMode("unknown");
  await start();
  await quiet();
  await expect(dialog()).toContainText("Transcription was interrupted");
  const unknownUploads = fixture.voicePosts();
  await page.waitForTimeout(1500);
  assert.equal(fixture.voicePosts(), unknownUploads);
  await end();
  fixture.voiceMode("ready");
  pass("Unknown transcription pauses with no automatic paid retry");

  fixture.voiceMode("delayed");
  await start();
  await quiet();
  await expect.poll(() => fixture.voicePosts()).toBe(unknownUploads + 1);
  await dialog()
    .getByRole("button", { name: "Use typing", exact: true })
    .click();
  await composer().fill("Keep this draft");
  await page.waitForTimeout(1300);
  await expect(composer()).toHaveValue("Keep this draft");
  await end();
  await composer().fill("");
  fixture.voiceMode("ready");
  pass(
    "Typing during an upload fences its late transcript and preserves the typed draft",
  );

  // Force manual completion without lying about the model's probabilities.
  // Missing AudioWorklet support must not strand a noisy recording.
  await page.evaluate(() => {
    window.__savedWorkletNode = window.AudioWorkletNode;
    window.AudioWorkletNode = undefined;
  });
  const manualPosts = fixture.posts(),
    manualUploads = fixture.voicePosts();
  await start();
  await expect(dialog()).toContainText(
    "Automatic speech detection is unavailable",
  );
  await dialog()
    .getByRole("button", { name: "Mute microphone", exact: true })
    .focus();
  await expect(
    dialog().getByRole("button", { name: "Send now", exact: true }),
  ).toBeVisible();
  await expect(dialog()).not.toContainText("Using typing");
  await expect(composer()).not.toBeVisible();
  await expect(
    dialog().getByRole("button", { name: "Send now", exact: true }),
  ).toBeVisible();
  assert.equal(fixture.posts(), manualPosts);
  await page.waitForTimeout(700);
  await dialog().getByRole("button", { name: "Send now", exact: true }).click();
  await expect.poll(() => fixture.posts()).toBe(manualPosts + 1);
  assert.equal(fixture.voicePosts(), manualUploads + 1);
  await end();
  pass(
    "No detector: Send now completes noisy input once; programmatic composer focus does not choose typing",
  );

  await start();
  const cappedPosts = fixture.posts(),
    cappedUploads = fixture.voicePosts();
  // Use real recorder time: its decoded WAV must also survive the actual cap.
  await expect(composer()).toHaveValue("Show my working hours", {
    timeout: 40000,
  });
  await expect(dialog()).toContainText("Speech may have been cut off");
  await expect(dialog()).not.toContainText("Conversation is on");
  assert.equal(fixture.posts(), cappedPosts);
  assert.equal(fixture.voicePosts(), cappedUploads + 1);
  assert.ok(fixture.audio().at(-1).duration >= 29);
  assert.ok(fixture.audio().at(-1).duration <= 30);
  await composer().evaluate((el) => el.focus());
  await expect(dialog()).toContainText("Speech may have been cut off");
  await expect(dialog()).not.toContainText("Using typing");
  await page.screenshot({
    path: path.join(output, "conversation-capped-review-320.png"),
  });
  await page.setViewportSize({ width: 320, height: 420 });
  await page.screenshot({
    path: path.join(output, "conversation-capped-review-short-320.png"),
  });
  await expect(
    dialog().getByRole("button", { name: "End conversation", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    dialog().getByRole("button", { name: "Send message", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    dialog().getByText(
      "30-second limit reached. Speech may have been cut off. Review or edit, then Send.",
      { exact: true },
    ),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 852 });
  await dialog()
    .getByRole("button", { name: "Use typing", exact: true })
    .click();
  assert.equal(
    fixture.posts(),
    cappedPosts,
    "Use typing must not submit the recovered draft",
  );
  await composer().fill("Show my session types");
  await composer().press("Enter");
  await expect.poll(() => fixture.posts()).toBe(cappedPosts + 1);
  assert.equal(fixture.inputs().at(-1).channel, "voice");
  assert.equal(
    fixture.inputs().at(-1).messages.at(-1).text,
    "Show my session types",
  );
  assert.equal(fixture.voicePosts(), cappedUploads + 1);
  await end();
  await page.evaluate(() => {
    window.AudioWorkletNode = window.__savedWorkletNode;
  });
  pass(
    "Actual30s cap recovers an editable unsent transcript; focus/Use typing preserve it and explicit Send submits exactly once",
  );

  fixture.mode("review");
  await start();
  await quiet();
  await expect(
    dialog().getByRole("button", { name: "Apply this change", exact: true }),
  ).toBeVisible();
  await expect(dialog()).toContainText(
    "Speaking reply with a local device voice",
  );
  await localDone();
  await expect(dialog().getByRole("meter")).toBeVisible();
  fixture.voiceText("Apply that");
  const modelBeforeApply = fixture.posts();
  await quiet();
  await expect(dialog().getByText("Saved", { exact: true })).toBeVisible();
  await expect(
    dialog().getByRole("button", { name: "Stop reply", exact: true }),
  ).toHaveCount(0);
  assert.equal(
    fixture.posts(),
    modelBeforeApply,
    "Voice Apply uses canonical command API without another model request",
  );
  await end();
  fixture.voiceText("Show my working hours");
  fixture.mode("ready");
  await page.keyboard.press("Escape");
  pass(
    "Spoken Apply that submits only the already displayed canonical review with no extra inference",
  );
  for (const width of [1440, 375, 320]) {
    fixture.mode("spoken-hours");
    fixture.speech(width === 1440 ? "slow" : "delayed");
    await page.setViewportSize({ width, height: 852 });
    const reads = fixture.speechReads();
    await page.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await expect(entry()).toHaveCount(1);
    await entry().click();
    await expect(dialog()).toBeVisible();
    await expect.poll(() => fixture.speechReads()).toBeGreaterThan(reads);
    await composer().fill("Show my working hours");
    await page.keyboard.press("Enter");
    await expect(dialog()).toContainText("Reply ready");
    const aloud = () =>
        dialog()
          .getByRole("button", { name: "Read aloud", exact: true })
          .last(),
      before = fixture.speechPosts(),
      localBefore = await page.evaluate(() => window.__spokenTexts.length);
    await aloud().focus();
    await page.keyboard.press("Enter");
    await expect(dialog()).toContainText("Preparing an OpenAI-generated voice");
    await expect(dialog()).toContainText(
      "Speaking with an AI-generated OpenAI voice",
      { timeout: 55000 },
    );
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__speechElements.some((a) => !a.paused && a.currentTime > 0),
        ),
      )
      .toBe(true);
    assert.equal(fixture.speechPosts(), before + 1);
    assert.equal(
      await page.evaluate(() => window.__spokenTexts.length),
      localBefore,
    );
    assert.match(fixture.speechTexts().at(-1), /five p\.m\. to seven p\.m\./);
    fixture.speech("delayed");
    await page.screenshot({
      path: path.join(output, `cloud-speech-${width}.png`),
    });
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    await expect(
      dialog().getByRole("button", { name: "Stop playback", exact: true }),
    ).toHaveCount(0);
    // Cancellation during generation must not start audio or local fallback later.
    await aloud().click();
    await expect(dialog()).toContainText("Preparing an OpenAI-generated voice");
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    await page.waitForTimeout(1100);
    await expect(
      dialog().getByRole("button", { name: "Stop playback", exact: true }),
    ).toHaveCount(0);
    assert.equal(
      await page.evaluate(() => window.__spokenTexts.length),
      localBefore,
    );
    await page.evaluate(() => {
      window.__speechPlaybackBlocked = true;
    });
    const blockedPosts = fixture.speechPosts();
    await aloud().click();
    await expect(dialog()).toContainText("Audio is ready. Click Play audio");
    await expect(dialog()).not.toContainText(
      "Speaking with an AI-generated OpenAI voice",
    );
    assert.equal(fixture.speechPosts(), blockedPosts + 1);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(dialog()).toContainText("Audio is ready. Click Play audio");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: false,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(fixture.speechPosts(), blockedPosts + 1);
    const play = dialog().getByRole("button", {
      name: "Play audio",
      exact: true,
    });
    await play.focus();
    await page.keyboard.press("Enter");
    await expect(dialog()).toContainText("Audio is ready. Click Play audio");
    assert.equal(fixture.speechPosts(), blockedPosts + 1);
    await page.evaluate(() => {
      window.__speechPlaybackBlocked = false;
    });
    await play.focus();
    await page.keyboard.press("Enter");
    await expect(dialog()).toContainText(
      "Speaking with an AI-generated OpenAI voice",
    );
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__speechElements.some((a) => !a.paused && a.currentTime > 0),
        ),
      )
      .toBe(true);
    assert.equal(
      fixture.speechPosts(),
      blockedPosts + 1,
      "Prepared playback must not regenerate/recharge",
    );
    await page.screenshot({
      path: path.join(output, `cloud-playback-recovered-${width}.png`),
    });
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    assert.equal(
      await page.evaluate(() =>
        window.__speechElements.every(
          (a) => a.paused && !a.getAttribute("src"),
        ),
      ),
      true,
    );
    pass(
      `${width}px blocked playback stays ready; keyboard gesture retries same audio without another POST and actual media advances`,
    );
    fixture.speech("failure");
    const fallbackBefore = fixture.speechPosts();
    await aloud().click();
    await expect(dialog()).toContainText(
      "OpenAI speech could not play. Speaking with this device's voice instead.",
    );
    assert.equal(fixture.speechPosts(), fallbackBefore + 1);
    assert.equal(
      await page.evaluate(() => window.__spokenTexts.length),
      localBefore + 1,
    );
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    fixture.speech("transcript-failure");
    const visibleFailureBefore = fixture.speechPosts();
    await aloud().click();
    await expect(dialog()).toContainText(
      "OpenAI's narration did not match the reply",
    );
    await expect(dialog()).toContainText(
      "Speaking with this device's voice instead",
    );
    assert.equal(fixture.speechPosts(), visibleFailureBefore + 1);
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    await page.evaluate(() => {
      window.__localSpeechUnavailable = true;
    });
    fixture.speech("transcript-failure");
    const rejectedBefore = fixture.speechPosts();
    await aloud().click();
    await expect(dialog()).toContainText(
      "OpenAI's narration did not match the reply",
    );
    await expect(
      dialog().getByRole("button", { name: "Stop playback", exact: true }),
    ).toHaveCount(0);
    assert.equal(fixture.speechPosts(), rejectedBefore + 1);
    await page.evaluate(() => {
      window.__localSpeechUnavailable = false;
    });
    fixture.speech("delayed");
    const hiddenBefore = fixture.speechPosts(),
      backgroundLocalBefore = await page.evaluate(
        () => window.__spokenTexts.length,
      );
    await aloud().click();
    await expect(dialog()).toContainText("Preparing an OpenAI-generated voice");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(dialog()).toContainText(
      "Speaking with an AI-generated OpenAI voice",
    );
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__speechElements.some((a) => !a.paused && a.currentTime > 0),
        ),
      )
      .toBe(true);
    assert.equal(fixture.speechPosts(), hiddenBefore + 1);
    assert.equal(
      await page.evaluate(() => window.__spokenTexts.length),
      backgroundLocalBefore,
    );
    // Repeated hidden events and focus recovery must not cancel or resynthesize.
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: false,
      });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await expect(dialog()).toContainText(
      "Speaking with an AI-generated OpenAI voice",
    );
    assert.equal(fixture.speechPosts(), hiddenBefore + 1);
    await page.screenshot({
      path: path.join(output, `background-speech-${width}.png`),
    });
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    await expect(
      dialog().getByRole("button", { name: "Stop playback", exact: true }),
    ).toHaveCount(0);
    assert.equal(
      await page.evaluate(() =>
        window.__speechElements.every(
          (a) => a.paused && !a.getAttribute("src"),
        ),
      ),
      true,
    );
    pass(
      `${width}px narration rejection stays visible; explicit speech survives background preparation, playback and focus without regeneration; Stop releases it`,
    );
    fixture.speech("budget");
    const budgetBefore = fixture.speechPosts();
    await aloud().click();
    await expect(dialog()).toContainText(
      "remaining shared monthly AI allowance cannot cover OpenAI speech",
    );
    await expect(dialog()).toContainText(
      "Speaking with this device's voice instead",
    );
    assert.equal(fixture.speechPosts(), budgetBefore + 1);
    await localDone();
    await page.screenshot({
      path: path.join(output, `voice-budget-fallback-${width}.png`),
    });
    pass(
      `${width}px budget-blocked cloud speech names the shared allowance and falls back once without a retry`,
    );
    await page.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    pass(
      `${width}px generated speech preparation/disclosure/keyboard/Stop, cancelled late output and one-attempt local fallback`,
    );
  }
  fixture.speech("unavailable");
  fixture.mode("ready");
}
