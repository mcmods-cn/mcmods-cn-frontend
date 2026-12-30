"use client";

import { apiErrorMessage, readFailure, type ReadFailure } from "./api-error.mts";
import { useDeadline } from "./use-deadline";
import { useI18n } from "./i18n-provider";
import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { usePathname, useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "./api";
import { catalogPageRequest } from "./project-catalog.mts";
import { type CatalogSortDirection, normalizeCatalogSortDirection } from "./catalog-sort";

export type CatalogView = "list" | "grid";

export type CatalogPreferences<TSort extends string = string> = {
  view: CatalogView;
  pageSize: number;
  sort: TSort;
  sortDirection: CatalogSortDirection;
};

export type CatalogTranslation = (key: string, params?: Record<string, string | number>) => string;

export type CatalogFilterChip = {
  id: string;
  label: string;
  remove: () => void;
};

export type CatalogParamValue = string | string[] | number | null;

// The URL and the rendered result must describe the same page, including on
// Back/Forward. A layout-only view change keeps both the request and its cards.
export function useProjectCatalogPage<T extends { total: number }>({
  endpoint, paramsKey, filters, ready, token, replaceParams, fallback,
}: {
  endpoint: string;
  paramsKey: string;
  filters: CatalogPreferences & { page: number };
  ready: boolean;
  token: string;
  replaceParams: (updates: Record<string, CatalogParamValue>, resetPage: boolean, correct: boolean) => void;
  fallback: string;
}) {
  const { locale, t } = useI18n();
  const { page, pageSize } = filters;
  const { path, url } = catalogPageRequest(endpoint, paramsKey, filters, locale);
  const [attempt, setAttempt] = useState(0);
  // Only a language change may keep the displayed page while its replacement loads.
  const scope = useMemo(() => ready ? { path, token, attempt } : null, [ready, path, token, attempt]);
  const request = useMemo(() => scope && { scope, url }, [scope, url]);
  const [result, setResult] = useState<{ request: NonNullable<typeof request>; data?: T; error?: ReadFailure }>();

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const { signal } = controller;
    apiRequest<T>(request.url, { signal }, request.scope.token).then(data => {
      if (signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > lastPage) replaceParams({ page: lastPage }, false, true);
      else setResult({ request, data });
    }).catch(error => {
      if (!signal.aborted) setResult({ request, error: readFailure(error) });
    });
    return () => controller.abort();
  }, [request, page, pageSize, replaceParams]);

  const current = result?.request === request ? result : undefined;
  const data = result?.request.scope === scope ? result.data : undefined;
  const delay = useDeadline(current?.error?.deadline);
  return {
    data,
    loading: !current && !data,
    refreshing: !current && !!data,
    message: current?.error ? [apiErrorMessage(current.error.cause, t, fallback), delay ? t("common.retryIn", { seconds: delay }) : ""].join(" ").trim() : "",
    delay,
    retry: () => !delay && setAttempt(value => value + 1),
  };
}

type CatalogControlOptions<TSort extends string> = {
  preferenceStorageKey: string;
  expandedStorageKey: string;
  filterParams: readonly string[];
  defaultExpandedGroups: readonly string[];
  sortOptions: readonly TSort[];
  defaultSort: TSort;
  defaultSortDirection?: CatalogSortDirection;
  onPageChange: () => void;
};

export function updatedCatalogQuery(params: string, updates: Record<string, CatalogParamValue>, resetPage = true) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === "" || (Array.isArray(value) && value.length === 0)) next.delete(key);
    else next.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  if (resetPage && !("page" in updates) && Object.keys(updates).some(key => key !== "view")) next.delete("page");
  return next.toString();
}

export function useCatalogSearchDraft(q: string) {
  const [draft, setDraft] = useState(q);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) setDraft(q); });
    const restore = () => setDraft(new URLSearchParams(window.location.search).get("q") ?? "");
    window.addEventListener("popstate", restore);
    return () => { active = false; window.removeEventListener("popstate", restore); };
  }, [q]);
  return [draft, setDraft] as const;
}

