"use client";

import { ArrowLeft, Pencil, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { profileInitials } from "@/auth/profile-presentation";
import { normalizeUsername } from "@/account/contracts";
import { Avatar, Brand } from "@/components/ui";
import {
  createBookingSiteProfileAction,
  publishBookingSiteAction,
} from "@/app/profile/coach/actions";
import {
  BOOKING_SITE_SETUP_TITLE,
  suggestedBookingSiteUsernameFromName,
  type BookingSiteImportDetails,
  type BookingSiteImportResult,
  type BookingSiteImportSource,
} from "@/domain/booking-site-import";
import type { CoachPublicHandleResult } from "@/domain/coach-public-url";
import type { CoachGymOption, CoachProjection } from "@/domain/coaches";
import type { BookingSiteLocationSearchConfiguration } from "@/location";
import { COACH_GET_STARTED_HREF } from "@/domain/coach-workspace";
import { BookingSiteImportLink } from "./booking-site-import-link";
import { BookingSiteDescriptionEditor } from "./booking-site-description-editor";
import { PublishedBookingSitePreview } from "./published-booking-site-preview";
import { BookingSiteFirstSession } from "@/components/booking-site-first-session";
import {
  BookingSiteFinishFields,
  bookingSiteProfileForm,
  saveBookingSiteCover,
  saveBookingSiteLogo,
} from "./booking-site-finish";
import {
  BookingSiteImportPhotos,
  type BookingSitePhoto,
} from "./booking-site-import-photos";
import {
  BookingSiteCoverImage,
  useBookingSiteDraft,
} from "./booking-site-draft";
import "./booking-site-import.css";

type ImportError = Exclude<BookingSiteImportResult["status"], "ready">;
type SourceError = "invalid-source" | "no-details";
type SetupMethod = "import" | "manual";
type SetupStep =
  "choice" | "links" | "review" | "guided" | "finish" | "complete";
type ReviewField =
  "name" | "link" | "logo" | "cover" | "location" | "description";
type ReviewEdit = { field: ReviewField; details: BookingSiteImportDetails };
const reviewTitles: Record<ReviewField, string> = {
  name: "Edit public name",
  link: "Edit booking site link",
  logo: "Logo and cover photo",
  cover: "Logo and cover photo",
  location: "Edit location",
  description: "Edit description",
};
type LookupSource = BookingSiteImportSource | "both";
const unavailable = "Not available";
const locationRequiredMessage =
  "Add a gym to Your gyms before creating your booking site.";

const guidedSteps = [
  {
    field: "name",
    title: "Name your booking site",
    help: "Use the name clients will see. Enter at least two characters.",
  },
  {
    field: "link",
    title: "Choose your booking link",
    help: "Save your username here or continue and finish your link later.",
  },
  {
    field: "logo",
    title: "Add your logo and cover photo",
    help: "You can add or change your photos later.",
  },
  { field: "location", title: "Where do you coach?" },
  {
    field: "description",
    title: "Describe your coaching",
    help: "Tell clients what you offer and who it’s for.",
  },
] as const;

const setupStepCount = guidedSteps.length + 1;
const setupSteps = {
  choice: { title: BOOKING_SITE_SETUP_TITLE, progress: 1 },
  links: { title: "Add your website or Instagram", progress: 2 },
  review: { title: "Review imported details", progress: setupStepCount },
} as const;

const sourceErrors: Record<LookupSource, Record<SourceError, string>> = {
  website: {
    "invalid-source": "Enter a public website address, such as yourstudio.com.",
    "no-details":
      "We couldn’t find details on this website. Try another page or continue manually.",
  },
  instagram: {
    "invalid-source": "Enter an Instagram handle or profile link.",
    "no-details":
      "We couldn’t find these profile details. Use a public Business or Creator profile.",
  },
  both: {
    "invalid-source":
      "Enter a public website address and an Instagram profile link or handle.",
    "no-details":
      "We couldn’t find details from these links. Try another link or continue manually.",
  },
};

const errorMessages: Record<Exclude<ImportError, SourceError>, string> = {
  "instagram-unavailable":
    "Instagram import is unavailable here. Try your website or continue manually.",
  "signed-out": "Sign in again to import profile details.",
  forbidden: "Your coach access could not be verified.",
  unavailable: "We couldn’t read this link. Try again or continue manually.",
};

function errorMessage(status: ImportError, source: LookupSource) {
  if (status === "invalid-source" || status === "no-details")
    return sourceErrors[source][status];
  return errorMessages[status] ?? errorMessages.unavailable;
}

// Setup previews show the current draft. The success window loads the saved public page.
function BookingSitePagePreview({
  details,
  initialDisplayName,
  username,
  focus,
}: {
  details?: BookingSiteImportDetails;
  initialDisplayName?: string;
  username?: string | null;
  focus?: ReviewField;
}) {
  const heading = useId();
  const displayName = details
    ? details.displayName
    : initialDisplayName?.trim();
  const bio = details ? details.bio : "Your bio will appear here.";
  return (
    <aside
      className="booking-site-page-preview"
      aria-labelledby={heading}
      data-guide-focus={focus}
    >
      <h3 id={heading}>Booking page preview</h3>
      <div className="booking-site-preview-page">
        <div className="booking-site-preview-topline">
          <Brand compact />
          {(username || focus === "link") && (
            <span className="booking-site-preview-link">
              {username ? `movx.club/@${username}` : "Your booking link"}
            </span>
          )}
        </div>
        <div className="booking-site-preview-banner">
          {details?.coverPreviewUrl && (
            <BookingSiteCoverImage url={details.coverPreviewUrl} />
          )}
        </div>
        <div className="booking-site-preview-content">
          {displayName || details?.picturePreviewUrl ? (
            <Avatar
              initials={profileInitials(displayName ?? "")}
              imageUrl={details?.picturePreviewUrl}
            />
          ) : (
            !details && (
              <span className="avatar lime" aria-hidden="true">
                <UserRound size={24} />
              </span>
            )
          )}
          {(displayName || !details || focus === "name") && (
            <h4 className="booking-site-preview-name">
              {displayName || "Your coaching name"}
            </h4>
          )}
          {(bio || focus === "description") && (
            <p className="booking-site-preview-description">
              {bio || "Your description will appear here."}
            </p>
          )}
          {(details?.address || focus === "location") && (
            <div className="booking-site-preview-location">
              <strong>Suggested address</strong>
              <p>{details?.address || "Add an address to preview it here."}</p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

function ReviewRow({
  label,
  children,
  field,
  onEdit,
}: {
  label: string;
  children: ReactNode;
  field: ReviewField;
  onEdit: (field: ReviewField) => void;
}) {
  return (
    <div className="booking-site-review-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
      <dd className="booking-site-review-action">
        <button
          type="button"
          className="booking-site-review-edit"
          data-review-field={field}
          aria-label={`Edit ${label.toLowerCase()}`}
          onClick={() => onEdit(field)}
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
      </dd>
    </div>
  );
}

function BookingSiteImportReview({
  details,
  username,
  onEdit,
}: {
  details: BookingSiteImportDetails;
  username: string;
  onEdit: (field: ReviewField) => void;
}) {
  return (
    <dl className="booking-site-import-review">
      <ReviewRow label="Public name" field="name" onEdit={onEdit}>
        {details.displayName || unavailable}
      </ReviewRow>
      <ReviewRow label="Booking site link" field="link" onEdit={onEdit}>
        {username ? `movx.club/@${username}` : unavailable}
      </ReviewRow>
      <ReviewRow label="Logo" field="logo" onEdit={onEdit}>
        {details.picturePreviewUrl ? (
          <Avatar
            initials={profileInitials(details.displayName ?? "")}
            imageUrl={details.picturePreviewUrl}
            alt="Logo"
          />
        ) : (
          unavailable
        )}
      </ReviewRow>
      <ReviewRow label="Cover photo" field="cover" onEdit={onEdit}>
        {details.coverPreviewUrl ? (
          <BookingSiteCoverImage url={details.coverPreviewUrl} />
        ) : (
          unavailable
        )}
      </ReviewRow>
      <ReviewRow label="Location" field="location" onEdit={onEdit}>
        {details.address || unavailable}
      </ReviewRow>
      <ReviewRow label="Description" field="description" onEdit={onEdit}>
        {details.bio || unavailable}
      </ReviewRow>
    </dl>
  );
}

function BookingSiteImportTextField({
  edit,
  onChange,
}: {
  edit: ReviewEdit;
  onChange: (details: BookingSiteImportDetails) => void;
}) {
  const { field, details } = edit;
  if (field === "description")
    return (
      <BookingSiteDescriptionEditor
        name={details.displayName ?? ""}
        description={details.bio ?? ""}
        onChange={(bio) => onChange({ ...details, bio })}
      />
    );
  if (field === "location")
    return (
      <label className="coach-field">
        <span>Suggested address</span>
        <input
          value={details.address ?? ""}
          maxLength={240}
          autoComplete="street-address"
          onChange={(event) =>
            onChange({ ...details, address: event.target.value })
          }
        />
        <small>
          Confirm this address in Training locations before using it for
          bookings.
        </small>
      </label>
    );
  return (
    <label className="coach-field">
      <span>Public name</span>
      <input
        value={details.displayName ?? ""}
        maxLength={80}
        onChange={(event) =>
          onChange({ ...details, displayName: event.target.value })
        }
      />
    </label>
  );
}

export function BookingSiteImport({
  initialDisplayName,
  publicUrl,
  coach,
  liveUrl,
  siteHost,
  gyms,
  scope,
  locationSearchConfiguration,
}: {
  initialDisplayName: string;
  publicUrl?: CoachPublicHandleResult;
  coach: CoachProjection | null;
  liveUrl?: string;
  siteHost: string;
  gyms: readonly CoachGymOption[];
  scope: string;
  locationSearchConfiguration: BookingSiteLocationSearchConfiguration;
}) {
  const router = useRouter();
  const bookingSiteDraft = useBookingSiteDraft();
  const heading = useId();
  const existingPublicSite = coach?.visibility === "visible";
  const [step, setStep] = useState<SetupStep | "closed">(
    liveUrl
      ? "complete"
      : existingPublicSite
        ? "finish"
        : bookingSiteDraft?.setupComplete
          ? "closed"
          : "choice",
  );
  const [method, setMethod] = useState<SetupMethod>("import");
  const [website, setWebsite] = useState("");
  const [instagram, setInstagram] = useState("");
  const [result, setResult] = useState<BookingSiteImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<BookingSiteImportDetails | null>(null);
  const [edit, setEdit] = useState<ReviewEdit | null>(null);
  const [guidedOrigin, setGuidedOrigin] = useState<"choice" | "review">(
    "choice",
  );
  const [photoBusy, setPhotoBusy] = useState(false);
  const [savedUsername, setSavedUsername] = useState(
    (publicUrl?.status === "ready" && publicUrl.username) || "",
  );
  const [username, setUsername] = useState<string | null>(null);
  const [finishDetails, setFinishDetails] =
    useState<BookingSiteImportDetails | null>(
      existingPublicSite && coach
        ? {
            displayName: coach.displayName,
            bio: coach.bio,
            address: coach.location.label,
            pictureUrl: null,
            picturePreviewUrl: coach.portraitUrl ?? undefined,
          }
        : null,
    );
  const [publishedUrl, setPublishedUrl] = useState(liveUrl);
  const [saving, setSaving] = useState(false);
  const [finishError, setFinishError] = useState(
    existingPublicSite && !liveUrl
      ? "We couldn’t verify publication. Try again here."
      : "",
  );
  const [saved, setSaved] = useState({
    profile: existingPublicSite,
    logo: existingPublicSite && Boolean(coach?.portraitUrl),
    cover: false,
    version: null as string | null,
  });
  const [failedPhoto, setFailedPhoto] = useState<"logo" | "cover" | null>(null);
  const finishOrigin = useRef<"review" | "guided">("review");
  const creating = useRef(false);
  const inFlight = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const importOption = useRef<HTMLInputElement>(null);
  const websiteField = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const returnToField = useRef<ReviewField | "guided" | null>(null);
  const field = edit?.field;
  const guidedIndex =
    step === "guided"
      ? guidedSteps.findIndex((entry) => entry.field === field)
      : -1;
  const guided = guidedSteps[guidedIndex];
  const lastGuidedStep = guidedIndex === guidedSteps.length - 1;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      inFlight.current?.abort();
    };
  }, []);

  useEffect(() => {
    scrollArea.current?.scrollTo(0, 0);
    if (step === "choice") importOption.current?.focus({ preventScroll: true });
    if (step === "links") websiteField.current?.focus({ preventScroll: true });
    if (step === "guided" || step === "finish" || step === "complete")
      reviewHeading.current?.focus({ preventScroll: true });
    if (step === "review") {
      const row =
        !field && returnToField.current
          ? dialog.current?.querySelector<HTMLButtonElement>(
              `[data-review-field="${returnToField.current}"]`,
            )
          : null;
      if (row) row.focus();
      else reviewHeading.current?.focus({ preventScroll: true });
    }
  }, [step, field]);

  const websiteInput = website.trim();
  const instagramInput = instagram.trim();
  const source =
    websiteInput && instagramInput
      ? "both"
      : instagramInput
        ? "instagram"
        : "website";
  const url = instagramInput || websiteInput;
  const details = edit?.details ?? draft;
  const linkName =
    savedUsername ||
    (step === "guided" && guidedOrigin === "choice"
      ? suggestedBookingSiteUsernameFromName(details?.displayName ?? "")
      : result?.status === "ready"
        ? (result.suggestedUsername ?? "")
        : "");
  const currentUsername = username ?? linkName;

  function openField(field: ReviewField) {
    if (!draft) return;
    returnToField.current = field;
    if (field === "link") setUsername(null);
    setEdit({ field, details: draft });
  }

  function startGuided(origin: "choice" | "review") {
    const startingDetails =
      origin === "review"
        ? draft
        : {
            displayName: initialDisplayName.trim().slice(0, 80) || null,
            bio: null,
            address: null,
            pictureUrl: null,
          };
    if (!startingDetails) return;
    setGuidedOrigin(origin);
    setUsername(null);
    returnToField.current = origin === "review" ? "guided" : null;
    setEdit({ field: guidedSteps[0].field, details: startingDetails });
    setStep("guided");
  }

  function changeField(details: BookingSiteImportDetails) {
    setEdit((current) => current && { ...current, details });
  }

  function changePhoto(photo: BookingSitePhoto, url: string | undefined) {
    setEdit(
      (current) =>
        current && {
          ...current,
          details:
            photo === "logo"
              ? { ...current.details, picturePreviewUrl: url, pictureUrl: null }
              : { ...current.details, coverPreviewUrl: url },
        },
    );
  }

  function cancelLookup() {
    inFlight.current?.abort();
    inFlight.current = null;
    setBusy(false);
  }

  function closeSetup() {
    cancelLookup();
    dialog.current?.close();
    setStep("closed");
    bookingSiteDraft?.completeSetup();
  }

  function exitSetup() {
    if (creating.current) return;
    closeSetup();
    router.replace(COACH_GET_STARTED_HREF);
  }

  async function saveSite(
    details: BookingSiteImportDetails,
    fields?: FormData,
  ) {
    if (creating.current) return;
    if (
      !coach &&
      !saved.profile &&
      !fields?.get("bookingSiteLocations")
    ) {
      setFinishError(locationRequiredMessage);
      return;
    }
    if (!details.picturePreviewUrl && !coach?.portraitUrl && !saved.logo) {
      setFinishError("Add a logo before publishing your booking site.");
      setStep("finish");
      return;
    }
    creating.current = true;
    setSaving(true);
    setFinishError("");
    setFailedPhoto(null);
    let stage = "booking site";
    let progress = saved;
    try {
      if (!progress.profile) {
        const form = bookingSiteProfileForm(details, coach, scope, fields);
        const result = await createBookingSiteProfileAction(form);
        if (result.status !== "saved") {
          setFinishError(result.errors.join(" ") || result.message);
          setStep("finish");
          return;
        }
        if (!result.bookingSiteVersion)
          throw new Error("Missing saved site version");
        progress = {
          ...progress,
          profile: true,
          version: result.bookingSiteVersion,
        };
        setSaved(progress);
        setFinishDetails({
          ...details,
          displayName: String(form.get("displayName")).trim(),
          bio: String(form.get("bio")).trim(),
          address:
            coach?.location.label ??
            gyms.find((gym) => gym.id === form.get("selectedGymId"))
              ?.locationLabel ??
            String(form.get("locationLabel") ?? ""),
        });
      }
      if (details.picturePreviewUrl && !progress.logo) {
        stage = "logo";
        await saveBookingSiteLogo(details.picturePreviewUrl, scope);
        progress = { ...progress, logo: true };
        setSaved(progress);
      }
      if (details.coverPreviewUrl && !progress.cover) {
        stage = "cover photo";
        await saveBookingSiteCover(details.coverPreviewUrl, scope);
        setSaved({ ...progress, cover: true });
      }
      stage = "publication";
      const published = await publishBookingSiteAction(scope, progress.version);
      if (published.status !== "live") {
        setFinishError(
          published.status === "details-required"
            ? "Save a logo and confirm a training location before publishing."
            : published.status === "conflict"
              ? "Your profile changed. Reopen booking site setup and review the current details before publishing."
              : "We couldn’t verify publication. Try again here.",
        );
        setStep("finish");
        return;
      }
      setPublishedUrl(published.url);
      setStep("complete");
    } catch {
      if (stage === "logo" || stage === "cover photo")
        setFailedPhoto(stage === "logo" ? "logo" : "cover");
      setFinishError(`We couldn’t verify the ${stage} save. Try again here.`);
      setStep("finish");
    } finally {
      creating.current = false;
      setSaving(false);
    }
  }

  function createSite(
    details: BookingSiteImportDetails,
    origin: "review" | "guided",
  ) {
    finishOrigin.current = origin;
    const pending = {
      ...details,
      displayName:
        details.displayName?.trim() || coach?.displayName || initialDisplayName,
      bio: details.bio?.trim() ?? coach?.bio ?? "",
    };
    setFinishDetails(pending);
    setFinishError("");
    if (
      !coach ||
      (!coach.portraitUrl && !pending.picturePreviewUrl) ||
      pending.displayName.trim().length < 2 ||
      pending.bio.trim().length < 40
    ) {
      setStep("finish");
      return;
    }
    void saveSite(pending);
  }

  function advanceGuided() {
    if (!guided || !edit || photoBusy) return;
    if (
      guided.field === "name" &&
      (edit.details.displayName?.trim().length ?? 0) < 2
    )
      return;
    if (lastGuidedStep) {
      const { details } = edit;
      createSite(
        {
          ...details,
          displayName: details.displayName?.trim() || null,
          address: details.address?.trim() || null,
          bio:
            guidedOrigin === "choice"
              ? details.bio?.trim() || null
              : (details.bio?.trim() ?? null),
        },
        "guided",
      );
      return;
    }
    setEdit({ ...edit, field: guidedSteps[guidedIndex + 1].field });
  }

  function goBack() {
    if (creating.current) return;
    if (step === "finish") {
      if (!saved.profile) setStep(finishOrigin.current);
      return;
    }
    if (guided && edit) {
      if (photoBusy) return;
      if (guidedIndex > 0)
        setEdit({ ...edit, field: guidedSteps[guidedIndex - 1].field });
      else {
        setEdit(null);
        setStep(guidedOrigin);
      }
      return;
    }
    if (edit) {
      if (!photoBusy) setEdit(null);
      return;
    }
    cancelLookup();
    setStep(step === "review" ? "links" : "choice");
  }

  async function loadDetails() {
    if (inFlight.current || !url) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setResult(null);
    try {
      const response = await fetch("/api/coach/booking-site-import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          website: websiteInput,
          instagram: instagramInput,
        }),
        signal: controller.signal,
      });
      const next: BookingSiteImportResult = await response.json();
      if (controller.signal.aborted) return;
      setResult(next);
      if (next.status === "ready") {
        returnToField.current = null;
        setUsername(null);
        setDraft(next.details);
        setStep("review");
      }
    } catch {
      if (!controller.signal.aborted) setResult({ status: "unavailable" });
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setBusy(false);
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === "choice") {
      if (method === "manual") startGuided("choice");
      else setStep("links");
    } else if (step === "links") {
      void loadDetails();
    } else if (step === "guided") {
      advanceGuided();
    } else if (step === "review" && edit) {
      if (photoBusy) return;
      const { details, field } = edit;
      setDraft({
        ...details,
        displayName:
          field === "name"
            ? (details.displayName?.trim() ?? null)
            : details.displayName,
        bio:
          field === "description" ? (details.bio?.trim() ?? null) : details.bio,
        address:
          field === "location"
            ? details.address?.trim() || null
            : details.address,
      });
      setEdit(null);
    } else if (step === "review" && draft) {
      createSite(draft, "review");
    } else if (step === "finish" && finishDetails) {
      void saveSite(finishDetails, new FormData(event.currentTarget));
    }
  }

  if (step === "closed") return null;
  const progress =
    step === "guided"
      ? guidedIndex + 2
      : step === "finish" || step === "complete"
        ? setupStepCount
        : setupSteps[step].progress;
  const title =
    step === "complete"
      ? "Your booking site is live"
      : step === "finish"
        ? "Finish your booking site"
        : step === "guided"
          ? guided?.title
          : field
            ? reviewTitles[field]
            : setupSteps[step].title;
  const actionLabel = saving
    ? "Saving…"
    : {
        choice: "Continue",
        links: busy ? "Importing…" : "Import details",
        guided: lastGuidedStep ? "Create booking site" : "Continue",
        finish:
          finishError && finishError !== locationRequiredMessage
            ? "Retry save"
            : "Create booking site",
        complete: "Back to Get Started",
        review:
          field === "link"
            ? "Done"
            : field
              ? "Save changes"
              : "Create booking site",
      }[step];
  const emptyPhotos = !details?.picturePreviewUrl && !details?.coverPreviewUrl;
  const cannotContinue =
    guided?.field === "name"
      ? (details?.displayName?.trim().length ?? 0) < 2
      : guided?.field === "logo" && emptyPhotos;
  const guideLaunch = step === "review" && !edit && Boolean(draft);
  const photoSkip = guided?.field === "logo";

  return (
    <dialog
      ref={dialog}
      className="booking-site-setup"
      aria-labelledby={heading}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !field || event.defaultPrevented) return;
        event.preventDefault();
        goBack();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (creating.current) return;
        if (field) goBack();
        else exitSetup();
      }}
    >
      <header className="booking-site-setup-header">
        <Brand compact />
        <progress
          aria-label="Booking site setup progress"
          max={setupStepCount}
          value={progress}
        />
        <button
          type="button"
          className="booking-site-setup-exit"
          aria-label="Close booking site setup"
          onClick={exitSetup}
          disabled={saving}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <form className="booking-site-setup-form" onSubmit={submit}>
        <div className="booking-site-setup-scroll" ref={scrollArea}>
          <div
            className={
              step === "complete"
                ? "booking-site-setup-content booking-site-setup-success"
                : step !== "links"
                  ? "booking-site-setup-content booking-site-setup-content-wide"
                  : "booking-site-setup-content"
            }
          >
            {step !== "choice" &&
              step !== "complete" &&
              !(step === "finish" && saved.profile) && (
                <button
                  type="button"
                  className="booking-site-setup-back"
                  aria-label={
                    step === "finish"
                      ? "Back to booking site details"
                      : step === "links"
                        ? "Back to setup options"
                        : guided
                          ? guidedIndex > 0
                            ? "Back to previous step"
                            : guidedOrigin === "review"
                              ? "Back to import review"
                              : "Back to setup options"
                          : field
                            ? "Back to import review"
                            : "Back to import links"
                  }
                  disabled={photoBusy || saving}
                  onClick={goBack}
                >
                  <ArrowLeft size={16} aria-hidden="true" /> Back
                </button>
              )}
            <h2 id={heading} ref={reviewHeading} tabIndex={-1}>
              {title}
            </h2>
            {step === "choice" && (
              <div className="booking-site-preview-layout">
                <fieldset className="booking-site-setup-methods">
                  <legend className="sr-only">Choose how to start</legend>
                  <label className="booking-site-setup-method">
                    <input
                      ref={importOption}
                      type="radio"
                      name="booking-site-setup-method"
                      aria-labelledby={`${heading}-import-label`}
                      aria-describedby={`${heading}-import-description`}
                      checked={method === "import"}
                      onChange={() => setMethod("import")}
                    />
                    <span>
                      <strong id={`${heading}-import-label`}>
                        Import from your links
                      </strong>
                      <span id={`${heading}-import-description`}>
                        Prefill your booking site from your website, Instagram,
                        or both.
                      </span>
                    </span>
                  </label>
                  <label className="booking-site-setup-method">
                    <input
                      type="radio"
                      name="booking-site-setup-method"
                      aria-labelledby={`${heading}-manual-label`}
                      aria-describedby={`${heading}-manual-description`}
                      checked={method === "manual"}
                      onChange={() => setMethod("manual")}
                    />
                    <span>
                      <strong id={`${heading}-manual-label`}>
                        Start from scratch
                      </strong>
                      <span id={`${heading}-manual-description`}>
                        Enter your booking site details in the editor.
                      </span>
                    </span>
                  </label>
                </fieldset>
                <BookingSitePagePreview
                  initialDisplayName={initialDisplayName}
                />
              </div>
            )}
            {step === "links" && (
              <>
                <p>
                  One link is enough. Your website takes priority, and Instagram
                  fills any gaps.
                </p>
                <div
                  className="booking-site-setup-fields"
                  onChange={() => setResult(null)}
                >
                  <label className="coach-field">
                    <span>Website</span>
                    <input
                      ref={websiteField}
                      type="text"
                      inputMode="url"
                      autoComplete="url"
                      placeholder="yourstudio.com"
                      value={website}
                      maxLength={2048}
                      disabled={busy}
                      onChange={(event) => setWebsite(event.target.value)}
                    />
                  </label>
                  <label className="coach-field">
                    <span>Instagram</span>
                    <input
                      type="text"
                      autoCapitalize="none"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="@yourstudio"
                      value={instagram}
                      maxLength={2048}
                      disabled={busy}
                      onChange={(event) => setInstagram(event.target.value)}
                    />
                  </label>
                </div>
                {busy && <p role="status">Looking up your profile details…</p>}
                {result && result.status !== "ready" && (
                  <p role="alert">{errorMessage(result.status, source)}</p>
                )}
                <button
                  className="booking-site-setup-text-action"
                  type="button"
                  onClick={() => startGuided("choice")}
                >
                  Continue manually
                </button>
              </>
            )}
            {step === "finish" && finishDetails && (
              <div className="booking-site-preview-layout">
                <div className="booking-site-review-details">
                  {step === "finish" && !saved.profile && (
                    <BookingSiteFinishFields
                      coach={coach}
                      gyms={gyms}
                      searchConfiguration={locationSearchConfiguration}
                      details={finishDetails}
                      disabled={saving}
                      onLocationConfirmed={() =>
                        setFinishError((current) =>
                          current === locationRequiredMessage ? "" : current,
                        )
                      }
                    />
                  )}
                  {step === "finish" && saved.profile && (
                    <p>Your booking site details have been saved privately.</p>
                  )}
                  {((!finishDetails.picturePreviewUrl &&
                    !coach?.portraitUrl &&
                    !saved.logo) ||
                    failedPhoto === "logo") && (
                    <BookingSiteImportPhotos
                      details={finishDetails}
                      initialPhoto="logo"
                      onBusyChange={setPhotoBusy}
                      onChange={(photo, image) =>
                        setFinishDetails(
                          (current) =>
                            current &&
                            (photo === "logo"
                              ? {
                                  ...current,
                                  picturePreviewUrl: image,
                                  pictureUrl: null,
                                }
                              : { ...current, coverPreviewUrl: image }),
                        )
                      }
                    />
                  )}
                  {finishError && step === "finish" && (
                    <p role="alert">{finishError}</p>
                  )}
                </div>
                <BookingSitePagePreview
                  details={finishDetails}
                  initialDisplayName={initialDisplayName}
                  username={currentUsername}
                />
              </div>
            )}
            {step === "complete" && publishedUrl && (
              <>
                <p>
                  Clients can visit{" "}
                  <strong>
                    {siteHost}
                    {publishedUrl}
                  </strong>
                  .
                </p>
                <div className="booking-site-success-actions">
                  <Link
                    className="button secondary"
                    href={publishedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View booking site
                  </Link>
                  <BookingSiteFirstSession />
                </div>
                <div className="booking-site-success-preview">
                  <PublishedBookingSitePreview
                    path={publishedUrl}
                    siteHost={siteHost}
                  />
                </div>
              </>
            )}
            {(step === "review" || step === "guided") && details && (
              <div className="booking-site-preview-layout">
                <div className="booking-site-review-details">
                  {step === "review" && !edit && coach && details.address && (
                    <p>
                      Your current training location stays set to{" "}
                      {coach.location.label}.
                    </p>
                  )}
                  {guided && "help" in guided && <p>{guided.help}</p>}
                  {!edit && (
                    <BookingSiteImportReview
                      details={details}
                      username={linkName}
                      onEdit={openField}
                    />
                  )}
                  <div
                    className="booking-site-field-editor"
                    hidden={field !== "link"}
                  >
                    <BookingSiteImportLink
                      active={field === "link"}
                      publicUrl={publicUrl}
                      visible={false}
                      username={currentUsername}
                      onUsernameChange={setUsername}
                      onUsernameSaved={setSavedUsername}
                    />
                  </div>
                  {(field === "logo" || field === "cover") && (
                    <BookingSiteImportPhotos
                      details={details}
                      initialPhoto={field}
                      onChange={changePhoto}
                      onBusyChange={setPhotoBusy}
                    />
                  )}
                  {edit &&
                    (field === "name" ||
                      field === "location" ||
                      field === "description") && (
                      <div className="booking-site-field-editor">
                        <BookingSiteImportTextField
                          edit={edit}
                          onChange={changeField}
                        />
                      </div>
                    )}
                </div>
                <BookingSitePagePreview
                  details={details}
                  focus={guided?.field}
                  username={
                    field === "link" || guided
                      ? normalizeUsername(currentUsername)
                      : linkName
                  }
                />
              </div>
            )}
          </div>
        </div>
        <footer className="booking-site-setup-footer">
          {(step === "finish" ||
            (step === "review" && !edit) ||
            (step === "guided" && lastGuidedStep)) && (
            <p className="booking-site-publication-notice">
              Creating your booking site makes it public to anyone with the
              link.
            </p>
          )}
          {finishError && step !== "finish" && (
            <p role="alert">{finishError}</p>
          )}
          <div
            className={`booking-site-setup-actions${guideLaunch || photoSkip ? " booking-site-setup-actions-paired" : ""}`}
          >
            {guideLaunch && (
              <button
                className="button secondary booking-site-setup-secondary"
                type="button"
                data-review-field="guided"
                onClick={() => startGuided("review")}
              >
                Edit step by step
              </button>
            )}
            {photoSkip && (
              <button
                className="button secondary booking-site-setup-secondary"
                type="button"
                disabled={photoBusy}
                onClick={advanceGuided}
              >
                Skip for now
              </button>
            )}
            {step === "finish" &&
              saved.profile &&
              failedPhoto === "cover" &&
              !saving &&
              finishDetails && (
                <button
                  className="button secondary booking-site-setup-secondary"
                  type="button"
                  onClick={() => {
                    const next = {
                      ...finishDetails,
                      coverPreviewUrl: undefined,
                    };
                    setFinishDetails(next);
                    void saveSite(next);
                  }}
                >
                  Skip cover photo
                </button>
              )}
            {step === "complete" ? (
              <Link
                className="button booking-site-setup-primary"
                href={COACH_GET_STARTED_HREF}
                replace
              >
                {actionLabel}
              </Link>
            ) : (
              <button
                className="button booking-site-setup-primary"
                type="submit"
                disabled={
                  photoBusy ||
                  saving ||
                  cannotContinue ||
                  (step === "links" && (busy || !url))
                }
              >
                {actionLabel}
              </button>
            )}
          </div>
        </footer>
      </form>
    </dialog>
  );
}
