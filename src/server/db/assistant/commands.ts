import "server-only";
import { sql } from "drizzle-orm";
import type { AssistantJson } from "@/domain/assistant";
import type { ActorDatabaseTransaction } from "../authorization/repository";
export async function assistantCoachCommandRecord(
  tx: ActorDatabaseTransaction,
  mode: string,
  operation: string | null,
  family: string | null,
  args: Record<string, AssistantJson> | null,
) {
  const rows = await tx.execute<{ value: unknown }>(
    sql`select app.assistant_coach_command(${mode},${operation}::uuid,${family},${args === null ? null : JSON.stringify(args)}::jsonb) value`,
  );
  if (rows.length !== 1) throw Error("Assistant command result unavailable.");
  return rows[0].value;
}
