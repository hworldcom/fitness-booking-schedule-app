import { groupPriceMode, type GroupSession } from "@/domain/group-sessions";
import type { OwnerMutation } from "@/events/contracts";
import { sameGroupRecurrence } from "@/domain/group-recurrence";
type Draft = Extract<OwnerMutation, { action: "save-draft" }>;
type Reply = {
  status: string;
  context?: { scope: string };
  value?: { outcome?: string; reason?: string | null; session?: GroupSession };
};
type Port = {
  change: (command: OwnerMutation, scope: string) => Promise<Reply>;
  read: (id: string) => Promise<Reply>;
};
export function sameGroupDraft(session: GroupSession, draft: Draft) {
  const a = draft.args;
  return (
    session.id === a.id &&
    session.title === a.title.trim() &&
    session.description === a.description.trim() &&
    session.discipline === a.discipline &&
    session.intendedLevel === a.intendedLevel.trim() &&
    session.venue.id === a.locationId &&
    Date.parse(session.startsAt) === Date.parse(a.startsAt) &&
    Date.parse(session.endsAt) === Date.parse(a.endsAt) &&
    Date.parse(session.decisionDeadlineAt) ===
      Date.parse(a.decisionDeadlineAt) &&
    session.minimumParticipants === a.minimumParticipants &&
    session.maximumParticipants === a.maximumParticipants &&
    session.priceCents === a.priceCents &&
    groupPriceMode(session.priceCents, session.priceMode) ===
      groupPriceMode(a.priceCents, a.priceMode) &&
    (a.audience === undefined ||
      (session.audience ?? "everyone") === a.audience) &&
    (a.recurrence === undefined ||
      sameGroupRecurrence(session.recurrence, a.recurrence)) &&
    (session.sessionType?.id ?? null) === (a.sessionTypeId ?? null)
  );
}
export async function submitGroupDraft(
  draft: Draft,
  scope: string,
  mode: "draft" | "submit",
  resume: boolean,
  port: Port,
  forPhotos = false,
) {
  let session: GroupSession | undefined;
  try {
    if (resume) {
      const current = await port.read(draft.args.id);
      if (current.status === "ready") {
        if (current.context?.scope !== scope)
          return { issue: "actor-changed", pending: false };
        session = current.value?.session;
        if (!session || !sameGroupDraft(session, draft))
          return { issue: "conflict", pending: false };
        if (forPhotos && (session.publishedAt || session.revision !== 1))
          return { issue: "conflict", pending: false };
        if (mode === "draft" || session.publishedAt)
          return { issue: null, pending: false, ...(forPhotos ? { revision: session.revision } : {}) };
        const expectedSavedRevision = (draft.args.expectedRevision ?? 0) + 1;
        if (session.revision !== expectedSavedRevision)
          return { issue: "conflict", pending: false };
      } else if (current.status !== "conflict")
        return {
          issue: current.status,
          pending: current.status === "unavailable",
        };
    }
    if (!session) {
      const endpoints = ["startsAt", "endsAt"] as const;
      const offGrid = endpoints.filter(
        (endpoint) => Date.parse(draft.args[endpoint]) % 900_000 !== 0,
      );
      if (offGrid.length) {
        if (draft.args.expectedRevision === null)
          return { issue: "invalid", pending: false };
        const current = await port.read(draft.args.id).catch(() => null);
        if (!current) return { issue: "unavailable", pending: false };
        if (current.status !== "ready")
          return {
            issue: current.status,
            pending: false,
          };
        if (current.context?.scope !== scope)
          return { issue: "actor-changed", pending: false };
        const saved = current.value?.session;
        if (!saved || saved.revision !== draft.args.expectedRevision)
          return { issue: "conflict", pending: false };
        if (
          offGrid.some(
            (endpoint) =>
              Date.parse(draft.args[endpoint]) !== Date.parse(saved[endpoint]),
          )
        )
          return { issue: "invalid", pending: false };
      }
      const saved = await port.change(draft, scope);
      if (saved.status !== "ready")
        return { issue: saved.status, pending: saved.status === "unavailable" };
      session = saved.value?.session;
      if (saved.value?.outcome !== "saved" || !session)
        return {
          issue: saved.value?.reason ?? saved.value?.outcome ?? "unavailable",
          pending:
            !saved.value?.outcome || saved.value.outcome === "unavailable",
        };
    }
    if (mode === "draft")
      return { issue: null, pending: false, ...(forPhotos ? { revision: session.revision } : {}) };
    const result = await port.change(
      {
        action: "publish",
        args: { id: session.id, expectedRevision: session.revision },
      },
      scope,
    );
    if (result.status === "ready" && result.value?.outcome === "published")
      return { issue: null, pending: false };
    return {
      issue:
        result.status === "ready"
          ? (result.value?.reason ?? result.value?.outcome ?? "conflict")
          : result.status,
      pending:
        result.status === "unavailable" ||
        result.value?.outcome === "unavailable",
      revision: session.revision,
    };
  } catch {
    return { issue: "unavailable", pending: true };
  }
}
