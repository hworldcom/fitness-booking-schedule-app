import { marketplaceDiscipline } from "@/domain/coach-discipline-search";
import { explorePaths } from "@/explore/contracts";

export type HomeSearchParams = Readonly<
  Record<string, string | string[] | undefined>
>;

export function legacyHomeDestination(searchParams: HomeSearchParams) {
  const raw = searchParams.discipline;
  const discipline = marketplaceDiscipline(
    (Array.isArray(raw) ? raw[0] : raw) ?? "",
  );
  if (discipline)
    return `${explorePaths.communities}?${new URLSearchParams({ category: discipline, host: "coach" })}`;
  return Object.values(searchParams).some((value) => value !== undefined)
    ? "/"
    : null;
}
