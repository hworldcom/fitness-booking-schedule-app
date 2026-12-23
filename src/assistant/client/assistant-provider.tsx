"use client";

import { exploreGroupActivitiesHref } from "@/explore/contracts";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  Bot,
  Square,
  Mic,
  Volume2,
  AudioLines,
  X,
} from "lucide-react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import { workspaceViewLabel, type WorkspaceView } from "@/auth/workspace-view";
import { Modal } from "@/components/ui";
import { useAssistantVoice } from "./use-assistant-voice";
import { VoiceProgress } from "./voice-progress";
import { VoiceMessageProgress } from "./voice-message-progress";
import { assistantResultTitle, spokenAssistantReply } from "../spoken-reply";
import {
  COACH_ASSISTANT_CAPABILITIES,
  COACH_ASSISTANT_EXAMPLES,
  COACH_ASSISTANT_LIMITS,
} from "../capabilities";
import { ATHLETE_VOICE_GREETING } from "../voice-prompts";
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
  const workspace =
    actor.status === "authorized" &&
    ["approved", "demo"].includes(actor.coachAccessStatus) &&
    view === "coach"
      ? "coach"
      : "athlete";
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
    )
      ? previousIdentity
      : verifiedIdentity;
  if (previousIdentity !== identity) setPreviousIdentity(identity);
  return (
    <AssistantSession
      key={identity}
      workspace={checkAccess ? workspace : undefined}
      checkAccess={checkAccess}
      hintIdentity={
        checkAccess && session.status === "signed-in" && !!session.loginContext
          ? `${verifiedIdentity}:${workspace}`
          : null
      }
      invalidateHint={
        ["signed-out", "recovery-required", "disabled"].includes(
          session.status,
        ) || actor.status === "forbidden"
      }
    >
      {children}
    </AssistantSession>
  );
}
function AssistantSession({
  workspace,
  checkAccess,
  hintIdentity,
  invalidateHint,
  children,
}: {
  workspace: WorkspaceView | undefined;
  checkAccess: boolean;
  hintIdentity: string | null;
  invalidateHint: boolean;
  children: ReactNode;
}) {
  const router = useRouter(),
    path = usePathname();
  const opener = useRef<HTMLButtonElement | null>(null);
  const opening = useRef(0);
  const eligible = checkAccess;
  const [accessOpener, setAccessOpener] = useState<string | null>(null);
  const accessKey = workspace ?? "guest";
  const accessOpen = accessOpener === accessKey;
  const [lastWorkspace, setLastWorkspace] = useState(workspace);
  if (workspace && workspace !== lastWorkspace) {
    setLastWorkspace(workspace);
    setAccessOpener(null);
  }
  const chat = useMemo(
    () =>
      createAssistantChat(
        fetch,
        () => {
          window.dispatchEvent(new Event("movx-assistant-committed"));
          router.refresh();
        },
        undefined,
        lastWorkspace,
      ),
    [lastWorkspace, router],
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
      setAccessOpener(null);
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
    if (workspace === "coach" && state.open && state.scope) void chat.pending();
  }, [chat, workspace, state.open, state.scope]);
  const close = () => {
    opening.current++;
    setAccessOpener(null);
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
                setAccessOpener(accessKey);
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
        <AssistantAccess access={state.access} onClose={close} />
      )}
      {workspace && state.open && state.scope && (
        <Conversation
          key={workspace}
          workspace={workspace}
          chat={chat}
          onClose={close}
        />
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
const assistantName = "MovX AI";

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
      <span>{assistantName}</span>
    </button>
  );
}
function AssistantAccess({
  access,
  onClose,
}: {
  access: ChatState["access"];
  onClose: () => void;
}) {
  const { actor } = useActor(),
    { session } = useAuthSession();
  const signedIn = session.status === "signed-in";
  const guest =
    session.status === "signed-out" || session.status === "disabled";
  const unavailable =
    (!guest && (!signedIn || actor.status !== "authorized")) ||
    [
      "unavailable",
      "denied",
      "sign-in-required",
      "premium-required",
      "coach-required",
      "pilot-required",
    ].includes(access);
  const title = guest
    ? `Sign in to use ${assistantName}`
    : unavailable
      ? `${assistantName} temporarily unavailable`
      : `Checking ${assistantName} access…`;
  const message = guest
    ? "Get help finding private training, exploring events, and using MovX."
    : unavailable
      ? `We couldn’t open ${assistantName} right now. Try again in a moment.`
      : "We’re verifying your account access.";
  return (
    <Modal
      title={assistantName}
      eyebrow="MOVX CLUB"
      className="assistant-dialog"
      onClose={onClose}
    >
      <div className="assistant-access">
        <Bot size={32} aria-hidden="true" />
        <div role="status" aria-live="polite">
          <h3>{title}</h3>
          <p>{message}</p>
        </div>
        {guest ? <Link href="/sign-in">Sign in</Link> : null}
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
