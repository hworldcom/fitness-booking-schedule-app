import "@/features/account/google-calendar-connection.css";
import { AccountSettings } from "@/features/account/account-settings";
import { SchedulingAccess } from "@/features/account/scheduling-access";
import { ProtectedAccessUnavailable } from "@/features/auth/protected-access";
import { protectedPageAccess } from "@/server/authorization/page-access";
import { accountSection, accountSectionHref } from "@/account/sections";
import { isConnectionCursor } from "@/domain/coach-athlete-connections";
import { currentSchedulingAccess } from "@/server/connections/service";

export const metadata = { title: "Account settings" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const section = accountSection(params.section);
  const role = params.role === "coach" ? "coach" : "athlete";
  const candidateCursor = { createdAt: params.before, id: params.beforeId };
  const cursor = isConnectionCursor(candidateCursor) ? candidateCursor : null;
  const access = await protectedPageAccess(accountSectionHref(section));
  if (access.status === "unavailable") return <ProtectedAccessUnavailable />;
  const permissions =
    section === "scheduling-access"
      ? await currentSchedulingAccess(role, { cursor })
      : null;
  return (
    <AccountSettings
      section={section}
      calendarNotice={
        typeof params.calendar === "string" ? params.calendar : undefined
      }
      schedulingAccess={
        permissions ? (
          <SchedulingAccess
            key={`${role}:${cursor?.id ?? ""}`}
            role={role}
            cursor={cursor}
            access={permissions.status === "ready" ? permissions.value : null}
          />
        ) : undefined
      }
    />
  );
}
