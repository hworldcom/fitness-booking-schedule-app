import { Profile } from "@/features/profile/profile";
import { ProtectedAccessUnavailable } from "@/features/auth/protected-access";
import { protectedPageAccess } from "@/server/authorization/page-access";
import { currentCoachAccess } from "@/server/coaches/service";
import { supabasePublicConfig } from "@/auth/config";
import { ownedMemberProfileLink } from "@/server/member-profiles/public-link";
import { MemberProfileSharing } from "@/features/profile/member-profile-sharing";
export const metadata = { title: "Your profile" };
export default async function Page() {
  const access = await protectedPageAccess("/profile");
  if (access.status === "unavailable") {
    return <ProtectedAccessUnavailable />;
  }
  const [coachState, publicLink] = await Promise.all([
    currentCoachAccess(),
    ownedMemberProfileLink(),
  ]);
  const origin = supabasePublicConfig()?.siteUrl;
  return (
    <Profile
      coachAccess={
        coachState.status === "authorized" ? coachState.coachAccess : null
      }
      sharing={
        origin && publicLink ? (
          <MemberProfileSharing
            key={publicLink.profileId}
            initial={publicLink}
            origin={origin}
          />
        ) : undefined
      }
    />
  );
}
