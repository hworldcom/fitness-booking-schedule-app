export type CoachAthletesSection =
  "connected" | "external" | "requests" | "members";

export function coachAthletesSection(value: string | string[] | undefined) {
  return value === "requests" || value === "members" ? value : "connected";
}

export function coachAthletesHref(section: CoachAthletesSection) {
  if (section === "members") return "/coach/athletes?section=members";
  return section === "external"
    ? "/coach/athletes/external"
    : section === "requests"
      ? "/coach/athletes?section=requests"
      : "/coach/athletes";
}
