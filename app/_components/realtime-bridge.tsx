"use client";

import { useEffect, useState } from "react";
import { API_BASE_URL } from "../_lib/api";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { realtimeQueryCoordinator } from "../_lib/realtime-query-cache.mts";
import { shareRealtime } from "../_lib/realtime-transport.mts";
import { whileVisible } from "../_lib/session-activity.mts";

export function RealtimeBridge({ routeEvent }: { routeEvent: typeof realtimeQueryCoordinator.routeRealtimeEvent }) {
  const { token, user, generation } = useAuthSnapshot();
  const { t } = useI18n();
  const [delayedGeneration, setDelayedGeneration] = useState<number>();
  const subject = user?.id;

  useEffect(() => {
    if (!token || !subject) return;
    const session = captureAuthenticatedSession(token, subject);
    if (!session.isCurrent()) return;
    const refresh = () => realtimeQueryCoordinator.refreshAfterReconnect(subject);
    let resume = document.visibilityState !== "visible" || !navigator.onLine;
    return whileVisible(signal => {
      if (!session.isCurrent()) return;
      signal.addEventListener("abort", () => setDelayedGeneration(undefined), { once: true });
      queueMicrotask(() => {
        if (signal.aborted || !session.isCurrent()) return;
        if (resume) refresh();
        resume = true;
        shareRealtime(API_BASE_URL + "/api/v1/realtime/events", session.activityScope, signal, {
          isCurrent: session.isCurrent, refresh, receive: event => routeEvent(subject, event),
          status: status => setDelayedGeneration(status === "delayed" ? generation : undefined),
        });
      });
    }, session.signal, true);
  }, [token, subject, generation, routeEvent]);

  if (!token || !subject || delayedGeneration !== generation) return null;
  return <p role="status" className="px-4 py-1 text-center text-xs text-[var(--muted)]">
    {t("site.realtimeDelayed")}
  </p>;
}
