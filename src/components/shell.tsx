"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Info,
  ListChecks,
  MapPin,
  MessageSquare,
} from "lucide-react";
import { AuthStatusLink } from "@/auth/client/auth-status-link";
import { useActor } from "@/auth/client/actor-provider";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import {
  PERSONAL_BOOKINGS_LABEL,
  isCoachWorkspacePath,
  isPersonalWorkspacePath,
  isProfilePath,
  hasCoachWorkspace as hasCoachWorkspaceNavigation,
  workspaceHref,
  workspaceViewLabel,
} from "@/auth/workspace-view";
import { useUnreadMessages } from "@/messages/use-unread-messages";
import { AccountMenu } from "./account-menu";
import { NotificationBell } from "./notification-bell";
import { HeaderAccountControl } from "./header-account-control";
import { AccountShell } from "@/components/account-shell";
import { AssistantEntry } from "@/assistant/client/assistant-provider";
import { PublicHeader } from "./public-header";
import { WorkspaceNavigation } from "./workspace-navigation";
import { WorkspaceViewSwitch } from "./workspace-view-switch";
import { CommunitiesSelector } from "./communities-selector";
import {
  COACH_APPOINTMENT_TYPES_HREF,
  COACH_GET_STARTED_HREF,
} from "@/domain/coach-workspace";
import { HOW_IT_WORKS_PATH } from "@/domain/public-guides";
import { discoveryExplorePaths, explorePaths } from "@/explore/contracts";
import { CoachActivityCreateMenu } from "./booking-site-first-session";
import {
  mobileNavigationForActor,
  navigationForActor,
  workspaceRoleLabel,
} from "./shell-navigation";
import {
  GROUP_SESSION_CREATION_PATH,
  isExplorePath,
  isPublicAuthenticationPath,
  isPublicMarketplacePath,
  shouldRenderMobileNavigation,
} from "./shell-routes";
import { Brand, Modal, Pill } from "./ui";

function CoachSetupLink({ path }: { path: string }) {
  return (
    <Link
      className="coach-setup-entry"
      href={COACH_GET_STARTED_HREF}
      aria-current={path === COACH_GET_STARTED_HREF ? "page" : undefined}
    >
      <ListChecks size={20} aria-hidden="true" />
      <span>Get started</span>
      <ArrowRight size={16} aria-hidden="true" />
    </Link>
  );
}

