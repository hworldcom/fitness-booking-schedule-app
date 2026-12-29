import { NextResponse, type NextRequest } from "next/server";
import { refreshAuthSession } from "@/server/auth/proxy";
import { discoveryPilotResponse } from "@/server/discovery-pilot";

import { personalPilotResponse } from "@/server/personal-pilot";
import { studioPilotResponse } from "@/server/studio-pilot";

export async function proxy(request: NextRequest) {
  const studio = await studioPilotResponse(request);
  if (studio) return studio;
  const personal = await personalPilotResponse(request);
  if (personal) return personal;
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
