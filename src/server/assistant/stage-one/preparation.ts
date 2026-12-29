import "server-only";
import { type AssistantJson, type AssistantRequest } from "@/domain/assistant";
import type { CoachProjection } from "@/domain/coaches";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import type { AssistantPrincipal } from "../contracts";
import {
  type Args,
  type Family,
  type Plan,
  needs,
  data,
  resolve,
  isResult,
  assistantIntent,
  assistantTargetExact,
} from "./intent";

type PreparationInput = {
  tx: ActorDatabaseTransaction;
  principal: AssistantPrincipal;
  coach: CoachProjection;
  family: Family;
  args: Args;
  request: AssistantRequest;
  operation: string;
  intent: ReturnType<typeof assistantIntent>;
  active: CoachProjection["locations"];
};

export function preparationContext(input: PreparationInput) {
  const { family, args, intent } = input;
  const requestedAction = String(args.action ?? args.mode);
  const actionWords: Record<string, RegExp> = {
    create: /\b(?:create|add)\b/i,
    edit: /\b(?:edit|update|rename|change|set|make|clear)\b/i,
    update: /\b(?:edit|update|rename|change|set|make|clear|remove)\b/i,
    archive: /\barchive\b/i,
    restore: /\brestore\b/i,
    defaults: /\bdefaults?\b/i,
    "set-primary": /\b(?:primary|main)\b/i,
    deactivate: /\b(?:deactivate|remove)\b/i,
    send: /\b(?:invite|send)\b/i,
    resend: /\bresend\b/i,
    revoke: /\brevoke\b/i,
    unavailable: /\b(?:off|unavailable)\b/i,
    custom: /\b(?:hours|availability)\b/i,
    weekly: /\b(?:hours|availability|off|unavailable)\b/i,
  };
  const exactAction =
    actionWords[requestedAction]?.test(intent.latest) ?? false;
  const plan = (command: unknown, summary: string, review = false): Plan => ({
    family,
    command: data(command) as Args,
    summary: summary.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " "),
    review: review || !intent.direct || !exactAction,
  });
  const clarify = <T extends { id: string }>(
    items: readonly T[],
    target: T,
    label: (row: T) => string,
  ) => {
    const choices = resolve(items, label(target), label);
    return isResult(choices)
      ? choices
      : needs("Choose the exact saved record before continuing.");
  };
  const selected = <T extends { id: string; publicName: string }>(
    items: readonly T[],
    name: AssistantJson,
  ) => {
    const target = resolve(items, name, (row) => row.publicName);
    return isResult(target) ||
      assistantTargetExact(
        intent.direct ? intent.latest : intent.all,
        target,
        items,
        (row) => row.publicName,
        false,
      )
      ? target
      : clarify(items, target, (row) => row.publicName);
  };

  return { ...input, plan, clarify, selected };
}
export type PreparationContext = ReturnType<typeof preparationContext>;