export function MessageShell({
  actor,
  children,
  authControl,
}: {
  actor: ActorSnapshot;
  children?: ReactNode;
  authControl?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const profile = actor.status === "authorized" ? actor.profile : null;
  const view = useWorkspaceView(actor, "/messages");
  const returnLabel =
    view === "coach" ? "Coach workspace" : PERSONAL_BOOKINGS_LABEL;
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const fit = () => {
      if (viewport.scale === 1)
        root.current?.style.setProperty(
          "--messages-height",
          `${viewport.height}px`,
        );
    };
    fit();
    viewport.addEventListener("resize", fit);
    return () => viewport.removeEventListener("resize", fit);
  }, []);
  return (
    <div className="messages-shell" ref={root}>
      <a className="skip-link" href="#main-content">
        Skip to messages
      </a>
      <header className="messages-shell-header">
        <Link href="/" className="brand-home" aria-label="MovX Club home">
          <Brand compact />
        </Link>
        <nav aria-label="Messaging navigation">
          <AssistantEntry />
          {profile ? (
            <>
              <Link
                href={workspaceHref(view)}
                className="messages-workspace-return"
                aria-label={`Back to ${returnLabel}`}
              >
                <ArrowLeft size={16} aria-hidden="true" />
                <span>{returnLabel}</span>
              </Link>
              <NotificationBell actor={actor} />
              <AccountMenu actor={actor} pathname="/messages" />
            </>
          ) : (
            authControl
          )}
        </nav>
      </header>
      <main id="main-content" className="messages-shell-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

export function Shell({
  children,
  discoveryApplicationOrigin,
}: {
  children: ReactNode;
  discoveryApplicationOrigin?: string;
}) {
  const pathname = usePathname();
  const path =
    discoveryApplicationOrigin && pathname === discoveryExplorePaths.activities
      ? explorePaths.activities
      : pathname;
  if (path === COACH_APPOINTMENT_TYPES_HREF) return children;
  return (
    <WorkspaceShell
      path={path}
      creation={path === GROUP_SESSION_CREATION_PATH ? "group" : undefined}
      discoveryApplicationOrigin={discoveryApplicationOrigin}
    >
      {children}
    </WorkspaceShell>
  );
}

export function SessionTypesShell({
  startPrivate,
  children,
}: {
  startPrivate: boolean;
  children: ReactNode;
}) {
  return (
    <WorkspaceShell
      path={COACH_APPOINTMENT_TYPES_HREF}
      creation={startPrivate ? "private" : undefined}
    >
      {children}
    </WorkspaceShell>
  );
}

function WorkspaceShell({
  path,
  creation,
  children,
  discoveryApplicationOrigin,
}: {
  path: string;
  creation?: "group" | "private";
  children: ReactNode;
  discoveryApplicationOrigin?: string;
}) {
  const { actor } = useActor();
  const view = useWorkspaceView(actor, path);
  const [aboutOpen, setAboutOpen] = useState(false);
  const unreadCount = useUnreadMessages(
    actor.status === "authorized" && !creation
      ? `${actor.demoRun.slug}:${actor.profile.slug}`
      : null,
  );
  if (creation) {
    const destination =
      creation === "private"
        ? { href: COACH_APPOINTMENT_TYPES_HREF, label: "Session types" }
        : { href: "/coach/events", label: "Activities" };
    return (
      <div className="coach-creation-shell workspace-shell-theme">
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <header className="coach-creation-toolbar">
          {/* A document navigation exits creation and reloads the destination workspace. */}
          <a
            className="coach-creation-back"
            href={destination.href}
            aria-label={`Back to ${destination.label}`}
          >
            <ArrowLeft size={17} aria-hidden="true" /> {destination.label}
          </a>
          <AssistantEntry />
        </header>
        <main
          className="coach-creation-content"
          id="main-content"
          tabIndex={-1}
        >
          {children}
        </main>
      </div>
    );
  }
  const messageLabel =
    unreadCount === null
      ? "Message count unavailable"
      : `${unreadCount} unread conversations`;
  const messageBadge =
    unreadCount === 0 ? null : (
      <span
        className="mailbox-nav-badge"
        title={messageLabel}
        aria-label={messageLabel}
      >
        {unreadCount ?? "?"}
      </span>
    );
  const publicShell = isPublicMarketplacePath(path);
  const accountEntry = isPublicAuthenticationPath(path);
  const home = path === "/";
  const showMobileNavigation = shouldRenderMobileNavigation(actor, path);
  const hasWorkspaceSwitch = hasCoachWorkspaceNavigation(actor);
  const currentProfile = actor.status === "authorized" ? actor.profile : null;
  const visibleNavigation = navigationForActor(actor, path, view);
  const mobileNavigation = mobileNavigationForActor(actor, path, view);
  const roleLabel = workspaceRoleLabel(actor, view);
  const coachView = view === "coach";
  const canUseCoachTools =
    coachView &&
    actor.status === "authorized" &&
    (actor.coachAccessStatus === "approved" ||
      actor.coachAccessStatus === "demo");
  const showCommunitiesSelector =
    canUseCoachTools && isCoachWorkspacePath(path);
  const customerWorkspace = isPersonalWorkspacePath(path);
  const workspaceTheme =
    coachView || customerWorkspace ? " workspace-shell-theme" : "";
  const mobileTheme =
    actor.status === "authorized" ? " workspace-shell-theme" : workspaceTheme;

  if (path === "/messages")
    return (
      <MessageShell actor={actor} authControl={<AuthStatusLink />}>
        {children}
      </MessageShell>
    );

  if (path === "/account" || isProfilePath(path))
    return (
      <AccountShell
        actor={actor}
        messageBadge={messageBadge}
        authControl={<AuthStatusLink />}
        pathname={path}
      >
        {children}
      </AccountShell>
    );

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {!publicShell && (
        <aside className={`sidebar authenticated-sidebar${workspaceTheme}`}>
          <div className="authenticated-sidebar-heading">
            <Link href="/" className="brand-home" aria-label="MovX Club home">
              <Brand />
            </Link>
            <span>
              {currentProfile &&
              (customerWorkspace || isCoachWorkspacePath(path))
                ? workspaceViewLabel(view)
                : "Private workspace"}
            </span>
          </div>
          {showCommunitiesSelector && (
            <CommunitiesSelector current={{ kind: "coach" }} />
          )}
          {canUseCoachTools && <CoachSetupLink path={path} />}
          <nav aria-label="Main navigation">
            <span className="authenticated-nav-label">Navigate</span>
            <WorkspaceNavigation
              navigation={visibleNavigation}
              pathname={path}
              activityCreate={
                canUseCoachTools ? (
                  <CoachActivityCreateMenu iconOnly />
                ) : undefined
              }
            />
          </nav>
          <div className="sidebar-bottom">
            <button
              className="preview-link authenticated-preview-card"
              onClick={() => setAboutOpen(true)}
            >
              <Info size={15} aria-hidden="true" />
              <span>
                <strong>Scheduling preview</strong>
                <small>Fictional coaches and places</small>
              </span>
            </button>
          </div>
        </aside>
      )}
      <div
        className={`app-main ${
          publicShell ? "public-app-main" : "authenticated-app-main"
        }${!publicShell ? workspaceTheme : ""}${accountEntry ? " authentication-shell" : ""}${showMobileNavigation ? " has-mobile-navigation" : ""}${showMobileNavigation && hasWorkspaceSwitch ? " has-workspace-switch" : ""}`}
      >
        {publicShell ? (
          <PublicHeader
            actor={actor}
            accountEntry={accountEntry}
            pathname={path}
            messageBadge={messageBadge}
            homeHref={discoveryApplicationOrigin}
            discovery={Boolean(discoveryApplicationOrigin)}
          />
        ) : (
          <header className="topbar authenticated-topbar">
            <Link href="/" className="mobile-brand" aria-label="MovX Club home">
              <Brand compact />
            </Link>
            <span className="authenticated-mobile-role">{roleLabel}</span>
            <div className="authenticated-topbar-context">
              <span>AUTHENTICATED WORKSPACE</span>
              <strong>{roleLabel}</strong>
            </div>
            <span className="location">
              <MapPin size={16} aria-hidden="true" />
              <span>Berlin, Germany</span>
            </span>
            <div className="header-right">
              <AssistantEntry />
              {currentProfile && (
                <Link
                  href="/messages"
                  className="header-messages"
                  aria-label="Messages"
                >
                  <MessageSquare
                    size={21}
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                  <span className="header-messages-label">Messages</span>
                  {messageBadge}
                </Link>
              )}
              <NotificationBell actor={actor} />
              <HeaderAccountControl
                actor={actor}
                pathname={path}
                authControl={<AuthStatusLink />}
              />
            </div>
          </header>
        )}
        <main
          id="main-content"
          className={`page-content ${
            publicShell ? "" : "authenticated-page-content"
          } ${path === "/" ? "home-page-content" : ""} ${isExplorePath(path) ? "explore-page-content" : ""}`}
          tabIndex={-1}
        >
          {showCommunitiesSelector && (
            <div className="mobile-communities-selector">
              <CommunitiesSelector current={{ kind: "coach" }} />
            </div>
          )}
          {children}
        </main>
        <footer
          className={`app-footer ${publicShell ? "" : "authenticated-app-footer"}`}
        >
          <span className="footer-contact-line">
            <span>MovX Club © 2026</span>
            <a className="footer-contact" href="mailto:hello@movx.club">
              hello@movx.club
            </a>
            {publicShell && (
              <Link className="footer-contact" href={HOW_IT_WORKS_PATH}>
                How it works
              </Link>
            )}
            {/* A document navigation resets the notice below the sticky header. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="footer-contact" href="/privacy">
              Privacy
            </a>
          </span>
          {!home && (
            <span className="footer-tagline">
              Find a coach. Book your time.
            </span>
          )}
          {publicShell ? (
            <button
              className="footer-demo-info"
              onClick={() => setAboutOpen(true)}
            >
              Fictional profiles <Info size={13} aria-hidden="true" />
            </button>
          ) : (
            <Pill>Scheduling preview</Pill>
          )}
        </footer>
      </div>
      {showMobileNavigation && (
        <nav
          className={`mobile-nav authenticated-mobile-nav${mobileTheme}`}
          aria-label="Mobile navigation"
          data-workspace={
            actor.status === "authorized" && !coachView ? "customer" : undefined
          }
        >
          <div className="workspace-mobile-destinations">
            <WorkspaceNavigation
              navigation={mobileNavigation}
              pathname={path}
              mobile
            />
          </div>
          {canUseCoachTools ? (
            <div className="coach-workspace-quick-links">
              <CoachSetupLink path={path} />
              <WorkspaceViewSwitch actor={actor} pathname={path} view={view} />
            </div>
          ) : (
            <WorkspaceViewSwitch actor={actor} pathname={path} view={view} />
          )}
        </nav>
      )}
      {aboutOpen && (
        <Modal
          title="A first look at MovX Club."
          onClose={() => setAboutOpen(false)}
        >
          <p className="dialog-copy">
            MovX Club is a focused scheduling preview: discover a coach, inspect
            their real published availability and request one private hour.
          </p>
          <div className="notice">
            <strong>Everything here is demonstration data.</strong>
            <p>
              Coaches and locations are fictional fixtures. Availability and
              bookings come from the scheduling database, not placeholder cards.
            </p>
          </div>
          <button
            className="button lime full"
            onClick={() => setAboutOpen(false)}
          >
            Let’s explore <ArrowRight size={17} aria-hidden="true" />
          </button>
        </Modal>
      )}
    </>
  );
}
