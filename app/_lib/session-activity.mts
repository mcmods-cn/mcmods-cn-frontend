import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";

// Only non-authenticating markers can enter lock names and local deadlines.
// The server's marker is stable across reloads, unlike a tab's auth generation.
export function activityScope(subject: string, sessionMarker: string, broadcast: string | null) {
  if (!subject) return "guest";
  const login = broadcast?.startsWith("login:") ? broadcast : "";
  return `${subject}:${sessionMarker || login || "cookie"}`;
}

export function deadline(scope: string, purpose: "presence" | "realtime") {
  const key = `mcmods.${purpose}.next:${scope}`;
  return {
    read() {
      const value = Number(readBrowserStorage(key, true));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    },
    write(value: number) {
      writeBrowserStorage(key, String(Math.min(Number.MAX_SAFE_INTEGER, value)), true);
    },
    clear() { removeBrowserStorage(key); },
  };
}

export function clearActivity(scope: string) {
  deadline(scope, "presence").clear();
  deadline(scope, "realtime").clear();
}

// The visibility lifecycle also covers discard, BFCache and frozen documents.
// Always abort the current lease before admitting the next visible interval.
export function whileVisible(start: (signal: AbortSignal) => void, session?: AbortSignal, onlineOnly = false) {
  let interval: AbortController | undefined;
  const stop = () => { interval?.abort(); interval = undefined; };
  let suspended = false;
  const pause = () => { suspended = true; stop(); };
  const resume = () => { suspended = false; update(); };
  const update = () => {
    if (suspended || document.visibilityState !== "visible" || session?.aborted || (onlineOnly && !navigator.onLine)) stop();
    else if (!interval) {
      interval = new AbortController();
      start(interval.signal);
    }
  };
  document.addEventListener("visibilitychange", update);
  document.addEventListener("freeze", pause);
  document.addEventListener("resume", resume);
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", resume);
  if (onlineOnly) {
    window.addEventListener("offline", stop);
    window.addEventListener("online", update);
  }
  session?.addEventListener("abort", stop);
  update();
  return () => {
    stop();
    document.removeEventListener("visibilitychange", update);
    document.removeEventListener("freeze", pause);
    document.removeEventListener("resume", resume);
    window.removeEventListener("pagehide", pause);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("offline", stop);
    window.removeEventListener("online", update);
    session?.removeEventListener("abort", stop);
  };
}
