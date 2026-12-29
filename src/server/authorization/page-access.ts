import "server-only";

import { redirect } from "next/navigation";
import { signInHref } from "@/auth/return-to";
import { withAuthorizedActor } from "./service";

export type ProtectedPageAccess = Readonly<
  | { status: "authorized"; profileId: string }
  | { status: "preview" | "unavailable" }
>;

export async function protectedPageAccess(
  returnTo: string,
): Promise<ProtectedPageAccess> {
  const result = await withAuthorizedActor(async () => undefined);
  if (result.status === "signed-out") redirect(signInHref(returnTo));
  if (result.status === "forbidden") {
    redirect(`${signInHref(returnTo)}&reason=forbidden`);
  }
  return result.status === "authorized"
    ? Object.freeze({ status: "authorized", profileId: result.actor.profileId })
    : Object.freeze({ status: result.status });
}
