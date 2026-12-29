"use client";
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
import { Bot } from "lucide-react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import type { WorkspaceView } from "@/auth/workspace-view";
import { Modal } from "@/components/ui";
import {
  createAssistantChat,
  type AssistantChat,
  type ChatState,
} from "./chat-controller";
import {
  browserHintStorage,
  ASSISTANT_HINT_KEY,
  createEligibilityHints,
  eligibilityBinding,
  validEligibilityTimestamp,
} from "./eligibility-hint";
import { assistantName } from "./assistant-presentation";
import { Conversation } from "./conversation";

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
