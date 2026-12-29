import { supabasePublicConfig } from "@/auth/config";
import type { BookingSiteImportResult } from "@/domain/booking-site-import";
import { currentCoachAccess } from "@/server/coaches/service";
import { importCoachBookingSiteDetails } from "@/server/coaches/booking-site-import";
import { boundedRequestBody } from "@/server/http/bounded-body";
import type { LocationAddressSearchResult } from "@/location/contracts";
import { searchLocationAddress } from "@/server/location-address-search";

export const runtime = "nodejs";

function response(
  result: BookingSiteImportResult | LocationAddressSearchResult,
  status = 200,
) {
  return Response.json(result, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

export async function POST(request: Request) {
  const origin = supabasePublicConfig()?.siteUrl;
  if (!origin || request.headers.get("origin") !== origin)
    return response({ status: "forbidden" }, 403);

  const access = await currentCoachAccess();
  if (access.status === "signed-out")
    return response({ status: "signed-out" }, 401);
  if (access.status === "unavailable")
    return response({ status: "unavailable" }, 503);
  if (
    access.status !== "authorized" ||
    (access.coachAccess.status !== "approved" &&
      access.coachAccess.status !== "demo")
  )
    return response({ status: "forbidden" }, 403);

  const bytes = await boundedRequestBody(request, 16 * 1024);
  if (!bytes) return response({ status: "invalid-source" }, 400);
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return response({ status: "invalid-source" }, 400);
  }
  if (
    input &&
    typeof input === "object" &&
    "action" in input &&
    input.action === "search-location"
  ) {
    if (
      !("query" in input) ||
      typeof input.query !== "string" ||
      !("kind" in input) ||
      (input.kind !== "facility" && input.kind !== "place")
    )
      return response({ status: "invalid-source" }, 400);
    return response(
      await searchLocationAddress(input.query, request.signal, input.kind),
    );
  }
  return response(await importCoachBookingSiteDetails(input, request.signal));
}
