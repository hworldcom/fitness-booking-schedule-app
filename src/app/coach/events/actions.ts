"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  coachEventHref,
  ownerEventId,
  parseOwnerForm,
  submittedDraftValues,
  type DraftFormState,
} from "@/events/owner-form";
import { submitGroupDraft } from "@/server/group-sessions/direct-submission";
import {
  ownedGroupEvent,
  changeOwnedGroupEvent,
} from "@/server/group-sessions/owner-service";

function refreshEvents() {
  for (const path of [
    "/coach",
    "/coach/events",
    "/explore",
    "/sessions/groups",
  ])
    revalidatePath(path);
  revalidatePath("/coach/events/[id]", "page");
  revalidatePath("/coach/events/[id]/edit", "page");
  revalidatePath("/events/[slug]", "page");
}
export async function saveCoachEventDraftAction(
  previous: DraftFormState,
  form: FormData,
): Promise<DraftFormState> {
  if (
    !previous ||
    typeof previous !== "object" ||
    Array.isArray(previous) ||
    (previous.pending &&
      (typeof previous.pending !== "object" || Array.isArray(previous.pending)))
  )
    return { issue: "invalid" };
  if (!(form instanceof FormData)) return { issue: "invalid" };
  const photoStage = form.get("photoStage") === "yes";
  const resumed =
    !!previous.pending ||
    (photoStage && form.get("resumePhotoStage") === "yes");
  form.delete("photoStage");
  form.delete("resumePhotoStage");

  if (previous.pending) {
    if (
      Object.keys(previous.pending).length > 25 ||
      Object.values(previous.pending).some(
        (v) => typeof v !== "string" || v.length > 5000,
      )
    )
      return { issue: "invalid" };
    form = new FormData();
    for (const [key, value] of Object.entries(previous.pending))
      form.set(key, value);
  }
  if (!(form instanceof FormData) || form.getAll("submission").length > 1)
    return { issue: "invalid" };
  const mode = form.get("submission") ?? "draft";
  if (mode !== "draft" && mode !== "submit")
    return { issue: "invalid", values: submittedDraftValues(form) };
  const snapshot = Object.fromEntries(
    [...form.entries()].filter(([key]) => !key.startsWith("$ACTION_")),
  ) as Record<string, string>;
  form.delete("submission");
  const parsed = parseOwnerForm(form);
  if (
    !parsed ||
    parsed.command.action !== "save-draft" ||
    (photoStage && parsed.command.args.expectedRevision !== null)
  )
    return { issue: "invalid", values: submittedDraftValues(form) };
  const result = await submitGroupDraft(
    parsed.command,
    parsed.scope,
    photoStage ? "draft" : mode,
    resumed,
    { change: changeOwnedGroupEvent, read: ownedGroupEvent },
    photoStage,
  );
  if (!result.issue) {
    if (photoStage) return { issue: null, photoRevision: result.revision };
    refreshEvents();
    redirect(
      `${coachEventHref(parsed.command.args.id)}${mode === "submit" ? "?published=1" : ""}`,
    );
  }
  const denied = ["actor-changed", "forbidden", "signed-out"].includes(
    result.issue,
  );
  return {
    issue: result.issue,
    ...(!denied
      ? {
          values: submittedDraftValues(form),
          ...(result.pending ? { pending: snapshot } : {}),
          ...(result.revision && !result.pending
            ? { revision: result.revision }
            : {}),
        }
      : {}),
  };
}
async function coachEventDecisionDestination(form: FormData): Promise<string> {
  const parsed = form instanceof FormData ? parseOwnerForm(form) : null;
  const id =
    form instanceof FormData
      ? ownerEventId(String(form.get("sessionId") ?? ""))
      : null;
  if (!parsed || parsed.command.action === "save-draft")
    return id ? `${coachEventHref(id)}?issue=invalid` : "/coach/events";
  const result = await changeOwnedGroupEvent(parsed.command, parsed.scope);
  if (result.status !== "ready")
    return `${coachEventHref(parsed.command.args.id)}?issue=${result.status === "preview" ? "unavailable" : result.status}`;
  refreshEvents();
  if (result.value.outcome === "deleted") return "/coach/events";
  if (
    ["published", "confirmed", "cancelled", "approved", "declined"].includes(
      result.value.outcome,
    )
  )
    return `${coachEventHref(parsed.command.args.id)}${result.value.outcome === "published" ? "?published=1" : ""}`;
  const issue =
    "reason" in result.value && result.value.reason
      ? result.value.reason
      : result.value.outcome === "forbidden"
        ? "forbidden"
        : "conflict";
  return `${coachEventHref(parsed.command.args.id)}?issue=${issue}`;
}

export async function decideCoachEventAction(form: FormData): Promise<void> {
  redirect(await coachEventDecisionDestination(form));
}

export async function publishCoachActivityWithPhotos(
  id: string,
  scope: string,
  revision: number,
): Promise<string> {
  const form = new FormData();
  form.set("intent", "publish");
  form.set("sessionId", id);
  form.set("actorScope", scope);
  form.set("revision", String(revision));
  form.set("acknowledge", "yes");
  return coachEventDecisionDestination(form);
}
