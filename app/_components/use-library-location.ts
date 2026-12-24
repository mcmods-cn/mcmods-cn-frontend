"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { type CatalogSortField, normalizeCatalogSortDirection, normalizeCatalogSortField } from "../_lib/catalog-sort";

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("librarychange", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("librarychange", listener);
  };
}

export function useLibraryLocation(fields: readonly CatalogSortField[], fallback: CatalogSortField) {
  const search = useSyncExternalStore(subscribe, () => location.search, () => "");
  const params = new URLSearchParams(search);
  const candidate = normalizeCatalogSortField(params.get("sort"), fallback);
  const sort = fields.includes(candidate) ? candidate : fallback;
  const order = normalizeCatalogSortDirection(params.get("order"), "desc", fallback === "name" ? fallback : undefined);
  const q = params.get("q") || "";
  const kind = params.get("kind");
  const model = params.get("model");
  const page = Number(params.get("page"));
  const target = Number.isSafeInteger(page) && page > 0 ? Math.min(page, 50) : 1;
  params.delete("page");

  function change(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const url = location.pathname + (next.size ? "?" + next : "");
    if (url !== location.pathname + location.search + location.hash) history.pushState(null, "", url);
    window.dispatchEvent(new Event("librarychange"));
  }
  return { key: params.toString(), target, q, sort, order, kind, model, change };
}

// Rebuild the cursor chain from fresh responses. Cursors are opaque and may
// expire or be bound to a specific viewer, so only the page number is shared.
export function useLibraryPosition(target: number, page: number, settled: boolean, more: boolean, advance: () => void) {
  const restored = useRef(false);
  useEffect(() => {
    if (!settled) return;
    if (!restored.current && page < target && more) {
      advance();
      return;
    }
    const url = new URL(location.href);
    if (!restored.current && url.hash) {
      document.getElementById(url.hash.slice(1))?.scrollIntoView({ block: "center" });
    }
    restored.current = true;
    if (page > 1) url.searchParams.set("page", String(page));
    else url.searchParams.delete("page");
    if (url.href !== location.href) history.replaceState(null, "", url);
  }, [advance, more, page, settled, target]);
}

// Only carry the catalog query and a public card ID across same-tab navigation.
// Never interpret an arbitrary return URL supplied by a detail link.
export function useLibraryReturn(path: "/skins" | "/blueprints" | "/authors", id: string, actor = "guest") {
  const storageKey = "mcmods:library-return:" + path + ":" + actor;
  return useSyncExternalStore(subscribe, () => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (saved?.id === id && typeof saved.query === "string") {
        const query = new URLSearchParams(saved.query);
        return path + (query.size ? "?" + query : "") + "#card-" + encodeURIComponent(id);
      }
    } catch { /* Fall back to the catalog root if storage is disabled. */ }
    return path;
  }, () => path);
}

export function markLibraryCard(path: "/skins" | "/blueprints" | "/authors", id: string, actor = "guest") {
  const params = new URLSearchParams(location.search);
  for (const key of Array.from(params.keys())) {
    if (!["q", "kind", "model", "sort", "order", "page"].includes(key)) params.delete(key);
  }
  try {
    sessionStorage.setItem("mcmods:library-return:" + path + ":" + actor, JSON.stringify({ id, query: params.toString() }));
  } catch { /* Browser Back still restores the marked history entry. */ }
  history.replaceState(null, "", "#card-" + encodeURIComponent(id));
}
