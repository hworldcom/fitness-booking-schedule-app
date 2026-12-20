import Link from "next/link";
import {
  ProfileEditRegion,
  type ProfileEditField,
} from "./profile-edit-region";
import type { ReactNode } from "react";
import { ArrowDown, ArrowLeft, MapPin } from "lucide-react";
import { Avatar } from "@/components/ui";
import { profileInitials } from "@/auth/profile-presentation";
import type { PublicCoachProfileState } from "@/domain/coaches";
import {
  EMPTY_COACH_WEBSITE_CONTENT,
  publicCoachProfileLinks,
} from "@/domain/coach-website";
import { CoachBookingFormatLinks } from "./coach-booking-format-links";
import { CoachGroupSchedule } from "./coach-group-schedule";
import { CoachSocialLinks } from "./website-social-links";
import { WebsiteLinkIcon, websiteLinkPlatform } from "./website-link-icon";
import type { ReviewPageResult } from "@/domain/coach-reviews";
import type { SessionCatalog } from "@/domain/typed-sessions";
import type { CoachMediaResult, PublicCoachMedia } from "@/domain/coach-media";
import { PublicCoachMediaSection } from "./coach-media-gallery";
import { CoachProfileLocations } from "../coach-profile-locations";
import {
  PublicWebsiteBanner,
  PublicWebsiteShare,
} from "./public-website-controls";
import {
  PublicCoachReviews,
  PublicReviewsProvider,
  PublicReviewRating,
} from "./public-coach-reviews";
import {
  publicWebsiteIdentity,
  type CoachPublicGroups,
} from "@/coaches/public-website";

type State = Omit<
  Extract<PublicCoachProfileState, { status: "ready" }>,
  "databaseTime"
