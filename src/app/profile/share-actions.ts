"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { supabasePublicConfig } from "@/auth/config";
import { isCanonicalUuid } from "@/domain/coach-bookings";
import { type OwnedMemberProfileLink } from "@/domain/member-profile";
import {
  ownedMemberProfileLink,
  setOwnedMemberProfileLink,
} from "@/server/member-profiles/public-link";

export type MemberLinkActionState = {
  link: OwnedMemberProfileLink | null;
  message: string;
};

export async function saveMemberProfileSharing(
  expectedProfile: string,
  _previous: MemberLinkActionState,
  formData: FormData,
): Promise<MemberLinkActionState> {
  const intent = formData.get("sharing");
  const revision = formData.get("revision");
  const origin = supabasePublicConfig()?.siteUrl;
  if (
    !origin ||
    (await headers()).get("origin") !== origin ||
    typeof expectedProfile !== "string" ||
    !isCanonicalUuid(expectedProfile) ||
    (intent !== "enable" && intent !== "disable") ||
    typeof revision !== "string" ||
    !/^(?:0|[1-9]\d{0,9})$/.test(revision) ||
    Number(revision) >= 2147483647
  )
    return { link: null, message: "Reload your profile and try again." };
  const result = await setOwnedMemberProfileLink(
    expectedProfile,
    Number(revision),
    intent === "enable",
  );
  if (result.status === "saved") {
    revalidatePath("/profile");
    return {
      link: result.link,
      message: result.link.enabled
        ? "Public link enabled."
        : "Public link disabled.",
    };
  }
  if (result.status === "conflict") {
    const current = await ownedMemberProfileLink();
    if (current?.profileId === expectedProfile)
      return {
        link: current,
        message: "Sharing changed. Review the current setting and try again.",
      };
  }
  return {
    link: await ownedMemberProfileLink().then((link) =>
      link?.profileId === expectedProfile ? link : null,
    ),
    message: "We couldn’t update your public link. Try again.",
  };
}
