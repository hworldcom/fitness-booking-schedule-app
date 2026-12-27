import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { gymChatHref } from "@/domain/gym-chat";
import { signInHref } from "@/auth/return-to";
import { BUSINESS_WORKSPACE_LABEL } from "@/auth/workspace-view";
import { CommunitiesSelector } from "@/components/communities-selector";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { GYM_APPLICATION_PATH, gymCommunityPath } from "@/domain/gym-community";
import {
  GYM_VIEWS,
  GYM_WORKSPACE_PATH,
  gymClassPath,
  gymMoney,
  gymWorkspacePath,
  type GymView,
  type GymWorkspace,
} from "@/domain/gym-workspace";
import { MembershipDirectoryAccess } from "@/features/communities/directory-access";
import { GymClassRow } from "@/features/communities/gym-listing";
import { GymManagedAppointmentEditor } from "@/features/communities/gym-managed-appointment-editor";
import { CampaignOverview } from "@/features/marketing/campaign-overview";
import { GymEngagementWorkspace } from "@/app/gym-workspace/engagement-ui";
import {
  CopyGymInvitation,
  GymAppointmentEditor,
  GymClassForm,
  GymSaveForm,
  GymTeamTextForm,
} from "@/features/communities/gym-workspace-forms";
import {
  currentGymWorkspace,
  gymClassBooking,
} from "@/server/communities/gym-workspace-service";
import { ListingPublishedFlash } from "@/features/session-types/listing-published";
import { currentEventPhotos } from "@/server/group-sessions/event-photo-service";
import { eventDate, eventTime } from "@/features/events/event-contract";
import { saveGymWorkspaceAction } from "./actions";
import "@/features/communities/gym-workspace.css";

export const metadata = { title: "Gym workspace", robots: { index: false } };
export const dynamic = "force-dynamic";

const labels: Record<GymView, string> = {
  activities: "Activities",
  appointments: "Appointments",
  marketing: "Marketing",
  team: "Team",
  community: "Community",
  settings: "Settings",
};

type WorkspaceProps = {
  gym: GymWorkspace;
  view: GymView;
  scope: string;
  edit: string | null;
  roster: readonly { id: string; name: string }[] | null;
  create: boolean;
  createEvent: boolean;
  justPublishedId: string | null;
};

