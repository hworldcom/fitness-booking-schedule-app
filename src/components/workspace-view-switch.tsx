"use client";

import Link from "next/link";
import { ArrowLeftRight } from "lucide-react";
import { usePersonalNavigation } from "@/auth/client/session-provider";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import {
  hasCoachWorkspace,
  resolveWorkspaceView,
  workspaceSwitchHref,
  workspaceSwitchLabel,
  type WorkspaceView,
} from "@/auth/workspace-view";

export function WorkspaceViewSwitch({
  actor,
  pathname,
  view,
}: {
  actor: ActorSnapshot;
  pathname: string;
  view: WorkspaceView;
}) {
  const { myMovxHref } = usePersonalNavigation();
  if (!hasCoachWorkspace(actor)) return null;
  const target =
    resolveWorkspaceView(actor, pathname, view) === "coach"
      ? "athlete"
      : "coach";
  const path = workspaceSwitchHref(actor, pathname, target);
  return (
    <div className="workspace-view-switch">
      <hr />
      <Link
        href={path === "/sessions" ? (myMovxHref ?? path) : path}
        className="nav-item workspace-view-switch-link"
      >
        <ArrowLeftRight size={22} strokeWidth={1.7} aria-hidden="true" />
        <span>{workspaceSwitchLabel(target)}</span>
      </Link>
    </div>
  );
}