export function useCatalogControls<TSort extends string>(options: CatalogControlOptions<TSort>) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [preferences, setPreferences] = useState<CatalogPreferences<TSort>>({
    view: "list",
    pageSize: 20,
    sort: options.defaultSort,
    sortDirection: options.defaultSortDirection ?? "desc",
  });
  const [loadedPreferenceKey, setLoadedPreferenceKey] = useState<string>();
  const [expandedGroups, setExpandedGroups] = useState(() => new Set(options.defaultExpandedGroups));
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [queryDraft, setQueryDraft] = useCatalogSearchDraft(searchParams.get("q") ?? "");
  const [notice, setNotice] = useState("");
  const paramsKey = searchParams.toString();
  const defaultExpandedGroupsKey = JSON.stringify(options.defaultExpandedGroups);
  const filterParamsKey = JSON.stringify(options.filterParams);
  const sortOptionsKey = JSON.stringify(options.sortOptions);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setPreferences(readCatalogPreferences(
        options.preferenceStorageKey,
        JSON.parse(sortOptionsKey) as TSort[],
        options.defaultSort,
        options.defaultSortDirection ?? "desc",
      ));
      setLoadedPreferenceKey(options.preferenceStorageKey);
      setExpandedGroups(readStoredStringSet(
        options.expandedStorageKey,
        JSON.parse(defaultExpandedGroupsKey) as string[],
      ));
    });
    return () => { cancelled = true; };
  }, [defaultExpandedGroupsKey, options.defaultSort, options.defaultSortDirection, options.expandedStorageKey, options.preferenceStorageKey, sortOptionsKey]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const replaceParams = useCallback((updates: Record<string, CatalogParamValue>, resetPage = true, correct = false) => {
    if ("q" in updates) setQueryDraft(String(updates.q ?? ""));
    // Commit against the latest address, including a preceding change before React repaints.
    const current = window.location.search.slice(1);
    const query = updatedCatalogQuery(current, updates, resetPage);
    if (query === current) return;
    const url = query ? `${pathname}?${query}` : pathname;
    if (correct) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }, [pathname, setQueryDraft]);

  const toggleListParam = useCallback((key: string, value: string) => {
    const current = readCatalogList(new URLSearchParams(window.location.search), key);
    replaceParams({ [key]: current.includes(value) ? current.filter((item) => item !== value) : [...current, value] });
  }, [replaceParams]);

  const clearFilters = useCallback(() => {
    const filterParams = JSON.parse(filterParamsKey) as string[];
    replaceParams(Object.fromEntries(filterParams.map((key) => [key, null])));
  }, [filterParamsKey, replaceParams]);

  const submitSearch = useCallback((event: FormEvent) => {
    event.preventDefault();
    replaceParams({ q: queryDraft.trim() || null });
  }, [queryDraft, replaceParams]);

  const changePreference = useCallback((next: Partial<CatalogPreferences<TSort>>) => {
    // Keep the URL-less entry bound to its original defaults on Back.
    const value = { ...readCatalogPreferences(options.preferenceStorageKey, options.sortOptions,
      options.defaultSort, options.defaultSortDirection ?? "desc"), ...next };
    writeBrowserStorage(options.preferenceStorageKey, JSON.stringify(value));
    replaceParams({
      ...(next.view ? { view: next.view } : {}),
      ...(next.pageSize ? { size: next.pageSize } : {}),
      ...(next.sort ? { sort: next.sort } : {}),
      ...(next.sortDirection ? { order: next.sortDirection } : {}),
    });
  }, [options, replaceParams]);

  const toggleGroup = useCallback((group: string, open: boolean) => {
    setExpandedGroups((current) => {
      const next = new Set(current);
      if (open) next.add(group);
      else next.delete(group);
      writeBrowserStorage(options.expandedStorageKey, JSON.stringify([...next]));
      return next;
    });
  }, [options.expandedStorageKey]);

  const changePage = useCallback((page: number) => {
    replaceParams({ page }, false);
    window.requestAnimationFrame(options.onPageChange);
  }, [options.onPageChange, replaceParams]);

  return {
    searchParams,
    paramsKey,
    preferences,
    preferencesReady: loadedPreferenceKey === options.preferenceStorageKey,
    expandedGroups,
    mobileFiltersOpen,
    setMobileFiltersOpen,
    queryDraft,
    setQueryDraft,
    notice,
    setNotice,
    replaceParams,
    toggleListParam,
    clearFilters,
    submitSearch,
    changePreference,
    toggleGroup,
    changePage,
  };
}

export function readCatalogList(params: Pick<URLSearchParams, "get">, key: string) {
  return (params.get(key) ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

function readCatalogPreferences<TSort extends string>(
  storageKey: string,
  sortOptions: readonly TSort[],
  defaultSort: TSort,
  defaultSortDirection: CatalogSortDirection,
): CatalogPreferences<TSort> {
  try {
    const value = JSON.parse(readBrowserStorage(storageKey) ?? "{}") as Partial<CatalogPreferences<TSort>>;
    const sort = value.sort && sortOptions.includes(value.sort) ? value.sort : defaultSort;
    return {
      view: value.view === "grid" ? "grid" : "list",
      pageSize: [20, 40, 60].includes(Number(value.pageSize)) ? Number(value.pageSize) : 20,
      sort,
      sortDirection: normalizeCatalogSortDirection(value.sortDirection, defaultSortDirection, sort),
    };
  } catch {
    return { view: "list", pageSize: 20, sort: defaultSort, sortDirection: defaultSortDirection };
  }
}

export function readStoredStringSet(key: string, fallback: string[] = []) {
  try {
    const stored = readBrowserStorage(key);
    if (stored === null) return new Set(fallback);
    const value = JSON.parse(stored) as unknown;
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback);
  } catch {
    return new Set(fallback);
  }
}
