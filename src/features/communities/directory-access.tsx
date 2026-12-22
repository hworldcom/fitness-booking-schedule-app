"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useActor } from "@/auth/client/actor-provider";
import { useAuthSession } from "@/auth/client/session-provider";
import { ownerWorkspaceAccess } from "@/auth/owner-workspace-access";

export function MembershipDirectoryAccess({
  subject,
  actorIdentity,
  href,
  label = "My communities",
  children,
}: {
  subject: string;
  actorIdentity: string;
  href: string;
  label?: string;
  children: ReactNode;
}) {
  const { session } = useAuthSession();
  const { actor } = useActor();
  const access = ownerWorkspaceAccess(session, actor, {
    subject,
    actorIdentity,
  });

  return (
    <>
      {access !== "allowed" && (
        <section className="availability-notice" role="status">
          <p>
            {access === "pending"
              ? "Verifying your account before showing this page."
              : "Your account or workspace changed."}
          </p>
          <Link className="button secondary" href={href}>
            Reload {label}
          </Link>
        </section>
      )}
      {access !== "denied" && (
        <div hidden={access !== "allowed"}>{children}</div>
      )}
    </>
  );
}
