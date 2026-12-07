import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { databaseRuntimeConfig } from "./env";
import * as schema from "./schema";

export function createDatabaseConnection(config = databaseRuntimeConfig()) {
  const queryClient = postgres(config.connectionString, {
    max: 1,
    prepare: false,
    ssl: config.ssl,
  });

  return {
    db: drizzle(queryClient, { schema }),
    queryClient,
  };
}

export type DatabaseConnection = ReturnType<typeof createDatabaseConnection>;

// The request owns a borrowed client; only the owner closes it. Existing
// withDatabaseConnection callers retain their original lifetime semantics.
export function usingDatabaseConnection<T>(
  work: (connection: DatabaseConnection) => Promise<T>,
  connection?: DatabaseConnection,
) {
  return connection ? work(connection) : withDatabaseConnection(work);
}

export async function withDatabaseConnection<T>(
  work: (connection: DatabaseConnection) => Promise<T>,
  connection?: DatabaseConnection,
) {
  const ownedConnection = connection ?? createDatabaseConnection();
  try {
    return await work(ownedConnection);
  } finally {
    await ownedConnection.queryClient.end({ timeout: 1 });
  }
}
