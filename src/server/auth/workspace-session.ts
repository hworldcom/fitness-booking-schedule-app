import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import {
  usingDatabaseConnection,
  type DatabaseConnection,
} from "@/server/db/client";

export type SessionWorkspace = "personal" | "studio";
export const workspaceProof = /^[A-Za-z0-9_-]{43}$/;
export const workspaceChallenge = /^[0-9a-f]{64}$/;

// Only the existing booking operations explicitly enter this scope for page POSTs.
export const personalBookingAction = new AsyncLocalStorage<true>();

export function newWorkspaceProof() {
  return randomBytes(32).toString("base64url");
}

export function workspaceDigest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function issueWorkspaceSession(
  workspace: SessionWorkspace,
  subject: string,
  session: string,
  proof: string,
  challenge: string,
) {
  return usingDatabaseConnection(async ({ queryClient }) => {
    const [row] = await queryClient<{ issued: boolean }[]>`
      select app.issue_workspace_session_handoff(
        ${subject}::uuid, ${session}::uuid, ${workspace}, ${workspaceDigest(proof)}, ${challenge}
      ) as issued`;
    return row.issued;
  });
}

export function redeemWorkspaceSession(
  workspace: SessionWorkspace,
  proof: string,
  browser: string,
  session: string,
) {
  return usingDatabaseConnection(async ({ queryClient }) => {
    const [row] = await queryClient<{ redeemed: boolean }[]>`
      select app.redeem_workspace_session_handoff(
        ${workspace}, ${workspaceDigest(proof)}, ${workspaceDigest(browser)}, ${workspaceDigest(session)}
      ) as redeemed`;
    return row.redeemed;
  });
}

type WorkspaceGrantRow = {
  auth_user_id: string;
  source_session_id: string;
  email: string;
  expires_at_seconds: number;
};

export function readWorkspaceSession(
  workspace: SessionWorkspace,
  value: string | undefined,
  connection?: DatabaseConnection,
) {
  if (!value || !workspaceProof.test(value)) return Promise.resolve(null);
  const digest = workspaceDigest(value);
  return usingDatabaseConnection(async ({ queryClient }) => {
    // Preserve the Personal routine on databases that have not yet installed Studio.
    const grant =
      workspace === "studio"
        ? queryClient`app.read_studio_workspace_session(${digest})`
        : queryClient`app.read_personal_workspace_session(${digest})`;
    const [row] = await queryClient<WorkspaceGrantRow[]>`
      select auth_user_id, source_session_id, email,
        extract(epoch from expires_at)::double precision as expires_at_seconds
      from ${grant}
    `;
    return row ?? null;
  }, connection);
}

export async function revokeWorkspaceSession(
  workspace: SessionWorkspace,
  value: string | undefined,
) {
  if (!value || !workspaceProof.test(value)) return;
  const digest = workspaceDigest(value);
  await usingDatabaseConnection(async ({ queryClient }) => {
    if (workspace === "studio") {
      await queryClient`select app.revoke_studio_workspace_session(${digest})`;
    } else {
      await queryClient`select app.revoke_personal_workspace_session(${digest})`;
    }
  });
}
