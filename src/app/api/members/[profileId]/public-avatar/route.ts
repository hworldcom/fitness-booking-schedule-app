import { memberPublicSlug } from "@/domain/member-profile";
import { PROFILE_IMAGE_MIME_TYPE } from "@/profile-images/contracts";
import { publicMemberAvatar } from "@/server/member-profiles/public-link";

export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ profileId: string }> },
) {
  const slug = memberPublicSlug((await params).profileId);
  const headers = {
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
  const version = new URL(request.url).searchParams.get("v");
  if (!slug || !version) return new Response(null, { status: 404, headers });
  const result = await publicMemberAvatar(slug, version);
  if (result.status === "ready")
    return new Response(new Uint8Array(result.bytes), {
      headers: { ...headers, "content-type": PROFILE_IMAGE_MIME_TYPE },
    });
  return new Response(null, {
    status: result.status === "not-found" ? 404 : 503,
    headers,
  });
}
