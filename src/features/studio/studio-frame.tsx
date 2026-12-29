"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useActor } from "@/auth/client/actor-provider";
import { useWorkspaceNavigation } from "@/auth/client/session-provider";
import { HeaderAccountControl } from "@/components/header-account-control";
import { Brand } from "@/components/ui";
import "./studio.css";

export function StudioFrame({ children }: { children: ReactNode }) {
  const { actor } = useActor();
  const pathname = usePathname();
  const { workspaceSignInHref } = useWorkspaceNavigation();
  return (
    <div className="studio-frame">
      <a className="skip-link" href="#studio-main">
        Skip to Studio
      </a>
      <header className="studio-header">
        <Link href="/studio" aria-label="MovX Studio">
          <Brand compact />
        </Link>
        <HeaderAccountControl
          actor={actor}
          pathname={pathname}
          authControl={
            actor.status === "signed-out" && workspaceSignInHref ? (
              <a href={workspaceSignInHref}>Sign in</a>
            ) : null
          }
        />
      </header>
      <main id="studio-main" className="studio-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
