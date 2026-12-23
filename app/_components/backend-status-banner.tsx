"use client";

import { useEffect, useState } from "react";
import { isBackendUnavailable, reportBackendAvailability } from "../_lib/backend-status";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";

export function BackendStatusBanner() {
  const { t } = useI18n();
  const [available, setAvailable] = useState(() => !isBackendUnavailable());

  useEffect(() => {
    let cancelled = false;
    let pending: AbortController | undefined;
    let unavailable = isBackendUnavailable();
    let retryIndex = 0;
    let timer: number | null = null;
    const delays = [5_000, 10_000, 20_000, 30_000] as const;

    const clearRetry = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      clearRetry();
      if (cancelled || !unavailable || document.visibilityState !== "visible") return;
      const delay = delays[Math.min(retryIndex, delays.length - 1)];
      timer = window.setTimeout(check, delay);
    };
    const update = (nextAvailable: boolean) => {
      unavailable = !nextAvailable;
      setAvailable(nextAvailable);
      if (nextAvailable) {
        retryIndex = 0;
        clearRetry();
      } else {
        schedule();
      }
    };
    const receive = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (typeof detail?.available === "boolean") update(detail.available);
    };
    function check() {
      clearRetry();
      if (cancelled || document.visibilityState !== "visible" || !unavailable || pending) return;
      const controller = pending = new AbortController();
      void apiRequest<{ status: "ready" | "not_ready" }>("/ready", { cache: "no-store", signal: controller.signal })
        .then((health) => {
          if (cancelled || pending !== controller) return;
          pending = undefined;
          const nextAvailable = health.status === "ready";
          reportBackendAvailability(nextAvailable);
          update(nextAvailable);
        })
        .catch(() => {
          if (cancelled || pending !== controller) return;
          pending = undefined;
          retryIndex = Math.min(retryIndex + 1, delays.length - 1);
          reportBackendAvailability(false);
          update(false);
        });
    }
    const checkAfterOnline = () => {
      if (unavailable) check();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") schedule();
      else { clearRetry(); pending?.abort(); pending = undefined; }
    };
    window.addEventListener("mcmods-backend-status", receive);
    window.addEventListener("online", checkAfterOnline);
    document.addEventListener("visibilitychange", handleVisibility);
    if (unavailable) schedule();
    return () => {
      cancelled = true;
      pending?.abort();
      clearRetry();
      window.removeEventListener("mcmods-backend-status", receive);
      window.removeEventListener("online", checkAfterOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  if (available) return null;
  return <div className="bg-red-700 px-4 py-2 text-center text-sm font-bold text-white" role="alert">{t("site.backendUnavailable")}</div>;
}
