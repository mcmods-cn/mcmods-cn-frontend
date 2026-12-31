import { retryDelay } from "./api-error.mts";
import { deadline } from "./session-activity.mts";
import { readRealtimeStream, reconnectDelay, nextRetryAttempt, quietConnectionMs, type RealtimeEventDetail } from "./realtime-query-cache.mts";

export type StreamStatus = "ready" | "delayed";
type Callbacks = {
  receive: (event: RealtimeEventDetail) => void;
  refresh: () => void;
  status: (status: StreamStatus) => void;
  isCurrent: () => boolean;
};

export function shareRealtime(url: string, scope: string, signal: AbortSignal, callbacks: Callbacks) {
  const key = "mcmods.realtime:" + scope;
  const active = () => !signal.aborted && callbacks.isCurrent();
  const visibleSince = Date.now();
  const cooldown = deadline(scope, "realtime");
  let channel: BroadcastChannel | undefined;
  let checking = 0;
  const scheduleCheck = () => {
    window.clearTimeout(checking);
    checking = window.setTimeout(() => {
      if (!active()) return;
      callbacks.refresh();
      scheduleCheck();
    }, quietConnectionMs);
  };

  // Followers refetch through their own session-bound query cache. No event
  // body, conversation identifier, credential or unread value crosses tabs.
  const refresh = () => {
    callbacks.refresh();
    channel?.postMessage("invalidate");
  };
  const report = (delayed: boolean) => {
    callbacks.status(delayed ? "delayed" : "ready");
    channel?.postMessage(delayed ? "delayed" : "ready");
  };
  const independent = () => {
    if (!active()) return;
    channel?.close();
    channel = undefined;
    callbacks.status("ready");
    lead();
  };
  const lead = (takeover = false) => {
    const seen = new Set<string>();
    let current: AbortController | undefined;
    let timer = 0, watchdog = 0, attempts = 0;
    // Short successful opens still back off, but only failed handshakes
    // count toward the user-visible notice. An idle EOF is routine.
    let failures = 0;
    let catchUp = takeover;
    const stop = () => {
      current?.abort();
      current = undefined;
      window.clearTimeout(timer);
      window.clearTimeout(watchdog);
    };
    const connect = async () => {
      if (!active()) return;
      const wait = cooldown.read() - Date.now();
      if (wait > 0) {
        catchUp = true;
        timer = window.setTimeout(connect, Math.min(2_147_000_000, wait));
        return;
      }
      const controller = current = new AbortController();
      const heartbeat = () => {
        window.clearTimeout(watchdog);
        watchdog = window.setTimeout(() => controller.abort(), 50_000);
      };
      let opened: number | undefined;
      let retry = 0;
      try {
        heartbeat();
        // EventSource hides the status and Retry-After header.
        const response = await fetch(url, {
          headers: { Accept: "text/event-stream" }, credentials: "include", cache: "no-store",
          redirect: "error", signal: controller.signal,
        });
        if (!active()) return;
        if (response.status !== 200 || !response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
          retry = retryDelay(response.headers.get("retry-after"), undefined);
          if (!retry && [429, 503].includes(response.status)) {
            const envelope = await response.json().catch(() => null);
            retry = retryDelay(null, envelope?.retryAfter);
          }
          if (response.status === 401 && active()) window.dispatchEvent(new Event("mcmods-auth-expired"));
          return;
        }
        opened = Date.now();
        failures = 0;
        cooldown.clear();
        report(false);
        if (catchUp) refresh();
        scheduleCheck();
        await readRealtimeStream(response.body, event => {
          if (!active() || controller.signal.aborted || (event.id && seen.has(event.id))) return;
          if (event.id) {
            seen.add(event.id);
            if (seen.size > 200) seen.delete(seen.values().next().value!);
          }
          scheduleCheck();
          callbacks.receive(event);
          channel?.postMessage("invalidate");
        }, heartbeat);
      } catch {
        // EOF, stalled heartbeats and transport errors share this retry loop.
      } finally {
        if (active() && current === controller) {
          stop();
          catchUp = true;
          attempts = nextRetryAttempt(attempts, opened === undefined ? 0 : Date.now() - opened);
          const delay = reconnectDelay(attempts++, retry);
          // A navigation can cancel the fetch just before pagehide. Only a
          // server-directed cooldown applies to a replacement document.
          if (retry) cooldown.write(Date.now() + delay);
          if (opened === undefined && ++failures >= 4 && Date.now() - visibleSince >= 15_000) report(true);
          timer = window.setTimeout(connect, Math.min(2_147_000_000, delay));
        }
      }
    };
    signal.addEventListener("abort", stop, { once: true });
    void connect();
  };

  if (!active()) return;
  scheduleCheck();
  signal.addEventListener("abort", () => {
    window.clearTimeout(checking);
    channel?.close();
  }, { once: true });

  try {
    if (!navigator.locks || !globalThis.BroadcastChannel) return independent();
    channel = new BroadcastChannel(key);
    channel.onmessage = ({ data }) => {
      if (!active()) return;
      if (data === "invalidate") {
        scheduleCheck();
        callbacks.refresh();
      } else if (data === "ready" || (data === "delayed" && Date.now() - visibleSince >= 15_000)) callbacks.status(data);
    };
    // A queued owner must catch up when it inherits a crashed or hidden
    // document's stream. Immediate owners already load a fresh page snapshot.
    const hold = async (takeover: boolean) => {
      if (!active()) return;
      report(false);
      lead(takeover);
      await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    };
    void navigator.locks.request(key, { ifAvailable: true }, async lock => {
      if (!active()) return;
      if (lock) return hold(false);
      await navigator.locks.request(key, { signal }, () => hold(true));
    }).catch(independent);
  } catch {
    independent();
  }
}
