import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import {
  WORKSPACE_LOGIN_CONTEXT,
  WORKSPACE_RESUME_QUERY,
} from "@/auth/workspace-resume";
import { signInHref } from "@/auth/return-to";
import { sessionLoginContext, verifiedAuthContext } from "./session";
import {
  decodeWorkspaceFlow,
  encodeWorkspaceFlow,
  matchesWorkspaceFlowHost,
  workspaceCookieOptions,
  workspaceFlowCookie,
  workspaceFlowDocument,
  workspaceFlowForm,
  workspacePrivateHeaders,
  workspaceRedirect,
} from "./workspace-flow";
import { workspaceHandoff } from "./workspace-handoff-config";
import {
  issueWorkspaceSession,
  newWorkspaceProof,
  readWorkspaceSession,
  redeemWorkspaceSession,
  workspaceChallenge,
  workspaceDigest,
  workspaceProof,
  type SessionWorkspace,
} from "./workspace-session";

function completionFailure(status: 400 | 503) {
  return NextResponse.json(
    { status: status === 400 ? "invalid" : "unavailable" },
    { status, headers: workspacePrivateHeaders },
  );
}

export function workspaceHandoffHandlers(workspace: SessionWorkspace) {
  return {
    async start(request: NextRequest) {
      const pilot = workspaceHandoff(workspace);
      if (!pilot || !matchesWorkspaceFlowHost(request, pilot, "workspace"))
        return new Response(null, { status: 404 });
      const resume =
        request.nextUrl.searchParams.get(WORKSPACE_RESUME_QUERY) === "1";
      if (request.method !== "POST")
        return workspaceFlowDocument(pilot, "start", resume);

      const form = await workspaceFlowForm(request);
      if (!form) return workspaceFlowDocument(pilot, "retry");

      const target = new URL(
        pilot.returnTo(request.nextUrl.searchParams.get("returnTo")),
        pilot.origin,
      );
      const fragment = form.get("fragment");
      if (fragment && fragment.length <= 512) target.hash = fragment;
      const returnTo = pilot.returnTo(
        `${target.pathname}${target.search}${target.hash}`,
      );

      const loginContext = form.get("loginContext");
      if (
        resume &&
        loginContext &&
        WORKSPACE_LOGIN_CONTEXT.test(loginContext)
      ) {
        const credential = request.cookies.get(pilot.sessionCookie)?.value;
        // An unavailable or stale grant falls back to canonical sign-in.
        const grant = await readWorkspaceSession(workspace, credential).catch(
          () => null,
        );
        if (
          grant &&
          sessionLoginContext(grant.auth_user_id, grant.source_session_id) ===
            loginContext
        ) {
          return workspaceRedirect(new URL(returnTo, pilot.origin));
        }
      }

      const browser = newWorkspaceProof();
      const destination = new URL(pilot.authorizePath, pilot.canonical);
      destination.searchParams.set("challenge", workspaceDigest(browser));
      const response = workspaceRedirect(destination);
      response.cookies.set(
        workspaceFlowCookie(pilot),
        encodeWorkspaceFlow(browser, newWorkspaceProof(), returnTo),
        workspaceCookieOptions(pilot, 1800),
      );
      return response;
    },

    async authorize(request: NextRequest) {
      const pilot = workspaceHandoff(workspace);
      if (!pilot || !matchesWorkspaceFlowHost(request, pilot, "canonical"))
        return new Response(null, { status: 404 });

      const challenge = request.nextUrl.searchParams.get("challenge");
      if (!challenge || !workspaceChallenge.test(challenge))
        return workspaceFlowDocument(pilot, "retry");

      const { session, authSessionId } = await verifiedAuthContext();
      if (
        session.status === "signed-out" ||
        session.status === "recovery-required"
      ) {
        const continuation = `${pilot.authorizePath}?challenge=${challenge}`;
        return workspaceRedirect(
          new URL(signInHref(continuation), pilot.canonical),
        );
      }
      if (session.status !== "signed-in" || !authSessionId)
        return workspaceFlowDocument(pilot, "unavailable");
      if (request.method !== "POST")
        return workspaceFlowDocument(pilot, "authorize");

      try {
        const proof = newWorkspaceProof();
        const issued = await issueWorkspaceSession(
          workspace,
          session.subject,
          authSessionId,
          proof,
          challenge,
        );
        if (!issued) return workspaceFlowDocument(pilot, "retry");

        const destination = new URL(pilot.completePath, pilot.origin);
        destination.hash = proof;
        return workspaceRedirect(destination);
      } catch {
        return workspaceFlowDocument(pilot, "unavailable");
      }
    },

    async complete(request: NextRequest) {
      const pilot = workspaceHandoff(workspace);
      if (!pilot || !matchesWorkspaceFlowHost(request, pilot, "workspace"))
        return new Response(null, { status: 404 });
      if (request.method !== "POST")
        return workspaceFlowDocument(pilot, "complete");

      const flow = decodeWorkspaceFlow(
        request.cookies.get(workspaceFlowCookie(pilot))?.value,
      );
      const proof = (await workspaceFlowForm(request))?.get("fragment");
      if (!flow || !proof || !workspaceProof.test(proof))
        return completionFailure(400);

      try {
        if (
          !(await redeemWorkspaceSession(
            workspace,
            proof,
            flow.browser,
            flow.session,
          ))
        )
          return completionFailure(400);

        const session = await readWorkspaceSession(workspace, flow.session);
        if (!session) return completionFailure(400);

        const response = NextResponse.json(
          {
            next: pilot.returnTo(flow.returnTo),
            loginContext: sessionLoginContext(
              session.auth_user_id,
              session.source_session_id,
            ),
          },
          { headers: workspacePrivateHeaders },
        );
        const seconds = Math.max(
          0,
          Math.floor(session.expires_at_seconds - Date.now() / 1000),
        );
        response.cookies.set(
          pilot.sessionCookie,
          flow.session,
          workspaceCookieOptions(pilot, seconds),
        );
        return response;
      } catch {
        return completionFailure(503);
      }
    },
  };
}
