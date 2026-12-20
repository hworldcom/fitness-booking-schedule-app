"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import {
  Check,
  Eye,
  EyeOff,
  MapPin,
  Save,
  Send,
  ShieldCheck,
} from "lucide-react";
import type {
  CoachAccessProjection,
  CoachGymOption,
  CoachProjection,
} from "@/domain/coaches";
import { COACH_DISCIPLINES } from "@/domain/coaches";
import type { LocationSearchConfiguration } from "@/location";
import { Avatar } from "@/components/ui";
import {
  type CoachProfileActionState,
  updateCoachProfileAction,
} from "@/app/profile/coach/actions";
import { CoachLocationPicker } from "./coach-location-picker";
import { CoachApplicationBanner } from "./coach-application-gate";
import { CoachProfileLocations } from "./coach-profile-locations";
import { CoachProfilePreview } from "./coach-profile-preview";
import { CoachPictureSettings } from "./coach-picture-settings";
import {
  coachWithPortraitOverride,
  type CoachPortraitOverride,
} from "./coach-portrait-preview";
import { CoachWorkspaceHeader } from "./coach-workspace-header";
import { CoachTrainingLocationManager } from "./coach-training-location-manager";
import { CoachPublicUrlSettings } from "./coach-public-url-settings";
import type { CoachPublicHandleResult } from "@/domain/coach-public-url";
import { CoachWebsiteEditor } from "./website/coach-website-editor";
import "./coach-public-url-settings.css";
import type { CoachApplicationContact } from "@/domain/coach-application-contact";
import { CoachApplicationContactFields } from "./coach-application-contact-fields";
import { BookingSiteCoverImage, useBookingSiteDraft } from "./booking-site-draft";

const INITIAL_COACH_PROFILE_ACTION_STATE: CoachProfileActionState =
  Object.freeze({ status: "idle", message: "", errors: Object.freeze([]) });

