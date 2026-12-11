"use client";

import { useEffect, useRef } from "react";

/** Refresh owned reads after a chat commit; defer while the caller protects a draft. */
export function useAssistantCommit(refresh: () => void, enabled = true) {
  const pending = useRef(false);
  const current = useRef({ refresh, enabled });
  useEffect(() => {
    current.current = { refresh, enabled };
    if (enabled && pending.current) {
      pending.current = false;
      refresh();
    }
  }, [refresh, enabled]);
  useEffect(() => {
    const committed = () => {
      pending.current = true;
      if (current.current.enabled) {
        pending.current = false;
        current.current.refresh();
      }
    };
    window.addEventListener("movx-assistant-committed", committed);
    return () =>
      window.removeEventListener("movx-assistant-committed", committed);
  }, []);
}
