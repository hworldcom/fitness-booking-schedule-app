"use client";
import { isPublicCoachProfilePath } from "@/domain/coach-public-url";
import {
  GYM_INVITATION_PREFIX,
  GYM_WORKSPACE_PATH,
  isGymBookingPath,
} from "@/domain/gym-workspace";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowLeft,
  BookOpenCheck,
  House,
  Info,
  ListChecks,
  MapPin,
  MessageSquare,
  Settings,
  UserRound,
  UsersRound,
} from "lucide-react";
import { AuthStatusLink } from "@/auth/client/auth-status-link";
import { useActor } from "@/auth/client/actor-provider";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import { useWorkspaceView } from "@/auth/client/use-workspace-view";
import {
  PERSONAL_BOOKINGS_LABEL,
  PERSONAL_SETTINGS_PATH,
  hasCoachWorkspace as hasCoachWorkspaceNavigation,
  resolveWorkspaceView,
  workspaceHref,
  workspaceViewLabel,
  type WorkspaceView,
} from "@/auth/workspace-view";
import { useUnreadMessages } from "@/messages/use-unread-messages";
import { AccountMenu } from "./account-menu";
import { NotificationBell } from "./notification-bell";
import { HeaderAccountControl } from "./header-account-control";
import { AccountShell } from "@/components/account-shell";
import { AssistantEntry } from "@/assistant/client/assistant-provider";
import { PublicHeader } from "./public-header";
import { GET_STARTED_PATH } from "@/auth/return-to";
import { WorkspaceNavigation } from "./workspace-navigation";
import { WorkspaceViewSwitch } from "./workspace-view-switch";
import { CommunitiesSelector } from "./communities-selector";
import { COACH_WORKSPACE_DESTINATIONS } from "./coach-workspace-destinations";
import { COACH_GET_STARTED_HREF } from "@/domain/coach-workspace";
import {
  GUIDE_PATHS,
  HOW_IT_WORKS_PATH,
  LEGACY_ATHLETE_GUIDE_PATH,
} from "@/domain/public-guides";
import { CoachActivityCreateMenu } from "@/components/booking-site-first-session";
import { isNavigationHrefActive } from "@/domain/workspace-navigation";
import { Brand, Modal, Pill } from "./ui";

export { isNavigationHrefActive } from "@/domain/workspace-navigation";

const publicNavigationBeforeAccount = [
  { label: "Home", href: "/", Icon: House },
  { label: "Explore", href: "/explore", Icon: MapPin },
];

const howItWorksNavigation = {
  label: "How it works",
  href: HOW_IT_WORKS_PATH,
  Icon: ListChecks,
};

const accountProfileNavigation = {
  label: "Profile",
  href: "/profile",
  Icon: UserRound,
};

const coachProfileNavigation = {
  label: "Profile",
  href: "/profile/coach",
  Icon: UserRound,
};

const myCommunitiesNavigation = {
  label: "Communities",
  href: "/my-communities",
  Icon: UsersRound,
};

const athleteBookingsNavigation = {
  label: PERSONAL_BOOKINGS_LABEL,
  href: workspaceHref("athlete"),
  Icon: BookOpenCheck,
};

const personalSettingsNavigation = {
  label: "Settings",
  href: PERSONAL_SETTINGS_PATH,
  Icon: Settings,
};

const messagesNavigation = {
  label: "Messages",
  href: "/messages",
  Icon: MessageSquare,
};

const groupSessionCreationPath = "/coach/events/new";
const sessionTypesPath = "/coach/session-types";

const publicBrowsingPaths = new Set([
  "/",
  "/coming-soon/app",
  "/explore",
  "/explore/communities",
  "/events",
  HOW_IT_WORKS_PATH,
  ...Object.values(GUIDE_PATHS),
  LEGACY_ATHLETE_GUIDE_PATH,
  "/privacy",
]);

const publicAuthenticationPaths = new Set([
  GET_STARTED_PATH,
  "/create-community",
  "/create-community/coach",
  "/sign-in",
  "/register",
  "/check-email",
  "/forgot-password",
  "/reset-password",
  "/complete-profile",
  "/auth/confirm",
]);

function isCoachWorkspacePath(path: string) {
  return (
    isNavigationHrefActive(path, workspaceHref("coach")) ||
    isNavigationHrefActive(path, coachProfileNavigation.href)
  );
}

function allNavigationForActor(
  actor: ActorSnapshot,
  path = "",
  view: WorkspaceView = "athlete",
) {
  if (actor.status === "authorized") {
    return resolveWorkspaceView(actor, path, view) === "coach"
      ? [
          ...COACH_WORKSPACE_DESTINATIONS.filter(
            ({ id }) =>
              actor.coachAccessStatus !== "suspended" ||
              (id !== "marketing" && id !== "settings"),
          ),
          messagesNavigation,
        ]
      : [
          athleteBookingsNavigation,
          myCommunitiesNavigation,
          personalSettingsNavigation,
          messagesNavigation,
        ];
  }
  return [
    ...publicNavigationBeforeAccount,
    howItWorksNavigation,
    accountProfileNavigation,
  ].filter(
    ({ href }) =>
      (!isCoachWorkspacePath(path) &&
        !path.startsWith("/sessions/") &&
        path !== "/sessions" &&
        !isNavigationHrefActive(path, myCommunitiesNavigation.href) &&
        !isNavigationHrefActive(path, accountProfileNavigation.href)) ||
      !["/explore", howItWorksNavigation.href].includes(href),
  );
}

