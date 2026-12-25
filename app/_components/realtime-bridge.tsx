"use client";

import { useEffect, useState } from "react";
import { API_BASE_URL } from "../_lib/api";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { realtimeQueryCoordinator } from "../_lib/realtime-query-cache.mts";
import { shareRealtime, type StreamStatus } from "../_lib/realtime-transport.mts";
import { whileVisible } from "../_lib/session-activity.mts";

export function RealtimeBridge({ routeEvent }: { routeEvent: typeof realtimeQueryCoordinator.routeRealtimeEvent }) {
  const { token, user, generation } = useAuthSnapshot();
  const { t } = useI18n();
  const [status, setStatus] = useState<StreamStatus>("ready");
  const subject = user?.id;

  useEffect(() => {
    if (!token || !subject) return;
    const session = captureAuthenticatedSession(token, subject);
    if (!session.isCurrent()) return;
    const refresh = () => realtimeQueryCoordinator.refreshAfterReconnect(subject);
    let resume = document.visibilityState !== "visible";
    return whileVisible(signal => {
      if (!session.isCurrent()) return;
      if (resume) refresh();
      resume = true;
      queueMicrotask(() => {
        if (signal.aborted || !session.isCurrent()) return;
        setStatus("ready");
        shareRealtime(API_BASE_URL + "/api/v1/realtime/events", session.activityScope, signal, {
          isCurrent: session.isCurrent, refresh, status: setStatus, receive: event => routeEvent(subject, event),
        });
      });
    }, session.signal);
  }, [token, subject, generation, routeEvent]);

  if (!token || !subject || status === "ready") return null;
  return <p role="status" className="bg-[var(--warning-soft)] px-4 py-2 text-center text-sm text-[var(--warning)]">
    {t(status === "delayed" ? "site.realtimeDelayed" : "site.realtimeIndependent")}
  </p>;
}
