"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ArrowUp, Bot, Square, Mic, Volume2, Ellipsis, X } from "lucide-react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import { workspaceViewForPath } from "@/auth/workspace-view";
import { Modal } from "@/components/ui";
import { useAssistantVoice } from "./use-assistant-voice";
import { VoiceProgress } from "./voice-progress";
import { VoiceMessageProgress } from "./voice-message-progress";
import { assistantResultTitle, spokenAssistantReply } from "../spoken-reply";
import {
  assistantRecord,
  type AssistantRequest,
  type AssistantToolResult,
} from "@/domain/assistant";
import {
  assistantAddressMapPoint,
  createAssistantChat,
  type AssistantChat,
  type ChatState,
} from "./chat-controller";
import { sessionUuid } from "@/domain/session-types";
import {
  browserHintStorage,
  ASSISTANT_HINT_KEY,
  createEligibilityHints,
  eligibilityBinding,
  validEligibilityTimestamp,
} from "./eligibility-hint";

const Context = createContext<{
  chat: AssistantChat;
  expanded: boolean;
  open: (trigger: HTMLButtonElement) => void;
} | null>(null);
export function AssistantProvider({ children }: { children: ReactNode }) {
  const { actor } = useActor(),
    { session } = useAuthSession(),
    pathname = usePathname();
  const view = useWorkspaceView(actor, pathname);
  const checkAccess =
    actor.status === "authorized" && session.status === "signed-in";
  const eligible =
    checkAccess &&
    actor.status === "authorized" &&
    ["approved", "demo"].includes(actor.coachAccessStatus) &&
    view === "coach";
  // Token renewal is not an actor change. Never key private memory by expiry.
  const verifiedIdentity =
    actor.status === "authorized" && session.status === "signed-in"
      ? [
          session.subject,
          session.loginContext ?? "legacy",
          actor.profile.slug,
          actor.demoRun.slug,
          actor.role,
        ].join(":")
      : "inactive";
  const [previousIdentity, setPreviousIdentity] = useState(verifiedIdentity);
  // An expiry refresh temporarily hides ActorProvider's projection. Keep the
  // same subject's memory hidden until its actor/dataset is verified again.
  const identity =
    verifiedIdentity === "inactive" &&
    actor.status === "unavailable" &&
    session.status === "signed-in" &&
    previousIdentity.startsWith(
      `${session.subject}:${session.loginContext ?? "legacy"}:`,
    ) &&
    workspaceViewForPath(pathname) !== "athlete"
      ? previousIdentity
      : verifiedIdentity;
  if (previousIdentity !== identity) setPreviousIdentity(identity);
  return (
    <AssistantSession
      key={identity}
      eligible={eligible}
      checkAccess={checkAccess}
      hintIdentity={
        checkAccess && session.status === "signed-in" && !!session.loginContext
          ? verifiedIdentity
          : null
      }
      invalidateHint={
        ["signed-out", "recovery-required", "disabled"].includes(
          session.status,
        ) ||
        actor.status === "forbidden" ||
        (actor.status === "authorized" &&
          !["approved", "demo"].includes(actor.coachAccessStatus))
      }
    >
      {children}
    </AssistantSession>
  );
}
function AssistantSession({
  eligible,
  checkAccess,
  hintIdentity,
  invalidateHint,
  children,
}: {
  eligible: boolean;
  checkAccess: boolean;
  hintIdentity: string | null;
  invalidateHint: boolean;
  children: ReactNode;
}) {
  const router = useRouter(),
    path = usePathname();
  const opener = useRef<HTMLButtonElement | null>(null);
  const opening = useRef(0);
  const [accessOpen, setAccessOpen] = useState(false);
  const [chat] = useState(() =>
    createAssistantChat(fetch, () => {
      window.dispatchEvent(new Event("movx-assistant-committed"));
      router.refresh();
    }),
  );
  const [hints] = useState(() => createEligibilityHints(browserHintStorage()));
  const subscribe = useCallback(
    (listener: () => void) =>
      chat.subscribe(() => {
        const snapshot = chat.snapshot();
        // A voice denial may immediately start another metadata read. Invalidate
        // synchronously so React batching cannot hide that denial from storage.
        if (invalidatesEligibility(snapshot.access)) hints.clear();
        listener();
      }),
    [chat, hints],
  );
  const state = useSyncExternalStore(subscribe, chat.snapshot, chat.snapshot);
  const alive = useRef(true),
    context = `${hintIdentity}:${eligible}:${checkAccess}`;
  const currentContext = useRef(context);
  useLayoutEffect(() => {
    currentContext.current = context;
    return () => {
      currentContext.current = "";
    };
  }, [context]);
  const binding = useRef<{ context: string; value: string } | null>(null);
  const checkingAccess = useRef<{
    context: string;
    promise: Promise<boolean>;
  } | null>(null);
  const primeAccess = useCallback(async () => {
    if (!eligible || !checkAccess || invalidateHint) return false;
    if (!hintIdentity) return reusableEligibility(chat.snapshot());
    const key = await eligibilityBinding(hintIdentity);
    if (!alive.current || currentContext.current !== context) return false;
    if (!key) return reusableEligibility(chat.snapshot());
    binding.current = { context, value: key };
    const current = chat.snapshot();
    if (reusableEligibility(current)) {
      if (current.scope && current.capabilities)
        hints.write(key, {
          scope: current.scope,
          capabilities: current.capabilities,
          checkedAt: current.eligibilityCheckedAt,
        });
      return true;
    }
    const hint = hints.read(key);
    return !!hint && chat.restoreEligibility(hint);
  }, [
    chat,
    checkAccess,
    eligible,
    hintIdentity,
    invalidateHint,
    context,
    hints,
  ]);
  const ensureAccess = useCallback(
    (force = false) => {
      if (!checkAccess) return Promise.resolve(false);
      if (checkingAccess.current?.context === context)
        return checkingAccess.current.promise;
      const promise = (async () => {
        if (!force && (await primeAccess())) return true;
        if (!alive.current || currentContext.current !== context) return false;
        if (!force && knownAccessGuidance(chat.snapshot().access)) return false;
        return chat.readiness({ recover: false });
      })();
      checkingAccess.current = { context, promise };
      void promise.finally(() => {
        if (checkingAccess.current?.promise === promise)
          checkingAccess.current = null;
      });
      return promise;
    },
    [chat, checkAccess, context, primeAccess],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      chat.clear();
    };
  }, [chat]);
  useEffect(() => {
    // Removal in a sibling tab means a known denial/logout there. Clear this
    // tab's private state too; regular pagehide never removes shared metadata.
    const removed = (event: StorageEvent) => {
      if (
        (event.key === ASSISTANT_HINT_KEY || event.key === null) &&
        event.newValue === null
      )
        chat.denyAccess();
    };
    window.addEventListener("storage", removed);
    return () => window.removeEventListener("storage", removed);
  }, [chat]);
  useEffect(() => {
    if (invalidateHint) {
      hints.clear();
      return;
    }
    if (!eligible || binding.current?.context !== context) return;
    const current = chat.snapshot();
    if (invalidatesEligibility(current.access)) {
      hints.clear();
      return;
    }
    if (
      current.access === "verified" &&
      current.scope &&
      current.capabilities &&
      validEligibilityTimestamp(current.eligibilityCheckedAt)
    )
      hints.write(binding.current.value, {
        scope: current.scope,
        capabilities: current.capabilities,
        checkedAt: current.eligibilityCheckedAt,
      });
  }, [
    hints,
    chat,
    context,
    eligible,
    invalidateHint,
    state.access,
    state.scope,
    state.capabilities,
    state.eligibilityCheckedAt,
    state.readiness,
  ]);
  useEffect(() => {
    const leave = () => {
      opening.current++;
      setAccessOpen(false);
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
  useEffect(() => {
    if (accessOpen && eligible && state.scope) chat.open();
  }, [accessOpen, eligible, state.scope, chat]);
  useEffect(() => {
    if (!checkAccess) {
      if (invalidateHint) hints.clear();
      chat.suspend();
      return;
    }
    // Clear private conversation on workspace departure without remounting
    // the page/router. Unverified same-subject renewal above only suspends.
    if (!eligible) chat.clear();
    const focus = () => {
      if (chat.snapshot().open || accessOpen)
        void ensureAccess(knownAccessGuidance(chat.snapshot().access));
      else void primeAccess();
    };
    const leave = () => chat.clear();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        chat.clear();
        void primeAccess();
      }
    };
    window.addEventListener("focus", focus);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
    };
  }, [
    chat,
    eligible,
    checkAccess,
    ensureAccess,
    primeAccess,
    hints,
    invalidateHint,
    accessOpen,
  ]);
  useEffect(() => {
    if (checkAccess) void primeAccess();
  }, [checkAccess, primeAccess, path]);
  useEffect(() => {
    if (eligible && state.open && state.scope) void chat.pending();
  }, [chat, eligible, state.open, state.scope]);
  const close = () => {
    opening.current++;
    setAccessOpen(false);
    chat.close();
    requestAnimationFrame(() => {
      if (opener.current?.isConnected)
        opener.current.focus({ preventScroll: true });
    });
  };
  return (
    <Context.Provider
      value={{
        chat,
        expanded: accessOpen || (eligible && state.open),
        open: (trigger) => {
          opener.current = trigger;
          const attempt = ++opening.current;
          if (eligible && reusableEligibility(chat.snapshot())) {
            chat.open();
          } else {
            // Resolve stored presentation metadata before opening a modal;
            // a cache hit must not paint a false access-verification screen.
            void (async () => {
              await primeAccess();
              if (
                !alive.current ||
                currentContext.current !== context ||
                opening.current !== attempt
              )
                return;
              if (eligible && reusableEligibility(chat.snapshot())) chat.open();
              else {
                setAccessOpen(true);
                void ensureAccess();
              }
            })();
          }
        },
      }}
    >
      {children}
      <AssistantEntry floating />
      {(accessOpen || state.open) && !(eligible && state.scope) && (
        <AssistantAccess
          eligible={eligible}
          access={state.access}
          onClose={close}
        />
      )}
      {eligible && state.open && state.scope && (
        <Conversation chat={chat} onClose={close} />
      )}
    </Context.Provider>
  );
}
function invalidatesEligibility(access: ChatState["access"]) {
  return [
    "denied",
    "premium-required",
    "coach-required",
    "pilot-required",
    "sign-in-required",
  ].includes(access);
}
function reusableEligibility(state: ChatState) {
  return (
    state.access === "verified" &&
    !!state.scope &&
    validEligibilityTimestamp(state.eligibilityCheckedAt)
  );
}
function knownAccessGuidance(access: ChatState["access"]) {
  return ["premium-required", "coach-required", "pilot-required"].includes(
    access,
  );
}
export function AssistantEntry({ floating = false }: { floating?: boolean }) {
  const context = useContext(Context);
  if (!context) return null;
  return (
    <button
      type="button"
      className={`assistant-entry${floating ? " assistant-entry-floating" : " assistant-entry-header"}`}
      style={
        floating && context.expanded ? { visibility: "hidden" } : undefined
      }
      aria-haspopup="dialog"
      aria-expanded={context.expanded}
      onClick={(event) => {
        context?.open(event.currentTarget);
      }}
    >
      <Bot size={19} aria-hidden="true" />
      <span>Assistant</span>
    </button>
  );
}
function AssistantAccess({
  eligible,
  access,
  onClose,
}: {
  eligible: boolean;
  access: ChatState["access"];
  onClose: () => void;
}) {
  const { actor } = useActor(),
    { session } = useAuthSession();
  const signedIn = session.status === "signed-in";
  const hasCoachWorkspace =
    actor.status === "authorized" &&
    ["approved", "demo"].includes(actor.coachAccessStatus);
  const guest =
    session.status === "signed-out" || session.status === "disabled";
  const unavailable =
    (!guest && (!signedIn || actor.status !== "authorized")) ||
    ["unavailable", "denied", "sign-in-required"].includes(access);
  const premiumRequired =
    guest || (!unavailable && access === "premium-required");
  const checking = !guest && !unavailable && access === "checking";
  const title = premiumRequired
    ? "Available with Premium"
    : unavailable
      ? "Assistant temporarily unavailable"
      : checking
        ? "Checking assistant access…"
        : access === "pilot-required"
          ? "Coach pilot access required"
          : access === "coach-required"
            ? "Approved coach access required"
            : "Open your coach workspace";
  const message = premiumRequired
    ? "The assistant requires Premium access. This first release is available to selected approved coaches."
    : unavailable
      ? "We couldn’t verify your assistant access right now. This does not mean your account needs Premium."
      : checking
        ? "We’re verifying your account access. You can keep using the app while this finishes."
        : access === "pilot-required"
          ? "You have Premium. This account is not included in the current coach pilot."
          : access === "coach-required"
            ? "You have Premium. This first release supports approved coaches."
            : "Your assistant access is available from your coach workspace.";
  return (
    <Modal
      title="AI assistant"
      eyebrow={premiumRequired ? "PREMIUM FEATURE" : "AI ASSISTANT"}
      className="assistant-dialog"
      onClose={onClose}
    >
      <div className="assistant-access">
        <Bot size={32} aria-hidden="true" />
        <div role="status" aria-live="polite">
          <h3>{title}</h3>
          <p>{message}</p>
        </div>
        {guest ? (
          <>
            <p>Sign in to check your access.</p>
            <Link href="/sign-in">Sign in</Link>
          </>
        ) : hasCoachWorkspace && !eligible ? (
          <>
            <p>The assistant is available from your coach workspace.</p>
            <Link href="/coach" onClick={onClose}>
              Open coach workspace
            </Link>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
export function assistantContext(path: string): AssistantRequest["context"] {
  if (path.includes("external")) return "external-athletes";
  if (path.includes("session-types")) return "session-types";
  if (path.includes("location")) return "locations";
  return "general";
}
function mapPinHref(value: unknown) {
  if (
    !assistantRecord(value) ||
    typeof value.latitude !== "number" ||
    typeof value.longitude !== "number" ||
    !Number.isFinite(value.latitude) ||
    !Number.isFinite(value.longitude) ||
    Math.abs(value.latitude) > 90 ||
    Math.abs(value.longitude) > 180
  )
    return null;
  return `https://www.openstreetmap.org/?mlat=${value.latitude}&mlon=${value.longitude}#map=18/${value.latitude}/${value.longitude}`;
}
const destinations = [
  "/coach",
  "/coach/session-types",
  "/profile/coach",
  "/coach/athletes/external",
];
function ResultCard({
  result,
  chat,
  busy,
  recovery = false,
}: {
  result: AssistantToolResult;
  chat: AssistantChat;
  busy: boolean;
  recovery?: boolean;
}) {
  const path = usePathname();
  const data = assistantRecord(result.data) ? result.data : null;
  const pinHref = data
    ? (mapPinHref(data.mapPoint) ??
      mapPinHref(assistantAddressMapPoint(data.message ?? data.summary)))
    : null;
  const href =
    data && typeof data.href === "string" && destinations.includes(data.href)
      ? data.href
      : "/coach";
  return (
    <div className={`assistant-result assistant-result-${result.state}`}>
      <strong>{assistantResultTitle(result)}</strong>
      {data && typeof data.summary === "string" && (
        <p>{data.summary.slice(0, 2048)}</p>
      )}
      {data && typeof data.message === "string" && (
        <p>{data.message.slice(0, 2048)}</p>
      )}
      {result.state === "unknown" && (
        <p>
          A submitted change may have completed. Verify its outcome before
          asking for it again.
        </p>
      )}
      {(result.state !== "needs-input" || typeof data?.href === "string") && (
        <Link href={href} onClick={() => chat.close()}>
          Open coach workspace
        </Link>
      )}
      {data && typeof data.closedRequestCount === "number" && (
        <p>
          {data.closedRequestCount} pending requests closed.{" "}
          {typeof data.retainedSessionCount === "number"
            ? data.retainedSessionCount
            : 0}{" "}
          confirmed sessions retained.
        </p>
      )}
      {data && Array.isArray(data.choices) && (
        <div className="assistant-choices">
          {data.choices.slice(0, 10).map((raw, index) => {
            if (
              !assistantRecord(raw) ||
              !sessionUuid(raw.id) ||
              typeof raw.label !== "string" ||
              raw.label.length > 240
            )
              return null;
            const label =
              raw.label +
              (typeof raw.detail === "string" ? " · " + raw.detail : "");
            return (
              <div key={raw.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void chat.send(assistantContext(path), {
                      id: String(raw.id),
                      label: String(raw.label),
                      ...(data.family === "location-addresses" &&
                      typeof raw.addressProof === "string"
                        ? { addressProof: raw.addressProof }
                        : {}),
                    })
                  }
                >
                  Use {label} · option {index + 1}
                </button>
                {data.family === "location-addresses" && mapPinHref(raw) && (
                  <a href={mapPinHref(raw)!} target="_blank" rel="noreferrer">
                    View this pin on map
                  </a>
                )}
                {data.family === "external-athletes" && (
                  <Link href={`/coach/athletes/external/${raw.id}`}>
                    View record
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      )}
      {result.operationId && (
        <div className="assistant-result-actions">
          {pinHref && (
            <a href={pinHref} target="_blank" rel="noreferrer">
              View selected pin on map
            </a>
          )}
          {result.state === "needs-input" && data?.applyMode === "review" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("apply", result.operationId!)}
            >
              Apply this change
            </button>
          )}
          {(result.state === "unknown" || recovery) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("verify", result.operationId!)}
            >
              Verify outcome
            </button>
          )}
          {result.state === "unknown" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("apply", result.operationId!)}
            >
              Retry same change
            </button>
          )}
          {["unknown", "needs-input"].includes(result.state) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("discard", result.operationId!)}
            >
              Discard pending change
            </button>
          )}
        </div>
      )}
    </div>
  );
}
function Conversation({
  chat,
  onClose,
}: {
  chat: AssistantChat;
  onClose: () => void;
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
    end = useRef<HTMLDivElement>(null);
  const audio = useAssistantVoice(chat, state, path, assistantContext(path));
  const sessionOn = audio.session.phase !== "off";
  const [moreOpen, setMoreOpen] = useState(false);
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
    if (sessionOn)
      voiceControls.current
        ?.querySelector("button")
        ?.focus({ preventScroll: true });
    else composer.current?.focus({ preventScroll: true });
  }, [sessionOn]);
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
    end.current?.scrollIntoView({ block: "nearest" });
  }, [state.items, state.busy]);
  return (
    <Modal
      title="Coach assistant"
      eyebrow="YOUR COACH WORKSPACE"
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
          role="log"
          aria-label="Assistant conversation"
          aria-live="off"
        >
          {state.items.length === 0 && (
            <div className="assistant-welcome">
              <Bot size={30} aria-hidden="true" />
              <h3>What would you like to set up?</h3>
              <p>
                Ask about working hours, days off, session types, locations or
                external athletes.
              </p>
              <div className="assistant-suggestions">
                {[
                  "Show my working hours",
                  "Show my session types",
                  "Show my external athletes",
                ].map((text) => (
                  <button
                    type="button"
                    key={text}
                    onClick={() => {
                      audio.conversation.typing();
                      chat.draft(text);
                      composer.current?.focus();
                    }}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          )}
          {state.items.map((item) => (
            <article
              key={item.id}
              className={`assistant-message assistant-message-${item.role}`}
              aria-label={item.role === "user" ? "You" : "Assistant reply"}
            >
              <span className="assistant-speaker">
                {item.role === "user" ? "You" : "Assistant"}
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
                  : "Assistant is working…"
            : state.notice}
        </div>
        {state.readiness !== "ready" && (
          <div className="assistant-limit" role="status">
            <p>
              {state.readiness === "exhausted"
                ? "The app’s shared monthly AI allowance has been reached."
                : "The assistant is temporarily unavailable. You can still use the coach workspace."}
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
        <section
          className="assistant-voice"
          id="coach-assistant-more"
          hidden={!moreOpen && !sessionOn && !audio.speaking && !audio.notice}
          aria-label="Voice conversation controls"
        >
          <div className="assistant-voice-controls" ref={voiceControls}>
            {!sessionOn ? (
              moreOpen ? (
                <>
                  <button
                    type="button"
                    onClick={() => void audio.begin()}
                    aria-describedby="coach-assistant-voice-disclosure"
                    disabled={
                      !audio.ready ||
                      audio.checkingReady ||
                      state.readiness !== "ready" ||
                      state.busy ||
                      !!state.draft.trim()
                    }
                  >
                    <Mic size={17} aria-hidden="true" /> Start conversation
                  </button>
                  {!audio.ready && (
                    <button
                      type="button"
                      disabled={audio.checkingReady}
                      onClick={() => void audio.refresh()}
                    >
                      {audio.checkingReady
                        ? "Checking voice…"
                        : "Check voice availability"}
                    </button>
                  )}
                </>
              ) : null
            ) : (
              <>
                {audio.recording.phase === "listening" && (
                  <button
                    type="button"
                    onClick={() => audio.conversation.sendNow()}
                  >
                    Send now
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    audio.session.muted
                      ? audio.conversation.resume()
                      : audio.conversation.mute()
                  }
                >
                  {audio.session.muted
                    ? "Unmute microphone"
                    : "Mute microphone"}
                </button>
                {audio.session.phase === "paused" && !audio.session.muted && (
                  <button
                    type="button"
                    onClick={() => audio.conversation.resume()}
                    disabled={state.busy || !!state.draft.trim()}
                  >
                    Resume conversation
                  </button>
                )}
                {audio.session.phase === "speaking" && (
                  <button
                    type="button"
                    onClick={() => audio.conversation.interrupt()}
                  >
                    {audio.session.prompt === "greeting"
                      ? "Skip greeting"
                      : audio.session.prompt === "no-speech"
                        ? "Resume listening"
                        : "Interrupt reply"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    audio.conversation.pause(
                      "Using typing. Resume to speak again.",
                    );
                    audio.stopSpeech();
                    composer.current?.focus();
                  }}
                >
                  Use typing
                </button>
                <button type="button" onClick={() => audio.conversation.end()}>
                  End conversation
                </button>
              </>
            )}
            {audio.speaking && (
              <button
                type="button"
                onClick={() => {
                  if (sessionOn) audio.conversation.stopPlayback();
                  else audio.stopSpeech();
                }}
              >
                Stop playback
              </button>
            )}
          </div>
          <p
            hidden={!moreOpen && !sessionOn}
            id="coach-assistant-voice-disclosure"
            className="assistant-voice-hint"
          >
            {sessionOn
              ? audio.session.prompt
                ? "Microphone is off while the voice prompt plays. You can skip it or use the message box."
                : audio.session.phase === "paused"
                  ? "Conversation paused. Resume to speak, or use the message box."
                  : "Speak, then pause or choose Send now · up to 30 seconds per turn."
              : "Start with a greeting, then speak and send automatically after a pause. OpenAI transcribes your audio; greetings, prompts and spoken replies use the shared AI budget when available, with a device voice as fallback. Each turn is limited to 30 seconds."}
          </p>
          <VoiceProgress recording={audio.recording} session={audio.session} />
          {sessionOn && audio.session.transcript && (
            <div className="assistant-voice-transcript">
              <p>I heard: “{audio.session.transcript}”</p>
              <button
                type="button"
                disabled={state.busy}
                onClick={() => {
                  audio.conversation.pause(
                    "Type a correction. Submitted changes are not undone.",
                  );
                  audio.stopSpeech();
                  if (!chat.snapshot().draft) chat.draft("Actually, ");
                  composer.current?.focus();
                }}
              >
                Type a correction
              </button>
            </div>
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
                  : audio.notice ||
                    audio.session.notice ||
                    (moreOpen && !audio.ready
                      ? "Voice is unavailable right now. You can keep typing."
                      : "")}
          </p>
        </section>
        <form
          className="assistant-composer"
          onSubmit={(event) => {
            event.preventDefault();
            sendDraft();
          }}
        >
          <label
            className="assistant-sr-only"
            htmlFor="coach-assistant-message"
          >
            Message your assistant
          </label>
          <div className="assistant-composer-box">
            {messageActive ? (
              <VoiceMessageProgress recording={audio.recording} />
            ) : (
              <textarea
                ref={composer}
                id="coach-assistant-message"
                rows={2}
                maxLength={4000}
                value={state.draft}
                placeholder="Ask your assistant…"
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
                    if (!state.busy && state.readiness === "ready") sendDraft();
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
                  <button
                    type="button"
                    className="assistant-composer-secondary"
                    aria-label="More options"
                    disabled={sessionOn}
                    title="More options"
                    aria-expanded={moreOpen || sessionOn}
                    aria-controls="coach-assistant-more"
                    onClick={() => setMoreOpen(!moreOpen)}
                  >
                    <Ellipsis size={21} aria-hidden="true" />
                  </button>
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
                      setMoreOpen(false);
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
            Voice uses OpenAI and the shared AI allowance. Stop to edit · Send
            to submit.
          </small>
          <span className="assistant-sr-only">
            Recording is limited to 30 seconds. Look for a Saved card to confirm
            a change. Reloading clears this chat.
          </span>
        </form>
      </div>
    </Modal>
  );
}
