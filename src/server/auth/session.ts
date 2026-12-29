import "server-only";
import { createHash } from "node:crypto";

import { cookies, headers } from "next/headers";
import {
  PERSONAL_POST_HEADER,
  personalPilotConfiguration,
} from "@/server/personal-pilot-config";
import { studioPilotConfiguration } from "@/server/studio-pilot-config";
import { workspaceHandoffForHost } from "./workspace-handoff-config";
import {
  personalBookingAction,
  readWorkspaceSession,
} from "./workspace-session";

import type { AuthError } from "@supabase/supabase-js";
import {
  DISABLED_AUTH_SESSION,
  SIGNED_OUT_AUTH_SESSION,
  UNAVAILABLE_AUTH_SESSION,
  type AuthSessionSnapshot,
} from "@/auth/contracts";
import { normalizeEmail } from "@/auth/email";
import { latestEmailOtpAuthenticationAt } from "@/auth/reauthentication";
import { serverAuthClient } from "./client";
import { currentApplicationAuthPurpose } from "@/server/db/auth/repository";
import type { DatabaseConnection } from "@/server/db/client";

export type VerifiedAuthContext = Readonly<{
  session: AuthSessionSnapshot;
  authSessionId: string | null;
  emailOtpAuthenticatedAt: number | null;
}>;

function normalizedAuthSessionId(value: unknown) {
  if (typeof value !== "string") return null;
  const normalized = value.toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    normalized,
  )
    ? normalized
    : null;
}

function isMissingSession(error: AuthError) {
  return (
    error.name === "AuthSessionMissingError" ||
    [
      "session_not_found",
      "session_expired",
      "refresh_token_not_found",
      "refresh_token_already_used",
      "bad_jwt",
      "user_not_found",
    ].includes(error.code ?? "") ||
    error.message.toLowerCase().includes("session missing")
  );
}

// Adapter-only proof inspection. Application services use verifiedAuthContext.
export async function verifiedProviderContext(
  providedClient?: Awaited<ReturnType<typeof serverAuthClient>>,
): Promise<VerifiedAuthContext> {
  try {
    const client = providedClient ?? (await serverAuthClient());
    if (!client) {
      return Object.freeze({
        session: DISABLED_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }

    const claimsResult = await client.auth.getClaims();
    if (claimsResult.error) {
      return Object.freeze({
        session: isMissingSession(claimsResult.error)
          ? SIGNED_OUT_AUTH_SESSION
          : UNAVAILABLE_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }

    const claims = claimsResult.data?.claims;
    const subject = claims?.sub;
    if (typeof subject !== "string" || !subject) {
      return Object.freeze({
        session: SIGNED_OUT_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }

    const userResult = await client.auth.getUser();
    if (userResult.error || !userResult.data.user) {
      return Object.freeze({
        session:
          userResult.error && isMissingSession(userResult.error)
            ? SIGNED_OUT_AUTH_SESSION
            : UNAVAILABLE_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }
    if (userResult.data.user.id !== subject) {
      return Object.freeze({
        session: UNAVAILABLE_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }

    const user = userResult.data.user;
    const email = normalizeEmail(user.email);
    const hasVerifiedEmailIdentity =
      typeof user.email_confirmed_at === "string" &&
      user.identities?.some(
        (identity) =>
          identity.provider === "email" || identity.provider === "google",
      ) === true;
    if (!email || !hasVerifiedEmailIdentity) {
      return Object.freeze({
        session: UNAVAILABLE_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }

    const authSessionId = normalizedAuthSessionId(claims.session_id);
    if (!authSessionId) {
      return Object.freeze({
        session: UNAVAILABLE_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      });
    }

    const expiry = claims.exp;
    return Object.freeze({
      session: Object.freeze({
        status: "signed-in",
        subject,
        email,
        expiresAt: typeof expiry === "number" ? expiry : null,
        loginContext: sessionLoginContext(subject, authSessionId),
      }),
      authSessionId,
      emailOtpAuthenticatedAt: latestEmailOtpAuthenticationAt(claims.amr),
    });
  } catch {
    return Object.freeze({
      session: UNAVAILABLE_AUTH_SESSION,
      authSessionId: null,
      emailOtpAuthenticatedAt: null,
    });
  }
}

export function sessionLoginContext(subject: string, session: string) {
  return createHash("sha256")
    .update(JSON.stringify(["movx-login-presentation-v1", subject, session]))
    .digest("hex");
}

async function verifiedWorkspaceContext(
  connection?: DatabaseConnection,
): Promise<VerifiedAuthContext | null> {
  if (!personalPilotConfiguration() && !studioPilotConfiguration()) return null;

  const request = await headers();
  const pilot = workspaceHandoffForHost(request.get("host"));
  if (!pilot) return null;
  if (
    pilot.workspace === "personal" &&
    request.get(PERSONAL_POST_HEADER) === "1" &&
    !personalBookingAction.getStore()
  ) {
    return {
      session: SIGNED_OUT_AUTH_SESSION,
      authSessionId: null,
      emailOtpAuthenticatedAt: null,
    };
  }

  try {
    const credential = (await cookies()).get(pilot.sessionCookie)?.value;
    const grant = await readWorkspaceSession(
      pilot.workspace,
      credential,
      connection,
    );
    if (!grant)
      return {
        session: SIGNED_OUT_AUTH_SESSION,
        authSessionId: null,
        emailOtpAuthenticatedAt: null,
      };
    return {
      session: {
        status: "signed-in",
        subject: grant.auth_user_id,
        email: grant.email,
        expiresAt: Math.floor(grant.expires_at_seconds),
        loginContext: sessionLoginContext(
          grant.auth_user_id,
          grant.source_session_id,
        ),
      },
      authSessionId: null,
      emailOtpAuthenticatedAt: null,
    };
  } catch {
    return {
      session: UNAVAILABLE_AUTH_SESSION,
      authSessionId: null,
      emailOtpAuthenticatedAt: null,
    };
  }
}

export async function verifiedAuthContext(
  connection?: DatabaseConnection,
): Promise<VerifiedAuthContext> {
  const workspace = await verifiedWorkspaceContext(connection);
  if (workspace) return workspace;
  const verified = await verifiedProviderContext();
  if (verified.session.status !== "signed-in" || !verified.authSessionId)
    return verified;
  try {
    const purpose = await currentApplicationAuthPurpose(
      verified.session.subject,
      verified.authSessionId,
      connection,
    );
    if (purpose === "ordinary") return verified;
    return {
      session:
        purpose === "recovery"
          ? { status: "recovery-required" }
          : SIGNED_OUT_AUTH_SESSION,
      authSessionId: verified.authSessionId,
      emailOtpAuthenticatedAt: null,
    };
  } catch {
    return {
      session: UNAVAILABLE_AUTH_SESSION,
      authSessionId: null,
      emailOtpAuthenticatedAt: null,
    };
  }
}

export async function verifiedAuthSession(): Promise<AuthSessionSnapshot> {
  return (await verifiedAuthContext()).session;
}
