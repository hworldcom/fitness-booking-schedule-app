export const MY_BOOKINGS_PATH = "/sessions";
export const MY_COMMUNITIES_PATH = "/my-communities";

export function isNavigationHrefActive(path: string, href: string) {
  return href === "/"
    ? path === href
    : path === href || path.startsWith(`${href}/`);
}
