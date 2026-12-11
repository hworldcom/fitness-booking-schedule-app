"use client";
import { useEffect, type ReactNode } from "react";
import { AuthSessionProvider } from "@/auth/client/session-provider";
import { ActorProvider } from "@/auth/client/actor-provider";
import { AssistantProvider } from "@/assistant/client/assistant-provider";
import { Shell } from "@/components/shell";
export const assistantFixtureActor = {
  status: "authorized",
  profile: {
    slug: "fixture-coach",
    displayName: "Fixture Coach",
    avatarUrl: null,
    coachPortraitUrl: null,
  },
  demoRun: { slug: "mov304", name: "Isolated assistant interface" },
  role: "member",
  coachAccessStatus: "approved",
} as const;
export default function Fixture({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.assistantFixtureHydrated = "true";
    return () => {
      delete document.documentElement.dataset.assistantFixtureHydrated;
    };
  }, []);
  return (
    <AuthSessionProvider
      initialSession={{
        status: "signed-in",
        subject: "30400000-0000-4000-8000-000000000001",
        email: "fixture@example.invalid",
        expiresAt: null,
        loginContext: "d".repeat(64),
      }}
    >
      <ActorProvider initialActor={assistantFixtureActor}>
        <AssistantProvider>
          <Shell>{children}</Shell>
        </AssistantProvider>
      </ActorProvider>
    </AuthSessionProvider>
  );
}
