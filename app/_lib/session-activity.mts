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
export function whileVisible(start: (signal: AbortSignal) => void, session?: AbortSignal) {
  let interval: AbortController | undefined;
  const stop = () => { interval?.abort(); interval = undefined; };
  const update = () => {
    if (document.visibilityState !== "visible" || session?.aborted) stop();
    else if (!interval) {
      interval = new AbortController();
      start(interval.signal);
    }
  };
  document.addEventListener("visibilitychange", update);
  document.addEventListener("freeze", stop);
  document.addEventListener("resume", update);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", update);
  session?.addEventListener("abort", stop);
  update();
  return () => {
    stop();
    document.removeEventListener("visibilitychange", update);
    document.removeEventListener("freeze", stop);
    document.removeEventListener("resume", update);
    window.removeEventListener("pagehide", stop);
    window.removeEventListener("pageshow", update);
    session?.removeEventListener("abort", stop);
  };
}