function gymWorkspaceSection({
  gym,
  view,
  scope,
  edit,
  roster,
  create,
  createEvent,
  justPublishedId,
}: WorkspaceProps) {
  const save = (publishClassId: string | null = null) =>
    saveGymWorkspaceAction.bind(
      null,
      scope,
      gym.id,
      randomUUID(),
      view,
      publishClassId,
    );
  switch (view) {
    case "community":
      return <GymEngagementWorkspace id={gym.id} />;
    case "team": {
      const newMemberId = randomUUID();
      return (
        <div className="gym-workspace-stack">
          <section className="gym-workspace-card">
            <h2>Add an instructor</h2>
            <p>They can teach your classes with a name-only roster entry.</p>
            <GymTeamTextForm
              key={newMemberId}
              save={save()}
              id={newMemberId}
              label="Coach name"
            />
          </section>
          <section className="gym-workspace-card">
            <h2>Gym roster</h2>
            {gym.team.length === 0 && <p>No instructors yet.</p>}
            {gym.team.map((member) => (
              <article className="gym-team-entry" key={member.id}>
                <div className="gym-listing-row-details">
                  <h3>{member.name}</h3>
                  <span>
                    {member.status === "linked"
                      ? "Linked profile"
                      : member.status === "invited"
                        ? "Invitation pending"
                        : "Name only"}
                  </span>
                </div>
                {member.status === "name-only" ? (
                  <details>
                    <summary>Invite coach</summary>
                    <p>
                      The invite expires after seven days. The coach must sign
                      in with this email to accept.
                    </p>
                    <GymTeamTextForm
                      key={member.revision}
                      save={save()}
                      id={member.id}
                      revision={member.revision}
                      label={`Email for ${member.name}`}
                      invite
                    />
                  </details>
                ) : (
                  <>
                    {member.invitationId && (
                      <CopyGymInvitation id={member.invitationId} />
                    )}
                    <GymSaveForm
                      key={member.revision}
                      save={save()}
                      operation="clear-link"
                      id={member.id}
                      revision={member.revision}
                    >
                      <button className="gym-action" type="submit">
                        {member.status === "invited"
                          ? "Revoke invite"
                          : "Unlink profile"}
                      </button>
                    </GymSaveForm>
                  </>
                )}
              </article>
            ))}
          </section>
        </div>
      );
    }
    case "activities": {
      const current = gym.classes.find((item) => item.id === edit);
      const classId = current?.id ?? randomUUID();
      const kind = current
        ? (current.kind ?? "class")
        : createEvent
          ? "event"
          : "class";
      const activities = gymWorkspacePath("activities");
      return (
        <div className="gym-workspace-stack">
          {gym.team.length === 0 ? (
            <section className="gym-workspace-card">
              <p>Add an instructor in Team before creating a class or event.</p>
              <Link
                className="gym-action primary"
                href={gymWorkspacePath("team")}
              >
                Go to Team
              </Link>
            </section>
          ) : current?.cancelledAt ? (
            <section className="gym-workspace-card">
              <h2>{current.name}</h2>
              <p>This {kind} has been cancelled.</p>
            </section>
          ) : (
            <section className="gym-workspace-card">
              {!current && (
                <nav aria-label="Create gym activity" className="gym-actions">
                  <Link
                    className="gym-action"
                    href={activities}
                    aria-current={kind === "class" ? "page" : undefined}
                  >
                    Class
                  </Link>
                  <Link
                    className="gym-action"
                    href={`${activities}&kind=event`}
                    aria-current={kind === "event" ? "page" : undefined}
                  >
                    Event
                  </Link>
                </nav>
              )}
              <h2>
                {current
                  ? `Edit ${current.name}`
                  : kind === "event"
                    ? "Create an event"
                    : "Create a group class"}
              </h2>
              <GymClassForm
                key={
                  current
                    ? `${current.id}:${current.revision}`
                    : `${gym.id}:${kind}:${justPublishedId ?? "new"}`
                }
                save={save(current?.published ? null : classId)}
                publishAfterPhotos={save(classId)}
                gymId={gym.id}
                id={classId}
                item={current}
                team={gym.team}
                kind={kind}
              />
            </section>
          )}
          {current && !current.cancelledAt && (
            <section className="gym-workspace-card">
              <h2>Confirmed attendees</h2>
              {roster === null ? (
                <p role="status">
                  We couldn’t verify the roster. Reload this {kind} to try
                  again.
                </p>
              ) : roster.length ? (
                <ul>
                  {roster.map((attendee) => (
                    <li key={attendee.id}>{attendee.name}</li>
                  ))}
                </ul>
              ) : (
                <p>No reservations yet.</p>
              )}
              {roster && roster.length > 0 && (
                <p>
                  To change the booked time, instructor or price, cancel this
                  {kind} and create a new one.
                </p>
              )}
              <details>
                <summary>Cancel {kind}</summary>
                <p>
                  Confirmed spots will be cancelled and the {kind} will be
                  removed from your public profile.
                </p>
                <GymSaveForm
                  save={save()}
                  operation="cancel-class"
                  id={current.id}
                  revision={current.revision}
                >
                  <button className="gym-action" type="submit">
                    Confirm {kind} cancellation
                  </button>
                </GymSaveForm>
              </details>
            </section>
          )}
          {(["class", "event"] as const).map((listingKind) => {
            const listings = gym.classes.filter(
              (item) => (item.kind ?? "class") === listingKind,
            );
            const plural = listingKind === "event" ? "events" : "classes";
            return (
              <section className="gym-workspace-card" key={listingKind}>
                <h2>Upcoming {plural}</h2>
                {listings.length === 0 && <p>No {plural} scheduled.</p>}
                <ul className="gym-listing-rows">
                  {listings.map((item) => (
                    <li className="gym-listing-row" key={item.id}>
                      <GymClassRow item={item} />
                      <Link
                        className="gym-action"
                        href={`${gymWorkspacePath("activities")}&edit=${item.id}`}
                      >
                        {item.cancelledAt
                          ? `View cancelled ${listingKind}`
                          : item.published
                            ? `Manage ${listingKind}`
                            : "Edit draft"}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      );
    }
    case "appointments": {
      const current = gym.appointments.find((item) => item.id === edit);
      const managed = gym.managedAppointments?.find((item) => item.id === edit);
      if (managed || (create && gym.managedAppointments)) {
        return (
          <>
            <Link
              className="gym-back-link"
              href={gymWorkspacePath("appointments", gym.id)}
            >
              ← All appointments
            </Link>
            <h2 className="gym-editor-title">
              {managed ? "Edit appointment" : "Create appointment"}
            </h2>
            <GymManagedAppointmentEditor
              key={
                managed
                  ? `${managed.id}:${managed.revision}`
                  : "new-managed-appointment"
              }
              save={save()}
              gymId={gym.id}
              id={managed?.id ?? randomUUID()}
              appointment={managed}
              providerName={gym.name}
              venue={gym.locationLabel}
              team={gym.team}
            />
          </>
        );
      }
      if (current || create) {
        return (
          <>
            <Link
              className="gym-back-link"
              href={gymWorkspacePath("appointments")}
            >
              ← All appointments
            </Link>
            <h2 className="gym-editor-title">
              {current ? "Edit appointment" : "Create appointment"}
            </h2>
            <GymAppointmentEditor
              key={
                current
                  ? `${current.id}:${current.revision}`
                  : "new-appointment"
              }
              save={save()}
              publishAfterPhotos={save()}
              gymId={gym.id}
              id={current?.id ?? randomUUID()}
              appointment={current}
              offers={gym.eligibleOffers}
              location={gym.locationLabel}
              providerName={gym.name}
            />
          </>
        );
      }
      return (
        <section className="gym-workspace-card">
          <h2>Private training</h2>
          <p>
            {gym.managedAppointments
              ? "Set appointment rates and availability for your gym."
              : "Feature private sessions offered by linked coaches at your gym."}
          </p>
          {!gym.managedAppointments && !gym.venueEnabled && (
            <p>
              Enable your gym as a training location in{" "}
              <Link href={gymWorkspacePath("settings")}>Settings</Link> so
              coaches can add it to their offers.
            </p>
          )}
          <Link
            className="gym-action primary"
            href={`${gymWorkspacePath("appointments")}&create=1`}
          >
            Create appointment
          </Link>
          {gym.appointments.length === 0 &&
            !gym.managedAppointments?.length && <p>No appointments yet.</p>}
          <ul className="gym-listing-rows">
            {gym.managedAppointments?.map((item) => (
              <li className="gym-listing-row" key={item.id}>
                <span className="gym-listing-row-details">
                  <strong>{item.name}</strong>
                  <small>
                    {item.published ? "Published" : "Draft"} ·{" "}
                    {item.durationMinutes} min ·{" "}
                    {item.assignmentActive
                      ? item.coachName
                      : "Coach assignment needs review"}
                  </small>
                </span>
                <Link
                  className="gym-action"
                  href={`${gymWorkspacePath("appointments", gym.id)}&edit=${item.id}`}
                >
                  Edit appointment
                </Link>
              </li>
            ))}
            {gym.appointments.map((item) => (
              <li className="gym-listing-row" key={item.id}>
                <span className="gym-listing-row-details">
                  <strong>{item.name}</strong>
                  <small>
                    {item.published ? "Published" : "Draft"} ·{" "}
                    {item.selections.length} coach
                    {item.selections.length === 1 ? "" : "es"}
                  </small>
                </span>
                <Link
                  className="gym-action"
                  href={`${gymWorkspacePath("appointments")}&edit=${item.id}`}
                >
                  Edit appointment
                </Link>
                {item.published && (
                  <GymSaveForm
                    save={save()}
                    operation="hide-appointment"
                    id={item.id}
                    revision={item.revision}
                  >
                    <button className="gym-action" type="submit">
                      Hide
                    </button>
                  </GymSaveForm>
                )}
              </li>
            ))}
          </ul>
        </section>
      );
    }
    case "settings":
      return (
        <div className="gym-workspace-stack">
          <section className="gym-workspace-card">
            <h2>Gym profile</h2>
            <p>
              {gym.published
                ? "Your gym profile is public."
                : "Publish the gym profile when you’re ready."}
            </p>
            <Link className="gym-action" href={GYM_APPLICATION_PATH}>
              Manage publication
            </Link>
          </section>
          <section className="gym-workspace-card">
            <h2>Training location</h2>
            <p>{gym.locationLabel}</p>
            {gym.venueEnabled ? (
              <p>
                Coaches can choose this gym when they add a training location.
              </p>
            ) : gym.published ? (
              <GymSaveForm save={save()} operation="venue">
                <button className="gym-action primary" type="submit">
                  Enable as a training location
                </button>
              </GymSaveForm>
            ) : (
              <p>
                Publish your gym before making it available as a training
                location.
              </p>
            )}
          </section>
        </div>
      );
    case "marketing":
      return <CampaignOverview host="gym" />;
  }
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string | string[];
    gymId?: string | string[];
    edit?: string | string[];
    create?: string | string[];
    member?: string | string[];
    kind?: string | string[];
    published?: string | string[];
  }>;
}) {
  const query = await searchParams;
  let gymId: string | undefined;
  if (query.gymId !== undefined) {
    if (typeof query.gymId !== "string" || !isCanonicalUuid(query.gymId))
      notFound();
    gymId = query.gymId.toLowerCase();
  }
  const view = GYM_VIEWS.find((item) => item === query.view) ?? "activities";
  const edit = typeof query.edit === "string" ? query.edit : null;
  const createEvent = view === "activities" && query.kind === "event";
  const member =
    view === "community" &&
    typeof query.member === "string" &&
    isCanonicalUuid(query.member)
      ? query.member.toLowerCase()
      : null;
  const workspaceHref = member
    ? `${gymWorkspacePath(view, gymId)}&member=${member}`
    : `${gymWorkspacePath(view, gymId)}${createEvent ? "&kind=event" : ""}`;
  const result = await currentGymWorkspace(
    view === "activities" ? (edit ?? undefined) : undefined,
    view === "appointments",
  );
  if (result.status !== "authorized" || !result.value) {
    const signedOut = result.status === "signed-out";
    const unavailable = result.status === "unavailable";
    if (gymId && !signedOut && !unavailable) notFound();
    return (
      <section className="protected-access-state">
        <h1>Gym workspace</h1>
        <p>
          {signedOut
            ? "Sign in with your gym owner account."
            : unavailable
              ? "We couldn’t verify your access to this workspace."
              : "The workspace opens after your gym is approved."}
        </p>
        <Link
          className="button secondary"
          href={
            signedOut
              ? signInHref(workspaceHref)
              : unavailable
                ? workspaceHref
                : GYM_APPLICATION_PATH
          }
        >
          {signedOut
            ? "Sign in"
            : unavailable
              ? "Try again"
              : "View gym application"}
        </Link>
      </section>
    );
  }
  const { workspace: gym, actorIdentity, scope, roster } = result.value;
  if (gymId && gym.id !== gymId) notFound();
  if (member) redirect(gymChatHref(gym.id, member));
  const publishedClass =
    view === "activities" &&
    gym.classes.find(
      (item) =>
        item.id === query.published && item.published && !item.cancelledAt,
    );
  const activity = publishedClass && gym.published
    ? await gymClassBooking(gym.id, publishedClass.id)
    : null;
  const liveClass =
    activity?.status === "authorized" && activity.value.detail.isPublic
      ? activity.value.detail
      : null;
  const livePhotos = liveClass
    ? await currentEventPhotos({ eventId: liveClass.id, gymId: gym.id }) : null;
  const liveCover = livePhotos?.status === "ready"
    ? livePhotos.media.photos.find(({ slot }) => slot === 0)?.image ?? undefined : undefined;
  return (
    <MembershipDirectoryAccess
      subject={result.actor.authUserId}
      actorIdentity={actorIdentity}
      href={gymId ? workspaceHref : GYM_WORKSPACE_PATH}
      label="gym workspace"
    >
      <section className="gym-workspace-frame">
        <aside>
          <strong>{gym.name}</strong>
          <p>{BUSINESS_WORKSPACE_LABEL}</p>
          <CommunitiesSelector
            current={{ kind: "gym", id: gym.id, name: gym.name }}
          />
          <nav aria-label="Gym workspace">
            {GYM_VIEWS.map((item) => (
              <Link
                key={item}
                href={gymWorkspacePath(item, gymId)}
                aria-current={item === view ? "page" : undefined}
              >
                {labels[item]}
              </Link>
            ))}
          </nav>
        </aside>
        <div className="gym-workspace-content">
          <header className="gym-workspace-heading">
            <h1 id="gym-workspace-title" tabIndex={-1}>
              {labels[view]}
            </h1>
            {gym.published && (
              <Link className="gym-action" href={gymCommunityPath(gym.id)}>
                Public gym
              </Link>
            )}
          </header>
          {liveClass && (
            <ListingPublishedFlash
              key={liveClass.id}
              returnFocusId="gym-workspace-title"
              listing={{
                kind: liveClass.kind === "event" ? "event" : "class",
                name: liveClass.name,
                timing: `${eventDate(liveClass.startsAt)}–${eventTime(new Date(Date.parse(liveClass.startsAt) + liveClass.durationMinutes * 60_000).toISOString())} Berlin time`,
                price: liveClass.amountCents
                  ? gymMoney(liveClass.amountCents)
                  : "Free",
                href: gymClassPath(gym.id, liveClass.id),
                cover: liveCover,
              }}
            />
          )}
          {gymWorkspaceSection({
            gym,
            view,
            scope,
            edit,
            roster,
            create: query.create === "1",
            createEvent,
            justPublishedId: publishedClass ? publishedClass.id : null,
          })}
        </div>
      </section>
    </MembershipDirectoryAccess>
  );
}
