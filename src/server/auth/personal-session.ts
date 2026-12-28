import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import {
  usingDatabaseConnection,
  type DatabaseConnection,
} from "@/server/db/client";

export const personalProof = /^[A-Za-z0-9_-]{43}$/;
export const personalChallenge = /^[0-9a-f]{64}$/;

// Only the existing booking operations explicitly enter this scope for page POSTs.
export const personalBookingAction = new AsyncLocalStorage<true>();

export function newPersonalProof() {
  return randomBytes(32).toString("base64url");
}

export function personalDigest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function issuePersonalSession(
  subject: string,
  session: string,
  proof: string,
  challenge: string,
) {
  return usingDatabaseConnection(async ({ queryClient }) => {
    const [row] = await queryClient<{ issued: boolean }[]>`
      select app.issue_workspace_session_handoff(
        ${subject}::uuid, ${session}::uuid, 'personal', ${personalDigest(proof)}, ${challenge}
      ) as issued`;
    return row.issued;
  });
}

export function redeemPersonalSession(
  proof: string,
  browser: string,
  session: string,
) {
  return usingDatabaseConnection(async ({ queryClient }) => {
    const [row] = await queryClient<{ redeemed: boolean }[]>`
      select app.redeem_workspace_session_handoff(
        'personal', ${personalDigest(proof)}, ${personalDigest(browser)}, ${personalDigest(session)}
      ) as redeemed`;
    return row.redeemed;
  });
}

export function readPersonalSession(
  value: string | undefined,
  connection?: DatabaseConnection,
) {
  if (!value || !personalProof.test(value)) return Promise.resolve(null);
  return usingDatabaseConnection(async ({ queryClient }) => {
    const [row] = await queryClient<
      {
        auth_user_id: string;
        source_session_id: string;
        email: string;
        expires_at_seconds: number;
      }[]
    >`
      select auth_user_id, source_session_id, email,
        extract(epoch from expires_at)::double precision as expires_at_seconds
      from app.read_personal_workspace_session(${personalDigest(value)})
    `;
    return row ?? null;
  }, connection);
}

export async function revokePersonalSession(value: string | undefined) {
  if (!value || !personalProof.test(value)) return;
  await usingDatabaseConnection(async ({ queryClient }) => {
    await queryClient`select app.revoke_personal_workspace_session(${personalDigest(value)})`;
  });
}
