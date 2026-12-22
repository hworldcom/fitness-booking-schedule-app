"use client";

import { useActionState } from "react";
import { decideCoachCommunityRequest } from "@/app/_coaches/community-actions";

export function CommunityRequestDecision({
  request,
  scope,
  href,
}: {
  request: { id: string; name: string; revision: number; operationId: string };
  scope: string;
  href: string;
}) {
  const [resolution, action, pending] = useActionState(
    decideCoachCommunityRequest,
    null,
  );

  return (
    <form action={action} aria-label={`Review request from ${request.name}`}>
      <input type="hidden" name="memberId" value={request.id} />
      <input type="hidden" name="revision" value={request.revision} />
      <input type="hidden" name="operationId" value={request.operationId} />
      <input type="hidden" name="scope" value={scope} />
      <div className="community-directory-links">
        <button
          type="submit"
          name="intent"
          value="approve"
          className="button dark"
          disabled={pending || resolution === "saved"}
        >
          Approve
        </button>
        <button
          type="submit"
          name="intent"
          value="decline"
          className="button secondary"
          disabled={pending || resolution === "saved"}
        >
          Decline
        </button>
      </div>
      {resolution && resolution !== "saved" && (
        <p role="status">
          We couldn’t verify this decision. <a href={href}>Reload requests</a>
        </p>
      )}
    </form>
  );
}
