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
    const hidden = typeof document !== "undefined" && document.hidden;
    const base = hidden ? 30_000 : Math.min(20_000, intervalMilliseconds * 2 ** unchanged);
    await delay(Math.round(base * (unchanged || hidden ? 1 + Math.random() * .2 : 1)), signal);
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
