import { normalizeCoachDirectoryFilters } from "@/domain/coaches";
import { marketplaceDiscipline } from "@/domain/coach-discipline-search";
import { coachDirectoryHref } from "./marketplace-search-contract";

export type HomeSearchParams = Readonly<
  Record<string, string | string[] | undefined>
>;

export function legacyHomeDestination(searchParams: HomeSearchParams) {
  const raw = searchParams.discipline;
  const discipline = marketplaceDiscipline(
    (Array.isArray(raw) ? raw[0] : raw) ?? "",
  );
  if (discipline)
    return coachDirectoryHref(normalizeCoachDirectoryFilters({ discipline }));
  return Object.values(searchParams).some((value) => value !== undefined)
    ? "/"
    : null;
}
