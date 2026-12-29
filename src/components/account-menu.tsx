"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowLeftRight,
  CalendarCheck2,
  LogOut,
  Menu,
  Settings2,
} from "lucide-react";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import { useWorkspaceNavigation } from "@/auth/client/session-provider";
import { authenticationGateway } from "@/auth/client/authentication-gateway";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import {
  hasCoachWorkspace,
  workspaceHref,
  workspaceSwitchHref,
  workspaceSwitchLabel,
  workspaceViewLabel,
} from "@/auth/workspace-view";
import { isNavigationHrefActive } from "@/domain/workspace-navigation";
import { profileInitials } from "@/auth/profile-presentation";
import { accountProfileImagePresentation } from "@/profile-images/presentation";
import { Avatar } from "./ui";

type AuthorizedActor = Extract<ActorSnapshot, { status: "authorized" }>;

export function AccountMenu({
  actor,
  pathname,
}: {
  actor: ActorSnapshot;
  pathname: string;
}) {
  if (actor.status !== "authorized") return null;
  // Navigation or an actor change discards the former disclosure state.
  return (
    <AccountDisclosure
      key={`${actor.demoRun.slug}:${actor.profile.slug}:${actor.coachAccessStatus}:${pathname}`}
      actor={actor}
      pathname={pathname}
    />
  );
}

function AccountDisclosure({
  actor,
  pathname,
}: {
  actor: AuthorizedActor;
  pathname: string;
}) {
  const profile = actor.profile;
  const view = useWorkspaceView(actor, pathname);
  const workspacePath = workspaceHref(view);
  const {
    myMovxHref,
    workspaceSignInHref,
    studioHref,
    studioCanonicalOrigin,
  } = useWorkspaceNavigation();
  const coachWorkspaceHref =
    actor.coachAccessStatus !== "suspended" && studioHref
      ? studioHref
      : studioCanonicalOrigin
        ? `${studioCanonicalOrigin}/coach`
        : "/coach";
  const switchPath = workspaceSwitchHref(
    actor,
    pathname,
    view === "coach" ? "athlete" : "coach",
  );
  const otherView = view === "coach" ? "athlete" : "coach";
  const [open, setOpen] = useState(false);
  const [logout, setLogout] = useState<"idle" | "pending" | "failed">("idle");
  const logoutPending = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const image = accountProfileImagePresentation(
    profile.avatarUrl,
    profile.coachPortraitUrl,
  );
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        root.current?.contains(document.activeElement)
      ) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const choose = () => {
    setOpen(false);
    // A link to the current route must not leave focus in a hidden panel.
    trigger.current?.focus();
  };
  async function logOut() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    setLogout("pending");
    const result = await authenticationGateway.signOut();
    if (result.status === "success") {
      window.location.replace(workspaceSignInHref ?? "/sign-in");
      return;
    }
    logoutPending.current = false;
    setLogout("failed");
  }
  return (
    <div className="account-menu" ref={root}>
      <button
        type="button"
        className="account-menu-trigger"
        ref={trigger}
        aria-label={`Account menu for ${profile.displayName}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <Menu size={20} strokeWidth={1.8} aria-hidden="true" />
        <Avatar
          initials={profileInitials(profile.displayName)}
          imageUrl={image.imageUrl}
          small
        />
      </button>
      <div id={panelId} className="account-menu-panel" hidden={!open}>
        <Link
          href={
            view === "athlete"
              ? (myMovxHref ?? workspacePath)
              : coachWorkspaceHref
          }
          className="account-menu-link"
          aria-current={
            isNavigationHrefActive(pathname, workspacePath) ? "page" : undefined
          }
          onClick={choose}
        >
          <CalendarCheck2 size={18} aria-hidden="true" />
          <span>{view === "coach" ? "Studio" : "My MovX"}</span>
        </Link>
        <Link
          href={
            studioCanonicalOrigin
              ? `${studioCanonicalOrigin}/account`
              : "/account"
          }
          className="account-menu-link"
          aria-current={pathname === "/account" ? "page" : undefined}
          onClick={choose}
        >
          <Settings2 size={18} aria-hidden="true" />
          <span>Account settings</span>
        </Link>
        {hasCoachWorkspace(actor) && (
          <div className="account-menu-view">
            <span className="account-menu-view-label">
              {workspaceViewLabel(view)}
            </span>
            <Link
              href={
                switchPath === "/sessions"
                  ? (myMovxHref ?? switchPath)
                  : switchPath === "/coach"
                    ? coachWorkspaceHref
                    : switchPath
              }
              className="account-menu-link"
              onClick={choose}
            >
              <ArrowLeftRight size={18} aria-hidden="true" />
              <span>{workspaceSwitchLabel(otherView)}</span>
            </Link>
          </div>
        )}
        <div className="account-menu-logout">
          <button
            type="button"
            className="account-menu-link"
            aria-disabled={logout === "pending"}
            onClick={() => void logOut()}
          >
            <LogOut size={18} aria-hidden="true" />
            <span>{logout === "pending" ? "Logging out…" : "Log out"}</span>
          </button>
          {logout === "failed" && (
            <p className="account-menu-logout-error" role="alert">
              We couldn’t verify that you logged out. Try again.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
