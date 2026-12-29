import "server-only";
import type { AssistantToolResult } from "@/domain/assistant";
import {
  clientFields,
  parseClientCommand,
  parseInvitationCommand,
  type ExternalClient,
} from "@/domain/external-clients";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import {
  externalClientDetail,
  externalClientsPage,
} from "@/server/db/external-clients/repository";
import { AssistantError } from "../contracts";
import {
  type Plan,
  needs,
  resolve,
  isResult,
  mentioned,
  named,
  assistantTargetExact,
  nameExact,
  emailExact,
} from "./intent";
import type { PreparationContext } from "./preparation";

export async function contacts(tx: ActorDatabaseTransaction) {
  const items: ExternalClient[] = [];
  let after: string | null = null;
  for (let page = 0; page < 50; page++) {
    const result = await externalClientsPage(tx, after);
    items.push(...result.items);
    after = result.next;
    if (!after) return items;
  }
  throw new AssistantError("unavailable");
}
export async function prepareClientOrInvitation({
  tx,
  family,
  args,
  operation,
  intent,
  plan,
  clarify,
}: PreparationContext): Promise<Plan | AssistantToolResult> {
  const all = await contacts(tx),
    target =
      args.action === "create"
        ? null
        : resolve(all, args.target, (row) => row.name, args.matchEmail);
  if (isResult(target)) return target;
  if (
    target &&
    !assistantTargetExact(
      intent.direct ? intent.latest : intent.all,
      target,
      all,
      (row) => row.name,
    )
  )
    return clarify(all, target, (row) => row.name);
  if (family === "external-athletes") {
    if (
      args.action === "create" &&
      (args.target !== null ||
        args.matchEmail !== null ||
        args.clearEmail !== false)
    )
      return needs(
        "Choose a new external athlete or an edit to an existing record.",
      );
    if (
      args.action === "update" &&
      args.name === null &&
      args.email === null &&
      args.clearEmail === false
    )
      return needs("Specify the athlete’s name/email change.");
    if (args.clearEmail === true && args.email !== null)
      return needs("Choose an email to save or clear it, rather than both.");
    const name = args.name ?? target?.name,
      email =
        args.clearEmail === true ? null : (args.email ?? target?.email ?? null);
    if (
      !name ||
      (args.name !== null && !mentioned(intent.all, args.name)) ||
      (args.email !== null && !emailExact(intent.all, args.email))
    )
      return needs(
        "Provide the athlete’s exact name and any email you want to save. Email is optional when adding an athlete.",
      );
    if (
      args.clearEmail === true &&
      !/\b(?:clear|remove|delete)\b.*\bemail\b/i.test(intent.all)
    )
      return needs("Ask explicitly to clear the saved email.");
    const fields = clientFields({ name, email });
    if (!fields) return needs("Use a valid name and optional email address.");
    const command = {
      action: args.action,
      operationId: operation,
      ...(target ? { id: target.id, revision: target.revision } : {}),
      ...fields,
    };
    if (!parseClientCommand(command))
      return needs("Review this external athlete’s fields before saving.");
    return plan(
      command,
      `${target ? "Update" : "Add"} external athlete “${fields.name}”, ${email ? "email " + email : "without an email"}. This does not create an account, claim history or send an invitation.`,
      (!!target && !named(intent.latest, target)) ||
        (args.name !== null && !nameExact(intent.latest, args.name, family)) ||
        (args.email !== null && !emailExact(intent.latest, args.email)) ||
        [args.name, args.email]
          .filter((v) => v !== null)
          .some((v) => !mentioned(intent.latest, v)) ||
        args.clearEmail === true,
    );
  }
  const details = await externalClientDetail(tx, target!.id, 0),
    action = String(args.action);
  if (
    intent.direct &&
    !new RegExp(
      action === "send" ? "\\b(?:invite|send)\\b" : `\\b${action}\\b`,
      "i",
    ).test(intent.all)
  )
    return needs(`Ask explicitly to ${action} this invitation.`);
  if (action !== "revoke" && !target!.email)
    return needs(
      "Save an email for this external athlete before inviting them.",
    );
  const command = {
    action,
    operationId: operation,
    externalClientId: target!.id,
    clientRevision: target!.revision,
    expectedInvitationId: details.invitation?.id ?? null,
    expectedRevision: details.invitation?.revision ?? null,
  };
  if (!parseInvitationCommand(command))
    return needs("Reload the current invitation before making this change.");
  return plan(
    command,
    `${action === "revoke" ? "Revoke" : "Queue " + (action === "resend" ? "a replacement" : "an")} invitation for “${target!.name}”${action === "revoke" ? "" : " at saved email " + target!.email}. Delivery, recipient acceptance and history claim remain separate.`,
    !named(intent.latest, target!) ||
      !new RegExp(
        action === "send" ? "\\b(?:invite|send)\\b" : `\\b${action}\\b`,
        "i",
      ).test(intent.latest),
  );
}
