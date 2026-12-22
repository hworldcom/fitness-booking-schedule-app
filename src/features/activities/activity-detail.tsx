import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar } from "@/components/ui";
import { profileInitials } from "@/auth/profile-presentation";
import "./activity-detail.css";

export function ActivityDetail({
  backHref,
  backLabel,
  title,
  category,
  status,
  media,
  children,
}: {
  backHref: string;
  backLabel: string;
  title: string;
  category: string;
  status?: ReactNode;
  media?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="activity-detail">
      <Link href={backHref} className="activity-detail-back">
        <ArrowLeft size={17} aria-hidden="true" /> {backLabel}
      </Link>
      <div className="activity-detail-layout">
        <header className="activity-detail-heading">
          <p>{category}</p>
          <h1>{title}</h1>
          {status}
        </header>
        <div className="activity-detail-media" aria-hidden="true">
          {media}
        </div>
        <div className="activity-detail-content">{children}</div>
      </div>
    </article>
  );
}

export function ActivityCommunity({
  href,
  name,
  label,
  portrait,
}: {
  href?: string;
  name: string;
  label: string;
  portrait?: string | null;
}) {
  const identity = (
    <>
      <Avatar
        initials={profileInitials(name)}
        imageUrl={portrait}
        color="lavender"
      />
      <span className="activity-community-name">
        <strong>{name}</strong>
        <small>{label}</small>
      </span>
    </>
  );
  return (
    <section
      className="activity-community"
      aria-labelledby="activity-community-heading"
    >
      <h2 id="activity-community-heading">Meet your community</h2>
      {href ? (
        <Link href={href} className="activity-community-card" prefetch={false}>
          {identity}
          <ChevronRight size={19} aria-hidden="true" />
        </Link>
      ) : (
        <div className="activity-community-card">{identity}</div>
      )}
    </section>
  );
}
