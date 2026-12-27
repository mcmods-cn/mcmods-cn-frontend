"use client";

import { useEffect, useState } from "react";
import { ApiError } from "./api-error.mts";

export function retryAt(error: unknown) {
  return error instanceof ApiError && error.retryAfter ? Date.now() + error.retryAfter * 1000 : 0;
}

// Recompute elapsed time after sleep, throttling and BFCache restoration.
export function useDeadline(deadline = 0) {
  const [clock, setClock] = useState({ deadline: 0, seconds: 0 });
  useEffect(() => {
    if (!deadline) return;
    let timer = 0;
    let active = true;
    const tick = () => {
      if (!active) return;
      clearTimeout(timer);
      const ms = deadline - Date.now();
      setClock({ deadline, seconds: Math.max(0, Math.ceil(ms / 1000)) });
      if (ms > 0 && !document.hidden) timer = window.setTimeout(tick, Math.min(ms, 1000));
    };
    queueMicrotask(tick);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [deadline]);
  return deadline && clock.deadline !== deadline ? 1 : deadline ? clock.seconds : 0;
}
