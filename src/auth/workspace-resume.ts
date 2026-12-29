export const PERSONAL_START_PATH = "/auth/personal/start";
export const STUDIO_START_PATH = "/auth/studio/start";
export const WORKSPACE_RESUME_QUERY = "resume";
export const WORKSPACE_RESUME_FRAGMENT = "movx-login=";
export const WORKSPACE_LOGIN_CONTEXT = /^[a-f0-9]{64}$/;

// The fragment carries a comparison hint. The host-only cookie is the credential.
export function workspaceResumeHref(href: string, loginContext?: string) {
  if (
    !loginContext ||
    !WORKSPACE_LOGIN_CONTEXT.test(loginContext) ||
    href.startsWith("/")
  )
    return href;

  const start = new URL(href);
  if (
    start.pathname !== PERSONAL_START_PATH &&
    start.pathname !== STUDIO_START_PATH
  )
    return href;
  start.searchParams.set(WORKSPACE_RESUME_QUERY, "1");
  start.hash = WORKSPACE_RESUME_FRAGMENT + loginContext;
  return start.href;
}
