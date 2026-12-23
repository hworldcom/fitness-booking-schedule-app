import { HOW_IT_WORKS_PATH } from "@/domain/public-guides";
import { permanentRedirect } from "next/navigation";

export default function Page() {
  permanentRedirect(HOW_IT_WORKS_PATH);
}
