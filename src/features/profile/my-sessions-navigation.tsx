import Link from "next/link";
import { SessionLinkPending } from "./session-link-pending";
import { UserRound, Users } from "lucide-react";

type SessionType = "private" | "group";
export type SessionNavigationAction = (
  type: SessionType,
  href: string,
  event: { preventDefault: () => void },
) => void;
type NavigationProps = {
  active: SessionType;
  onNavigate?: SessionNavigationAction;
  pending?: boolean;
};

const sessionTypes = [
  {
    type: "private",
    href: "/sessions",
    label: "Private sessions",
    Icon: UserRound,
  },
  {
    type: "group",
    href: "/sessions/groups",
    label: "Group sessions",
    Icon: Users,
  },
] as const;

export function MySessionsNavigation({
  active,
  onNavigate,
  pending,
}: NavigationProps) {
  return (
    <nav
      className="workspace-section-navigation my-session-types"
      aria-label="Session type"
    >
      {sessionTypes.map(({ type, href, label, Icon }) => (
        <Link
          key={type}
          href={href}
          prefetch={false}
          aria-label={label}
          aria-current={active === type ? "page" : undefined}
          onNavigate={
            onNavigate ? (event) => onNavigate(type, href, event) : undefined
          }
        >
          <SessionLinkPending
            label={label}
            pending={pending && active === type}
          >
            <Icon size={16} aria-hidden="true" />
          </SessionLinkPending>{" "}
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function MySessionsHeading({
  active,
  onNavigate,
  pending,
}: NavigationProps) {
  return (
    <header className="customer-workspace-heading">
      <h1>My bookings</h1>
      <MySessionsNavigation
        active={active}
        onNavigate={onNavigate}
        pending={pending}
      />
    </header>
  );
}
