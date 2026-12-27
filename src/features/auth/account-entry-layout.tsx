import type { ReactNode } from "react";

export function AccountEntryLayout({
  children,
  photo = false,
}: {
  children: ReactNode;
  photo?: boolean;
}) {
  return (
    <section className="authentication-page">
      <div
        className="authentication-story"
        data-photo={photo || undefined}
        aria-hidden="true"
      >
        <div>
          <p>
            Find your next move<span>.</span>
          </p>
          <span className="authentication-story-caption">
            {photo
              ? "Private training, group classes, and events"
              : "Private training and fitness events"}
          </span>
        </div>
      </div>
      <div className="authentication-main">
        <div className="authentication-card">{children}</div>
      </div>
    </section>
  );
}
