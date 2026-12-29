import { redirect } from "next/navigation";
import { MY_COMMUNITIES_PATH } from "@/domain/workspace-navigation";

export function GET() {
  redirect(MY_COMMUNITIES_PATH);
}
