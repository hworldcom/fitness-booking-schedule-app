import "server-only";
import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { boundedRequestBody } from "@/server/http/bounded-body";
import {
  personalPilotConfiguration,
  type PersonalPilot,
} from "@/server/personal-pilot-config";
import { personalProof } from "./personal-session";

export const personalPrivateHeaders = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

export function personalFlowHost(
  request: NextRequest,
  side: "personal" | "canonical",
) {
  const pilot = personalPilotConfiguration();
  if (!pilot) return null;
  const host = side === "personal" ? pilot.personalHost : pilot.canonicalHost;
  if (request.headers.get("host") !== host) return null;
  if (
    request.method === "POST" &&
    request.headers.get("origin") !== pilot[side]
  )
    return null;
  return pilot;
}

export function personalRedirect(destination: URL, status: 303 | 307 = 303) {
  return NextResponse.redirect(destination, {
    status,
    headers: personalPrivateHeaders,
  });
}

export function personalCookieOptions(pilot: PersonalPilot, maxAge: number) {
  return {
    httpOnly: true,
    secure: pilot.secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export function personalFlowCookie(pilot: PersonalPilot) {
  return `${pilot.secure ? "__Host-" : ""}movx-personal-flow`;
}

export function encodePersonalFlow(
  browser: string,
  session: string,
  returnTo: string,
) {
  return Buffer.from(JSON.stringify({ browser, session, returnTo })).toString(
    "base64url",
  );
}

export function decodePersonalFlow(value: string | undefined) {
  if (!value || value.length > 3600 || !/^[A-Za-z0-9_-]+$/.test(value))
    return null;
  try {
    const { browser, session, returnTo } = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    return typeof browser === "string" &&
      personalProof.test(browser) &&
      typeof session === "string" &&
      personalProof.test(session) &&
      typeof returnTo === "string"
      ? { browser, session, returnTo }
      : null;
  } catch {
    return null;
  }
}

export async function personalFlowForm(request: Request) {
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
if (fragment) {
  fragment.value = location.hash.slice(1);
  history.replaceState(null, "", location.pathname + location.search);
}
`;

const completeScript = `
const status = document.querySelector("#flow-status");
const button = form.querySelector("button");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = "";
  try {
    const redeemed = await fetch(location.pathname, {
      method: "POST",
      credentials: "same-origin",
      headers: { accept: "application/json" },
      body: new URLSearchParams(new FormData(form)),
    });
    if (!redeemed.ok) {
      status.textContent = redeemed.status === 400
        ? "This sign-in link expired. Open My MovX again."
        : "My MovX is temporarily unavailable. Try again.";
      return;
    }
    const result = await redeemed.json();
    const response = await fetch("/api/auth/session", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const session = await response.json();
    if (session.status !== "signed-in" || session.loginContext !== result.loginContext) {
      status.textContent = "Your browser could not confirm this sign-in. Try again.";
      return;
    }
    const next = new URL(result.next, location.origin);
    if (next.origin !== location.origin) throw Error("Unexpected destination");
    location.replace(next.href);
  } catch {
    status.textContent = "My MovX is temporarily unavailable. Try again.";
  } finally {
    button.disabled = false;
  }
});
`;

export function personalFlowDocument(
  pilot: PersonalPilot,
  stage: "start" | "authorize" | "complete" | "retry" | "unavailable",
) {
  const complete = stage === "complete";
  const form = stage === "start" || stage === "authorize" || complete;
  const title =
    stage === "retry"
      ? "Open My MovX again"
      : stage === "unavailable"
        ? "My MovX is temporarily unavailable"
        : "Opening My MovX";
  const script =
    initialFormScript +
    (complete ? completeScript : "") +
    "form.requestSubmit();";
  const hash = createHash("sha256").update(script).digest("base64");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><main><h1>${title}</h1>
${
  form
    ? `<form method="post">
${stage !== "authorize" ? '<input id="fragment" type="hidden" name="fragment">' : ""}
<button type="submit">Continue to My bookings</button></form>
${complete ? '<p id="flow-status" role="status"></p><noscript>Turn on JavaScript, then open My MovX again.</noscript><p><a href="/sessions">Open My MovX again</a></p>' : ""}
<script>${script}</script>`
    : `<p>${stage === "retry" ? "This sign-in link expired or the browser started a newer sign-in." : "Try again in a moment."}</p>
<a href="${pilot.personal}/sessions">Go to My bookings</a>`
}
</main></html>`,
    {
      status: stage === "retry" ? 400 : stage === "unavailable" ? 503 : 200,
      headers: {
        ...personalPrivateHeaders,
        "content-type": "text/html; charset=utf-8",
        "referrer-policy": "same-origin",
        "content-security-policy": `default-src 'none'; script-src 'sha256-${hash}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action ${pilot.personal} ${pilot.canonical}`,
      },
    },
  );
}
