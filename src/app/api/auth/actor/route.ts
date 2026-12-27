import { NextResponse } from "next/server";
import {
  ACTOR_COACH_DISPLAY_NAME_HEADER,
  type ActorSnapshot,
} from "@/auth/actor-contracts";
import { currentActorSnapshot } from "@/server/authorization/service";

export const dynamic = "force-dynamic";

const responseStatus: Record<ActorSnapshot["status"], number> = {
  preview: 200,
  authorized: 200,
  "signed-out": 401,
  forbidden: 403,
  unavailable: 503,
};

export async function GET(request: Request) {
  const actor = await currentActorSnapshot(
    request.headers.get(ACTOR_COACH_DISPLAY_NAME_HEADER) === "1",
  );
  return NextResponse.json(actor, {
    status: responseStatus[actor.status],
    headers: { "cache-control": "private, no-store" },
  });
}
