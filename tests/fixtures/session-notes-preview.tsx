"use client";
import { useState } from "react";
import Link from "next/link";
import { BookingEditor } from "@/features/session-types/booking-editor";
import { CalendarDays, NotebookPen } from "lucide-react";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { ActorProvider } from "@/auth/client/actor-provider";
import { SessionNotes } from "@/features/notes/session-notes";
import { previewBookingId } from "./session-notes-data";
import "./session-notes-preview.css";
export function BookingNavigationPreview({
  coachView,
}: {
  coachView: boolean;
}) {
  return (
    <AuthSessionProvider
      initialSession={{
        status: "signed-in",
        subject: "15000000-0000-4000-8000-000000000008",
        email: "preview@example.invalid",
        expiresAt: null,
      }}
    >
      <ActorProvider
        initialActor={{
          status: "authorized",
          profile: {
            slug: "coach",
            displayName: "Alex",
            avatarUrl: null,
            coachPortraitUrl: null,
          },
          demoRun: { slug: "notes-preview", name: "Fictional notes preview" },
          role: "member",
          coachAccessStatus: "approved",
        }}
      >
        <BookingEditor bookingId={previewBookingId} coachView={coachView} />
      </ActorProvider>
    </AuthSessionProvider>
  );
}
export default function NotesPreview({
  initialMode = "coach",
}: {
  initialMode?: "coach" | "athlete";
}) {
  const [mode, setMode] = useState<"coach" | "athlete">(initialMode);
  const role = mode === "athlete" ? "athlete" : "coach";
  return (
    <AuthSessionProvider
      initialSession={{
        status: "signed-in",
        subject: "15000000-0000-4000-8000-000000000008",
        email: "preview@example.invalid",
        expiresAt: null,
      }}
    >
      <ActorProvider
        key={role}
        initialActor={{
          status: "authorized",
          profile: {
            slug: role,
            displayName: role === "coach" ? "Alex" : "Sam",
            avatarUrl: null,
            coachPortraitUrl: null,
          },
          demoRun: { slug: "notes-preview", name: "Fictional notes preview" },
          role: "member",
          coachAccessStatus: role === "coach" ? "approved" : "not-applied",
        }}
      >
        <div className="notes-preview-banner">
          Interactive local preview · Fictional sessions · Changes stay in this
          preview
        </div>
        <main className="notes-preview">
          <header className="notes-preview-top">
            <Link href="/notes-preview" className="notes-preview-brand">
              MovX<span>CLUB</span>
            </Link>
            <span>YOUR TRAINING, REMEMBERED</span>
          </header>
          <nav className="notes-preview-switch" aria-label="Preview view">
            {(
              [
                ["coach", "Coach session"],
                ["athlete", "Athlete session"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                aria-pressed={mode === key}
                onClick={() => {
                  document.cookie = `notes_preview_role=${key === "athlete" ? "athlete" : "coach"}; path=/; SameSite=Lax`;
                  document.cookie = `notes_preview_mode=${key}; path=/; SameSite=Lax`;
                  setMode(key);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          <section className="notes-preview-context">
            <div>
              <span className="eyebrow">PRIVATE TRAINING</span>
              <h1>Footwork & distance</h1>
              <p>
                <CalendarDays size={15} aria-hidden="true" />
                Monday, 2 November · 11:00–12:00 · Studio North, Berlin
              </p>
            </div>
            <span className="note-visibility">
              <NotebookPen size={14} /> Confirmed session
            </span>
          </section>
          <SessionNotes key={role} bookingId={previewBookingId} />
        </main>
      </ActorProvider>
    </AuthSessionProvider>
  );
}
