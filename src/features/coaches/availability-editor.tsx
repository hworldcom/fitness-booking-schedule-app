"use client";
import Link from "next/link";
import { COACH_CALENDAR_HREF } from "@/domain/coach-workspace";
import { coachEventHref } from "@/features/coach-events/contract";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type {
  AvailabilityEditorActions,
  AvailabilityEditorData,
} from "@/availability/contracts";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Copy,
  Plus,
  Save,
} from "lucide-react";
import type {
  AvailabilityHour,
  EffectiveAvailabilityCommand,
  EffectiveAvailabilityPolicy,
  EffectiveAvailabilityResult,
} from "@/domain/effective-availability";
import {
  AVAILABILITY_DAYS,
  applyAvailabilityCommand,
  availabilityHref,
  availabilityMonth,
  expandDateOverrideRanges,
  rangesFromHours,
  weeklyHours,
  weeklyRanges,
  copyAvailabilityDay,
  type AvailabilityRange,
  type DateOverrideRange,
  type WeeklyRangeDraft,
} from "./availability-editor-model";
import {
  AvailabilityDialog,
  AvailabilityRanges,
} from "./availability-editor-controls";
import {
  AvailabilityOverrideDialog,
  overrideModes,
  overrideRangeLabel,
} from "./availability-override-dialog";
import "./availability-editor.css";

export type SavedAvailability = Extract<
  EffectiveAvailabilityResult,
  { outcome: "saved" }
>;
type AvailabilityTab = "weekly" | "dates";

