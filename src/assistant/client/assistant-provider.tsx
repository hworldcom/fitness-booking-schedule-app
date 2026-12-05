"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ArrowUp, Bot, Square } from "lucide-react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import { workspaceViewForPath } from "@/auth/workspace-view";
import { Modal } from "@/components/ui";
import {
  assistantRecord,
  type AssistantRequest,
  type AssistantToolResult,
} from "@/domain/assistant";
import {
  assistantAddressMapPoint,
  createAssistantChat,
  type AssistantChat,
} from "./chat-controller";
import { sessionUuid } from "@/domain/session-types";

const Context = createContext<{
  chat: AssistantChat;
  open: (trigger: HTMLButtonElement) => void;
} | null>(null);
export function AssistantProvider({ children }: { children: ReactNode }) {
  const { actor } = useActor(),
    { session } = useAuthSession(),
    pathname = usePathname();
  const view = useWorkspaceView(actor, pathname);
  // Token renewal is not an actor change. Never key private memory by expiry.
  const verifiedIdentity =
    actor.status === "authorized" &&
    session.status === "signed-in" &&
    ["approved", "demo"].includes(actor.coachAccessStatus) &&
    view === "coach"
      ? [
          session.subject,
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
    previousIdentity.startsWith(session.subject + ":") &&
    workspaceViewForPath(pathname) !== "athlete"
      ? previousIdentity
      : verifiedIdentity;
  if (previousIdentity !== identity) setPreviousIdentity(identity);
  return (
    <AssistantSession key={identity} eligible={verifiedIdentity !== "inactive"}>
      {children}
    </AssistantSession>
  );
}
function AssistantSession({
  eligible,
  children,
}: {
  eligible: boolean;
  children: ReactNode;
}) {
  const router = useRouter(),
    path = usePathname();
  const opener = useRef<HTMLButtonElement | null>(null);
  const [chat] = useState(() =>
    createAssistantChat(fetch, () => {
      window.dispatchEvent(new Event("movx-assistant-committed"));
      router.refresh();
    }),
  );
  const state = useSyncExternalStore(
    chat.subscribe,
    chat.snapshot,
    chat.snapshot,
  );
  useEffect(() => () => chat.clear(), [chat]);
  useEffect(() => {
    if (!eligible) {
      chat.suspend();
      return;
    }
    const focus = () => {
      void chat.readiness();
    };
    const leave = () => chat.clear();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        chat.clear();
        void chat.readiness();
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
  }, [chat, eligible]);
  useEffect(() => {
    if (eligible) void chat.readiness();
  }, [chat, eligible, path]);
  return (
    <Context.Provider
      value={
        eligible
          ? {
              chat,
              open: (trigger) => {
                opener.current = trigger;
                chat.open();
              },
            }
          : null
      }
    >
      {children}
      {eligible && state.scope && <AssistantEntry floating />}
      {eligible && state.open && state.scope && (
        <Conversation
          chat={chat}
          onClose={() => {
            chat.close();
            requestAnimationFrame(() => {
              if (opener.current?.isConnected)
                opener.current.focus({ preventScroll: true });
            });
          }}
        />
      )}
    </Context.Provider>
  );
}
export function AssistantEntry({ floating = false }: { floating?: boolean }) {
  const context = useContext(Context),
    chat = context?.chat;
  // A static empty store keeps this hook unconditional outside the app provider.
  const state = useSyncExternalStore(
    chat?.subscribe ?? emptySubscribe,
    chat?.snapshot ?? emptySnapshot,
    chat?.snapshot ?? emptySnapshot,
  );
  if (!chat || !state?.scope) return null;
  return (
    <button
      type="button"
      className={`assistant-entry${floating ? " assistant-entry-floating" : " assistant-entry-header"}`}
      style={floating && state.open ? { visibility: "hidden" } : undefined}
      aria-haspopup="dialog"
      aria-expanded={state.open}
      onClick={(event) => {
        context?.open(event.currentTarget);
      }}
    >
      <Bot size={19} aria-hidden="true" />
      <span>Assistant</span>
    </button>
  );
}
const emptySubscribe = () => () => {};
const emptySnapshot = () => null;
export function assistantContext(path: string): AssistantRequest["context"] {
  if (path.includes("external")) return "external-athletes";
  if (path.includes("session-types")) return "session-types";
  if (path.includes("location")) return "locations";
  return "general";
}
const titles: Record<AssistantToolResult["state"], string> = {
  committed: "Saved",
  ready: "Current information",
  "needs-input": "More detail needed",
  rejected: "Not applied",
  conflict: "Review needed",
  unknown: "Outcome not yet verified",
  unavailable: "Could not verify",
  denied: "Not permitted",
};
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
      <strong>
        {result.state === "needs-input" && result.operationId
          ? "Review this change"
          : titles[result.state]}
      </strong>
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
    dialogBody = useRef<HTMLDivElement>(null),
    end = useRef<HTMLDivElement>(null);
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
      onClose={onClose}
    >
      <div className="assistant-conversation" ref={dialogBody}>
        <div className="assistant-toolbar">
          <span>Chat stays in this tab</span>
          <button
            type="button"
            onClick={() => chat.newChat()}
            disabled={state.busy || state.items.length === 0}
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
          {state.busy ? "Assistant is working…" : state.notice}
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
        <form
          className="assistant-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void chat.send(assistantContext(path));
          }}
        >
          <label htmlFor="coach-assistant-message">
            Message your assistant
          </label>
          <div>
            <textarea
              ref={composer}
              id="coach-assistant-message"
              rows={2}
              maxLength={4000}
              value={state.draft}
              onChange={(event) => chat.draft(event.target.value)}
              placeholder="Ask about your coach setup…"
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  if (!state.busy && state.readiness === "ready")
                    void chat.send(assistantContext(path));
                }
              }}
            />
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
                disabled={!state.draft.trim() || state.readiness !== "ready"}
                aria-label="Send message"
              >
                <ArrowUp size={21} aria-hidden="true" />
              </button>
            )}
          </div>
          <small>
            Look for a Saved card to confirm a change. Reloading clears this
            chat.
          </small>
        </form>
      </div>
    </Modal>
  );
}
