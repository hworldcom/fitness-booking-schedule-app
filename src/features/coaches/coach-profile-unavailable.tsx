import Link from "next/link";
import { UserRoundSearch } from "lucide-react";

export function CoachProfileUnavailable() {
  return (
    <section className="coach-directory-state" role="alert">
      <UserRoundSearch size={29} aria-hidden="true" />
      <h1>We couldn’t verify this coach profile.</h1>
      <p>No cached or fixture profile was substituted for unavailable data.</p>
      <Link className="button secondary" href="/explore/communities?host=coach">
        Return to coach discovery
      </Link>
    </section>
  );
}
