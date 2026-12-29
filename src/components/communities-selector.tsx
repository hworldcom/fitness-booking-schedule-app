"use client";

import { ChevronsUpDown, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { actorSessionKey } from "@/auth/actor-state";
import { useActor } from "@/auth/client/actor-provider";
import {
  useAuthSession,
  useWorkspaceNavigation,
} from "@/auth/client/session-provider";
import { profileInitials } from "@/auth/profile-presentation";
import { BOOKING_SITE_IMPORT_HREF } from "@/domain/booking-site-import";
import {
  businessWorkspaceHref,
  parseBusinessWorkspacePage,
  type BusinessWorkspace,
  type BusinessWorkspacePage,
  type CurrentBusinessWorkspace,
} from "@/domain/business-workspaces";
import { Avatar } from "./ui";

type DirectoryState =
  | Readonly<{
      status: "loading";
      after: string | null;
      workspaces: readonly BusinessWorkspace[];
    }>
  | Readonly<{ status: "ready"; page: BusinessWorkspacePage }>
  | Readonly<{ status: "unavailable" }>;

export function CommunitiesSelector({
  current,
}: {
  current: CurrentBusinessWorkspace;
}) {
  const { actor } = useActor();
  const { session } = useAuthSession();
  if (actor.status !== "authorized" || session.status !== "signed-in")
    return null;
  const context = current.kind === "gym" ? current.id : "coach";
  const scope = [
    actorSessionKey(session),
    actor.demoRun.slug,
    actor.profile.slug,
    actor.role,
    context,
  ].join(":");

  const name =
    current.kind === "gym"
      ? current.name
      : (actor.profile.coachDisplayName ?? actor.profile.displayName);
  const canCreateFirstBookingSite =
    current.kind === "coach" &&
    actor.coachAccessStatus === "approved" &&
    actor.profile.coachDisplayName === undefined;

  return (
    <CommunitiesDisclosure
      key={scope}
      current={current}
      name={name}
      canCreateFirstBookingSite={canCreateFirstBookingSite}
      avatarUrl={
        current.kind === "coach" ? actor.profile.coachPortraitUrl : null
      }
    />
  );
}

function CommunitiesDisclosure({
  current,
  name,
  canCreateFirstBookingSite,
  avatarUrl,
}: {
  current: CurrentBusinessWorkspace;
  name: string;
  canCreateFirstBookingSite: boolean;
  avatarUrl: string | null;
}) {
  const { studioDirectoryHref } = useWorkspaceNavigation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  return (
    <div
      className="communities-selector"
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        className="communities-selector-trigger"
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Switch business profile, ${name}`}
        onClick={() => setOpen((currentOpen) => !currentOpen)}
      >
        <Avatar initials={profileInitials(name)} imageUrl={avatarUrl} small />
        <strong className="communities-selector-name" title={name}>
          {name}
        </strong>
        <ChevronsUpDown size={16} aria-hidden="true" />
      </button>
      <div id={panelId} className="communities-selector-panel" hidden={!open}>
        {open && <WorkspaceChoices current={current} />}
        {current.kind === "gym" && studioDirectoryHref && (
          <div className="communities-selector-actions">
            <a
              className="communities-selector-create"
              href={studioDirectoryHref}
            >
              All Studio workspaces
            </a>
          </div>
        )}
        {canCreateFirstBookingSite && (
          <div className="communities-selector-actions">
            {/* Leave the workspace through the editor's existing unload guard. */}
            <a
              className="communities-selector-create"
              href={BOOKING_SITE_IMPORT_HREF}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Create community</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

async function loadWorkspaces(after: string | null, signal: AbortSignal) {
  const path = after
    ? `/api/business-workspaces?after=${encodeURIComponent(after)}`
    : "/api/business-workspaces";
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) return null;
  const result = await response.json();
  return result?.status === "ready"
    ? parseBusinessWorkspacePage(result.value)
    : null;
}

function WorkspaceChoices({ current }: { current: CurrentBusinessWorkspace }) {
  const { studioCanonicalOrigin } = useWorkspaceNavigation();
  const [directory, setDirectory] = useState<DirectoryState>({
    status: "loading",
    after: null,
    workspaces: [],
  });

  useEffect(() => {
    if (directory.status !== "loading") return;
    const controller = new AbortController();
    void loadWorkspaces(directory.after, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setDirectory(
          page
            ? {
                status: "ready",
                page: {
                  workspaces: [...directory.workspaces, ...page.workspaces],
                  nextAfter: page.nextAfter,
                },
              }
            : { status: "unavailable" },
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) setDirectory({ status: "unavailable" });
      });
    return () => controller.abort();
  }, [directory]);

  const workspaces =
    directory.status === "ready"
      ? directory.page.workspaces
      : directory.status === "loading"
        ? directory.workspaces
        : [];
  return (
    <div className="communities-selector-options">
      {workspaces.length > 0 && (
        <ul role="list" aria-label="Business communities">
          {workspaces.map((workspace) => {
            const selected =
              current.kind === "coach"
                ? workspace.kind === "coach"
                : workspace.kind === "gym" && workspace.id === current.id;
            const label = (
              <>
                <strong>{workspace.name}</strong>
                <small>
                  {workspace.role === "owner" ? "Owner" : "Instructor"}
                  {selected && " · Current"}
                </small>
              </>
            );
            return (
              <li key={`${workspace.kind}:${workspace.id}`}>
                {selected ? (
                  <span
                    className="communities-selector-current"
                    aria-current="true"
                  >
                    {label}
                  </span>
                ) : (
                  // A document navigation respects the current editor's unload guard.
                  <a
                    href={
                      studioCanonicalOrigin && workspace.role === "owner"
                        ? studioCanonicalOrigin +
                          businessWorkspaceHref(workspace)
                        : businessWorkspaceHref(workspace)
                    }
                  >
                    {label}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {directory.status === "loading" && (
        <p role="status">Loading communities…</p>
      )}
      {directory.status === "unavailable" && (
        <>
          <p role="status">We couldn’t verify your business communities.</p>
          <button
            type="button"
            onClick={() =>
              setDirectory({ status: "loading", after: null, workspaces: [] })
            }
          >
            Try again
          </button>
        </>
      )}
      {directory.status === "ready" &&
        (directory.page.nextAfter ? (
          <button
            type="button"
            onClick={() =>
              setDirectory({
                status: "loading",
                after: directory.page.nextAfter,
                workspaces,
              })
            }
          >
            Load more communities
          </button>
        ) : workspaces.length === 0 ? (
          <p role="status">No business communities available.</p>
        ) : null)}
    </div>
  );
}
