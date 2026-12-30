"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  SIGNED_OUT_AUTH_SESSION,
  type AuthSessionSnapshot,
} from "../contracts";
import { workspaceResumeHref } from "../workspace-resume";
import { authenticationGateway } from "./authentication-gateway";
import { fetchVerifiedAuthSession } from "./session-client";
import { createSessionRefresh } from "./session-refresh";

type AuthSessionContextValue = Readonly<{
  session: AuthSessionSnapshot;
  refreshSession: () => Promise<AuthSessionSnapshot>;
  myMovxHref?: string;
  workspaceSignInHref?: string;
  studioHref?: string;
  studioDirectoryHref?: string;
  studioCanonicalOrigin?: string;
  personalSettingsHref?: string;
}>;

const AuthSessionContext = createContext<AuthSessionContextValue | null>(null);

export function AuthSessionProvider({
  children,
  initialSession,
  guestOnly = false,
  onWorkspaceHost = false,
  myMovxHref,
  workspaceSignInHref,
  studioHref,
  studioDirectoryHref,
  studioCanonicalOrigin,
  personalSettingsHref,
}: {
  children: ReactNode;
  initialSession: AuthSessionSnapshot;
  guestOnly?: boolean;
  onWorkspaceHost?: boolean;
  myMovxHref?: string;
  workspaceSignInHref?: string;
  studioHref?: string;
  studioDirectoryHref?: string;
  studioCanonicalOrigin?: string;
  personalSettingsHref?: string;
}) {
  const [session, setSession] = useState(initialSession);
  const [controller] = useState(() =>
    createSessionRefresh(fetchVerifiedAuthSession, setSession),
  );
  const refreshSession = guestOnly ? guestSession : controller.refresh;

  useEffect(() => {
    if (guestOnly) return;
    if (onWorkspaceHost) {
      const refresh = () => void refreshSession();
      window.addEventListener("focus", refresh);
      window.addEventListener("pageshow", refresh);
      return () => {
        window.removeEventListener("focus", refresh);
        window.removeEventListener("pageshow", refresh);
      };
    }
    return authenticationGateway.subscribe((event) => {
      if (event === "signed-out") {
        controller.invalidate(SIGNED_OUT_AUTH_SESSION);
        return;
      }
      if (event === "session-changed") {
        queueMicrotask(() => void refreshSession());
      }
    });
  }, [controller, guestOnly, onWorkspaceHost, refreshSession]);

  return (
    <AuthSessionContext.Provider
      value={{
        session: guestOnly ? SIGNED_OUT_AUTH_SESSION : session,
        refreshSession,
        myMovxHref,
        workspaceSignInHref,
        studioHref,
        studioDirectoryHref,
        studioCanonicalOrigin,
        personalSettingsHref,
      }}
    >
      {children}
    </AuthSessionContext.Provider>
  );
}

function guestSession() {
  return Promise.resolve(SIGNED_OUT_AUTH_SESSION);
}

export function useAuthSession() {
  const context = useContext(AuthSessionContext);
  if (!context) {
    throw new Error("useAuthSession must be used within AuthSessionProvider.");
  }
  return context;
}

export function useWorkspaceNavigation() {
  const context = useContext(AuthSessionContext);
  const session = context?.session;
  const loginContext =
    session?.status === "signed-in" ? session.loginContext : undefined;
  return {
    myMovxHref:
      context?.myMovxHref &&
      workspaceResumeHref(context.myMovxHref, loginContext),
    workspaceSignInHref: context?.workspaceSignInHref,
    studioHref:
      context?.studioHref &&
      workspaceResumeHref(context.studioHref, loginContext),
    studioDirectoryHref:
      context?.studioDirectoryHref &&
      workspaceResumeHref(context.studioDirectoryHref, loginContext),
    studioCanonicalOrigin: context?.studioCanonicalOrigin,
    personalSettingsHref: context?.personalSettingsHref,
  };
}
