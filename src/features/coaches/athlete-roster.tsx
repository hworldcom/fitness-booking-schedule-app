"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, X } from "lucide-react";
import { loadCoachCustomersAction } from "@/app/coach/athletes/actions";
import {
  mergeCoachAthletes,
  type CoachCustomer,
  type CoachCustomerFilter,
  type CoachCustomerPage,
} from "@/domain/coach-athletes";
import type { CoachAthletesSection } from "@/domain/coach-athletes-navigation";
import { useRefreshOnReturn } from "@/components/use-refresh-on-return";
import { ClientForm } from "@/features/external-clients/client-form";
import { CoachAthletesWorkspace } from "./coach-athletes-workspace";
import { CoachAthleteRosterList } from "./athlete-roster-list";
import "./athlete-roster.css";
import "@/features/session-types/session-types.css";

export function CoachAthleteRoster({
  scope,
  section,
  filter,
  search,
  initialPage,
  mayInitiate,
  initialAdd = false,
}: {
  scope: string;
  section: CoachAthletesSection;
  filter: CoachCustomerFilter;
  search: string;
  initialPage: CoachCustomerPage | null;
  mayInitiate: boolean;
  initialAdd?: boolean;
}) {
  const [addOpen, setAddOpen] = useState(initialAdd && mayInitiate);
  const [blocked, setBlocked] = useState(false);
  return (
    <CoachAthletesWorkspace
      active={section}
      search={search}
      showCommunity={mayInitiate}
      navigationDisabled={blocked}
      headingActions={
        mayInitiate && (
          <button
            type="button"
            className="button dark"
            disabled={blocked}
            onClick={() => setAddOpen(true)}
          >
            <Plus size={16} aria-hidden="true" />
            Add customer
          </button>
        )
      }
    >
      <RosterBody
        scope={scope}
        section={section}
        filter={filter}
        search={search}
        initialPage={initialPage}
        mayInitiate={mayInitiate}
        addOpen={addOpen}
        setAddOpen={setAddOpen}
        onBlockedChange={setBlocked}
      />
    </CoachAthletesWorkspace>
  );
}
function RosterBody({
  scope,
  section,
  filter,
  search,
  initialPage,
  mayInitiate,
  addOpen,
  setAddOpen,
  onBlockedChange,
}: {
  scope: string;
  section: CoachAthletesSection;
  filter: CoachCustomerFilter;
  search: string;
  initialPage: CoachCustomerPage | null;
  mayInitiate: boolean;
  addOpen: boolean;
  setAddOpen: (open: boolean) => void;
  onBlockedChange: (blocked: boolean) => void;
}) {
  const router = useRouter();
  const [page, setPage] = useState(initialPage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    initialPage ? "" : "Customers could not be loaded.",
  );
  const [notice, setNotice] = useState("");
  const [savedHref, setSavedHref] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [contactPending, setContactPending] = useState(false);
  const [contactDirty, setContactDirty] = useState(false);
  const lock = useRef(false),
    alive = useRef(true),
    root = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const blocked = busy || contactPending;
  const pendingChanged = useCallback(
    (value: boolean) => setContactPending(value),
    [],
  );
  const dirtyChanged = useCallback(
    (value: boolean) => setContactDirty(value),
    [],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    onBlockedChange(blocked || addOpen);
  }, [blocked, addOpen, onBlockedChange]);
  useEffect(() => () => onBlockedChange(false), [onBlockedChange]);
  useEffect(() => {
    if (!addOpen) return;
    dialog.current?.showModal();
    dialog.current
      ?.querySelector<HTMLInputElement>('input[name="name"], input')
      ?.focus();
  }, [addOpen]);
  useEffect(() => {
    if (!contactDirty && !contactPending) return;
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [contactDirty, contactPending]);
  async function read(append = false) {
    const target = append ? 0 : Math.max(20, page?.items.length ?? 20);
    let cursor = append ? (page?.nextCursor ?? null) : null;
    if (append && !cursor) return;
    let rows: CoachCustomer[] = [];
    do {
      const result = await loadCoachCustomersAction(
        scope,
        filter,
        search,
        cursor,
      );
      if (!alive.current) return;
      if (result.status !== "ready") {
        if (["signed-out", "forbidden", "preview"].includes(result.status)) {
          setDenied(true);
          setPage(null);
        }
        setError(
          "Customers could not be refreshed. Previously verified rows are kept while access is valid.",
        );
        return;
      }
      rows = mergeCoachAthletes(rows, result.page.items);
      cursor = result.page.nextCursor;
    } while (!append && cursor && rows.length < target);
    if (!alive.current) return;
    setPage({
      items: append ? mergeCoachAthletes(page?.items ?? [], rows) : rows,
      nextCursor: cursor,
    });
    setError("");
  }
  async function refresh(append = false, afterContactSave = false) {
    if (lock.current || (addOpen && !afterContactSave)) return;
    lock.current = true;
    setBusy(true);
    try {
      await read(append);
    } catch {
      if (alive.current)
        setError("Customers could not be refreshed. Try again.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  useRefreshOnReturn(
    () => void refresh(),
    !!page && !blocked && !addOpen && !denied && !error,
  );
  function closeAdd() {
    if (contactPending) return;
    if (contactDirty && !confirm("Discard this unsaved customer?")) return;
    dialog.current?.close();
    setAddOpen(false);
    setContactDirty(false);
    onBlockedChange(false);
    requestAnimationFrame(() =>
      root.current
        ?.closest(".coach-workspace")
        ?.querySelector<HTMLButtonElement>(
          ".coach-workspace-header-actions button",
        )
        ?.focus(),
    );
  }
  if (denied)
    return (
      <section className="availability-notice" role="alert">
        <p>
          Your account or coach access changed. Customer records have been
          cleared.
        </p>
        <Link href="/coach/athletes" className="button secondary">
          Check account
        </Link>
      </section>
    );
  return (
    <div ref={root} className="coach-athlete-roster" aria-busy={busy}>
      {(notice || savedHref) && (
        <p role="status" className="coach-athlete-roster-feedback">
          {notice}
          {savedHref && (
            <>
              {" "}
              <Link href={savedHref}>View customer</Link>
            </>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="coach-athlete-roster-feedback">
          {error}{" "}
          <button
            type="button"
            className="button secondary"
            disabled={busy || contactPending}
            onClick={() => void refresh()}
          >
            Try again
          </button>
        </p>
      )}
      <div className="coach-athlete-roster-toolbar">
        <form
          action="/coach/athletes"
          role="search"
          aria-label="Search customers"
        >
          {section !== "connected" && (
            <input type="hidden" name="section" value={section} />
          )}
          <label>
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              name="q"
              aria-label="Search by name"
              placeholder="Search by name"
              defaultValue={search}
              maxLength={120}
              disabled={blocked || addOpen}
            />
          </label>
          <button
            type="submit"
            className="button secondary"
            disabled={blocked || addOpen}
          >
            Search
          </button>
        </form>
        <span role="status">
          {page
            ? `${page.items.length} customer${page.items.length === 1 ? "" : "s"}${page.nextCursor ? " shown" : ""}`
            : "Customers unavailable"}
        </span>
      </div>
      {page && (
        <CoachAthleteRosterList
          athletes={page.items}
          busy={blocked || addOpen}
          mayInitiate={mayInitiate}
          externalOnly={section === "external"}
        />
      )}
      {page?.nextCursor && (
        <button
          type="button"
          className="button secondary coach-athlete-roster-more"
          disabled={blocked || addOpen}
          onClick={() => void refresh(true)}
        >
          {busy ? "Loading…" : "Load more customers"}
        </button>
      )}
      {page && page.items.length > 0 && (
        <p className="coach-athlete-roster-order">
          Most recent session or contact first
        </p>
      )}
      {addOpen && (
        <dialog
          ref={dialog}
          className="coach-athlete-create-dialog"
          aria-labelledby="coach-athlete-create-title"
          onCancel={(event) => {
            event.preventDefault();
            closeAdd();
          }}
          onClick={(event) => {
            if (event.target === dialog.current) closeAdd();
          }}
        >
          <header>
            <h2 id="coach-athlete-create-title">Add external customer</h2>
            <button
              type="button"
              className="button secondary"
              aria-label="Close new customer form"
              disabled={contactPending}
              onClick={closeAdd}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <ClientForm
            onPendingChange={pendingChanged}
            onDirtyChange={dirtyChanged}
            onSaved={(client) => {
              dialog.current?.close();
              setAddOpen(false);
              setContactDirty(false);
              setContactPending(false);
              setNotice("Customer saved.");
              setSavedHref(`/coach/athletes/external/${client.id}`);
              requestAnimationFrame(() =>
                root.current
                  ?.querySelector<HTMLAnchorElement>(
                    ".coach-athlete-roster-feedback a",
                  )
                  ?.focus(),
              );
              if (filter !== "customers" || search)
                router.push("/coach/athletes");
              else void refresh(false, true);
            }}
          />
        </dialog>
      )}
    </div>
  );
}
