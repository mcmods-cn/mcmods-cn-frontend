import { ApiError } from "./api-error.mts";
export type PollingDelay = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

export async function waitForPolledJob<T extends { status: string }>(
  load: (signal?: AbortSignal) => Promise<T>,
  terminalStatuses: ReadonlySet<string>,
  onProgress: (job: T) => void,
  signal?: AbortSignal,
  delay: PollingDelay = abortablePollingDelay,
  intervalMilliseconds = 1200,
) {
  let previous = "";
  let unchanged = 0;
  for (;;) {
    if (signal?.aborted) throw new DOMException("Polling aborted", "AbortError");
    if (typeof document !== "undefined" && document.hidden) await waitForVisibility(signal);
    let job: T;
    try {
      job = await load(signal);
    } catch (reason) {
      if (!(reason instanceof ApiError) || ![429, 503].includes(reason.status) || !reason.retryAfter || reason.retryAfter > 300) throw reason;
      await abortablePollingDelay(reason.retryAfter * 1000, signal, false);
      continue;
    }
    if (signal?.aborted) throw new DOMException("Polling aborted", "AbortError");
    onProgress(job);
    if (terminalStatuses.has(job.status)) return job;
    const stamp = JSON.stringify(job);
    unchanged = stamp === previous ? Math.min(5, unchanged + 1) : 0;
    previous = stamp;
    const base = Math.min(20_000, intervalMilliseconds * 2 ** unchanged);
    await delay(Math.round(base * (unchanged ? 1 + Math.random() * .2 : 1)), signal);
  }
}

function abortablePollingDelay(milliseconds: number, signal?: AbortSignal, wake = true) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Polling aborted", "AbortError"));
      return;
    }
    const cleanup = () => {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", visible);
    };
    const visible = () => { if (!document.hidden) { cleanup(); resolve(); } };
    const abort = () => {
      cleanup();
      reject(new DOMException("Polling aborted", "AbortError"));
    };
    const timer = globalThis.setTimeout(() => {
      cleanup();
      resolve();
    }, milliseconds);
    if (wake && typeof document !== "undefined") document.addEventListener("visibilitychange", visible);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export function waitForVisibility(signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (typeof document === "undefined" || !document.hidden) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!signal?.aborted && document.hidden) return;
      document.removeEventListener("visibilitychange", check);
      signal?.removeEventListener("abort", check);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    };
    signal?.addEventListener("abort", check, { once: true });
    document.addEventListener("visibilitychange", check);
  });
}

// A failed request must never inherit the previous page's fast continuation.
export function pollDelay(failures: number, retrySeconds = 0) {
  return Math.max(retrySeconds * 1000, Math.min(60_000, 3000 * 2 ** Math.min(5, failures)));
}

export function terminalPollError(error: unknown) {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
}

// A single one-shot wakeup. An elapsed delay while hidden is consumed once.
export function scheduleVisible(callback: () => void, delay: number) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    void waitForVisibility(controller.signal).then(() => {
      if (!controller.signal.aborted) callback();
    }, () => undefined);
  }, delay);
  return () => { clearTimeout(timer); controller.abort(); };
}