export function CoachProfileEditor({
  coach,
  gyms,
  ownerDisplayName,
  coachAccess,
  locationSearchConfiguration,
  publicUrl,
  applicationContact = null,
}: {
  coach: CoachProjection | null;
  gyms: readonly CoachGymOption[];
  ownerDisplayName: string;
  coachAccess: CoachAccessProjection;
  locationSearchConfiguration: LocationSearchConfiguration;
  publicUrl?: CoachPublicHandleResult;
  applicationContact?: CoachApplicationContact | null;
}) {
  const bookingSiteDraft = useBookingSiteDraft();
  const [state, formAction, pending] = useActionState(
    async (previous: CoachProfileActionState, data: FormData) => {
      const next = await updateCoachProfileAction(previous, data);
      if (next.status === "saved" && !coach) bookingSiteDraft?.setAddress(null);
      return {
        ...next,
        contactRevision: next.contactRevision ?? previous.contactRevision,
      };
    },
    INITIAL_COACH_PROFILE_ACTION_STATE,
  );
  const [identity, setIdentity] = useState({
    displayName: coach?.displayName ?? ownerDisplayName,
    bio: coach?.bio ?? "",
    timezone: coach?.timezone ?? "Europe/Berlin",
  });
  const [disciplines, setDisciplines] = useState<readonly string[]>(
    coach?.disciplines ?? [],
  );
  const [firstGym, setFirstGym] = useState("");
  const [locationMode, setLocationMode] = useState<"gym" | "independent">(
    coach?.location.kind ?? "gym",
  );
  const [portraitOverride, setPortraitOverride] =
    useState<CoachPortraitOverride | null>(null);
  const visibilityHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (window.location.hash === "#coach-profile-visibility") {
      visibilityHeading.current?.focus({ preventScroll: true });
      visibilityHeading.current?.scrollIntoView({
        behavior: "instant",
        block: "start",
      });
    }
  }, []);
  const previewCoach = coachWithPortraitOverride(coach, portraitOverride);
  const publicationAllowed =
    coachAccess.status === "approved" || coachAccess.status === "demo";
  const firstApplicationSubmission = coachAccess.status === "pending" && !coach;
  const activeLocations =
    coach?.locations.filter((location) => location.status === "active") ?? [];

  return (
    <div className="coach-workspace coach-editor">
      <CoachWorkspaceHeader
        coach={coach}
        ownerDisplayName={ownerDisplayName}
        view="profile"
        profileReturnHref={publicationAllowed ? "/coach" : "/profile"}
      />
      <header className="coach-profile-view-heading">
        <div>
          <span className="eyebrow">
            {publicationAllowed
              ? "APPROVED COACH PROFILE"
              : "PRIVATE COACH APPLICATION"}
          </span>
          <h2>
            {coach && publicationAllowed
              ? "Edit your public coach profile."
              : firstApplicationSubmission
                ? "Submit your coach application."
                : "Edit your coach application."}
          </h2>
          <p>
            {publicationAllowed
              ? "Choose what athletes may see. MovX approval is separate from profile visibility and gives no gym control over your profile."
              : firstApplicationSubmission
                ? "Send your coaching details to MovX for review. You can edit your application after submission."
                : "Update your application details below. They remain private until MovX approves your application."}
          </p>
        </div>
      </header>

      <CoachApplicationBanner
        access={coachAccess}
        hasProfile={Boolean(coach)}
      />
      {bookingSiteDraft?.logo && !previewCoach && (
        <section className="website-editor-panel" aria-label="Logo draft">
          <h3>Logo draft</h3>
          <Avatar imageUrl={bookingSiteDraft.logo} initials="" alt="Logo draft" />
          <p>Save your coach profile to open the logo editor.</p>
          <button type="button" className="button secondary" onClick={() => bookingSiteDraft.setLogo(null)}>
            Discard logo draft
          </button>
        </section>
      )}
      {bookingSiteDraft?.cover && (
        <section className="website-editor-panel" aria-label="Cover photo draft">
          <h3>Cover photo draft</h3>
          <BookingSiteCoverImage url={bookingSiteDraft.cover} />
          <p>Save your coach profile to open the cover photo editor.</p>
          <button type="button" className="button secondary" onClick={() => bookingSiteDraft.setCover(null)}>
            Discard cover draft
          </button>
        </section>
      )}
      {previewCoach && (
        <CoachPictureSettings
          key={previewCoach.profileId}
          coach={previewCoach}
          publicationAllowed={publicationAllowed}
          onImageChange={(imageUrl) =>
            setPortraitOverride({
              profileId: previewCoach.profileId,
              baseImageUrl: coach!.portraitUrl,
              imageUrl,
            })
          }
        />
      )}
      {coach && (
        <CoachWebsiteEditor
          key={coach.profileId}
          coach={previewCoach!}
          publicationAllowed={publicationAllowed}
        />
      )}
      {publicationAllowed && publicUrl && (
        <CoachPublicUrlSettings
          key={
            publicUrl.status === "ready"
              ? `${publicUrl.username}:${publicUrl.revision}:${publicUrl.confirmed}`
              : publicUrl.status
          }
          initial={publicUrl}
          visible={coach?.visibility === "visible"}
        />
      )}

      <div className={`coach-profile-layout${coach ? "" : " no-preview"}`}>
        <div className="coach-profile-editor-column">
          <form
            className="coach-editor-form"
            action={formAction}
            onReset={(event) => event.preventDefault()}
          >
            <section className="coach-editor-panel">
              <div className="coach-editor-section-title">
                <span>01</span>
                <div>
                  <h2>Your coaching identity</h2>
                  <p>
                    Use a public name, a useful biography and up to four
                    focuses.
                  </p>
                </div>
              </div>
              <label className="coach-field">
                <span>Public display name</span>
                <input
                  name="displayName"
                  value={identity.displayName}
                  onChange={(event) =>
                    setIdentity({
                      ...identity,
                      displayName: event.target.value,
                    })
                  }
                  minLength={2}
                  maxLength={80}
                  required
                />
              </label>
              <label className="coach-field">
                <span>Biography</span>
                <textarea
                  name="bio"
                  value={identity.bio}
                  onChange={(event) =>
                    setIdentity({ ...identity, bio: event.target.value })
                  }
                  minLength={40}
                  maxLength={1200}
                  rows={6}
                  placeholder="Explain who you help, how you coach and what a private session feels like."
                  required
                />
                <small>
                  40–1,200 characters. Do not claim unverified credentials.
                </small>
              </label>
              <fieldset className="coach-discipline-fieldset">
                <legend>Disciplines</legend>
                <p>Choose one to four.</p>
                <div>
                  {COACH_DISCIPLINES.map((discipline) => (
                    <label key={discipline}>
                      <input
                        type="checkbox"
                        name="disciplines"
                        value={discipline}
                        checked={disciplines.includes(discipline)}
                        onChange={(event) =>
                          setDisciplines(
                            event.target.checked
                              ? [...disciplines, discipline]
                              : disciplines.filter(
                                  (value) => value !== discipline,
                                ),
                          )
                        }
                      />
                      <span>
                        <Check size={14} aria-hidden="true" /> {discipline}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </section>

            {!publicationAllowed && (
              <CoachApplicationContactFields
                contact={applicationContact}
                revision={
                  state.contactRevision ?? applicationContact?.revision ?? 0
                }
              />
            )}
            <section className="coach-editor-panel">
              <div className="coach-editor-section-title">
                <span>{publicationAllowed ? "02" : "03"}</span>
                <div>
                  <h2>
                    {coach
                      ? "Scheduling settings"
                      : "Your first training place"}
                  </h2>
                  <p>
                    {coach
                      ? "One timezone applies to every location and recurring hour. Manage places separately after saving profile details."
                      : "Create the first confirmed primary location for your coach profile. You can add more after this initial save."}
                  </p>
                </div>
              </div>
              {!coach && (
                <>
                  <div
                    className="coach-location-mode"
                    role="group"
                    aria-label="Location type"
                  >
                    <button
                      type="button"
                      className={locationMode === "gym" ? "active" : ""}
                      aria-pressed={locationMode === "gym"}
                      onClick={() => setLocationMode("gym")}
                    >
                      Reviewed gym
                    </button>
                    <button
                      type="button"
                      className={locationMode === "independent" ? "active" : ""}
                      aria-pressed={locationMode === "independent"}
                      onClick={() => setLocationMode("independent")}
                    >
                      Independent place
                    </button>
                  </div>

                  {locationMode === "gym" ? (
                    <label className="coach-field coach-field-wide">
                      <span>Select a reviewed gym</span>
                      <select
                        name="selectedGymId"
                        value={firstGym}
                        onChange={(event) => setFirstGym(event.target.value)}
                        required
                      >
                        <option value="">Choose a gym</option>
                        {gyms.map((gym) => (
                          <option key={gym.id} value={gym.id}>
                            {gym.name} — {gym.locationLabel}
                          </option>
                        ))}
                      </select>
                      <small>
                        MovX copies its reviewed public label and coordinates.
                        The gym receives no account or authority.
                      </small>
                    </label>
                  ) : (
                    <>
                      <input type="hidden" name="selectedGymId" value="" />
                      <CoachLocationPicker
                        key={bookingSiteDraft?.address ?? "manual"}
                        initialLocation={null}
                        searchConfiguration={locationSearchConfiguration}
                        suggestedAddress={bookingSiteDraft?.address ?? undefined}
                      />
                    </>
                  )}
                  {locationMode === "gym" && (
                    <>
                      <input type="hidden" name="locationLabel" value="" />
                      <input type="hidden" name="latitude" value="" />
                      <input type="hidden" name="longitude" value="" />
                      <input
                        type="hidden"
                        name="locationSource"
                        value="manual"
                      />
                      <input type="hidden" name="locationProvider" value="" />
                      <input
                        type="hidden"
                        name="locationConfirmation"
                        value="confirmed"
                      />
                    </>
                  )}
                </>
              )}
              {coach && (
                <>
                  <input
                    type="hidden"
                    name="selectedGymId"
                    value={coach.selectedGymId ?? ""}
                  />
                  <input
                    type="hidden"
                    name="locationLabel"
                    value={
                      coach.location.kind === "independent"
                        ? coach.location.label
                        : ""
                    }
                  />
                  <input
                    type="hidden"
                    name="latitude"
                    value={
                      coach.location.kind === "independent"
                        ? coach.location.latitude
                        : ""
                    }
                  />
                  <input
                    type="hidden"
                    name="longitude"
                    value={
                      coach.location.kind === "independent"
                        ? coach.location.longitude
                        : ""
                    }
                  />
                  <input
                    type="hidden"
                    name="locationSource"
                    value={
                      coach.location.kind === "independent"
                        ? coach.location.source === "permanent-geocoding"
                          ? "permanent-geocoding"
                          : "manual"
                        : "manual"
                    }
                  />
                  <input
                    type="hidden"
                    name="locationProvider"
                    value={
                      coach.location.kind === "independent" &&
                      coach.location.source === "permanent-geocoding"
                        ? (coach.location.provider ?? "")
                        : ""
                    }
                  />
                  <input
                    type="hidden"
                    name="locationConfirmation"
                    value="confirmed"
                  />
                </>
              )}
              <label className="coach-field">
                <span>Profile timezone</span>
                <input
                  name="timezone"
                  value={identity.timezone}
                  onChange={(event) =>
                    setIdentity({ ...identity, timezone: event.target.value })
                  }
                  maxLength={80}
                  required
                />
                <small>Used later to review weekly training times.</small>
              </label>
            </section>

            <section className="coach-editor-panel">
              <div className="coach-editor-section-title">
                <span>{publicationAllowed ? "03" : "04"}</span>
                <div>
                  <h2
                    ref={visibilityHeading}
                    id="coach-profile-visibility"
                    tabIndex={-1}
                    style={{ scrollMarginTop: 110 }}
                  >
                    Profile access
                  </h2>
                  <p>
                    Choose who can find your profile. You can manage
                    availability with any choice.
                  </p>
                </div>
              </div>
              {publicationAllowed ? (
                <div className="coach-visibility-options">
                  <label>
                    <input
                      type="radio"
                      name="visibility"
                      value="marketplace"
                      defaultChecked={
                        coach?.visibility === "visible" &&
                        coach.marketplaceListed !== false
                      }
                    />
                    <span>
                      <Eye size={18} aria-hidden="true" />
                      <strong>Marketplace</strong>
                      <small>
                        Public profile and booking, listed in Home and Explore.
                      </small>
                    </span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="visibility"
                      value="unlisted"
                      defaultChecked={
                        coach?.visibility === "visible" &&
                        coach.marketplaceListed === false
                      }
                    />
                    <span>
                      <Eye size={18} aria-hidden="true" />
                      <strong>Link only</strong>
                      <small>
                        Public profile and normal booking through your link,
                        without marketplace listing.
                      </small>
                    </span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="visibility"
                      value="hidden"
                      defaultChecked={!coach || coach.visibility === "hidden"}
                    />
                    <span>
                      <EyeOff size={18} aria-hidden="true" />
                      <strong>Private</strong>
                      <small>
                        Only you can view the profile. Your saved hours are
                        retained.
                      </small>
                    </span>
                  </label>
                </div>
              ) : (
                <div className="coach-editor-draft-visibility">
                  <EyeOff size={18} aria-hidden="true" />
                  <div>
                    <strong>Private while under review</strong>
                    <small>
                      MovX will unlock public visibility only after approval.
                    </small>
                  </div>
                  <input type="hidden" name="visibility" value="hidden" />
                </div>
              )}
            </section>

            {state.status !== "idle" && (
              <div
                className={`coach-editor-result ${state.status}`}
                role={state.status === "saved" ? "status" : "alert"}
                aria-live="polite"
              >
                <strong>
                  {state.status !== "saved" || publicationAllowed
                    ? state.message
                    : coachAccess.status === "pending"
                      ? "Application details saved for review. You can continue editing while you wait."
                      : "Application changes saved. Resubmit when you are ready for another review."}
                </strong>
                {state.errors.length > 0 && (
                  <ul>
                    {state.errors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                  </ul>
                )}
                {state.status === "saved" &&
                  publicationAllowed &&
                  state.slug && (
                    <Link href={`/coaches/${state.slug}`}>
                      Open public profile
                    </Link>
                  )}
              </div>
            )}

            <div className="coach-editor-submit">
              <div>
                <ShieldCheck size={20} aria-hidden="true" />
                <span>
                  {publicationAllowed
                    ? coach
                      ? "Profile details save separately from the explicit location controls below."
                      : "Saving confirms this first place. It does not publish availability."
                    : firstApplicationSubmission
                      ? "Submitting confirms your first training place. You can edit your application after submission."
                      : coachAccess.status === "pending"
                        ? "You can keep editing your application while it is under review."
                        : "Save your changes, then resubmit your application for review."}
                </span>
              </div>
              <button className="button dark" type="submit" disabled={pending}>
                {firstApplicationSubmission ? (
                  <Send size={16} aria-hidden="true" />
                ) : (
                  <Save size={16} aria-hidden="true" />
                )}
                {pending
                  ? firstApplicationSubmission
                    ? "Submitting…"
                    : "Saving…"
                  : publicationAllowed
                    ? "Save coach profile"
                    : firstApplicationSubmission
                      ? "Submit application"
                      : "Save application changes"}
              </button>
            </div>
          </form>
        </div>
        {coach && (
          <CoachProfilePreview
            coach={previewCoach!}
            publicationAllowed={publicationAllowed}
          />
        )}
      </div>

      {coach && publicationAllowed && activeLocations.length > 0 && (
        <div className="coach-profile-location-overview">
          <CoachProfileLocations
            coachName={coach.displayName}
            locations={activeLocations}
          />
        </div>
      )}

      {coach && (
        <CoachTrainingLocationManager
          coach={coach}
          gyms={gyms}
          searchConfiguration={locationSearchConfiguration}
          publicationAllowed={publicationAllowed}
        />
      )}

      <div className="coach-location-followup">
        <MapPin size={19} aria-hidden="true" />
        <p>
          Place search assists selection only. MovX stores the provider-neutral
          location you explicitly confirm, never device or live location.
        </p>
      </div>
    </div>
  );
}
