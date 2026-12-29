import "server-only";
import { sql } from "drizzle-orm";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import {
  parseOwnedGymApplication,
  parsePublicGymCommunity,
  type GymApplicationInput,
} from "@/domain/gym-community";
import type { ActorDatabaseTransaction } from "@/server/db/authorization/repository";
import { withDatabaseConnection } from "@/server/db/client";

export async function ownedGymApplicationRecord(tx: ActorDatabaseTransaction) {
  const [row] = await tx.execute<{ value: unknown }>(
    sql`select app.current_owned_gym_application() as value`,
  );
  return parseOwnedGymApplication(row.value);
}

export async function saveGymApplicationRecord(
  tx: ActorDatabaseTransaction,
  input: GymApplicationInput,
) {
  const disciplines = sql.join(
    input.disciplines.map((discipline) => sql`${discipline}::text`),
    sql`, `,
  );
  const [row] = await tx.execute<{
    value: unknown;
  }>(sql`select app.save_owned_gym_application(${input.expectedRevision},
    ${input.name}, ${input.description}, array[${disciplines}], ${input.locationLabel},
    ${input.latitude}::numeric, ${input.longitude}::numeric, ${input.phoneNumber}) as value`);
  return parseOwnedGymApplication(row.value);
}

export async function setGymPublicationRecord(
  tx: ActorDatabaseTransaction,
  revision: number,
  published: boolean,
) {
  const [row] = await tx.execute<{ value: unknown }>(
    sql`select app.set_owned_gym_publication(${revision}, ${published}) as value`,
  );
  return parseOwnedGymApplication(row.value);
}

export async function publicGymRecords(
  id: string | null,
  after: string | null,
  limit: number,
) {
  return withDatabaseConnection(async ({ db }) => {
    const rows = await db.execute<{ value: unknown }>(
      sql`select value from app.public_gym_communities(${id}::uuid, ${after}::uuid, ${limit}) value`,
    );
    return rows.map(({ value }) => parsePublicGymCommunity(value));
  });
}

export async function publicGymBySlugRecord(slug: string) {
  return withDatabaseConnection(async ({ db }) => {
    const [row] = await db.execute<{ value: unknown }>(
      sql`select value from app.public_gym_community_by_slug(${slug}) value`,
    );
    return row ? parsePublicGymCommunity(row.value) : null;
  });
}

export async function publicGymActivityRecords({
  dates,
  categories,
  minimumCents,
  maximumCents,
  after,
  kind,
}: {
  dates: readonly string[];
  categories: readonly string[];
  minimumCents: number;
  maximumCents: number | null;
  after: { startsAt: string; id: string } | null;
  kind: "class" | "event" | null;
}) {
  return withDatabaseConnection(async ({ db }) => {
    const dateValues = sql.join(
      dates.map((date) => sql`${date}::date`),
      sql`, `,
    );
    const categoryValues = sql.join(
      categories.map((category) => sql`${category}::text`),
      sql`, `,
    );
    const rows = await db.execute<{
      value: {
        id: string;
        name: string;
        instructor: string;
        kind: "class" | "event";
        description: string;
        startsAt: string;
        amountCents: number;
        gym: unknown;
      };
    }>(sql`select value from app.public_gym_activities(
      array[${dateValues}]::date[], array[${categoryValues}]::text[],
      ${minimumCents}, ${maximumCents}, ${after?.startsAt ?? null}::timestamptz, ${after?.id ?? null}::uuid, ${kind}::text
    ) value`);
    return rows.map(({ value }) => {
      if (
        !isCanonicalUuid(value.id) ||
        !Number.isFinite(Date.parse(value.startsAt))
      )
        throw new Error("Invalid gym class projection.");
      return { ...value, gym: parsePublicGymCommunity(value.gym) };
    });
  });
}
