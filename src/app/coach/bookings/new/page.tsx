import { BookingEditor } from "@/features/session-types/booking-editor";
import { CoachWorkspacePage } from "@/app/coach/workspace-page";
import { sessionUuid } from "@/domain/session-types";

export const metadata = { title: "Book a client" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    externalClientId?: string | string[];
    typeId?: string | string[];
  }>;
}) {
  const { externalClientId, typeId } = await searchParams;
  const clientId = sessionUuid(externalClientId) ? externalClientId : undefined;
  const appointmentTypeId = sessionUuid(typeId) ? typeId : undefined;
  const query = new URLSearchParams();
  if (clientId) query.set("externalClientId", clientId);
  if (appointmentTypeId) query.set("typeId", appointmentTypeId);
  const returnHref = query.size
    ? `/coach/bookings/new?${query}`
    : "/coach/bookings/new";
  return (
    <CoachWorkspacePage active="new-booking" returnHref={returnHref}>
      <BookingEditor
        key={returnHref}
        initialExternalClientId={clientId}
        initialTypeId={appointmentTypeId}
        embedded
      />
    </CoachWorkspacePage>
  );
}
