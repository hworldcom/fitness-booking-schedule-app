import { NextResponse, type NextRequest } from "next/server";
import { refreshAuthSession } from "@/server/auth/proxy";
import { discoveryPilotResponse } from "@/server/discovery-pilot";

export async function proxy(request: NextRequest) {
  const pilot = discoveryPilotResponse(request);
  if (pilot) return pilot;
  if (
    /^\/(?:_next\/image|favicon\.ico)|\.(?:svg|png|jpg|jpeg|gif|webp)$/.test(
      request.nextUrl.pathname,
    )
  )
    return NextResponse.next();

  return refreshAuthSession(request);
}

export const config = {
  matcher: ["/((?!_next/static).*)"],
};
