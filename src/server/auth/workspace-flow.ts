import "server-only";
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { PERSONAL_RESUME_FRAGMENT } from "@/auth/personal-resume";
import { boundedRequestBody } from "@/server/http/bounded-body";
import { workspaceProof } from "./workspace-session";
import type { WorkspaceHandoff } from "./workspace-handoff-config";

export const workspacePrivateHeaders = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

export function matchesWorkspaceFlowHost(
  request: NextRequest,
  pilot: WorkspaceHandoff,
  side: "workspace" | "canonical",
) {
  const host = side === "workspace" ? pilot.host : pilot.canonicalHost;
  return (
    request.headers.get("host") === host &&
    (request.method !== "POST" ||
      request.headers.get("origin") ===
        (side === "workspace" ? pilot.origin : pilot.canonical))
  );
}

export function workspaceRedirect(destination: URL, status: 303 | 307 = 303) {
  return NextResponse.redirect(destination, {
    status,
    headers: workspacePrivateHeaders,
  });
}

export function workspaceCookieOptions(
  pilot: { secure: boolean },
  maxAge: number,
) {
  return {
    httpOnly: true,
    secure: pilot.secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export function workspaceFlowCookie(pilot: WorkspaceHandoff) {
  return `${pilot.secure ? "__Host-" : ""}movx-${pilot.workspace}-flow`;
}

export function encodeWorkspaceFlow(
  browser: string,
  session: string,
  returnTo: string,
) {
  return Buffer.from(JSON.stringify({ browser, session, returnTo })).toString(
    "base64url",
  );
}

export function decodeWorkspaceFlow(value: string | undefined) {
  if (!value || value.length > 3600 || !/^[A-Za-z0-9_-]+$/.test(value))
    return null;
  try {
    const { browser, session, returnTo } = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    return typeof browser === "string" &&
      workspaceProof.test(browser) &&
      typeof session === "string" &&
      workspaceProof.test(session) &&
      typeof returnTo === "string"
      ? { browser, session, returnTo }
      : null;
  } catch {
    return null;
  }
}

export async function workspaceFlowForm(request: Request) {
  if (
    request.headers.get("content-type")?.split(";", 1)[0] !==
    "application/x-www-form-urlencoded"
  )
    return null;
  const bytes = await boundedRequestBody(request, 4096);
  return bytes ? new URLSearchParams(new TextDecoder().decode(bytes)) : null;
}

// These documents contain no shared layout, telemetry or third-party resources.
const initialFormScript = `
const form = document.querySelector("form");
const fragment = document.querySelector("#fragment");
const loginContext = document.querySelector("#login-context");
if (fragment) {
  const value = location.hash.slice(1);
  const marker = ${JSON.stringify(PERSONAL_RESUME_FRAGMENT)};
  if (loginContext && value.startsWith(marker)) {
    loginContext.value = value.slice(marker.length);
  } else {
    fragment.value = value;
  }
  history.replaceState(null, "", location.pathname + location.search);
}
`;

const completeScript = (label: string, quiet: boolean) => `
const workspaceLabel = ${JSON.stringify(label)};
const quiet = ${quiet};
const status = document.querySelector("#flow-status");
const button = document.querySelector("#flow-retry");
const restart = document.querySelector("#flow-restart");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  button.hidden = quiet;
  restart.hidden = quiet;
  status.textContent = "";
  const controller = new AbortController();
  const timeout = quiet ? setTimeout(() => controller.abort(), 15000) : undefined;
  const recover = (message) => {
    status.textContent = message;
    button.hidden = false;
    restart.hidden = false;
  };
  try {
    const redeemed = await fetch(location.pathname, {
      method: "POST",
      credentials: "same-origin",
      headers: { accept: "application/json" },
      body: new URLSearchParams(new FormData(form)),
      signal: controller.signal,
    });
    if (redeemed.status === 400) {
      status.textContent = "This sign-in link has expired. Open " + workspaceLabel + " again.";
      restart.hidden = false;
      return;
    }
    if (!redeemed.ok) throw Error("Sign-in could not be completed");
    const result = await redeemed.json();
    const response = await fetch("/api/auth/session", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    });
    const session = await response.json();
    if (session.status !== "signed-in" || session.loginContext !== result.loginContext) {
      recover("Your browser could not confirm this sign-in. Try again.");
      return;
    }
    const next = new URL(result.next, location.origin);
    if (next.origin !== location.origin) throw Error("Unexpected destination");
    location.replace(next.href);
  } catch {
    recover(workspaceLabel + " is temporarily unavailable. Try again.");
  } finally {
    clearTimeout(timeout);
    button.disabled = false;
  }
});
`;

export function workspaceFlowDocument(
  pilot: WorkspaceHandoff,
  stage: "start" | "authorize" | "complete" | "retry" | "unavailable",
  resume = false,
) {
  const quiet = pilot.workspace === "personal";
  const complete = stage === "complete";
  const form = stage === "start" || stage === "authorize" || complete;
  const title =
    stage === "retry"
      ? `Open ${pilot.label} again`
      : stage === "unavailable"
        ? `${pilot.label} is temporarily unavailable`
        : quiet
          ? pilot.label
          : `Opening ${pilot.label}`;
  const script =
    initialFormScript +
    (complete ? completeScript(pilot.label, quiet) : "") +
    "form.requestSubmit();";
  const hash = createHash("sha256").update(script).digest("base64");
  const continueButton = `<button type="submit">Continue to ${pilot.destinationLabel}</button>`;
  const submit = complete
    ? `<button id="flow-retry" type="submit"${quiet ? " hidden" : ""}>${quiet ? "Try again" : `Continue to ${pilot.destinationLabel}`}</button>`
    : quiet
      ? `<noscript>${continueButton}</noscript>`
      : continueButton;
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><main>${quiet && form ? "" : `<h1>${title}</h1>`}
${
  form
    ? `<form method="post">
${stage !== "authorize" ? '<input id="fragment" type="hidden" name="fragment">' : ""}
${quiet && resume && stage === "start" ? '<input id="login-context" type="hidden" name="loginContext">' : ""}
${submit}</form>
${complete ? `<p id="flow-status" role="status"></p><p id="flow-restart"${quiet ? " hidden" : ""}><a href="${pilot.landingPath}">Open ${pilot.label} again</a></p><noscript><p>Turn on JavaScript, then <a href="${pilot.landingPath}">open ${pilot.label} again</a>.</p></noscript>` : ""}
<script>${script}</script>`
    : `<p>${stage === "retry" ? "This sign-in link expired or the browser started a newer sign-in." : "Try again in a moment."}</p>
<a href="${pilot.origin}${pilot.landingPath}">Go to ${pilot.destinationLabel}</a>`
}
</main></html>`,
    {
      status: stage === "retry" ? 400 : stage === "unavailable" ? 503 : 200,
      headers: {
        ...workspacePrivateHeaders,
        "content-type": "text/html; charset=utf-8",
        "referrer-policy": "same-origin",
        "content-security-policy": `default-src 'none'; script-src 'sha256-${hash}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action ${pilot.origin} ${pilot.canonical}`,
      },
    },
  );
}
