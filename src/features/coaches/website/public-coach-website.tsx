import Link from "next/link";
import { EventCardCover } from "@/features/events/event-card-cover";
import {
  DEFAULT_APPOINTMENT_COVER,
  DEFAULT_EVENT_COVER,
} from "@/features/session-types/activity-cover";
import "@/features/activities/discovery-cards.css";
import {
  ProfileEditRegion,
  type ProfileEditField,
} from "./profile-edit-region";
import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowLeft,
  Building2,
  MapPin,
  UsersRound,
} from "lucide-react";
import { Avatar } from "@/components/ui";
import { profileInitials } from "@/auth/profile-presentation";
import { coachRedirectHref } from "@/domain/coach-public-url";
import type { PublicCoachProfileState } from "@/domain/coaches";
import {
  EMPTY_COACH_WEBSITE_CONTENT,
  type CoachBannerImage,
  publicCoachProfileLinks,
} from "@/domain/coach-website";
import {
  PublicActivityTime,
  publicActivityPrice,
} from "@/features/activities/public-activity-list";
import { gymCommunityPath } from "@/domain/gym-community";
import { gymClassPath } from "@/domain/gym-workspace";
import { CoachSocialLinks } from "./website-social-links";
import { WebsiteLinkIcon, websiteLinkPlatform } from "./website-link-icon";
import type { SessionCatalog } from "@/domain/typed-sessions";
import type { CoachMediaResult, PublicCoachMedia } from "@/domain/coach-media";
import { PublicCoachMediaSection } from "./coach-media-gallery";
import { CoachProfileLocations } from "../coach-profile-locations";
import {
  PublicWebsiteBanner,
  PublicWebsiteShare,
} from "./public-website-controls";
import {
  publicWebsiteIdentity,
  type CoachPublicGroups,
  type CoachPublicGyms,
} from "@/coaches/public-website";

function ProfileActivityCard({
  href,
  title,
  cover,
  fallback = null,
  children,
}: {
  href: string;
  title: string;
  cover: CoachBannerImage | null;
  fallback?: CoachBannerImage | null;
  children: ReactNode;
}) {
  return (
    <li className="explore-card">
      <div className="explore-card-media">
        {!fallback && <Building2 size={26} aria-hidden="true" />}
        <EventCardCover event={cover} coach={fallback} />
      </div>
      <div className="explore-card-body">
        <h3>
          <Link className="explore-card-title" href={href} prefetch={false}>
            {title}
          </Link>
        </h3>
        {children}
      </div>
    </li>
  );
}

type State = Omit<
  Extract<PublicCoachProfileState, { status: "ready" }>,
  "databaseTime"