>;
export function PublicCoachWebsite({
  state,
  marketplace,
  catalog = null,
  groups = { status: "unavailable" },
  reviews = { status: "unavailable" },
  origin = null,
  ownProfile = false,
  onEdit,
  mediaContent,
  ownerPreview = false,
  draftBannerUrl,
  sectionControls,
  media = { status: "ready", media: { photos: [], video: null } },
}: {
  state: State;
  onEdit?: (field: ProfileEditField) => void;
  mediaContent?: ReactNode;
  ownerPreview?: boolean;
  draftBannerUrl?: string | null;
  sectionControls?: Partial<
    Record<"services" | "locations" | "groups", ReactNode>
  >;
  marketplace: ReactNode;
  catalog?: SessionCatalog | null;
  groups?: CoachPublicGroups;
  reviews?: ReviewPageResult;
  origin?: string | null;
  ownProfile?: boolean;
  media?: CoachMediaResult<PublicCoachMedia>;
}) {
  const { coach, website } = state;
  const region = (
    field: ProfileEditField,
    label: string,
    children: ReactNode,
  ) =>
    onEdit ? (
      <ProfileEditRegion field={field} label={label} onEdit={onEdit}>
        {children}
      </ProfileEditRegion>
    ) : (
      children
    );
  const placeholder = (label: string) => (
    <p className="profile-edit-placeholder">{label}</p>
  );
  const content = website?.content ?? EMPTY_COACH_WEBSITE_CONTENT;
  const locations = coach.locations.filter(
    (location) => location.status === "active",
  );
  const primary = locations.find((location) => location.isPrimary);
  const identity = publicWebsiteIdentity(coach, website, origin);
  const types = catalog?.enabled
    ? catalog.types.filter((type) => type.bookable && !type.archived)
    : [];
  const intro =
    content.introduction ||
    (onEdit
      ? "Add a short introduction"
      : coach.bio.length > 220
        ? `${coach.bio
            .slice(0, 217)
            .replace(/\s+\S*$/, "")
            .trimEnd()}…`
        : coach.bio);
  const sections = [
    ["private-schedule", "Schedule"],
    ["about", "About me"],
    ["services", "Sessions"],
    ...(locations.length ? [["locations", "Locations"]] : []),
    ["groups", "Group sessions"],
    ["reviews", "Reviews"],
    ...(content.faqs.length || onEdit ? [["questions", "FAQs"]] : []),
  ];
  return (
    <PublicReviewsProvider
      key={coach.slug}
      initial={reviews.status === "ready" ? reviews.summary : null}
    >
      <article className="coach-personal-website">
        <div className="coach-website-topline">
          <Link href="/explore">
            <ArrowLeft size={16} aria-hidden="true" /> Back to coaches
          </Link>
          <span>
            {coach.trustKind === "demo"
              ? "DEMO COACH WEBSITE"
              : "MOVX CLUB COACH"}
          </span>
        </div>
        <div className="coach-website-hero">
          <header className="coach-website-identity">
            {region(
              "portrait",
              "coach picture",
              <Avatar
                initials={profileInitials(coach.displayName)}
                imageUrl={coach.portraitUrl}
                alt={
                  coach.portraitUrl
                    ? `${coach.displayName}'s coach portrait`
                    : ""
                }
              />,
            )}
            <div className="coach-website-name">
              {(content.brandLabel || onEdit) &&
                region(
                  "brandLabel",
                  "brand label",
                  <p className="eyebrow">
                    {content.brandLabel || "Add your brand label"}
                  </p>,
                )}
              {region(
                "displayName",
                "display name",
                <h1>{coach.displayName}</h1>,
              )}
              <p className="coach-website-trust">
                {coach.trustKind === "verified"
                  ? "Verified coach"
                  : "Demo coach"}
              </p>
              <div className="coach-website-facts">
                <a href="#locations">
                  <MapPin size={16} aria-hidden="true" />
                  {primary?.publicName ??
                    coach.gymName ??
                    "Independent training place"}{" "}
                  · {primary?.location.label ?? coach.location.label}
                </a>
              </div>
              {intro &&
                region(
                  "introduction",
                  "introduction",
                  <p className="coach-website-intro">{intro}</p>,
                )}
              <a
                className="coach-website-schedule-action"
                href="#private-schedule"
              >
                View schedule <ArrowDown size={17} aria-hidden="true" />
              </a>
            </div>
          </header>
          <div className="coach-website-hero-art">
            {region(
              "banner",
              "banner image",
              <PublicWebsiteBanner
                url={
                  (ownerPreview ? draftBannerUrl : null) ??
                  website?.banner?.hero.url ??
                  null
                }
                name={coach.displayName}
              />,
            )}
          </div>
        </div>
        <div className="coach-website-layout">
          <section
            className="coach-website-booking"
            aria-labelledby="coach-booking-heading"
          >
            <div className="coach-booking-heading">
              <h2 id="coach-booking-heading">Schedule</h2>
              <CoachBookingFormatLinks />
            </div>
            <div className="coach-website-private-panel">{marketplace}</div>
            <section
              id="groups"
              tabIndex={-1}
              className="coach-website-group-panel"
            >
              <h3>Upcoming group sessions</h3>
              {sectionControls?.groups}
              {groups.status === "unavailable" ? (
                <>
                  <p role="status">
                    We couldn’t load this coach’s group sessions.
                  </p>
                  <a href={`${identity.path}#groups`}>Retry group sessions</a>
                </>
              ) : groups.sessions.length ? (
                <CoachGroupSchedule
                  sessions={groups.sessions.map((session) => ({
                    slug: session.slug,
                    title: session.title,
                    discipline: session.discipline,
                    intendedLevel: session.intendedLevel,
                    startsAt: session.startsAt,
                    endsAt: session.endsAt,
                    priceCents: session.priceCents,
                    currency: session.currency,
                    venue: {
                      name: session.venue.name,
                      label: session.venue.label,
                    },
                  }))}
                />
              ) : (
                <p>No upcoming public group sessions right now.</p>
              )}
              <Link className="coach-website-browse-events" href="/events">
                Browse all MovX events ↗
              </Link>
            </section>
          </section>
          <aside
            className="coach-website-contact"
            aria-label="Training and contact"
          >
            <h2>Booking information</h2>
            {region(
              "rate",
              "starting rate",
              website?.startingRate ? (
                <>
                  <strong className="coach-website-rate">
                    {website.startingRate.label}
                  </strong>
                  <p className="coach-website-note">
                    Indicative starting rate. Individual sessions and groups may
                    differ.
                  </p>
                </>
              ) : (
                <p>
                  {onEdit
                    ? "Add or edit your starting rate"
                    : "Get in touch to discuss your training."}
                </p>
              ),
            )}
            {!ownProfile && (
              <Link
                className="coach-website-secondary"
                href={`/messages?coach=${coach.profileId}`}
              >
                Message coach
              </Link>
            )}
            {ownProfile && (
              <p className="coach-website-note">
                This is your public profile. You can’t book or message yourself.
              </p>
            )}
            {!ownerPreview && (
              <PublicWebsiteShare
                url={identity.url}
                path={identity.path}
                title={identity.title}
                description={identity.description}
              />
            )}
          </aside>
        </div>
        <nav
          className="coach-website-navigation"
          aria-label="Coach website sections"
        >
          {sections.map(([id, label]) => (
            <a href={`#${id}`} key={id}>
              {label}
            </a>
          ))}
        </nav>
        <div className="coach-website-details">
          <div className="coach-website-main">
            {!!locations.length && (
              <div
                id="locations"
                tabIndex={-1}
                className="coach-website-section"
              >
                {sectionControls?.locations}
                <CoachProfileLocations
                  coachName={coach.displayName}
                  locations={locations}
                />
              </div>
            )}
            <section id="about" tabIndex={-1} className="coach-website-section">
              <span className="eyebrow">MEET YOUR COACH</span>
              <h2>Training with {coach.displayName}</h2>
              {coach.bio &&
                (onEdit || intro !== coach.bio) &&
                region("bio", "biography", <p>{coach.bio}</p>)}
              {region(
                "disciplines",
                "disciplines",
                <div className="coach-website-tags">
                  {coach.disciplines.map((discipline) => (
                    <span key={discipline}>{discipline}</span>
                  ))}
                </div>,
              )}
              <PublicReviewRating />
              {(!!content.focusLabels.length || onEdit) &&
                region(
                  "focusLabels",
                  "coaching focus",
                  <div
                    className="coach-website-tags"
                    aria-label="Coaching focus"
                  >
                    {content.focusLabels.map((label, index) => (
                      <span key={index}>{label}</span>
                    ))}
                    {!content.focusLabels.length &&
                      placeholder("Add coaching focus and levels")}
                  </div>,
                )}
              {(!!content.languages?.length || onEdit) &&
                region(
                  "languages",
                  "languages spoken",
                  <div className="coach-website-profile-facts">
                    <h3>Languages spoken</h3>
                    {content.languages?.length ? (
                      <ul
                        className="coach-website-tags coach-website-languages"
                        aria-label="Languages spoken"
                      >
                        {content.languages.map((language, index) => (
                          <li key={index}>{language}</li>
                        ))}
                      </ul>
                    ) : (
                      placeholder("Add languages you coach in")
                    )}
                  </div>,
                )}
              {(!!publicCoachProfileLinks(content).length || onEdit) &&
                region(
                  "socialLinks",
                  "social profiles",
                  <div className="coach-website-profile-facts">
                    <h3>Connect with me</h3>
                    {publicCoachProfileLinks(content).length ? (
                      <CoachSocialLinks content={content} />
                    ) : (
                      placeholder(
                        "Add your website, Instagram, Facebook or LinkedIn",
                      )
                    )}
                  </div>,
                )}
              <p className="coach-website-note">
                {coach.trustKind === "verified"
                  ? "MovX verification covers identity and application review only. It does not guarantee licensing, competence, safety or presence at this place."
                  : "This fictional profile uses a public discovery point—not live tracking, current presence or a gym endorsement."}
              </p>
              {region(
                "media",
                "training photos and video",
                mediaContent !== undefined ? (
                  mediaContent
                ) : (
                  <PublicCoachMediaSection
                    key={coach.slug}
                    slug={coach.slug}
                    initial={media}
                  />
                ),
              )}
              {(content.approach || content.experience || onEdit) && (
                <div className="coach-about-details">
                  {(content.approach || onEdit) &&
                    region(
                      "approach",
                      "approach",
                      <div id="approach" tabIndex={-1}>
                        <h3>My approach</h3>
                        <p>
                          {content.approach || "Add your coaching approach"}
                        </p>
                      </div>,
                    )}
                  {(content.experience || onEdit) &&
                    region(
                      "experience",
                      "experience and qualifications",
                      <div id="experience" tabIndex={-1}>
                        <h3>Experience &amp; qualifications</h3>
                        <p>
                          {content.experience ||
                            "Add experience and qualifications"}
                        </p>
                        <p className="coach-website-note">
                          Coach-provided information.
                        </p>
                      </div>,
                    )}
                </div>
              )}
            </section>
            <section
              id="services"
              tabIndex={-1}
              className="coach-website-section"
            >
              <span className="eyebrow">WAYS TO TRAIN</span>
              <h2>Sessions with me</h2>
              {sectionControls?.services}
              {types.length ? (
                <div className="coach-website-services">
                  {types.map((type) => (
                    <div key={type.id}>
                      <span className="eyebrow">
                        {type.format === "private"
                          ? "PRIVATE SESSION"
                          : "GROUP SESSION TYPE"}{" "}
                        · {type.durationMinutes} MIN
                      </span>
                      <h3>{type.name}</h3>
                      {type.description && <p>{type.description}</p>}
                      <a
                        href={
                          type.format === "private"
                            ? "#private-schedule"
                            : "#groups"
                        }
                      >
                        {type.format === "private"
                          ? "View available times"
                          : "View published groups"}{" "}
                        ↗
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <p>
                  {catalog?.enabled
                    ? "No publicly bookable session types right now. Check the schedule and published groups below."
                    : catalog
                      ? "Check private availability and published groups below for this coach’s current sessions."
                      : "Session types are unavailable. You can retry the schedule below."}
                </p>
              )}
            </section>
            <PublicCoachReviews
              key={coach.slug}
              slug={coach.slug}
              initial={reviews}
            />
            {(!!content.faqs.length || onEdit) &&
              region(
                "faqs",
                "frequently asked questions",
                <section
                  id="questions"
                  tabIndex={-1}
                  className="coach-website-section"
                >
                  <h2>Good to know</h2>
                  {!content.faqs.length &&
                    placeholder("Add answers to common questions")}
                  {content.faqs.map((faq, index) => (
                    <details key={index}>
                      <summary>{faq.question}</summary>
                      <p>{faq.answer}</p>
                    </details>
                  ))}
                </section>,
              )}
            {(!!content.links.length || onEdit) &&
              region(
                "links",
                "external links",
                <section className="coach-website-section">
                  <h2>Website &amp; other links</h2>
                  {!content.links.length &&
                    placeholder("Add your website or other links")}
                  <div className="coach-website-external-links">
                    {content.links.map((link, index) => (
                      <a
                        key={index}
                        href={
                          /^https:\/\//i.test(link.url) ? link.url : undefined
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <WebsiteLinkIcon
                          platform={websiteLinkPlatform(link.url)}
                        />{" "}
                        {link.label}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ))}
                  </div>
                </section>,
              )}
          </div>
        </div>
      </article>
    </PublicReviewsProvider>
  );
}
