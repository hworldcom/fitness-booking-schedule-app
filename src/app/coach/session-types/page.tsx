import { SessionTypeManager } from "@/features/session-types/manager";
import { CoachWorkspacePage } from "@/app/coach/workspace-page";
import { SessionTypesShell } from "@/components/shell";
export const metadata = { title: "Appointment types" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ create?: string | string[] }>;
}) {
  const startPrivate = (await searchParams).create === "private";
  return (
    <SessionTypesShell startPrivate={startPrivate}>
      <CoachWorkspacePage
        active="types"
        focused={startPrivate}
        returnHref={
          startPrivate
            ? "/coach/session-types?create=private"
            : "/coach/session-types"
        }
      >
        {(provider) => (
          <SessionTypeManager
            key={startPrivate ? "create-private" : "catalog"}
            embedded={!startPrivate}
            startPrivate={startPrivate}
            provider={provider}
          />
        )}
      </CoachWorkspacePage>
    </SessionTypesShell>
  );
}
