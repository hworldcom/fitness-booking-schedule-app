import { NextResponse, type NextRequest } from "next/server";
import {
  decodePersonalFlow,
  personalCookieOptions,
  personalFlowCookie,
  personalFlowDocument,
  personalFlowForm,
  personalFlowHost,
  personalPrivateHeaders,
} from "@/server/auth/personal-flow";
import {
  personalProof,
  readPersonalSession,
  redeemPersonalSession,
} from "@/server/auth/personal-session";
import { sessionLoginContext } from "@/server/auth/session";
import { personalSessionCookie } from "@/server/personal-pilot-config";
import { personalReturnTo } from "@/server/personal-pilot-paths";

export function GET(request: NextRequest) {
  const pilot = personalFlowHost(request, "personal");
  return pilot
    ? personalFlowDocument(pilot, "complete")
    : new Response(null, { status: 404 });
}

function completionFailure(status: 400 | 503) {
  return NextResponse.json(
    { status: status === 400 ? "invalid" : "unavailable" },
    { status, headers: personalPrivateHeaders },
  );
}

export async function POST(request: NextRequest) {
  const pilot = personalFlowHost(request, "personal");
  if (!pilot) return new Response(null, { status: 404 });

  const flow = decodePersonalFlow(
    request.cookies.get(personalFlowCookie(pilot))?.value,
  );
  const proof = (await personalFlowForm(request))?.get("fragment");
  if (!flow || !proof || !personalProof.test(proof))
    return completionFailure(400);

  try {
    if (!(await redeemPersonalSession(proof, flow.browser, flow.session))) {
      return completionFailure(400);
    }

    const session = await readPersonalSession(flow.session);
    if (!session) return completionFailure(400);

    const response = NextResponse.json(
      {
        next: personalReturnTo(flow.returnTo, pilot),
        loginContext: sessionLoginContext(
          session.auth_user_id,
          session.source_session_id,
        ),
      },
      { headers: personalPrivateHeaders },
    );
    const seconds = Math.max(
      0,
      Math.floor(session.expires_at_seconds - Date.now() / 1000),
    );
    response.cookies.set(
      personalSessionCookie(pilot),
      flow.session,
      personalCookieOptions(pilot, seconds),
    );
    return response;
  } catch {
    return completionFailure(503);
  }
}
