"use client";

import { useEffect } from "react";
import { API_BASE_URL } from "../_lib/api";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { retryDelay } from "../_lib/api-error.mts";
import { readRealtimeStream, reconnectDelay, nextRetryAttempt, quietConnectionMs, realtimeQueryCoordinator } from "../_lib/realtime-query-cache.mts";

export function RealtimeBridge({ routeEvent }: { routeEvent: typeof realtimeQueryCoordinator.routeRealtimeEvent }) {
  const { token, user, generation } = useAuthSnapshot();

  const subject = user?.id;
  useEffect(() => {
    if (!token || !subject) return;
    const session = captureAuthenticatedSession(token, subject);
    if (!session.isCurrent()) return;
    let current: AbortController | undefined;
    let timer = 0, watchdog = 0, quiet = 0, attempts = 0, nextAttempt = 0;
    let needsCatchUp = document.visibilityState !== "visible";
    const seen = new Set<string>();
    const close = () => {
      current?.abort();
      current = undefined;
      window.clearTimeout(timer);
      window.clearTimeout(watchdog);
      window.clearTimeout(quiet);
    };
    const connect = async () => {
      close();
      if (session.signal.aborted || document.visibilityState !== "visible") return;
      const wait = nextAttempt - Date.now();
      if (wait > 0) {
        timer = window.setTimeout(connect, Math.min(2_147_000_000, wait));
        return;
      }
      const controller = new AbortController();
      current = controller;
      const heartbeat = () => {
        if (current !== controller) return;
        window.clearTimeout(watchdog);
        watchdog = window.setTimeout(() => controller.abort(), 50_000);
      };
      const scheduleCheck = () => {
        window.clearTimeout(quiet);
        quiet = window.setTimeout(() => {
          if (current !== controller) return;
          realtimeQueryCoordinator.refreshAfterReconnect(subject);
          scheduleCheck();
        }, quietConnectionMs);
      };
      let opened: number | undefined;
      let retry = 0;
      try {
        heartbeat();
        // EventSource hides status and response headers. This is the only retry loop.
        const response = await fetch(API_BASE_URL + "/api/v1/realtime/events", {
          headers: { Accept: "text/event-stream" }, credentials: "include", cache: "no-store",
          redirect: "error", signal: controller.signal,
        });
        if (current !== controller) return;
        if (response.status !== 200 || !response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
          retry = retryDelay(response.headers.get("retry-after"), undefined);
          if (!retry && [429, 503].includes(response.status)) {
            const envelope = await response.json().catch(() => null);
            retry = retryDelay(null, envelope?.retryAfter);
          }
          if (response.status === 401 && current === controller) window.dispatchEvent(new Event("mcmods-auth-expired"));
          return;
        }
        opened = Date.now();
        if (needsCatchUp) realtimeQueryCoordinator.refreshAfterReconnect(subject);
        scheduleCheck();
        await readRealtimeStream(response.body, event => {
          if (current !== controller || (event.id && seen.has(event.id))) return;
          if (event.id) {
            seen.add(event.id);
            if (seen.size > 200) seen.delete(seen.values().next().value!);
          }
          scheduleCheck();
          routeEvent(subject, event);
        }, heartbeat);
      } catch {
        // EOF, stalled heartbeats and transport errors share the same backoff.
      } finally {
        if (current === controller) {
          close();
          needsCatchUp = true;
          attempts = nextRetryAttempt(attempts, opened === undefined ? 0 : Date.now() - opened);
          nextAttempt = Date.now() + reconnectDelay(attempts++, retry);
          timer = window.setTimeout(connect, Math.min(2_147_000_000, nextAttempt - Date.now()));
        }
      }
    };
    const visibility = () => {
      if (document.visibilityState === "visible") void connect();
      else { needsCatchUp = true; close(); }
    };
    session.signal.addEventListener("abort", close, { once: true });
    void connect();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      session.signal.removeEventListener("abort", close);
      close();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [token, subject, generation, routeEvent]);

  return null;
}
