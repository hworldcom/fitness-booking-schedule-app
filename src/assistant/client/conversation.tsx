import { exploreGroupActivitiesHref } from "@/explore/contracts";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import {
  ArrowUp,
  Bot,
  Square,
  Mic,
  Volume2,
  AudioLines,
  X,
} from "lucide-react";
import { workspaceViewLabel, type WorkspaceView } from "@/auth/workspace-view";
import { Modal } from "@/components/ui";
import { useAssistantVoice } from "./use-assistant-voice";
import { VoiceProgress } from "./voice-progress";
import { VoiceMessageProgress } from "./voice-message-progress";
import { spokenAssistantReply } from "../spoken-reply";
import {
  COACH_ASSISTANT_CAPABILITIES,
  COACH_ASSISTANT_EXAMPLES,
  COACH_ASSISTANT_LIMITS,
} from "../capabilities";
import { ATHLETE_VOICE_GREETING } from "../voice-prompts";
import type { AssistantChat } from "./chat-controller";
import { assistantName, assistantContext } from "./assistant-presentation";
import { ResultCard } from "./result-card";

export function Conversation({
  chat,
  onClose,
  workspace,
}: {
  chat: AssistantChat;
  onClose: () => void;
  workspace: WorkspaceView;
}) {
  const state = useSyncExternalStore(
    chat.subscribe,
    chat.snapshot,
    chat.snapshot,
  );
  const path = usePathname(),
    composer = useRef<HTMLTextAreaElement>(null),
    voiceControls = useRef<HTMLDivElement>(null),
    dialogBody = useRef<HTMLDivElement>(null),
    conversationHistory = useRef<HTMLDivElement>(null),
    end = useRef<HTMLDivElement>(null);
  const athlete = workspace === "athlete";
  const audio = useAssistantVoice(
    chat,
    state,
    path,
    assistantContext(path),
    athlete ? ATHLETE_VOICE_GREETING : undefined,
  );
  const sessionOn = audio.session.phase !== "off";
  const showComposer = !sessionOn || audio.session.phase === "paused";
  const messageActive = !["idle", "error"].includes(audio.messageSession.phase);
  const wasRecording = useRef(false);
  const sendDraft = () => {
    if (messageActive) {
      audio.message.send();
      return;
    }
    if (!state.draft.trim()) return;
    if (sessionOn && state.draftChannel === "voice") {
      audio.conversation.sendReviewed();
      return;
    }
    audio.conversation.pause("Using typing. Resume to speak again.");
    audio.stopSpeech();
    void chat.send(assistantContext(path));
  };
  useEffect(() => {
    if (wasRecording.current && !messageActive)
      composer.current?.focus({ preventScroll: true });
    wasRecording.current = messageActive;
  }, [messageActive]);
  useEffect(() => {
    if (sessionOn && !showComposer)
      voiceControls.current
        ?.querySelector("button")
        ?.focus({ preventScroll: true });
    else composer.current?.focus({ preventScroll: true });
  }, [sessionOn, showComposer]);
  useEffect(() => {
    composer.current?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    const fit = () => {
      if (viewport?.scale === 1) {
        const dialog = dialogBody.current?.closest("dialog");
        dialog?.style.setProperty("--assistant-height", `${viewport.height}px`);
        dialog?.style.setProperty("--assistant-top", `${viewport.offsetTop}px`);
      }
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
    };
  }, []);
  useEffect(() => {
    if (state.items.length === 0)
      conversationHistory.current?.scrollTo({ top: 0 });
    else end.current?.scrollIntoView({ block: "nearest" });
  }, [state.items, state.busy]);
  return (
    <Modal
      title={assistantName}
      eyebrow={workspaceViewLabel(workspace)}
      className="assistant-dialog"
      onClose={() => {
        audio.reset();
        onClose();
      }}
    >
      <div className="assistant-conversation" ref={dialogBody}>
        <div className="assistant-toolbar">
          <span>Chat stays in this tab</span>
          <button
            type="button"
            onClick={() => {
              audio.reset();
              chat.newChat();
            }}
            disabled={
              state.busy ||
              (state.items.length === 0 &&
                !sessionOn &&
                state.draftChannel !== "voice")
            }
          >
            New chat
          </button>
        </div>
        <div
          className="assistant-history"
          ref={conversationHistory}
          role="log"
          aria-label={`${assistantName} conversation`}
          aria-live="off"
        >
          {state.items.length === 0 && athlete && (
            <div className="assistant-welcome">
              <Bot size={30} aria-hidden="true" />
              <h3>How can I help?</h3>
              <p>
                Ask how to find private training, join an event, or manage your
                bookings in MovX.
              </p>
              <div className="assistant-suggestions">
                <Link href="/explore" onClick={onClose}>
                  Explore training
                </Link>
                <Link href={exploreGroupActivitiesHref} onClick={onClose}>
                  Find events
                </Link>
                <Link href="/sessions" onClick={onClose}>
                  My bookings
                </Link>
              </div>
            </div>
          )}
          {state.items.length === 0 && !athlete && (
            <div className="assistant-welcome">
              <Bot size={30} aria-hidden="true" />
              <h3>What would you like to set up?</h3>
              <p>
                Ask me to show information or make changes to your coach setup.
              </p>
              <ul
                className="assistant-capabilities"
                aria-label="Available coach setup actions"
              >
                {COACH_ASSISTANT_CAPABILITIES.map(({ name, description }) => (
                  <li key={name}>
                    <strong>{name}</strong>
                    <span>{description}</span>
                  </li>
                ))}
              </ul>
              <p>{COACH_ASSISTANT_LIMITS}</p>
              <div className="assistant-suggestions">
                {COACH_ASSISTANT_EXAMPLES.map(({ label, prompt }) => (
                  <button
                    type="button"
                    key={label}
                    onClick={() => {
                      audio.conversation.typing();
                      chat.draft(prompt);
                      composer.current?.focus();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {state.items.map((item) => (
            <article
              key={item.id}
              className={`assistant-message assistant-message-${item.role}`}
              aria-label={
                item.role === "user" ? "You" : `${assistantName} reply`
              }
            >
              <span className="assistant-speaker">
                {item.role === "user" ? "You" : assistantName}
              </span>
              {item.text && <p>{item.text}</p>}
              {item.results.map((result, index) => (
                <ResultCard
                  key={index}
                  result={result}
                  chat={chat}
                  busy={state.busy}
                  recovery={state.pending?.operationId === result.operationId}
                />
              ))}
              {item.role === "assistant" &&
                !state.busy &&
                audio.speechAvailable &&
                spokenAssistantReply(item) && (
                  <button
                    className="assistant-speech-button"
                    type="button"
                    onClick={() =>
                      audio.speaking === item.id
                        ? audio.speechMode === "ready"
                          ? audio.resumeSpeech()
                          : audio.stopSpeech()
                        : audio.say(item.id, spokenAssistantReply(item))
                    }
                  >
                    <Volume2 size={16} aria-hidden="true" />
                    {audio.speaking === item.id
                      ? audio.speechMode === "ready"
                        ? "Play audio"
                        : "Stop playback"
                      : "Read aloud"}
                  </button>
                )}
            </article>
          ))}
          <div ref={end} />
        </div>
        {state.pending &&
          !state.items.some((item) =>
            item.results.some(
              (r) => r.operationId === state.pending?.operationId,
            ),
          ) && (
            <div className="assistant-recovery">
              <ResultCard
                result={state.pending}
                chat={chat}
                busy={state.busy}
                recovery
              />
            </div>
          )}
        <div className="assistant-status" role="status" aria-live="polite">
          {state.busy
            ? state.activity === "apply"
              ? "Saving the requested change…"
              : state.activity === "verify"
                ? "Checking the change outcome…"
                : state.activity === "discard"
                  ? "Discarding the proposal…"
                  : `${assistantName} is working…`
            : state.notice}
        </div>
        {state.readiness !== "ready" && (
          <div className="assistant-limit" role="status">
            <p>
              {state.readiness === "exhausted"
                ? "The app’s shared monthly AI allowance has been reached."
                : `${assistantName} is temporarily unavailable. You can continue using MovX.`}
            </p>
            {state.readiness === "exhausted" && state.resetsAt && (
              <p>
                Resets{" "}
                {new Intl.DateTimeFormat("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Europe/Berlin",
                }).format(new Date(state.resetsAt))}{" "}
                (Berlin).
              </p>
            )}
            <button type="button" onClick={() => void chat.readiness()}>
              Check availability
            </button>
          </div>
        )}
        {sessionOn && (
          <VoiceProgress
            recording={audio.recording}
            session={audio.session}
            actions={audio.conversation}
            busy={state.busy}
            draft={!!state.draft.trim()}
            playing={!!audio.speaking}
            playReady={audio.speechMode === "ready"}
            onPlay={audio.resumeSpeech}
            controlsRef={voiceControls}
            onStopReply={() => chat.stop()}
            onTyping={() => {
              audio.conversation.pause("Using typing. Resume to speak again.");
              audio.stopSpeech();
              composer.current?.focus();
            }}
            onCorrection={() => {
              audio.conversation.pause(
                "Type a correction. Submitted changes are not undone.",
              );
              audio.stopSpeech();
              if (!chat.snapshot().draft) chat.draft("Actually, ");
              composer.current?.focus();
            }}
          />
        )}
        <section
          className="assistant-audio-feedback"
          hidden={!audio.speaking && !audio.notice}
          aria-label="Speech playback"
        >
          {!sessionOn && audio.speaking && (
            <button type="button" onClick={audio.stopSpeech}>
              Stop playback
            </button>
          )}
          <p role="status" aria-live="polite">
            {audio.speaking
              ? audio.speechMode === "preparing"
                ? "Preparing an OpenAI-generated voice. This uses the shared AI budget."
                : audio.speechMode === "ready"
                  ? "Audio is ready. Click Play audio to start it. This reuses the prepared audio."
                  : audio.speechMode === "starting"
                    ? "Starting audio playback…"
                    : audio.speechMode === "fallback-preparing"
                      ? `${audio.notice || "OpenAI speech could not play."} Starting the device voice instead…`
                      : audio.speechMode === "fallback"
                        ? `${audio.notice || "OpenAI speech could not play."} Speaking with this device's voice instead.`
                        : audio.speechMode === "device-preparing"
                          ? "Starting the device voice…"
                          : audio.speechMode === "cloud"
                            ? "Speaking with an AI-generated OpenAI voice."
                            : "Speaking reply with a local device voice. Cloud speech may be unavailable."
              : sessionOn
                ? ""
                : audio.checkingReady
                  ? "Checking voice availability…"
                  : audio.notice || audio.session.notice || ""}
          </p>
        </section>
        <p id="coach-assistant-voice-disclosure" className="assistant-sr-only">
          Start with a greeting, then speak and send automatically after a
          pause. OpenAI transcribes your audio; greetings, prompts and spoken
          replies use the shared AI budget when available, with a device voice
          as fallback. Each turn is limited to 30 seconds. The microphone stays
          off while replies play.
        </p>
        <form
          className="assistant-composer"
          hidden={!showComposer}
          onSubmit={(event) => {
            event.preventDefault();
            sendDraft();
          }}
        >
          <label
            className="assistant-sr-only"
            htmlFor="coach-assistant-message"
          >
            Message {assistantName}
          </label>
          <div className="assistant-composer-row">
            <div className="assistant-composer-box">
              {messageActive ? (
                <VoiceMessageProgress recording={audio.recording} />
              ) : (
                <textarea
                  ref={composer}
                  id="coach-assistant-message"
                  rows={sessionOn ? 1 : 2}
                  maxLength={4000}
                  value={state.draft}
                  placeholder={`Ask ${assistantName}…`}
                  onPointerDown={() => audio.conversation.typing()}
                  onChange={(event) => {
                    audio.conversation.typing();
                    chat.draft(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      if (!state.busy && state.readiness === "ready")
                        sendDraft();
                    }
                  }}
                />
              )}
              <div className="assistant-composer-actions">
                {messageActive ? (
                  <>
                    <button
                      type="button"
                      className="assistant-composer-secondary"
                      aria-label="Cancel voice message"
                      title="Cancel"
                      onClick={() => audio.message.cancel()}
                    >
                      <X size={19} aria-hidden="true" />
                    </button>
                    <span className="assistant-composer-spacer" />
                    <button
                      type="button"
                      className="assistant-composer-secondary"
                      aria-label="Stop recording and edit"
                      title="Stop and edit"
                      disabled={audio.messageSession.phase !== "listening"}
                      onClick={() => audio.message.stop()}
                    >
                      <Square size={17} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Send voice message"
                      title="Send"
                      disabled={
                        audio.messageSession.phase !== "listening" ||
                        state.readiness !== "ready"
                      }
                      onClick={() => audio.message.send()}
                    >
                      <ArrowUp size={21} aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <>
                    <span className="assistant-composer-spacer" />
                    <button
                      type="button"
                      className="assistant-composer-secondary"
                      aria-label="Record a voice message"
                      title="Record a voice message"
                      aria-describedby="coach-assistant-recording-disclosure"
                      disabled={
                        !audio.ready ||
                        audio.checkingReady ||
                        state.readiness !== "ready" ||
                        state.busy ||
                        !!state.pending
                      }
                      onClick={() => {
                        audio.record();
                      }}
                    >
                      <Mic size={20} aria-hidden="true" />
                    </button>
                    {state.busy ? (
                      <button
                        type="button"
                        onClick={() => chat.stop()}
                        aria-label="Stop reply"
                      >
                        <Square size={19} aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={
                          !state.draft.trim() || state.readiness !== "ready"
                        }
                        aria-label="Send message"
                      >
                        <ArrowUp size={21} aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
            {!sessionOn && !messageActive && (
              <button
                type="button"
                className="assistant-conversation-entry"
                aria-label="Start conversation"
                title={
                  state.draft.trim()
                    ? "Send or clear your draft before starting a conversation"
                    : "Start conversation"
                }
                aria-describedby="coach-assistant-voice-disclosure"
                disabled={
                  !audio.ready ||
                  audio.checkingReady ||
                  state.readiness !== "ready" ||
                  state.busy ||
                  !!state.draft.trim()
                }
                onClick={() => void audio.begin()}
              >
                <AudioLines size={25} aria-hidden="true" />
              </button>
            )}
          </div>
          {sessionOn &&
            audio.session.phase === "paused" &&
            audio.session.notice && (
              <p
                className="assistant-composer-notice assistant-conversation-notice"
                role="status"
              >
                {/30-second/.test(audio.session.notice)
                  ? "30-second limit reached. Speech may have been cut off. Review or edit, then Send."
                  : audio.session.notice}
              </p>
            )}
          {audio.messageSession.notice && (
            <p
              className={
                audio.messageSession.phase === "error"
                  ? "assistant-voice-failure"
                  : "assistant-composer-notice"
              }
              role="status"
            >
              {audio.messageSession.notice}
            </p>
          )}
          <small id="coach-assistant-recording-disclosure">
            {sessionOn
              ? "Review your message, then Send. Conversation is paused."
              : "Mic: Stop to edit · Send to submit. Conversation sends after a pause. Voice uses OpenAI and the shared AI allowance."}
          </small>
          {!sessionOn && !!state.draft.trim() && (
            <small>Send or clear your draft to start a conversation.</small>
          )}
          {!audio.ready && !audio.checkingReady && (
            <button
              type="button"
              className="assistant-voice-refresh"
              onClick={() => void audio.refresh()}
            >
              Check voice availability
            </button>
          )}
          <span className="assistant-sr-only">
            Recording is limited to 30 seconds. Look for a Saved card to confirm
            a change. Reloading clears this chat.
          </span>
        </form>
      </div>
    </Modal>
  );
}
