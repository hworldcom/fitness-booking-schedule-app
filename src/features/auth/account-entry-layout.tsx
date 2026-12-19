import type { ReactNode } from "react";

export function AccountEntryLayout({ children }: { children: ReactNode }) {
  return (
    <section className="authentication-page">
      <div className="authentication-story" aria-hidden="true">
        <div>
          <p>
            Find your next move<span>.</span>
          </p>
          <span className="authentication-story-caption">
            Private training and fitness events
          </span>
        </div>
      </div>
      <div className="authentication-main">
        <div className="authentication-card">{children}</div>
      </div>
    </section>
  );
}
