"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

type CursorPage<T> = { items: T[]; nextCursor: string };

export function useCursorCollection<T, P extends CursorPage<T>>({
  scope, ready = true, debounceMs = 0, loadPage, mergeItems, retainOnResume = false,
}: {
  scope: string;
  ready?: boolean;
  retainOnResume?: boolean;
  debounceMs?: number;
  loadPage: (cursor: string, signal: AbortSignal) => Promise<P>;
  mergeItems: (current: T[], incoming: T[]) => T[];
}) {
  const [attempt, setAttempt] = useState(0);
  const key = useMemo(() => ({ scope, attempt, ready }), [scope, attempt, ready]);
  const [result, setResult] = useState<{ key: typeof key; page?: P; error?: unknown; pageNumber?: number; loadingMore?: boolean }>();
  const appendRequest = useRef<AbortController | null>(null);
  const current = ready && result?.key === key ? result : undefined;

  // React Activity disconnects effects while a section is hidden. Reuse its
  // committed pages only when scope and refresh generation still match.
  const resume = useEffectEvent(() => {
    if (!retainOnResume || !current?.page) return false;
    if (current.loadingMore) setResult(previous => previous?.key === key ? { ...previous, loadingMore: false } : previous);
    return true;
  });
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    async function firstPage() {
      if (resume()) return;
      try {
        const page = await loadPage("", controller.signal);
        if (!controller.signal.aborted) setResult({ key, page: { ...page, items: mergeItems([], page.items) } });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, error });
      }
    }
    const timer = window.setTimeout(firstPage, debounceMs);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      appendRequest.current?.abort();
      appendRequest.current = null;
    };
  }, [debounceMs, key, loadPage, mergeItems, ready]);

  async function loadMore() {
    const cursor = current?.page?.nextCursor;
    if (!cursor || appendRequest.current) return;
    const controller = new AbortController();
    appendRequest.current = controller;
    setResult({ ...current, key, loadingMore: true, error: undefined });
    try {
      const next = await loadPage(cursor, controller.signal);
      if (controller.signal.aborted) return;
      setResult(previous => {
        if (previous?.key !== key || !previous.page) return previous;
        const items = mergeItems(previous.page.items, next.items);
        return { key, pageNumber: (previous.pageNumber ?? 1) + 1, page: { ...previous.page, ...next, items } };
      });
    } catch (error) {
      if (!controller.signal.aborted) setResult(previous => previous?.key === key ? { ...previous, error, loadingMore: false } : previous);
    } finally {
      if (appendRequest.current === controller) appendRequest.current = null;
    }
  }

  return {
    pageNumber: current?.pageNumber ?? 1, page: current?.page, error: current?.error, loading: !current,
    loadingMore: !!current?.loadingMore, loadMore,
    refresh: useCallback(() => setAttempt(value => value + 1), []),
  };
}
