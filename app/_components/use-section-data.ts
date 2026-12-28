"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Scope the component to the owner of the data. A write supersedes outstanding reads.
export function useSectionData<T>(read: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const [result, setResult] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setResult(previous => ({ data: previous.data, loading: true }));
    try {
      const data = await read(controller.signal);
      if (!controller.signal.aborted) { setResult({ data, loading: false }); return data; }
    } catch (error) {
      if (!controller.signal.aborted) setResult(previous => ({ ...previous, error, loading: false }));
    }
  }, [enabled, read]);

  useEffect(() => {
    let disposed = false;
    queueMicrotask(() => { if (!disposed) void refresh(); });
    return () => {
      disposed = true;
      request.current?.abort();
    };
  }, [refresh]);

  const commit = useCallback((data: T) => {
    request.current?.abort();
    setResult({ data, loading: false });
  }, []);

  return { ...result, loading: enabled && result.loading, refresh, commit };
}
