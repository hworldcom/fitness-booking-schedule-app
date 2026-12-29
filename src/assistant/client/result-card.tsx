import Link from "next/link";
import { usePathname } from "next/navigation";
import { assistantResultTitle } from "../spoken-reply";
import { assistantRecord, type AssistantToolResult } from "@/domain/assistant";
import {
  assistantAddressMapPoint,
  type AssistantChat,
} from "./chat-controller";
import { sessionUuid } from "@/domain/session-types";
import { assistantContext } from "./assistant-presentation";

function mapPinHref(value: unknown) {
  if (
    !assistantRecord(value) ||
    typeof value.latitude !== "number" ||
    typeof value.longitude !== "number" ||
    !Number.isFinite(value.latitude) ||
    !Number.isFinite(value.longitude) ||
    Math.abs(value.latitude) > 90 ||
    Math.abs(value.longitude) > 180
  )
    return null;
  return `https://www.openstreetmap.org/?mlat=${value.latitude}&mlon=${value.longitude}#map=18/${value.latitude}/${value.longitude}`;
}
const destinations = [
  "/coach",
  "/coach/session-types",
  "/profile/coach",
  "/coach/athletes/external",
];
export function ResultCard({
  result,
  chat,
  busy,
  recovery = false,
}: {
  result: AssistantToolResult;
  chat: AssistantChat;
  busy: boolean;
  recovery?: boolean;
}) {
  const path = usePathname();
  const data = assistantRecord(result.data) ? result.data : null;
  const pinHref = data
    ? (mapPinHref(data.mapPoint) ??
      mapPinHref(assistantAddressMapPoint(data.message ?? data.summary)))
    : null;
  const href =
    data && typeof data.href === "string" && destinations.includes(data.href)
      ? data.href
      : "/coach";
  return (
    <div className={`assistant-result assistant-result-${result.state}`}>
      <strong>{assistantResultTitle(result)}</strong>
      {data && typeof data.summary === "string" && (
        <p>{data.summary.slice(0, 2048)}</p>
      )}
      {data && typeof data.message === "string" && (
        <p>{data.message.slice(0, 2048)}</p>
      )}
      {result.state === "unknown" && (
        <p>
          A submitted change may have completed. Verify its outcome before
          asking for it again.
        </p>
      )}
      {(result.state !== "needs-input" || typeof data?.href === "string") && (
        <Link href={href} onClick={() => chat.close()}>
          Open coach workspace
        </Link>
      )}
      {data && typeof data.closedRequestCount === "number" && (
        <p>
          {data.closedRequestCount} pending requests closed.{" "}
          {typeof data.retainedSessionCount === "number"
            ? data.retainedSessionCount
            : 0}{" "}
          confirmed sessions retained.
        </p>
      )}
      {data && Array.isArray(data.choices) && (
        <div className="assistant-choices">
          {data.choices.slice(0, 10).map((raw, index) => {
            if (
              !assistantRecord(raw) ||
              !sessionUuid(raw.id) ||
              typeof raw.label !== "string" ||
              raw.label.length > 240
            )
              return null;
            const label =
              raw.label +
              (typeof raw.detail === "string" ? " · " + raw.detail : "");
            return (
              <div key={raw.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void chat.send(assistantContext(path), {
                      id: String(raw.id),
                      label: String(raw.label),
                      ...(data.family === "location-addresses" &&
                      typeof raw.addressProof === "string"
                        ? { addressProof: raw.addressProof }
                        : {}),
                    })
                  }
                >
                  Use {label} · option {index + 1}
                </button>
                {data.family === "location-addresses" && mapPinHref(raw) && (
                  <a href={mapPinHref(raw)!} target="_blank" rel="noreferrer">
                    View this pin on map
                  </a>
                )}
                {data.family === "external-athletes" && (
                  <Link href={`/coach/athletes/external/${raw.id}`}>
                    View record
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      )}
      {result.operationId && (
        <div className="assistant-result-actions">
          {pinHref && (
            <a href={pinHref} target="_blank" rel="noreferrer">
              View selected pin on map
            </a>
          )}
          {result.state === "needs-input" && data?.applyMode === "review" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("apply", result.operationId!)}
            >
              Apply this change
            </button>
          )}
          {(result.state === "unknown" || recovery) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("verify", result.operationId!)}
            >
              Verify outcome
            </button>
          )}
          {result.state === "unknown" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("apply", result.operationId!)}
            >
              Retry same change
            </button>
          )}
          {["unknown", "needs-input"].includes(result.state) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void chat.action("discard", result.operationId!)}
            >
              Discard pending change
            </button>
          )}
        </div>
      )}
    </div>
  );
}
