"use client";

import {
  ArrowRight,
  Building2,
  ChevronDown,
  Menu,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, type KeyboardEvent, type ReactNode } from "react";
import type { ActorSnapshot } from "@/auth/actor-contracts";
import { AuthStatusLink } from "@/auth/client/auth-status-link";
import { useAuthSession } from "@/auth/client/session-provider";
import {
  authenticationStageHref,
  GET_STARTED_PATH,
  safeReturnTo,
} from "@/auth/return-to";
import { AssistantEntry } from "@/assistant/client/assistant-provider";
import { isPublicCoachProfilePath } from "@/domain/coach-public-url";
import { GUIDE_PATHS, HOW_IT_WORKS_PATH } from "@/domain/public-guides";
import { isNavigationHrefActive } from "@/domain/workspace-navigation";
import { HeaderAccountControl } from "./header-account-control";
import { NotificationBell } from "./notification-bell";
import { Brand } from "./ui";

const browseLinks = [
  { href: "/explore", label: "Explore" },
  { href: "/create-community", label: "Create a community" },
  { href: HOW_IT_WORKS_PATH, label: "How it works", exact: true },
];

type PublicHeaderProps = {
  actor: ActorSnapshot;
  accountEntry?: boolean;
  pathname: string;
  accountLinks: ReadonlyArray<{
    href: string;
    label: string;
    Icon: LucideIcon;
  }>;
  messageBadge?: ReactNode;
};

function closeOnEscape(event: KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.stopPropagation();
  event.currentTarget.open = false;
  event.currentTarget.querySelector("summary")?.focus();
}

function PublicNavigation({ pathname }: { pathname: string }) {
  return (
    <nav className="public-navigation" aria-label="Public navigation">
      {browseLinks.map(({ href, label, exact }) => {
        const active = exact
          ? pathname === href
          : isNavigationHrefActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            prefetch={false}
            aria-current={active ? "page" : undefined}
          >
            {label}
          </Link>
        );
      })}
      <details className="public-partner-menu" onKeyDown={closeOnEscape}>
        <summary>
          For gyms &amp; coaches <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="public-partner-options">
          <Link
            href={GUIDE_PATHS.gyms}
            aria-current={pathname === GUIDE_PATHS.gyms ? "page" : undefined}
          >
            <Building2 size={22} aria-hidden="true" />
            <span>
              <strong>Gyms &amp; studios</strong>
              <small>
                Manage your class schedule, events and reservations.
              </small>
            </span>
            <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <Link
            href={GUIDE_PATHS.coaches}
            aria-current={pathname === GUIDE_PATHS.coaches ? "page" : undefined}
          >
            <UserRound size={22} aria-hidden="true" />
            <span>
              <strong>Coaches</strong>
              <small>
                Share a booking page for private training and events.
              </small>
            </span>
            <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </div>
      </details>
    </nav>
  );
}

function MobileNavigation({
  pathname,
  assistantInMenu,
  children,
}: {
  pathname: string;
  assistantInMenu: boolean;
  children?: ReactNode;
}) {
  return (
    <details className="public-mobile-menu" onKeyDown={closeOnEscape}>
      <summary aria-label="Menu">
        <Menu size={23} aria-hidden="true" />
      </summary>
      <div className="public-mobile-panel">
        <PublicNavigation pathname={pathname} />
        {children}
        {assistantInMenu && <AssistantEntry />}
      </div>
    </details>
  );
}

function GetStartedLink({ href, current }: { href: string; current: boolean }) {
  return (
    <Link
      href={href}
      className="public-get-started"
      prefetch={false}
      aria-current={current ? "page" : undefined}
    >
      Get Started
    </Link>
  );
}

function GetStartedFromAuthRoute({
  isRegistration,
}: {
  isRegistration: boolean;
}) {
  const search = useSearchParams();
  const returnValues = search?.getAll("returnTo") ?? [];
  const intentValues = search?.getAll("intent") ?? [];
  const returnTo = safeReturnTo(
    returnValues.length === 1 ? returnValues[0] : null,
    "https://movx.invalid",
  );
  const intent =
    intentValues.length === 1 &&
    (intentValues[0] === "coach" || intentValues[0] === "client")
      ? intentValues[0]
      : null;
  const hasContext = returnTo !== "/" || intent !== null;
  return (
    <GetStartedLink
      href={
        hasContext
          ? authenticationStageHref("register", returnTo, intent)
          : GET_STARTED_PATH
      }
      current={hasContext && isRegistration}
    />
  );
}

export function PublicHeader({
  actor,
  accountEntry = false,
  pathname,
  accountLinks,
  messageBadge,
}: PublicHeaderProps) {
  const { session } = useAuthSession();
  const assistantInMenu =
    pathname === "/" || accountEntry || isPublicCoachProfilePath(pathname);
  const showGetStarted =
    actor.status !== "authorized" &&
    session.status !== "signed-in" &&
    session.status !== "recovery-required";
  const isRegistration = pathname === "/register";

  return (
    <header
      className="public-header"
      data-assistant-in-menu={assistantInMenu || undefined}
    >
      <div className="public-header-inner">
        <Link href="/" className="brand-home" aria-label="MovX Club home">
          <Brand compact />
        </Link>
        <PublicNavigation key={pathname} pathname={pathname} />
        <div className="public-header-actions">
          <AssistantEntry />
          {accountLinks.map(({ label, href, Icon }) => (
            <Link
              href={href}
              key={href}
              className={
                href === "/messages"
                  ? "public-account-link"
                  : "public-account-link public-account-link-wide"
              }
            >
              <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
              {href === "/messages" && messageBadge}
            </Link>
          ))}
          <NotificationBell actor={actor} />
          <HeaderAccountControl
            actor={actor}
            pathname={pathname}
            authControl={<AuthStatusLink current={pathname === "/sign-in"} />}
          />
          {showGetStarted &&
            (pathname === "/sign-in" || isRegistration ? (
              <Suspense
                fallback={
                  <GetStartedLink href={GET_STARTED_PATH} current={false} />
                }
              >
                <GetStartedFromAuthRoute isRegistration={isRegistration} />
              </Suspense>
            ) : (
              <GetStartedLink
                href={GET_STARTED_PATH}
                current={pathname === GET_STARTED_PATH}
              />
            ))}
          <MobileNavigation
            key={pathname}
            pathname={pathname}
            assistantInMenu={assistantInMenu}
          >
            {accountLinks
              .filter(({ href }) => href !== "/messages")
              .map(({ href, label }) => (
                <Link
                  key={href}
                  className="public-mobile-account-link"
                  href={href}
                >
                  {label}
                </Link>
              ))}
          </MobileNavigation>
        </div>
      </div>
    </header>
  );
}
