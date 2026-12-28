import { appendUniquePage } from "./append-unique-page.mts";

export type ServerCursorPage<T> = {
  items: T[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

export type ServerCursorQuery = {
  sort: string;
  order: "asc" | "desc";
  limit: number;
};

export async function loadServerCursorPage<T>(
  request: (path: string, signal?: AbortSignal) => Promise<ServerCursorPage<T>>,
  sourceParameters: URLSearchParams,
  query: ServerCursorQuery,
  cursor = "",
  signal?: AbortSignal,
) {
  const parameters = new URLSearchParams(sourceParameters);
  for (const legacy of ["size", "page", "offset", "cursor", "pages", "focus"]) parameters.delete(legacy);
  parameters.set("sort", query.sort);
  parameters.set("order", query.order);
  parameters.set("limit", String(query.limit));
  if (cursor) parameters.set("cursor", cursor);
  const page = await request(`/api/v1/servers?${parameters}`, signal);
  if (!Array.isArray(page?.items)) throw new Error("Invalid server catalog page");
  return page;
}

export function mergeServerCursorItems<T extends { id: string }>(current: T[], incoming: T[]) {
  return appendUniquePage(current, incoming, (item) => item.id);
}

export function serverReturnQuery(raw: string, pages?: number, focus?: string) {
  const input = new URLSearchParams(raw);
  const safe = new URLSearchParams();
  for (const key of ["q", "tag", "language", "version", "versionMode", "mods", "modded", "online", "whitelist", "onlineMode", "size", "sort", "order"]) {
    const value = input.get(key);
    if (value && value.length <= 2048) safe.set(key, value);
  }
  if (pages && pages >= 1) safe.set("pages", String(Math.min(pages, 50)));
  if (focus && /^[a-z0-9_-]{1,64}$/i.test(focus)) safe.set("focus", focus);
  return safe.toString();
}

export function serverReturnHref(raw: string | null, id: string) {
  if (!raw) return "/servers";
  const pages = Number(new URLSearchParams(raw).get("pages"));
  return "/servers?" + serverReturnQuery(raw, Number.isSafeInteger(pages) ? pages : 1, id);
}

export async function restoreServerPages<T extends { id: string }>(
  source: URLSearchParams, read: (cursor: string) => Promise<ServerCursorPage<T>>, signal: AbortSignal,
  publish?: (page: ServerCursorPage<T> & { loadedPages: number }) => void,
  checkpoint?: ServerCursorPage<T> & { loadedPages: number },
) {
  const pages = Number(source.get("pages"));
  const limit = Number.isSafeInteger(pages) ? Math.min(pages, 50) : 1;
  signal.throwIfAborted();
  let page = checkpoint ?? { ...await read(""), loadedPages: 1 };
  signal.throwIfAborted();
  publish?.(page);
  const seen = new Set<string>();
  while (page.loadedPages < limit && page.hasMore && page.nextCursor) {
    signal.throwIfAborted();
    if (seen.has(page.nextCursor)) return { ...page, hasMore: false, nextCursor: "" };
    seen.add(page.nextCursor);
    const next = await read(page.nextCursor);
    signal.throwIfAborted();
    page = { ...next, items: mergeServerCursorItems(page.items, next.items), loadedPages: page.loadedPages + 1 };
    publish?.(page);
  }
  return page;
}
