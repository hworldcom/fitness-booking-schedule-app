import { HOW_IT_WORKS_PATH } from "@/domain/public-guides";
import { permanentRedirect } from "next/navigation";

export function GET() {
  permanentRedirect(HOW_IT_WORKS_PATH);
}
