import { redirect } from "next/navigation";
import { MY_BOOKINGS_PATH } from "@/domain/workspace-navigation";

export function GET() {
  redirect(MY_BOOKINGS_PATH);
}
