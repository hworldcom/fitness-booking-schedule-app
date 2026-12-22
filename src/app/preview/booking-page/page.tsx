import { notFound } from "next/navigation";
import { BookingPagePreview } from "./booking-page-preview";

export const metadata = { title: "Booking page design preview" };

export default function BookingPagePreviewRoute() {
  if (process.env.NODE_ENV !== "development") notFound();

  return <BookingPagePreview />;
}