// Messages lives in the header. Guests keep the separate Profile entry in mobile navigation.
export function navigationForActor(
  actor: ActorSnapshot,
  path = "",
  view: WorkspaceView = "athlete",
) {
  return allNavigationForActor(actor, path, view).filter(
    ({ href }) => href !== "/messages" && !isProfilePath(href),
  );
}

export function isProfilePath(path: string) {
  return path === "/profile" || path.startsWith("/profile/");
}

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

export function mobileNavigationForActor(
  actor: ActorSnapshot,
  path = "",
  view: WorkspaceView = "athlete",
) {
  if (actor.status === "authorized")
    return navigationForActor(actor, path, view);
  const navigationPath = isCoachWorkspacePath(path) ? path : "";
  return allNavigationForActor(actor, navigationPath).filter(
    ({ href }) =>
      (href !== "/" || isCoachWorkspacePath(path)) &&
      href !== HOW_IT_WORKS_PATH,
  );
}

export function workspaceRoleLabel(
  actor: ActorSnapshot,
  view: WorkspaceView = "athlete",
) {
  if (actor.status !== "authorized") return "MovX preview";
  switch (actor.coachAccessStatus) {
    case "approved":
    case "demo":
      return workspaceViewLabel(view);
    case "suspended":
      return "Coach access limited";
    case "pending":
      return "Coach application pending";
    case "rejected":
      return "Coach application needs changes";
    case "not-applied":
      return workspaceViewLabel("athlete");
  }
}

export function isPublicBrowsingPath(path: string) {
  const eventSlug = path.startsWith("/events/")
    ? path.slice("/events/".length)
    : "";
  return (
    publicBrowsingPaths.has(path) ||
    /^\/gyms\/[0-9a-f-]{36}$/u.test(path) ||
    isGymBookingPath(path) ||
    isPublicCoachProfilePath(path) ||
    (eventSlug.length > 0 && !eventSlug.includes("/"))
  );
}

export function isPublicMarketplacePath(path: string) {
  return (
    path === "/create-community/gym" ||
    path === GYM_WORKSPACE_PATH ||
    path.startsWith(`${GYM_WORKSPACE_PATH}/`) ||
    path.startsWith(GYM_INVITATION_PREFIX) ||
    publicAuthenticationPaths.has(path) ||
    isPublicBrowsingPath(path)
  );
}

export function shouldRenderMobileNavigation(
  actor: ActorSnapshot,
  path: string,
) {
  if (
    path === groupSessionCreationPath ||
    path === "/messages" ||
    path === "/account" ||
    (path === PERSONAL_SETTINGS_PATH && actor.status !== "authorized") ||
    isProfilePath(path)
  )
    return false;
  return (
    !isPublicMarketplacePath(path) ||
    (actor.status === "authorized" && isPublicBrowsingPath(path))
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
  const path = usePathname();
  if (path === sessionTypesPath) return children;
  return (
    <WorkspaceShell
      path={path}
      creation={path === groupSessionCreationPath ? "group" : undefined}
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
      path={sessionTypesPath}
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
        ? { href: sessionTypesPath, label: "Session types" }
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
  const messageBadge =
    unreadCount === 0 ? null : (
      <span
        className="mailbox-nav-badge"
        title={
          unreadCount === null
            ? "Message count unavailable"
            : `${unreadCount} unread conversations`
        }
        aria-label={
          unreadCount === null
            ? "Message count unavailable"
            : `${unreadCount} unread conversations`
        }
      >
        {unreadCount === null ? "?" : unreadCount || null}
      </span>
    );
  const publicShell = isPublicMarketplacePath(path);
  const accountEntry = publicAuthenticationPaths.has(path);
  const home = path === "/";
  const showMobileNavigation = shouldRenderMobileNavigation(actor, path);
  const hasWorkspaceSwitch = hasCoachWorkspaceNavigation(actor);
  const currentProfile = actor.status === "authorized" ? actor.profile : null;
  const visibleNavigation = navigationForActor(actor, path, view);
  const mobileNavigation = mobileNavigationForActor(actor, path, view);
  const roleLabel = workspaceRoleLabel(actor, view);
  const coachView = resolveWorkspaceView(actor, path, view) === "coach";
  const canUseCoachTools =
    coachView &&
    actor.status === "authorized" &&
    (actor.coachAccessStatus === "approved" ||
      actor.coachAccessStatus === "demo");
  const showCommunitiesSelector =
    canUseCoachTools && isCoachWorkspacePath(path);
  const customerWorkspace =
    path === PERSONAL_SETTINGS_PATH ||
    isNavigationHrefActive(path, athleteBookingsNavigation.href) ||
    isNavigationHrefActive(path, myCommunitiesNavigation.href);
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
          } ${path === "/" ? "home-page-content" : ""} ${path === "/explore" || path === "/explore/communities" ? "explore-page-content" : ""}`}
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
