// MOV-305: synthetic microphone + actual browser recording/codec, mocked API
// and local speech output. This is not real microphone/provider/Auth/SQL proof.
import assert from "node:assert/strict";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { expect } from "@playwright/test";

export async function createVoiceFixture(output) {
  const sampleRate = 48000,
    samples = sampleRate * 2,
    wav = Buffer.alloc(44 + samples * 2);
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
  for (let i = 0; i < samples; i++)
    wav.writeInt16LE(
      Math.round(Math.sin((i * 2 * Math.PI * 220) / sampleRate) * 3000),
      44 + i * 2,
    );
  const file = path.join(output, "synthetic-tone.wav");
  await writeFile(file, wav);
  return file;
}
export async function instrumentVoicePage(page) {
  await page.addInitScript(() => {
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
        const stream = await original(options);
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
  });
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
  const record = () =>
    dialog().getByRole("button", { name: "Record message", exact: true });
  const start = async () => {
    await expect(record()).toBeEnabled();
    await record().focus();
    await page.keyboard.press("Enter");
    await expect(
      dialog().getByRole("button", { name: "Stop recording", exact: true }),
    ).toBeVisible({ timeout: 15000 });
  };
  const allStopped = async () =>
    await page.evaluate(() =>
      window.__voiceStreams.every((stream) =>
        stream.getTracks().every((track) => track.readyState === "ended"),
      ),
    );
  fixture.mode("ready");
  fixture.available(true);
  fixture.voiceMode("ready");
  for (const width of [1440, 375, 320]) {
    fixture.statusDelay(11000);
    await page.setViewportSize({ width, height: 852 });
    await page.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 60000,
    });
    await expect(entry()).toHaveCount(1);
    await entry().click();
    await expect(
      dialog().getByText("Checking voice availability…", { exact: true }),
    ).toBeVisible();
    await expect(record()).toBeDisabled();
    await expect(dialog()).not.toContainText("Voice is unavailable right now");
    const before = fixture.posts(),
      uploads = fixture.voicePosts();
    await page.screenshot({
      path: path.join(output, `voice-checking-${width}.png`),
    });
    await expect(record()).toBeEnabled({ timeout: 20000 });
    assert.equal(await page.evaluate(() => window.__voiceRequests), 0);
    assert.equal(fixture.posts(), before);
    assert.equal(fixture.voicePosts(), uploads);
    await page.keyboard.press("Escape");
    fixture.statusDelay(0);
    pass(
      `${width}px slow voice status beyond ten seconds, accurate checking and no microphone/upload/send`,
    );
  }
  fixture.available(false);
  await page.goto(base + "/coach", { waitUntil: "networkidle" });
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(
    dialog().getByRole("button", {
      name: "Check voice availability",
      exact: true,
    }),
  ).toBeEnabled();
  fixture.statusDelay(2000);
  const checksBeforeClose = fixture.statusReads();
  await dialog()
    .getByRole("button", { name: "Check voice availability", exact: true })
    .click();
  await expect
    .poll(() => fixture.statusReads())
    .toBeGreaterThan(checksBeforeClose);
  await expect(
    dialog().getByText("Checking voice availability…", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  fixture.available(true);
  fixture.statusDelay(0);
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(record()).toBeEnabled();
  await page.waitForTimeout(2200);
  await expect(record()).toBeEnabled();
  assert.equal(await page.evaluate(() => window.__voiceRequests), 0);
  await page.keyboard.press("Escape");
  pass(
    "closing a pending voice check fences its late unavailable response after reopening",
  );
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 852 });
    await page.goto(base + "/coach", {
      waitUntil: "networkidle",
      timeout: 60000,
    });
    await expect(entry()).toHaveCount(1);
    await entry().click();
    const before = fixture.posts(),
      uploads = fixture.voicePosts();
    assert.equal(
      await page.evaluate(() => window.__voiceRequests),
      0,
      "Opening must not request microphone",
    );
    await start();
    await expect(
      dialog().getByRole("meter", { name: "Microphone input level" }),
    ).toBeVisible();
    await expect
      .poll(async () =>
        Number(await dialog().getByRole("meter").getAttribute("aria-valuenow")),
      )
      .toBeGreaterThan(0);
    await expect(dialog()).toContainText("Sound reaching microphone");
    await page.screenshot({
      path: path.join(output, `voice-listening-${width}.png`),
    });
    assert.equal(
      fixture.voicePosts(),
      uploads,
      "Listening must not upload before Stop",
    );
    await expect(
      dialog().getByRole("button", { name: "Stop recording", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(composer()).toHaveValue("Show my working hours");
    assert.equal(
      fixture.posts(),
      before,
      "Transcript must not submit a domain request",
    );
    assert.equal(fixture.voicePosts(), uploads + 1);
    assert.equal(await allStopped(), true);
    await expect(composer()).toBeFocused();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Show my session types");
    await page.screenshot({
      path: path.join(output, `voice-transcript-review-${width}.png`),
    });
    const send = dialog().getByRole("button", {
      name: "Send message",
      exact: true,
    });
    await expect(send).toBeInViewport();
    await send.focus();
    fixture.mode("spoken-hours");
    await page.keyboard.press("Enter");
    await expect(composer()).toHaveValue("");
    await expect(dialog()).toContainText("Reply ready");
    await expect(dialog()).toContainText("17:00–19:00");
    await dialog()
      .getByRole("button", { name: "Read aloud", exact: true })
      .last()
      .click();
    const spoken = await page.evaluate(() => window.__spokenTexts.at(-1));
    assert.match(
      spoken,
      /On Tuesday, you're available from five p\.m\. to seven p\.m\. at Studio/,
    );
    assert.ok(!spoken.includes("17:00"));
    await dialog()
      .getByRole("button", { name: "Stop playback", exact: true })
      .first()
      .click();
    fixture.mode("ready");
    assert.equal(fixture.inputs().at(-1).channel, "voice");
    assert.equal(
      fixture.inputs().at(-1).messages.at(-1).text,
      "Show my session types",
    );
    const bounds = await dialog().boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    await page.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    pass(
      `${width}px real synthetic capture/codec → editable transcript → explicit keyboard Send channel=voice; no upload during listening or domain request before Send`,
    );
  }
  assert.ok(
    fixture
      .audio()
      .every(
        (x) =>
          x.rate === 16000 &&
          x.channels === 1 &&
          x.bits === 16 &&
          x.duration > 0 &&
          x.duration <= 30,
      ),
  );
  await page.setViewportSize({ width: 1440, height: 852 });
  await page.goto(base + "/coach", {
    waitUntil: "networkidle",
    timeout: 60000,
  });
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await composer().fill("Preserve typed draft");
  await expect(record()).toBeDisabled();
  await composer().fill("");
  let uploads = fixture.voicePosts();
  await start();
  await dialog()
    .getByRole("button", { name: "Cancel recording", exact: true })
    .click();
  assert.equal(await allStopped(), true);
  assert.equal(fixture.voicePosts(), uploads);
  await expect(composer()).toHaveValue("");
  await start();
  await page.keyboard.press("Escape");
  assert.equal(await allStopped(), true);
  assert.equal(fixture.voicePosts(), uploads);
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(composer()).toHaveValue("");
  pass(
    "typed draft protection, Cancel and panel-close release microphone and send no audio",
  );

  await start();
  const hiddenUploads = fixture.voicePosts(),
    hiddenMessages = fixture.posts();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(
    dialog().getByRole("button", { name: "Stop recording", exact: true }),
  ).toHaveCount(0);
  assert.equal(await allStopped(), true);
  assert.equal(fixture.voicePosts(), hiddenUploads);
  assert.equal(fixture.posts(), hiddenMessages);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(composer()).toHaveValue("");
  pass(
    "hidden tabs still discard microphone input without transcription or assistant submission",
  );

  await page.evaluate(() => {
    window.__voiceDeny = true;
  });
  await record().click();
  await expect(dialog()).toContainText("Microphone access was denied");
  await expect(composer()).toBeEnabled();
  await page.evaluate(() => {
    window.__voiceDeny = false;
  });
  await start();
  await page.evaluate(() => {
    const track = window.__voiceStreams.at(-1).getTracks()[0];
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });
  await expect(dialog()).toContainText("microphone disconnected or stopped");
  assert.equal(fixture.voicePosts(), uploads);
  assert.equal(await allStopped(), true);
  pass(
    "permission denial and revoked microphone discard audio with keyboard fallback",
  );

  await start();
  await page.evaluate(() =>
    window.__voiceStreams
      .at(-1)
      .getAudioTracks()
      .forEach((track) => {
        track.enabled = false;
      }),
  );
  await expect(dialog()).toContainText("Microphone is quiet");
  await expect(dialog().getByRole("meter")).toHaveAttribute(
    "aria-valuenow",
    "0",
  );
  assert.equal(fixture.voicePosts(), uploads);
  await page.evaluate(() => window.__voiceContexts.at(-1).suspend());
  await expect(dialog()).toContainText("level unavailable");
  await expect(
    dialog().getByRole("img", { name: "Microphone input level unavailable" }),
  ).toBeVisible();
  await dialog()
    .getByRole("button", { name: "Cancel recording", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__voiceContexts.every((context) => context.state === "closed"),
      ),
    )
    .toBe(true);
  await expect(dialog().getByRole("meter")).toHaveCount(0);
  assert.equal(fixture.voicePosts(), uploads);
  pass(
    "real muted synthetic track is quiet, suspended analyser is unavailable, Cancel closes all meter contexts without upload",
  );

  await page.evaluate(() => {
    window.__voiceDecodeFail = true;
    window.__voiceDecodeWait = 500;
  });
  await start();
  await page.waitForTimeout(650);
  await dialog()
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await expect(dialog()).toContainText(
    "Preparing your recording on this device",
  );
  await expect(dialog()).toContainText(
    "Your browser could not read the recorded audio",
  );
  await expect(dialog()).toContainText("No audio was sent");
  await expect(dialog()).toContainText("Recording did not reach transcription");
  assert.equal(fixture.voicePosts(), uploads);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__voiceContexts.every((context) => context.state === "closed"),
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    window.__voiceDecodeFail = false;
    window.__voiceDecodeWait = 0;
  });
  pass(
    "codec failure identifies local preparation, closes contexts and never uploads; IDE preview has actionable browser fallback",
  );

  fixture.voiceMode("unknown");
  await start();
  await page.waitForTimeout(650);
  await dialog()
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await expect(dialog()).toContainText("not be retried automatically");
  uploads = fixture.voicePosts();
  await page.waitForTimeout(300);
  assert.equal(fixture.voicePosts(), uploads);
  await expect(composer()).toHaveValue("");
  fixture.voiceMode("ready");
  await start();
  await page.waitForTimeout(650);
  await dialog()
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await expect(composer()).toHaveValue("Show my working hours");
  await composer().focus();
  await page.keyboard.press("Enter");
  await expect(dialog()).toContainText("Reply ready");
  const aloud = dialog()
    .getByRole("button", { name: "Read aloud", exact: true })
    .last();
  await expect(aloud).toBeVisible();
  await aloud.click();
  await expect(dialog()).toContainText(
    "Speaking reply with a local device voice",
  );
  assert.ok((await page.evaluate(() => window.__spokenTexts)).length);
  await dialog()
    .getByRole("button", { name: "Stop playback", exact: true })
    .first()
    .click();
  await page.evaluate(() => window.__spokenUtterance.onend?.(new Event("end")));
  await expect(
    dialog().getByRole("button", { name: "Stop playback", exact: true }),
  ).toHaveCount(0);
  pass(
    "unknown transcription never retries; local-only playback and Stop fence late completion",
  );

  fixture.voiceMode("delayed");
  const delayedBefore = fixture.voicePosts();
  await start();
  await page.waitForTimeout(650);
  await dialog()
    .getByRole("button", { name: "Stop recording", exact: true })
    .click();
  await expect.poll(() => fixture.voicePosts()).toBe(delayedBefore + 1);
  await expect(dialog()).toContainText("Transcribing");
  await dialog()
    .getByRole("button", { name: "Stop transcription", exact: true })
    .click();
  await page.waitForTimeout(1000);
  await expect(composer()).toHaveValue("");
  fixture.voiceMode("ready");
  fixture.available(false);
  await page.keyboard.press("Escape");
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(record()).toBeDisabled();
  const micCalls = await page.evaluate(() => window.__voiceRequests);
  await dialog()
    .getByRole("button", { name: "Check voice availability" })
    .click();
  assert.equal(await page.evaluate(() => window.__voiceRequests), micCalls);
  fixture.available(true);
  await dialog()
    .getByRole("button", { name: "Check voice availability" })
    .click();
  await expect(record()).toBeEnabled();
  pass(
    "Stop transcription fences late text; availability retry is read-only and never requests permission",
  );

  await start();
  fixture.approval("suspended");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog()).toHaveCount(0);
  assert.equal(await allStopped(), true);
  fixture.approval("approved");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(entry()).toHaveCount(1);
  await entry().click();
  await expect(composer()).toHaveValue("");
  const stored = await page.evaluate(() =>
    JSON.stringify({
      local: { ...localStorage },
      session: { ...sessionStorage },
    }),
  );
  assert.ok(!stored.includes("Show my working hours"));
  assert.ok(!stored.includes("Show my session types"));
  await page.keyboard.press("Escape");
  pass(
    "eligibility loss releases private audio and re-entry contains no retained transcript/storage",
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
    await page.keyboard.press("Escape");
    await expect(entry()).toBeFocused();
    pass(
      `${width}px generated speech preparation/disclosure/keyboard/Stop, cancelled late output and one-attempt local fallback`,
    );
  }
  fixture.speech("unavailable");
  fixture.mode("ready");
}
