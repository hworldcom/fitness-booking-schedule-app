export const PERSONAL_START_PATH = "/auth/personal/start";
export const PERSONAL_RESUME_QUERY = "resume";
export const PERSONAL_RESUME_FRAGMENT = "movx-login=";
export const PERSONAL_LOGIN_CONTEXT = /^[a-f0-9]{64}$/;

// The fragment carries a comparison hint. The host-only cookie is the credential.
export function personalResumeHref(href: string, loginContext?: string) {
  if (!loginContext || !PERSONAL_LOGIN_CONTEXT.test(loginContext)) return href;

  const start = new URL(href);
  if (start.pathname !== PERSONAL_START_PATH) return href;
  start.searchParams.set(PERSONAL_RESUME_QUERY, "1");
  start.hash = PERSONAL_RESUME_FRAGMENT + loginContext;
  return start.href;
}
