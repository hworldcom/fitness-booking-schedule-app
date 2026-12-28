import type { NextRequest } from "next/server";
import {
  encodePersonalFlow,
  personalCookieOptions,
  personalFlowCookie,
  personalFlowDocument,
  personalFlowForm,
  personalFlowHost,
  personalRedirect,
} from "@/server/auth/personal-flow";
import {
  newPersonalProof,
  personalDigest,
} from "@/server/auth/personal-session";
import { PERSONAL_AUTHORIZE_PATH } from "@/server/personal-pilot-config";
import { personalReturnTo } from "@/server/personal-pilot-paths";

export function GET(request: NextRequest) {
  const pilot = personalFlowHost(request, "personal");
  return pilot
    ? personalFlowDocument(pilot, "start")
    : new Response(null, { status: 404 });
}

export async function POST(request: NextRequest) {
  const pilot = personalFlowHost(request, "personal");
  if (!pilot) return new Response(null, { status: 404 });
  const form = await personalFlowForm(request);
  if (!form) return personalFlowDocument(pilot, "retry");

  const target = new URL(
    personalReturnTo(request.nextUrl.searchParams.get("returnTo"), pilot),
    pilot.personal,
  );
  const fragment = form.get("fragment");
  if (fragment && fragment.length <= 512) target.hash = fragment;
  const returnTo = personalReturnTo(
    `${target.pathname}${target.search}${target.hash}`,
    pilot,
  );

  const browser = newPersonalProof();
  const destination = new URL(PERSONAL_AUTHORIZE_PATH, pilot.canonical);
  destination.searchParams.set("challenge", personalDigest(browser));
  const response = personalRedirect(destination);
  response.cookies.set(
    personalFlowCookie(pilot),
    encodePersonalFlow(browser, newPersonalProof(), returnTo),
    personalCookieOptions(pilot, 1800),
  );
  return response;
}