function describeOverrideHours(
  hours: readonly AvailabilityHour[],
  locations: AvailabilityEditorData["locations"],
) {
  return rangesFromHours(hours)
    .map(
      (range) =>
        `${range.startTime}–${range.endTime} · ${locations.find(({ id }) => id === range.locationId)?.publicName ?? "Inactive venue"}`,
    )
    .join("; ");
}
const timeLabel = (value: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
const dateLabel = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
const signature = (
  hours: readonly {
    locationId: string;
    locationUpdatedAt: string;
    localStartTime: string;
    isoWeekday?: number;
  }[],
) =>
  hours
    .map(
      (h) =>
        `${h.isoWeekday ?? ""}|${h.localStartTime}|${h.locationId}|${h.locationUpdatedAt}`,
    )
    .sort()
    .join(";");

export function RetainedSessions({
  result,
  preview = true,
}: {
  result: SavedAvailability;
  preview?: boolean;
}) {
  return (
    <div className="availability-impact">
      <p>
        <strong>
          {result.closedRequestCount} pending request
          {result.closedRequestCount === 1 ? "" : "s"}
        </strong>{" "}
        {preview ? "will close" : "closed"} with their existing message cards.
      </p>
      {result.retainedSessions.length > 0 ? (
        <>
          <h3>These sessions stay scheduled</h3>
          <p>
            Changing availability does not cancel or move them. Their time stays
            reserved.
          </p>
          <ul>
            {result.retainedSessions.map((s) => (
              <li key={`${s.kind}:${s.id}`}>
                <span>
                  <strong>
                    {timeLabel(s.startsAt)} –{" "}
                    {new Intl.DateTimeFormat("en-GB", {
                      timeZone: "Europe/Berlin",
                      hour: "2-digit",
                      minute: "2-digit",
                    }).format(new Date(s.endsAt))}
                  </strong>
                  <small>
                    {s.kind === "private" ? "Private session" : "Group session"}{" "}
                    · {s.venue}
                  </small>
                </span>
                <Link
                  target="_blank"
                  rel="noopener"
                  href={
                    s.kind === "private"
                      ? `/coach?view=bookings#coach-booking-${s.id}`
                      : coachEventHref(s.id)
                  }
                >
                  View{" "}
                  <span className="sr-only">{s.kind} session in a new tab</span>
                  <ChevronRight size={14} />
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>
          No booked or published group sessions need to be retained outside
          these hours.
        </p>
      )}
    </div>
  );
}

export function AvailabilityEditor({
  initial,
  initialDate,
  initialTab = "weekly",
  embedded = false,
  onEditingChange,
  onSaved,
  actions,
}: {
  initial: AvailabilityEditorData;
  initialDate: string;
  initialTab?: AvailabilityTab;
  embedded?: boolean;
  onEditingChange?: (state: "clean" | "dirty" | "busy") => void;
  onSaved?: (result: SavedAvailability) => void;
  actions: AvailabilityEditorActions;
}) {
  const [data, setData] = useState<AvailabilityEditorData | null>(initial);
  const [policy, setPolicy] = useState<EffectiveAvailabilityPolicy>(
    initial.policy,
  );
  const [week, setWeek] = useState<WeeklyRangeDraft>(() =>
    weeklyRanges(initial.policy.weeklyHours),
  );
  const weekStash = useRef<WeeklyRangeDraft>(week);
  const [tab, setTab] = useState<AvailabilityTab>(initialTab);
  const tabId = useId();
  const weeklyTab = useRef<HTMLButtonElement>(null);
  const datesTab = useRef<HTMLButtonElement>(null);
  const addOverride = useRef<HTMLButtonElement>(null);
  const scrollPanel = useRef<HTMLFieldSetElement>(null);
  const [overrideDrafts, setOverrideDrafts] = useState<
    readonly DateOverrideRange[]
  >([]);
  const [overrideEditor, setOverrideEditor] = useState<{
    range?: DateOverrideRange;
    replaces?: string;
  } | null>(null);
  const [busy, setBusy] = useState<"save" | "load" | null>(null);
  const [message, setMessage] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);
  const [copy, setCopy] = useState<{
    source: number;
    targets: readonly number[];
  } | null>(null);
  const [savedImpact, setSavedImpact] = useState<SavedAvailability | null>(
    null,
  );
  const [uncertain, setUncertain] =
    useState<EffectiveAvailabilityCommand | null>(null);
  const [navigation, setNavigation] = useState<(() => void) | null>(null);
  const afterSave = useRef<(() => void) | null>(null);
  const bypass = useRef(false);
  const [latestRevision, setLatestRevision] = useState(initial.policy.revision);
  const [reloadRequired, setReloadRequired] = useState(false);
  const month = availabilityMonth(initialDate);
  let weekDirty = true;
  let hourCount: number | null = null;
  try {
    const hours = weeklyHours(week);
    weekDirty = signature(hours) !== signature(policy.weeklyHours);
    hourCount = hours.length;
  } catch {}
  const today = data?.today ?? initial.today;
  const dateCount = expandDateOverrideRanges(overrideDrafts, today).length;
  const firstOverride = dateCount > 0 ? overrideDrafts[0] : undefined;
  const remainingRanges = overrideDrafts.length - 1;
  const dirty = weekDirty || dateCount > 0 || !!uncertain;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    onEditingChange?.(busy ? "busy" : dirty ? "dirty" : "clean");
  }, [busy, dirty, onEditingChange]);
  const disabled = !!busy || !!uncertain || !data;

  function panelProps(section: AvailabilityTab) {
    return embedded
      ? {
          id: `${tabId}-${section}-panel`,
          role: "tabpanel" as const,
          "aria-labelledby": `${tabId}-${section}-tab`,
          tabIndex: 0,
        }
      : {};
  }

  function selectTab(next: AvailabilityTab) {
    if (next !== tab && scrollPanel.current) scrollPanel.current.scrollTop = 0;
    setTab(next);
  }

  function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let next: AvailabilityTab;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        next = tab === "weekly" ? "dates" : "weekly";
        break;
      case "Home":
        next = "weekly";
        break;
      case "End":
        next = "dates";
        break;
      default:
        return;
    }
    event.preventDefault();
    selectTab(next);
    (next === "weekly" ? weeklyTab : datesTab).current?.focus();
  }

  const clearAccess = useCallback(() => {
    setData(null);
    setPolicy({ revision: 0, weeklyHours: [], dates: [] });
    setWeek(AVAILABILITY_DAYS.map(() => []));
    weekStash.current = AVAILABILITY_DAYS.map(() => []);
    setOverrideDrafts([]);
    setOverrideEditor(null);
    setUncertain(null);
    setSavedImpact(null);
    setMessage(null);
    setNavigation(null);
    afterSave.current = null;
    bypass.current = true;
  }, []);
  function requestNavigation(action: () => void) {
    if (busy) return;
    if (dirtyRef.current && !bypass.current) setNavigation(() => action);
    else action();
  }
  function overrideLink(
    date: string,
    label: string,
    children: React.ReactNode,
  ) {
    return (
      <Link aria-label={label} href={availabilityHref(date)}>
        {children}
      </Link>
    );
  }
  useEffect(() => {
    function unload(e: BeforeUnloadEvent) {
      if (dirtyRef.current && !bypass.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    function click(e: MouseEvent) {
      if (
        !dirtyRef.current ||
        bypass.current ||
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      )
        return;
      const a = (e.target as Element).closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.href === location.href
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      setNavigation(() => () => {
        bypass.current = true;
        location.assign(url.href);
      });
    }
    function traverse(e: NavigateEvent) {
      if (
        e.navigationType !== "traverse" ||
        !e.cancelable ||
        !dirtyRef.current ||
        bypass.current
      )
        return;
      e.preventDefault();
      const key = e.destination.key;
      setNavigation(() => () => {
        bypass.current = true;
        window.navigation.traverseTo(key);
      });
    }
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    window.navigation?.addEventListener("navigate", traverse);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
      window.navigation?.removeEventListener("navigate", traverse);
    };
  }, []);
  useEffect(() => {
    let active = true;
    async function checkAccess() {
      if (document.visibilityState !== "visible") return;
      try {
        const result = await actions.load(
          month.from,
          month.through,
          initial.scope,
        );
        if (!active) return;
        if (result.status === "denied") clearAccess();
        else if (result.status === "ready")
          setLatestRevision(result.data.policy.revision);
      } catch {}
    }
    document.addEventListener("visibilitychange", checkAccess);
    window.addEventListener("movx-assistant-committed", checkAccess);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", checkAccess);
      window.removeEventListener("movx-assistant-committed", checkAccess);
    };
  }, [actions, initial.scope, month.from, month.through, clearAccess]);

  function clearFeedback() {
    setMessage(null);
    setSavedImpact(null);
  }
  function setDay(day: number, value: readonly AvailabilityRange[]) {
    setWeek((w) => w.map((r, i) => (i === day ? value : r)));
    clearFeedback();
  }
  function resetDrafts(next = policy) {
    const savedWeek = weeklyRanges(next.weeklyHours);
    weekStash.current = savedWeek;
    setWeek(savedWeek);
    setOverrideDrafts([]);
    setOverrideEditor(null);
    clearFeedback();
  }
  function stageOverride(range: DateOverrideRange) {
    const next = [
      ...overrideDrafts.filter(
        (draft) => draft.from !== overrideEditor?.replaces,
      ),
      range,
    ].sort((a, b) => a.from.localeCompare(b.from));
    try {
      expandDateOverrideRanges(next, today);
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "Check the override dates.";
    }
    setOverrideDrafts(next);
    setOverrideEditor(null);
    clearFeedback();
  }
  async function reload() {
    setBusy("load");
    try {
      const result = await actions.load(
        month.from,
        month.through,
        initial.scope,
      );
      if (result.status === "denied") clearAccess();
      else if (result.status === "ready") {
        setData(result.data);
        setPolicy(result.data.policy);
        resetDrafts(result.data.policy);
        setLatestRevision(result.data.policy.revision);
        setReloadRequired(false);
      } else setMessage({ kind: "error", text: result.message });
    } catch {
      setMessage({
        kind: "error",
        text: "Availability could not be refreshed. Your draft is still here.",
      });
    } finally {
      setBusy(null);
    }
  }
  function command(): EffectiveAvailabilityCommand {
    const operation = {
      operationId: crypto.randomUUID(),
      expectedRevision: policy.revision,
    };
    const dates = expandDateOverrideRanges(overrideDrafts, today);
    if (weekDirty) {
      const hours = weeklyHours(week);
      return dates.length
        ? { ...operation, kind: "combined", hours, dates }
        : { ...operation, kind: "weekly", hours };
    }
    if (!dates.length) throw new Error("Add an override before saving.");
    return { ...operation, kind: "dates", dates };
  }
  function saveCurrent() {
    if (!data || busy || uncertain) return;
    setSavedImpact(null);
    try {
      void save(command());
    } catch (error) {
      afterSave.current = null;
      setMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Check these ranges.",
      });
    }
  }
  const saveLock = useRef(false);
  async function save(next: EffectiveAvailabilityCommand) {
    if (!data || busy || saveLock.current) return;
    saveLock.current = true;
    setBusy("save");
    setUncertain(next);
    setMessage(null);
    try {
      const response = await actions.change(next, data.scope, false);
      if (response.status === "denied") clearAccess();
      else if (response.status === "unavailable")
        setMessage({ kind: "error", text: response.message });
      else if (response.status === "invalid") {
        afterSave.current = null;
        setUncertain(null);
        setMessage({ kind: "error", text: response.message });
      } else if (response.result.outcome === "conflict") {
        setReloadRequired(true);
        afterSave.current = null;
        setUncertain(null);
        setMessage(null);
      } else {
        const updated = applyAvailabilityCommand(
          policy,
          next,
          response.result.revision,
        );
        setPolicy(updated);
        if (next.kind !== "dates") {
          weekStash.current = weeklyRanges(updated.weeklyHours);
        }
        if (next.kind !== "weekly") {
          setOverrideDrafts([]);
        }
        setLatestRevision((known) => Math.max(known, updated.revision));
        setUncertain(null);
        setSavedImpact(response.result);
        setMessage({
          kind: "success",
          text: "Availability saved. Existing sessions keep their original time and venue.",
        });
        if (afterSave.current) {
          const move = afterSave.current;
          afterSave.current = null;
          bypass.current = true;
          move();
          queueMicrotask(() => {
            bypass.current = false;
          });
        } else {
          onSaved?.(response.result);
        }
      }
    } catch {
      setMessage({
        kind: "error",
        text: "The save response was interrupted. It may have been applied. Retry the same save to check its recorded outcome.",
      });
    } finally {
      saveLock.current = false;
      setBusy(null);
    }
  }

  if (!data)
    return (
      <section className="availability-notice" role="alert">
        <h2>Coach access changed</h2>
        <p>
          Your availability draft has been cleared. Reload and sign in with an
          authorized coach account.
        </p>
        <Link className="button dark" href={COACH_CALENDAR_HREF}>
          Reload workspace
        </Link>
      </section>
    );
  return (
    <section
      className="availability-editor"
      aria-label="Availability editor"
      aria-busy={!!busy}
    >
      <header
        className={
          embedded ? "availability-heading is-embedded" : "availability-heading"
        }
      >
        {embedded ? (
          <p>
            Saving availability updates the schedule for all your recurring
            appointments.
          </p>
        ) : (
          <div>
            <span className="eyebrow">YOUR SCHEDULE</span>
            <h2>Availability</h2>
            <p>Set your usual week. Make room for the exceptions.</p>
          </div>
        )}
        <span className="availability-timezone">
          <Clock3 size={15} /> Europe/Berlin
        </span>
      </header>
      <div className="availability-toolbar">
        <div
          className={
            embedded
              ? "availability-tabs availability-drawer-tabs"
              : "workspace-section-navigation availability-tabs"
          }
          role={embedded ? "tablist" : undefined}
          aria-label="Availability sections"
        >
          {(["weekly", "dates"] as const).map((t) => (
            <button
              key={t}
              ref={t === "weekly" ? weeklyTab : datesTab}
              type="button"
              role={embedded ? "tab" : undefined}
              id={embedded ? `${tabId}-${t}-tab` : undefined}
              tabIndex={embedded ? (tab === t ? 0 : -1) : undefined}
              aria-selected={embedded ? tab === t : undefined}
              aria-controls={embedded ? `${tabId}-${t}-panel` : undefined}
              aria-pressed={embedded ? undefined : tab === t}
              disabled={!!busy}
              onClick={() => selectTab(t)}
              onKeyDown={embedded ? moveTabFocus : undefined}
            >
              {t === "weekly"
                ? embedded
                  ? "Schedule"
                  : "Weekly hours"
                : "Date overrides"}
            </button>
          ))}
        </div>
      </div>
      {(reloadRequired ||
        Math.max(initial.policy.revision, latestRevision) >
          policy.revision) && (
        <p
          className="availability-notice"
          role={reloadRequired ? "alert" : "status"}
        >
          {reloadRequired
            ? "Availability changed elsewhere. Your draft was kept."
            : "A newer saved version is available. Your draft has been kept."}{" "}
          <button
            type="button"
            className="availability-text-button"
            disabled={disabled}
            onClick={() => requestNavigation(() => void reload())}
          >
            Load latest changes
          </button>
        </p>
      )}
      {message && (
        <div
          className={`availability-notice ${message.kind}`}
          role={message.kind === "error" ? "alert" : "status"}
        >
          {message.kind === "success" && <Check size={17} />}
          <p>{message.text}</p>
        </div>
      )}
      {uncertain && !busy && (
        <div className="availability-notice">
          <p>Editing is paused until this save is verified.</p>
          <button className="button dark" onClick={() => save(uncertain)}>
            Retry same save
          </button>
        </div>
      )}
      <fieldset
        ref={embedded ? scrollPanel : undefined}
        disabled={disabled}
        className="availability-fields"
      >
        {tab === "weekly" ? (
          <div className="availability-week-card" {...panelProps("weekly")}>
            <div className="availability-card-intro">
              <h3>Your normal week</h3>
              <p>
                {embedded
                  ? "Choose the days, hours and venues clients can book."
                  : "Each range creates one-hour private-session times at its selected venue."}
              </p>
            </div>
            {AVAILABILITY_DAYS.map((day, i) => (
              <section className="availability-day" key={day} aria-label={day}>
                <label className="availability-day-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`${day} available`}
                    checked={week[i].length > 0}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const old = weekStash.current[i];
                        const l =
                          data.locations.find(
                            (l) => l.status === "active" && l.isPrimary,
                          ) ??
                          data.locations.find((l) => l.status === "active");
                        if (l)
                          setDay(
                            i,
                            old.length
                              ? old
                              : [
                                  {
                                    id: crypto.randomUUID(),
                                    startTime: "09:00",
                                    endTime: "17:00",
                                    locationId: l.id,
                                    locationUpdatedAt: l.updatedAt,
                                  },
                                ],
                          );
                      } else {
                        weekStash.current = weekStash.current.map((r, n) =>
                          n === i ? week[i] : r,
                        );
                        setDay(i, []);
                      }
                    }}
                  />
                  <span>
                    <strong>{day}</strong>
                    <small>{week[i].length ? "Available" : "Day off"}</small>
                  </span>
                </label>
                <div>
                  {week[i].length ? (
                    <AvailabilityRanges
                      label={day}
                      ranges={week[i]}
                      locations={data.locations}
                      disabled={disabled}
                      onChange={(r) => setDay(i, r)}
                    />
                  ) : (
                    <p className="availability-off">No private-session hours</p>
                  )}
                </div>
                <button
                  type="button"
                  className="availability-icon availability-copy"
                  aria-label={`Copy ${day} hours`}
                  onClick={() => setCopy({ source: i, targets: [] })}
                >
                  <Copy size={17} />
                </button>
              </section>
            ))}
          </div>
        ) : (
          embedded && <div {...panelProps("weekly")} hidden />
        )}
        {tab === "dates" ? (
          <div
            className={embedded ? undefined : "availability-date-layout"}
            {...panelProps("dates")}
          >
            <div className="availability-date-card">
              {!embedded && (
                <div className="availability-card-intro">
                  <h3>Make an exception</h3>
                  <p>Set different hours or take days off across all venues.</p>
                </div>
              )}
              <button
                type="button"
                ref={addOverride}
                className={
                  embedded
                    ? "button secondary availability-add-exception"
                    : "availability-text-button"
                }
                onClick={() => setOverrideEditor({})}
              >
                <Plus size={15} aria-hidden="true" />{" "}
                {embedded ? "Add exception" : "Add"}
              </button>
              {embedded && overrideDrafts.length === 0 && (
                <p className="availability-empty-draft">
                  No exceptions added yet.
                </p>
              )}
              {overrideDrafts.length > 0 && (
                <ul
                  className="availability-date-drafts"
                  aria-label="Overrides to save"
                >
                  {overrideDrafts.map((range) => {
                    const label = overrideRangeLabel(range.from, range.through);
                    return (
                      <li key={range.from}>
                        <span>
                          <strong>{label}</strong>
                          <small>
                            {
                              overrideModes.find(
                                ([mode]) => mode === range.mode,
                              )?.[1]
                            }
                          </small>
                          {embedded && range.mode === "custom" && (
                            <small>
                              {describeOverrideHours(
                                range.hours,
                                data.locations,
                              )}
                            </small>
                          )}
                        </span>
                        <button
                          type="button"
                          className="availability-icon"
                          aria-label={`Edit override ${label}`}
                          onClick={() =>
                            setOverrideEditor({ range, replaces: range.from })
                          }
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="availability-icon"
                          aria-label={`Remove override ${label}`}
                          onClick={() => {
                            setOverrideDrafts(
                              overrideDrafts.filter((draft) => draft !== range),
                            );
                            clearFeedback();
                            if (embedded) addOverride.current?.focus();
                          }}
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {!embedded && (
              <aside className="availability-overrides">
                <header>
                  <h3>Saved exceptions</h3>
                  <div>
                    {overrideLink(
                      month.previous,
                      "Previous override month",
                      <ArrowLeft size={16} />,
                    )}
                    <strong>{month.label}</strong>
                    {overrideLink(
                      month.next,
                      "Next override month",
                      <ArrowRight size={16} />,
                    )}
                  </div>
                </header>
                {policy.dates.filter(
                  (d) => d.date >= month.from && d.date <= month.through,
                ).length ? (
                  <ul>
                    {policy.dates
                      .filter(
                        (d) => d.date >= month.from && d.date <= month.through,
                      )
                      .map((d) => (
                        <li key={d.date}>
                          <CalendarDays size={18} />
                          <span>
                            <strong>{dateLabel(d.date)}</strong>
                            <small>
                              {d.mode === "unavailable"
                                ? "All day unavailable"
                                : describeOverrideHours(
                                    d.hours,
                                    data.locations,
                                  )}
                            </small>
                          </span>
                          <button
                            type="button"
                            className="availability-icon"
                            aria-label={`Edit ${d.date}`}
                            disabled={d.date < today}
                            onClick={() => {
                              const staged = overrideDrafts.find(
                                ({ from, through }) =>
                                  d.date >= from && d.date <= through,
                              );
                              setOverrideEditor(
                                staged
                                  ? { range: staged, replaces: staged.from }
                                  : {
                                      range: {
                                        from: d.date,
                                        through: d.date,
                                        mode: d.mode,
                                        hours: d.hours,
                                      },
                                    },
                              );
                            }}
                          >
                            Edit
                          </button>
                        </li>
                      ))}
                  </ul>
                ) : (
                  <div className="availability-no-overrides">
                    <CalendarDays size={27} />
                    <strong>No exceptions this month</strong>
                    <p>
                      Your normal week applies unless a session already reserves
                      the time.
                    </p>
                  </div>
                )}
                <p className="availability-helper">
                  Future dates can be prepared now. Athletes see eligible times
                  only within the next 30 local dates.
                </p>
              </aside>
            )}
          </div>
        ) : (
          embedded && <div {...panelProps("dates")} hidden />
        )}
      </fieldset>
      <footer
        className={`availability-savebar${!embedded && (dirty || message) ? " is-floating" : ""}`}
        aria-label={embedded ? "Availability save summary" : undefined}
      >
        {embedded ? (
          <div>
            <strong>
              {weekDirty && dateCount > 0
                ? "Unsaved schedule and date overrides"
                : weekDirty
                  ? "Unsaved weekly changes"
                  : dateCount > 0
                    ? "Unsaved date overrides"
                    : "Availability summary"}
            </strong>
            <small>
              {hourCount === null
                ? "Review weekly hours"
                : `${hourCount} hour${hourCount === 1 ? "" : "s"} per week`}
            </small>
            <small aria-live="polite">
              {dateCount
                ? `${dateCount} date override${dateCount === 1 ? "" : "s"} to save`
                : "No date overrides to save"}
            </small>
            {firstOverride && (
              <small>
                {overrideRangeLabel(firstOverride.from, firstOverride.through)}
                {" · "}
                {overrideModes.find(([mode]) => mode === firstOverride.mode)?.[1]}
                {remainingRanges > 0 && ` · +${remainingRanges} more`}
              </small>
            )}
          </div>
        ) : (
          <div>
            <strong>
              {weekDirty && dateCount > 0
                ? "Unsaved schedule and date overrides"
                : weekDirty
                  ? "Unsaved weekly changes"
                  : dateCount > 0 || tab === "dates"
                    ? `${dateCount} date${dateCount === 1 ? "" : "s"} selected`
                    : "Your normal week"}
            </strong>
            <small>
              {tab === "weekly"
                ? `${hourCount ?? 0} hour${hourCount === 1 ? "" : "s"} per week · private sessions`
                : "Whole-day replacement · all venues"}
            </small>
          </div>
        )}
        <button
          type="button"
          className="button dark"
          disabled={disabled || !dirty}
          onClick={saveCurrent}
        >
          <Save size={16} />
          {busy === "save"
            ? "Saving…"
            : embedded
              ? "Save"
              : "Save availability"}
        </button>
      </footer>
      {savedImpact && (
        <div className="availability-saved-impact">
          <h3>Saved change</h3>
          <RetainedSessions result={savedImpact} preview={false} />
        </div>
      )}
      {overrideEditor && (
        <AvailabilityOverrideDialog
          today={today}
          initialDate={initialDate}
          initialRange={overrideEditor.range}
          editing={!!overrideEditor.range}
          locations={data.locations}
          week={week}
          onAdd={stageOverride}
          onClose={() => setOverrideEditor(null)}
        />
      )}
      {copy && (
        <AvailabilityDialog
          title={`Copy ${AVAILABILITY_DAYS[copy.source]} hours`}
          onClose={() => setCopy(null)}
        >
          <p>
            Choose target days. Their existing hours will be replaced in this
            draft.
          </p>
          <div className="availability-copy-days">
            {AVAILABILITY_DAYS.map(
              (day, i) =>
                i !== copy.source && (
                  <label key={day}>
                    <input
                      type="checkbox"
                      checked={copy.targets.includes(i)}
                      onChange={(e) =>
                        setCopy({
                          ...copy,
                          targets: e.target.checked
                            ? [...copy.targets, i]
                            : copy.targets.filter((n) => n !== i),
                        })
                      }
                    />
                    {day}
                    {week[i].length > 0 && <small>Has assigned hours</small>}
                  </label>
                ),
            )}
          </div>
          {copy.targets.some((i) => week[i].length > 0) && (
            <p className="availability-notice">
              Replace existing hours on{" "}
              {copy.targets
                .filter((i) => week[i].length > 0)
                .map((i) => AVAILABILITY_DAYS[i])
                .join(", ")}
              ? This applies only after you confirm below, then save the week.
            </p>
          )}
          <div className="availability-dialog-actions">
            <button className="button secondary" onClick={() => setCopy(null)}>
              Cancel
            </button>
            <button
              className="button dark"
              disabled={!copy.targets.length}
              onClick={() => {
                setWeek(copyAvailabilityDay(week, copy.source, copy.targets));
                setCopy(null);
                clearFeedback();
              }}
            >
              Replace selected days
            </button>
          </div>
        </AvailabilityDialog>
      )}
      {navigation && (
        <AvailabilityDialog
          title={
            uncertain
              ? "Save outcome is unverified"
              : "Unsaved availability changes"
          }
          onClose={() => {
            setNavigation(null);
            afterSave.current = null;
          }}
        >
          <p>
            {uncertain
              ? "This save may already have been applied. Verify it before leaving, or leave without assuming it failed."
              : "Save your changes, discard this draft, or stay here to keep editing."}
          </p>
          <div className="availability-dialog-actions">
            <button
              className="button secondary"
              onClick={() => setNavigation(null)}
            >
              Keep editing
            </button>
            <button
              className="button secondary"
              onClick={() => {
                const move = navigation;
                setNavigation(null);
                resetDrafts();
                bypass.current = true;
                move();
                bypass.current = false;
              }}
            >
              {uncertain ? "Leave without verifying" : "Discard changes"}
            </button>
            <button
              className="button dark"
              onClick={() => {
                afterSave.current = navigation;
                setNavigation(null);
                if (uncertain) void save(uncertain);
                else saveCurrent();
              }}
            >
              {uncertain ? "Verify save" : "Save and continue"}
            </button>
          </div>
        </AvailabilityDialog>
      )}
    </section>
  );
}
