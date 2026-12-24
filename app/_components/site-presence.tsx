"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import { createPresenceSchedule } from "../_lib/presence.mts";

const presenceStorageKey = "mcmods.presence.visitor";

export function SitePresence() {
  const { token, user, ready } = useAuthSnapshot();
  const [schedule] = useState(() => createPresenceSchedule());
  useEffect(() => schedule.reset, [schedule]);
  const identity = user?.id || "guest";
  useEffect(() => {
    if (!ready) return;
    let visitorId = readBrowserStorage(presenceStorageKey) ?? "";
    let timer = 0;
    let disposed = false;
    const touch = async () => {
      window.clearTimeout(timer);
      if (disposed || document.visibilityState !== "visible") return;
      const wait = await schedule.touch(identity, async signal => {
        const response = await apiRequest<{ online: boolean; visitorId?: string }>(
          "/api/v1/site/presence", { method: "POST", body: JSON.stringify({ visitorId }), signal }, token,
        );
        if (response.visitorId && !signal.aborted) {
          visitorId = response.visitorId;
          writeBrowserStorage(presenceStorageKey, visitorId);
        }
      });
      window.clearTimeout(timer);
      if (!disposed && document.visibilityState === "visible") timer = window.setTimeout(touch, wait);
    };
    document.addEventListener("visibilitychange", touch);
    queueMicrotask(touch);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", touch);
    };
  }, [ready, identity, token, schedule]);
  return null;
}
