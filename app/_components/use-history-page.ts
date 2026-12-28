"use client";

import { useSearchParams } from "next/navigation";
import { pageNumber, readCursorPage, updateLocation } from "../_lib/page-location.mts";
import { apiErrorMessage, readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { useDeadline } from "../_lib/use-deadline";
import { useI18n } from "../_lib/i18n-provider";
import { useEffect, useState, useRef, useCallback } from "react";

type Page = { hasMore: boolean; nextCursor: string };

// A new cursor only becomes the displayed page after its read succeeds.
export function useHistoryPage<T extends Page>(
  ready: boolean,
  read: (cursor: string, signal: AbortSignal) => Promise<T>,
  fallbackError: string,
  queryKey?: string,
) {
  const { t } = useI18n();
  const search = useSearchParams();
  const target = queryKey ? pageNumber(search.get(queryKey)) : 0;
  const saved = useRef({ read, chain: [""] });
  const heading = useRef<HTMLHeadingElement>(null);
  const headingRef = useCallback((node: HTMLHeadingElement | null) => {
    heading.current = node;
  }, []);
  const moveFocus = useRef(false);
  const [requested, setRequested] = useState({ path: [""] });
  const [loaded, setLoaded] = useState<{ path: string[]; page: T; read: typeof read }>();
  const [failure, setFailure] = useState<{ request: typeof requested; target: number; error: ReadFailure }>();
  const cursor = requested.path.at(-1) || "";

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    if (saved.current.read !== read) {
      saved.current = { read, chain: [""] };
      // A cursor number belongs to the original filter/language. Preserve a
      // directly opened deep link, but start a changed scope at its first page.
      if (queryKey && target > 1) { updateLocation({ [queryKey]: 1 }, true); return; }
    }
    const chain = saved.current.chain;
    const result = queryKey
      ? readCursorPage(chain, target, controller.signal, read)
      : read(cursor, controller.signal).then(page => ({ page, number: requested.path.length }));
    result.then(({ page, number }) => {
      if (controller.signal.aborted) return;
      if (queryKey && target !== number) updateLocation({ [queryKey]: number }, true);
      setLoaded({ path: queryKey ? chain.slice(0, number) : requested.path, page, read });
      setFailure(undefined);
    }).catch(error => {
      if (!controller.signal.aborted) setFailure({ request: requested, target, error: readFailure(error) });
    });
    return () => controller.abort();
  }, [cursor, queryKey, ready, read, requested, target]);

  useEffect(() => {
    if (!loaded) return;
    if (queryKey && location.hash.startsWith("#entry-")) document.getElementById(location.hash.slice(1))?.focus();
    else if (moveFocus.current || (queryKey && loaded.path.length > 1)) heading.current?.focus();
    moveFocus.current = false;
  }, [loaded, queryKey]);
  const failed = failure?.request === requested && failure.target === target ? failure.error : undefined;
  const delay = useDeadline(failed?.deadline);
  const message = failed ? apiErrorMessage(failed.cause, t, fallbackError) : "";
  const loading = !message && (loaded?.read !== read || (queryKey ? loaded.path.length !== target : loaded.path !== requested.path));
  const path = loaded?.path ?? [""];
  const page = loaded?.read === read ? loaded.page : undefined;
  const request = (path: string[]) => {
    moveFocus.current = true;
    if (queryKey && path.length !== target) updateLocation({ [queryKey]: path.length });
    else setRequested({ path });
  };

  return {
    headingRef,
    page: ready ? page : undefined,
    committed: page,
    refresh: () => request([...path]),
    reset: () => request([""]),
    message,
    delay,
    loading,
    pageNumber: path.length,
    hasPagination: Boolean(page?.hasMore || path.length > 1),
    canGoBack: !loading && path.length > 1,
    canGoNext: (!queryKey || path.length < 50) && !loading && !message && Boolean(page?.hasMore && page.nextCursor),
    previous: () => {
      if (path.length > 1) request(path.slice(0, -1));
    },
    next: () => {
      if (page?.hasMore && page.nextCursor) request([...path, page.nextCursor]);
    },
    retry: () => { if (!delay) setRequested({ path: [...requested.path] }); },
  };
}