>;
export function PublicCoachWebsite({
  state,
  marketplace,
  catalog = null,
  groups = { status: "unavailable" },
  gymSchedule,
  origin = null,
  ownProfile = false,
  community,
  memberCount = null,
  onEdit,
  mediaContent,
  appointmentCovers,
  ownerPreview = false,
  draftBannerUrl,
  sectionControls,
  media = { status: "ready", media: { photos: [], video: null } },
}: {
  state: State;
  onEdit?: (field: ProfileEditField) => void;
  mediaContent?: ReactNode;
  appointmentCovers?: Readonly<Record<string, CoachBannerImage>>;
  ownerPreview?: boolean;
  draftBannerUrl?: string | null;
  sectionControls?: Partial<
    Record<"services" | "locations" | "events", ReactNode>
  >;
  marketplace: ReactNode;
  catalog?: SessionCatalog | null;
  groups?: CoachPublicGroups;
  gymSchedule?: CoachPublicGyms;
  origin?: string | null;
  ownProfile?: boolean;
  community?: ReactNode;
  memberCount?: number | null;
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
    ? catalog.types.filter(
        (type) => type.format === "private" && type.bookable && !type.archived,
      )
    : [];
  const intro = onEdit
    ? content.introduction || "Add a short introduction"
    : coach.bio.trim();
  return (
    <article className="coach-personal-website">
      <div className="coach-website-topline">
        <Link href="/explore/communities">
          <ArrowLeft size={16} aria-hidden="true" /> Back to communities
        </Link>
      </div>
      <div className="coach-website-hero">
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
              {memberCount !== null && (
                <span>
                  <UsersRound size={17} aria-hidden="true" />
                  {new Intl.NumberFormat("en").format(memberCount)}{" "}
                  {memberCount === 1 ? "member" : "members"}
                </span>
              )}
              {locations.length ? (
                <a href="#locations">
                  <MapPin size={17} aria-hidden="true" />
                  {primary?.location.label ?? coach.location.label}
                </a>
              ) : (
                <span>
                  <MapPin size={17} aria-hidden="true" />
                  {coach.location.label}
                </span>
              )}
            </div>
            <div className="coach-website-profile-actions">
              <a
                className="coach-website-schedule-action"
                href="#private-schedule"
              >
                View schedule <ArrowDown size={17} aria-hidden="true" />
              </a>
              {!ownProfile && !ownerPreview && community}
              {!ownProfile && !ownerPreview && (
                <Link
                  className="coach-website-secondary"
                  href={`/messages?coach=${coach.profileId}`}
                >
                  Message
                </Link>
              )}
              <a className="coach-website-secondary" href="#membership">
                Memberships
              </a>
              {!ownerPreview && (
                <PublicWebsiteShare
                  url={identity.url}
                  path={identity.path}
                  title={identity.title}
                  description={identity.description}
                />
              )}
            </div>
            {intro &&
              region(
                "introduction",
                "introduction",
                <p className="coach-website-intro">{intro}</p>,
              )}
          </div>
        </header>
      </div>
      <section
        className="coach-website-booking"
        aria-labelledby="coach-booking-heading"
      >
        <div className="coach-booking-heading">
          <h2 id="coach-booking-heading">Private training</h2>
        </div>
        <div className="coach-website-private-panel">
          {(website?.startingRate || onEdit) &&
            region(
              "rate",
              "starting rate",
              website?.startingRate ? (
                <strong className="coach-website-rate">
                  {website.startingRate.label}
                </strong>
              ) : (
                placeholder("Add a starting rate")
              ),
            )}
          {marketplace}
        </div>
      </section>
      {gymSchedule &&
        (gymSchedule.status === "unavailable" ||
          gymSchedule.gyms.length > 0) && (
          <section
            id="gym-schedule"
            className="coach-website-section coach-website-activities"
          >
            <h2>You can find me here</h2>
            {gymSchedule.status === "ready" ? (
              <ul className="explore-grid coach-website-activity-cards">
                {gymSchedule.gyms.map((gym) => (
                  <ProfileActivityCard
                    key={gym.id}
                    title={gym.name}
                    href={gymCommunityPath(gym.id)}
                    cover={gym.cover}
                  >
                    <ul className="coach-website-gym-classes">
                      {gym.classes.map((lesson) => (
                        <li key={lesson.id}>
                          <Link
                            href={gymClassPath(gym.id, lesson.id)}
                            prefetch={false}
                          >
                            {lesson.name}
                            <span className="explore-card-meta">
                              <PublicActivityTime startsAt={lesson.startsAt} />
                              <span>{publicActivityPrice(lesson.amountCents)}</span>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </ProfileActivityCard>
                ))}
              </ul>
            ) : (
              <p role="status">
                We couldn’t load the gym schedule.{" "}
                <a href={`${identity.path}#gym-schedule`}>Try again</a>
              </p>
            )}
          </section>
        )}
      <section
        id="groups"
        className="coach-website-section coach-website-activities"
      >
        <h2 id="events">Events</h2>
        {sectionControls?.events}
        {groups.status === "unavailable" ? (
          <p role="status">
            We couldn’t load this coach’s events.{" "}
            <a href={`${identity.path}#events`}>Try again</a>
          </p>
        ) : groups.sessions.length ? (
          <ul className="explore-grid coach-website-activity-cards">
            {groups.sessions.map((event) => (
              <ProfileActivityCard
                key={event.slug}
                href={`/events/${event.slug}`}
                title={event.title}
                cover={event.cover ?? null}
                fallback={DEFAULT_EVENT_COVER}
              >
                <p className="coach-website-activity-place">{event.venue.name}</p>
                <p className="explore-card-meta">
                  <PublicActivityTime startsAt={event.startsAt} />
                  <strong>
                    {publicActivityPrice(event.priceCents, event.priceMode)}
                  </strong>
                </p>
              </ProfileActivityCard>
            ))}
          </ul>
        ) : (
          <p>No upcoming events.</p>
        )}
      </section>
      <section
        id="services"
        tabIndex={-1}
        className="coach-website-section"
      >
        <h2>Sessions with me</h2>
        {sectionControls?.services}
        {types.length ? (
          <div className="explore-grid coach-website-services">
            {types.map((type) => (
              <article key={type.id} className="explore-card">
                <div className="explore-card-media">
                  <EventCardCover
                    event={appointmentCovers?.[type.id] ?? null}
                    coach={null}
                    fallback={DEFAULT_APPOINTMENT_COVER}
                  />
                  <span className="explore-card-kind">
                    Private session
                  </span>
                </div>
                <div className="explore-card-body">
                  <h3>{type.name}</h3>
                  <p className="explore-card-place">
                    {type.durationMinutes} min
                  </p>
                  {type.description && (
                    <p className="explore-card-description">
                      {type.description}
                    </p>
                  )}
                  <p className="explore-card-meta">
                    <a
                      className="explore-card-title"
                      href={
                        ownerPreview
                          ? "#private-schedule"
                          : coachRedirectHref("", { session: type.id })
                      }
                      aria-label={`View available times for ${type.name}`}
                    >
                      View available times ↗
                    </a>
                  </p>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p>
            {catalog?.enabled
              ? "No publicly bookable private sessions right now."
              : catalog
                ? "Check the schedule for this coach’s private availability."
                : "Session types are unavailable."}
          </p>
        )}
      </section>
      <div className="coach-website-details">
        <div className="coach-website-main">
          <section
            id="membership"
            tabIndex={-1}
            aria-labelledby="coach-website-membership-title"
            className="coach-website-section coach-website-membership"
          >
            <h2 id="coach-website-membership-title">Membership</h2>
            <p>Coming soon</p>
          </section>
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
            <h2>Training with {coach.displayName}</h2>
            {onEdit &&
              coach.bio &&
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
            {onEdit && (
              <div className="coach-about-details">
                {region(
                  "approach",
                  "approach",
                  <div id="approach" tabIndex={-1}>
                    <h3>My approach</h3>
                    <p>{content.approach || "Add your coaching approach"}</p>
                  </div>,
                )}
                {region(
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
          {onEdit &&
            region(
              "faqs",
              "frequently asked questions",
              <section
                id="questions"
                tabIndex={-1}
                className="coach-website-section"
              >
                <h2>FAQs</h2>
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
  );
}
