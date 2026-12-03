export type RealtimeEventDetail = {
  id?: string;
  type: string;
  data?: unknown;
};

type QueryListener = () => void;
type QueryLoader<T> = () => Promise<T>;

type QueryCacheEntry = {
  generation: number;
  readers: number;
  forgotten: boolean;
  expiresAt: number;
  promise?: Promise<unknown>;
  hasValue: boolean;
  value?: unknown;
  cachedAt: number;
};

type RealtimeQueryCoordinatorOptions = {
  schedule?: (callback: () => void) => void;
  now?: () => number;
  maxEntries?: number;
};

type ReadQueryOptions = {
  maxAgeMs?: number;
};

export const realtimeQueryKeys = {
  unreadSummary: (userID: string) => `unread-summary:${userID}`,
  notifications: (userID: string, kind: string) => `notifications:${userID}:${kind}`,
  notificationPrefix: (userID: string) => `notifications:${userID}:`,
  conversations: (userID: string) => `direct-conversations:${userID}`,
  messagePrefix: (userID: string) => `direct-messages:${userID}:`,
  messages: (userID: string, conversationID: string) => `direct-messages:${userID}:${conversationID}`,
};

function dataString(data: unknown, key: string): string {
  if (!data || typeof data !== "object") return "";
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

export function createRealtimeQueryCoordinator(options: RealtimeQueryCoordinatorOptions = {}) {
  const schedule = options.schedule ?? queueMicrotask;
  const now = options.now ?? Date.now;
  const listeners = new Map<string, Set<QueryListener>>();
  const cache = new Map<string, QueryCacheEntry>();
  const maxEntries = Math.max(1, options.maxEntries ?? 128);
  const pendingKeys = new Set<string>();
  let flushScheduled = false;

  function reclaim() {
    const time = now();
    for (const [key, entry] of cache) {
      if (!entry.readers && !hasSubscribers(key) && (!entry.hasValue || entry.expiresAt <= time)) cache.delete(key);
    }
    if (cache.size <= maxEntries) return;
    for (const [key, entry] of cache) {
      if (!entry.readers && !hasSubscribers(key)) cache.delete(key);
      if (cache.size <= maxEntries) break;
    }
  }

  function flush() {
    flushScheduled = false;
    const callbacks = new Set<QueryListener>();
    for (const key of pendingKeys) {
      for (const listener of listeners.get(key) ?? []) callbacks.add(listener);
    }
    pendingKeys.clear();
    for (const callback of callbacks) callback();
  }

  function invalidate(key: string) {
    const entry = cache.get(key);
    if (entry) {
      entry.generation++;
      entry.promise = undefined;
      entry.hasValue = false;
      entry.value = undefined;
      if (!entry.readers) cache.delete(key);
    }
    if (!hasSubscribers(key)) return;
    pendingKeys.add(key);
    if (!flushScheduled) {
      flushScheduled = true;
      schedule(flush);
    }
  }

  function invalidatePrefix(prefix: string) {
    const matching = new Set<string>();
    for (const key of listeners.keys()) if (key.startsWith(prefix)) matching.add(key);
    for (const key of cache.keys()) if (key.startsWith(prefix)) matching.add(key);
    for (const key of matching) invalidate(key);
  }

  function subscribe(key: string, listener: QueryListener) {
    const current = listeners.get(key) ?? new Set<QueryListener>();
    current.add(listener);
    listeners.set(key, current);
    return () => {
      current.delete(listener);
      if (current.size === 0) {
        listeners.delete(key);
        reclaim();
      }
    };
  }

  function hasSubscribers(key: string) {
    return (listeners.get(key)?.size ?? 0) > 0;
  }

  function refreshAfterReconnect(userID: string) {
    invalidate(realtimeQueryKeys.unreadSummary(userID));
    invalidate(realtimeQueryKeys.conversations(userID));
    invalidatePrefix(realtimeQueryKeys.notificationPrefix(userID));
    invalidatePrefix(realtimeQueryKeys.messagePrefix(userID));
  }

  function routeRealtimeEvent(userID: string, event: RealtimeEventDetail) {
    if (!userID) return;
    const unreadKey = realtimeQueryKeys.unreadSummary(userID);
    if (event.type === "message.created") {
      invalidate(realtimeQueryKeys.conversations(userID));
      const conversationID = dataString(event.data, "conversationId");
      const messageKey = conversationID ? realtimeQueryKeys.messages(userID, conversationID) : "";
      if (messageKey && hasSubscribers(messageKey)) invalidate(messageKey);
      else invalidate(unreadKey);
      return;
    }
    if (event.type === "notification.created" || event.type === "notification.changed") {
      invalidate(unreadKey);
      const kind = dataString(event.data, "kind");
      if (kind) invalidate(realtimeQueryKeys.notifications(userID, kind));
      else invalidatePrefix(realtimeQueryKeys.notificationPrefix(userID));
      return;
    }
    if (event.type === "unread.changed") invalidate(unreadKey);
  }

  async function readQuery<T>(key: string, loader: QueryLoader<T>, readOptions: ReadQueryOptions = {}): Promise<T> {
    const maxAgeMs = Math.max(0, readOptions.maxAgeMs ?? 0);
    let entry = cache.get(key);
    if (!entry) {
      entry = { generation: 0, readers: 0, forgotten: false, hasValue: false, cachedAt: 0, expiresAt: 0 };
    } else {
      // Insertion order tracks the most recently used keys.
      cache.delete(key);
    }
    cache.set(key, entry);
    if (!entry.promise && entry.hasValue && maxAgeMs > 0 && now() - entry.cachedAt <= maxAgeMs) return entry.value as T;

    const generation = entry.generation;
    entry.readers++;
    try {
      const promise = entry.promise ??= loader();
      const value = await promise as T;
      if (entry.forgotten) throw new DOMException("Session ended", "AbortError");
      if (generation !== entry.generation) return readQuery(key, loader, readOptions);
      if (entry.promise === promise) {
        entry.promise = undefined;
        entry.value = value;
        entry.hasValue = true;
        entry.cachedAt = now();
        entry.expiresAt = entry.cachedAt + maxAgeMs;
      }
      return value;
    } catch (error) {
      if (entry.forgotten) throw new DOMException("Session ended", "AbortError");
      if (generation !== entry.generation) return readQuery(key, loader, readOptions);
      entry.promise = undefined;
      entry.value = undefined;
      entry.hasValue = false;
      throw error;
    } finally {
      entry.readers--;
      reclaim();
    }
  }

  function forgetUser(userID: string) {
    const exact = new Set([realtimeQueryKeys.unreadSummary(userID), realtimeQueryKeys.conversations(userID)]);
    const prefixes = [realtimeQueryKeys.notificationPrefix(userID), realtimeQueryKeys.messagePrefix(userID)];
    for (const key of new Set([...cache.keys(), ...pendingKeys])) {
      if (!exact.has(key) && !prefixes.some(prefix => key.startsWith(prefix))) continue;
      const entry = cache.get(key);
      if (entry) entry.forgotten = true;
      cache.delete(key);
      pendingKeys.delete(key);
    }
  }

  return {
    forgetUser,
    invalidate,
    invalidatePrefix,
    readQuery,
    refreshAfterReconnect,
    routeRealtimeEvent,
    subscribe,
  };
}

export const realtimeQueryCoordinator = createRealtimeQueryCoordinator();
