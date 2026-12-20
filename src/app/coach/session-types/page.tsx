import { SessionTypeManager } from "@/features/session-types/manager";
import { CoachWorkspacePage } from "@/app/coach/workspace-page";
export const metadata = { title: "Session types" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ create?: string | string[] }>;
}) {
  const startPrivate = (await searchParams).create === "private";
  return (
    <CoachWorkspacePage
      area="calendar"
      active="session-types"
      returnHref={
        startPrivate
          ? "/coach/session-types?create=private"
          : "/coach/session-types"
      }
    >
      <SessionTypeManager embedded startPrivate={startPrivate} />
    </CoachWorkspacePage>
  );
}
