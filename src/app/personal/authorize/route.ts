import type { NextRequest } from "next/server";
import { signInHref } from "@/auth/return-to";
import {
  personalFlowDocument,
  personalFlowHost,
  personalRedirect,
} from "@/server/auth/personal-flow";
import {
  issuePersonalSession,
  newPersonalProof,
  personalChallenge,
} from "@/server/auth/personal-session";
import { verifiedAuthContext } from "@/server/auth/session";
import {
  PERSONAL_AUTHORIZE_PATH,
  PERSONAL_COMPLETE_PATH,
} from "@/server/personal-pilot-config";

async function authorize(request: NextRequest) {
  const pilot = personalFlowHost(request, "canonical");
  if (!pilot) return new Response(null, { status: 404 });

  const challenge = request.nextUrl.searchParams.get("challenge");
  if (!challenge || !personalChallenge.test(challenge))
    return personalFlowDocument(pilot, "retry");

  const { session, authSessionId } = await verifiedAuthContext();
  if (
    session.status === "signed-out" ||
    session.status === "recovery-required"
  ) {
    const continuation = `${PERSONAL_AUTHORIZE_PATH}?challenge=${challenge}`;
    return personalRedirect(new URL(signInHref(continuation), pilot.canonical));
  }
  if (session.status !== "signed-in" || !authSessionId)
    return personalFlowDocument(pilot, "unavailable");
  if (request.method === "GET") return personalFlowDocument(pilot, "authorize");

  try {
    const proof = newPersonalProof();
    const issued = await issuePersonalSession(
      session.subject,
      authSessionId,
      proof,
      challenge,
    );
    if (!issued) return personalFlowDocument(pilot, "retry");

    const destination = new URL(PERSONAL_COMPLETE_PATH, pilot.personal);
    destination.hash = proof;
    return personalRedirect(destination);
  } catch {
    return personalFlowDocument(pilot, "unavailable");
  }
}

export const GET = authorize;
export const POST = authorize;
