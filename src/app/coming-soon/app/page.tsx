import type { Metadata } from "next";
import Link from "next/link";
import "./app-coming-soon.css";

export const metadata: Metadata = {
  title: "MovX app coming soon",
};

export default function AppComingSoonPage() {
  return (
    <section
      className="movx-app-coming-soon"
      aria-labelledby="app-coming-soon-title"
    >
      <h1 id="app-coming-soon-title">The MovX app is coming soon</h1>
      <Link href="/" className="button lime">
        Back to home
      </Link>
    </section>
  );
}
