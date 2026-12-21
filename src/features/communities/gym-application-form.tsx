"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import type { GymActionState } from "@/app/create-community/gym/actions";
import { COACH_DISCIPLINES, type CoachDiscipline } from "@/domain/coaches";
import {
  gymCommunityPath,
  type OwnedGymApplication,
} from "@/domain/gym-community";
import { CoachLocationPicker } from "@/features/coaches/coach-location-picker";
import type { LocationSearchConfiguration } from "@/location";

function ApplicationFeedback({ errors }: { errors: readonly string[] }) {
  return errors.length ? (
    <ul role="alert" className="gym-application-errors">
      {errors.map((error) => (
        <li key={error}>{error}</li>
      ))}
    </ul>
  ) : null;
}

type GymFormAction = (
  previous: GymActionState,
  form: FormData,
) => Promise<GymActionState>;

export function GymPublicationForm({
  application,
  saveAction,
}: {
  application: OwnedGymApplication;
  saveAction: GymFormAction;
}) {
  const [state, action, pending] = useActionState(saveAction, { errors: [] });
  return (
    <form action={action}>
      <input
        type="hidden"
        name="expectedRevision"
        value={application.revision}
      />
      <input
        type="hidden"
        name="publish"
        value={String(!application.published)}
      />
      <ApplicationFeedback errors={state.errors} />
      <div className="protected-access-actions">
        <button className="button dark" disabled={pending}>
          {pending
            ? "Saving…"
            : application.published
              ? "Hide community"
              : "Publish community"}
        </button>
        {application.published && (
          <Link
            className="button secondary"
            href={gymCommunityPath(application.id)}
          >
            Open public profile
          </Link>
        )}
      </div>
    </form>
  );
}

export function GymApplicationForm({
  application,
  searchConfiguration,
  saveAction,
}: {
  application: OwnedGymApplication | null;
  searchConfiguration: LocationSearchConfiguration;
  saveAction: GymFormAction;
}) {
  const [state, action, pending] = useActionState(saveAction, { errors: [] });
  const [name, setName] = useState(application?.name ?? "");
  const [description, setDescription] = useState(
    application?.description ?? "",
  );
  const [phone, setPhone] = useState(application?.phoneNumber ?? "");
  const [categories, setCategories] = useState<readonly CoachDiscipline[]>(
    application?.disciplines ?? [],
  );
  return (
    <form action={action} className="gym-application-form">
      <input
        type="hidden"
        name="expectedRevision"
        value={application?.revision ?? 0}
      />
      <section
        className="gym-application-panel"
        aria-labelledby="gym-profile-heading"
      >
        <h2 id="gym-profile-heading">Public profile</h2>
        <label className="coach-field">
          Gym or studio name
          <input
            name="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={2}
            maxLength={80}
            required
          />
        </label>
        <label className="coach-field">
          Description
          <textarea
            name="description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={4}
            minLength={40}
            maxLength={1200}
            required
            placeholder="Tell people what training you offer at your gym."
          />
        </label>
        <fieldset className="gym-application-disciplines">
          <legend>Training categories</legend>
          {COACH_DISCIPLINES.map((discipline) => (
            <label key={discipline}>
              <input
                name="discipline"
                value={discipline}
                type="checkbox"
                checked={categories.includes(discipline)}
                onChange={(event) =>
                  setCategories(
                    event.target.checked
                      ? [...categories, discipline]
                      : categories.filter((item) => item !== discipline),
                  )
                }
              />
              {discipline}
            </label>
          ))}
        </fieldset>
      </section>
      <section
        className="gym-application-panel"
        aria-labelledby="gym-location-heading"
      >
        <h2 id="gym-location-heading">Public location</h2>
        <CoachLocationPicker
          purpose="gym"
          initialLocation={
            application
              ? {
                  kind: "independent",
                  label: application.locationLabel,
                  latitude: application.latitude,
                  longitude: application.longitude,
                  source: "manual",
                  provider: null,
                  confirmedAt: "",
                }
              : null
          }
          searchConfiguration={searchConfiguration}
        />
      </section>
      <section
        className="gym-application-panel"
        aria-labelledby="gym-contact-heading"
      >
        <h2 id="gym-contact-heading">Contact for MovX</h2>
        <label className="coach-field">
          Phone number
          <input
            name="phoneNumber"
            type="tel"
            autoComplete="tel"
            placeholder="+49 151 23456789"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            maxLength={40}
            required
            aria-describedby="gym-contact-note"
          />
        </label>
        <p id="gym-contact-note">
          Include the country code. Your phone number is private and used for
          application review.
        </p>
      </section>
      <ApplicationFeedback errors={state.errors} />
      <button className="button dark" type="submit" disabled={pending}>
        {pending
          ? "Submitting…"
          : application?.status === "pending"
            ? "Save application changes"
            : "Submit application"}
      </button>
    </form>
  );
}
