"use client";

import Link from "next/link";
import { useState } from "react";
import { profileInitials } from "@/auth/profile-presentation";
import { Avatar, Modal } from "@/components/ui";
import type { PublicGymInstructor } from "@/domain/gym-workspace";

export function GymCoachPreview({
  coach,
  instructor,
  gymName,
  href,
}: {
  coach: PublicGymInstructor;
  instructor: string;
  gymName: string;
  href: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Link
        className="gym-schedule-coach-name"
        href={href}
        prefetch={false}
        aria-haspopup="dialog"
        onNavigate={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        {instructor}
      </Link>
      {open && (
        <Modal
          title={coach.displayName}
          eyebrow={gymName}
          className="gym-coach-preview"
          onClose={() => setOpen(false)}
        >
          <div className="gym-coach-preview-actions">
            <Avatar
              initials={profileInitials(coach.displayName)}
              imageUrl={coach.portraitUrl}
              color="lavender"
            />
            <Link className="gym-action primary" href={href}>
              View profile
            </Link>
          </div>
        </Modal>
      )}
    </>
  );
}
