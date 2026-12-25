"use client";

import { useEffect } from "react";
import { apiRequest } from "../_lib/api";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import { createPresenceSchedule } from "../_lib/presence.mts";
import { deadline, whileVisible } from "../_lib/session-activity.mts";

const visitorKey = "mcmods.presence.visitor";

export function SitePresence() {
  const { token, user, ready, generation, logoutStatus } = useAuthSnapshot();
  const subject = user?.id;
  useEffect(() => {
    if (!ready || logoutStatus) return;
    const session = subject ? captureAuthenticatedSession(token, subject) : undefined;
    const scope = session?.activityScope ?? "guest";
    const next = deadline(scope, "presence");
    const schedule = createPresenceSchedule(Date.now, next);
    return whileVisible(signal => {
      let timer = 0;
      const send = async (request: AbortSignal) => {
        const visitorId = readBrowserStorage(visitorKey) ?? "";
        const result = await apiRequest<{ visitorId?: string }>("/api/v1/site/presence",
          { method: "POST", body: JSON.stringify({ visitorId }), signal: request }, token);
        if (result.visitorId && !request.aborted) writeBrowserStorage(visitorKey, result.visitorId);
      };
      const touch = () => {
        if (signal.aborted || (session && !session.isCurrent())) return;
        const attempt = async () => {
          if (signal.aborted || (session && !session.isCurrent())) return;
          const wait = await schedule.touch(scope, send);
          if (!signal.aborted) timer = window.setTimeout(touch, wait);
        };
        // A queued tab re-reads the shared deadline inside the critical section.
        try {
          if (navigator.locks) {
            void navigator.locks.request("mcmods.presence:" + scope, { signal }, attempt)
              .catch(() => { if (!signal.aborted) void attempt(); });
            return;
          }
        } catch { /* Browser policy can deny access even in a secure context. */ }
        void attempt();
      };
      signal.addEventListener("abort", () => { window.clearTimeout(timer); schedule.reset(); }, { once: true });
      queueMicrotask(touch);
    }, session?.signal);
  }, [ready, subject, token, generation, logoutStatus]);
  return null;
}
