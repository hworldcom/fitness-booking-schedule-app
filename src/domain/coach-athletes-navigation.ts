import type { CoachCustomerFilter } from "./coach-athletes";

export const CUSTOMER_SECTIONS = [
  { section: "connected", label: "All" },
  { section: "attendees", label: "Attendees" },
  { section: "followers", label: "Community followers" },
  { section: "membership", label: "Membership holders" },
  { section: "external", label: "External customers" },
] as const;

export type CoachAthletesSection =
  (typeof CUSTOMER_SECTIONS)[number]["section"] | "members";

export const CUSTOMER_FILTER_BY_SECTION = {
  connected: "customers",
  attendees: "attendees",
  followers: "followers",
  external: "external-customers",
  membership: null,
  members: null,
} as const satisfies Record<CoachAthletesSection, CoachCustomerFilter | null>;

export function coachAthletesSection(
  value: string | string[] | undefined,
  status?: string | string[],
): CoachAthletesSection {
  if (value === "members") return value;
  return (
    CUSTOMER_SECTIONS.find((item) => item.section === value)?.section ??
    (status === "external" ? "external" : "connected")
  );
}

export function coachAthletesHref(section: CoachAthletesSection, search = "") {
  const params = new URLSearchParams();
  if (section !== "connected") params.set("section", section);
  if (search && CUSTOMER_FILTER_BY_SECTION[section]) params.set("q", search);
  const query = params.toString();
  return query ? `/coach/athletes?${query}` : "/coach/athletes";
}
