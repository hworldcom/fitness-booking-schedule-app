import "server-only";

import { withDatabaseConnection } from "../client";
import { usingDatabaseConnection, type DatabaseConnection } from "../client";
import type { RegistrationProfileInput } from "@/auth/registration-profile";

type ApplicationIdentityRow = Readonly<{
  identity_profile_id: string;
  identity_profile_slug: string;
  identity_display_name: string;
  identity_run_id: string;
  identity_run_slug: string;
  identity_run_name: string;
  identity_role: string;
}>;

export type ApplicationIdentityRecord = Readonly<{
  profileId: string;
  profileSlug: string;
  displayName: string;
  runId: string;
  runSlug: string;
  runName: string;
  role: string;
}>;

export class ApplicationIdentityConflictError extends Error {
  constructor() {
    super("Application profile enrollment conflicts with existing state.");
    this.name = "ApplicationIdentityConflictError";
  }
}

export class UsernameTakenError extends Error {}

function mapIdentity(row: ApplicationIdentityRow): ApplicationIdentityRecord {
  return Object.freeze({
    profileId: row.identity_profile_id,
    profileSlug: row.identity_profile_slug,
    displayName: row.identity_display_name,
    runId: row.identity_run_id,
    runSlug: row.identity_run_slug,
    runName: row.identity_run_name,
    role: row.identity_role,
  });
}

function isIdentityConflict(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P0001"
  );
}

async function oneIdentity(
  work: () => Promise<ApplicationIdentityRow[]>,
): Promise<ApplicationIdentityRecord | null> {
  try {
    const rows = await work();
    if (rows.length > 1) throw new ApplicationIdentityConflictError();
    return rows[0] ? mapIdentity(rows[0]) : null;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505" &&
      "constraint_name" in error &&
      error.constraint_name === "account_username_unique"
    )
      throw new UsernameTakenError();
    if (isIdentityConflict(error)) {
      throw new ApplicationIdentityConflictError();
    }
    throw error;
  }
}

export function completeApplicationRegistration(
  authUserId: string,
  input: RegistrationProfileInput,
) {
  return withDatabaseConnection(({ queryClient }) =>
    oneIdentity(
      () => queryClient<ApplicationIdentityRow[]>`
      select * from app.enroll_application_identity(
        ${authUserId}::uuid, ${input.displayName}::text,
        ${input.fullName}::text, ${input.username}::text
      )
    `,
    ),
  );
}

export function enrollApplicationProfile(
  authUserId: string,
  displayName: string,
) {
  return withDatabaseConnection(({ queryClient }) =>
    oneIdentity(
      () => queryClient<ApplicationIdentityRow[]>`
        select *
        from app.enroll_application_identity(
          ${authUserId}::uuid,
          ${displayName}::text
        )
      `,
    ),
  );
}

export function currentApplicationProfile(
  authUserId: string,
  connection?: DatabaseConnection,
) {
  return usingDatabaseConnection(
    ({ queryClient }) =>
      oneIdentity(
        () => queryClient<ApplicationIdentityRow[]>`
        select *
        from app.current_application_identity(${authUserId}::uuid)
      `,
      ),
    connection,
  );
}

export function currentOrdinaryApplicationProfile(
  authUserId: string,
  authSessionId: string,
  connection: DatabaseConnection,
) {
  return oneIdentity(
    () => connection.queryClient<ApplicationIdentityRow[]>`
    with ordinary_session as materialized (
      select ${authUserId}::uuid as subject
      where app.current_application_auth_purpose(
        ${authUserId}::uuid, ${authSessionId}::uuid
      ) = 'ordinary'
    )
    select identity.* from ordinary_session
    cross join lateral app.current_application_identity(ordinary_session.subject) identity
  `,
  );
}
