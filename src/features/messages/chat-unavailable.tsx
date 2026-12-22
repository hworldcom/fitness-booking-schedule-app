import Link from "next/link";
import { signInHref } from "@/auth/return-to";

export function ChatUnavailable({
  href,
  headingLevel = 1,
}: {
  href: string;
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className="protected-access-state" role="alert">
      <Heading>Chat is temporarily unavailable</Heading>
      <p>Try again to reopen this chat. Sign in if your session has expired.</p>
      <div className="protected-access-actions">
        <a href={href} className="button dark">
          Try again
        </a>
        <Link href={signInHref(href)} className="button secondary">
          Sign in
        </Link>
      </div>
    </section>
  );
}
