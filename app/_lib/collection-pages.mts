import { ApiError } from "./api-error.mts";

export type CollectionWindow = { hasMore: boolean; nextOffset?: number; offset: number; limit: number };

// For existing views that search, export or select from a complete collection.
// Refuse incomplete or stationary continuations instead of losing the tail.
export async function collectWindows<T, P extends object>(
  first: P, rows: (page: P) => T[], window: (page: P) => CollectionWindow | undefined,
  read: (next: number, limit: number) => Promise<P>, signal?: AbortSignal,
) {
  const items = [...rows(first)];
  let page = first;
  let offset = 0;
  for (;;) {
    signal?.throwIfAborted();
    const info = window(page);
    if (!info?.hasMore) return items;
    const next = info.nextOffset;
    if (next === undefined || !Number.isSafeInteger(next) || next <= offset || !rows(page).length ||
        info.offset !== offset || info.limit < 1 || info.limit > 100) throw new Error("Invalid collection window");
    page = await read(next, info.limit);
    items.push(...rows(page));
    offset = next;
  }
}

// These GETs have an encoded byte ceiling. Reduce only the page size,
// keeping offsets, locale and independent continuation fields unchanged.
export async function readSizedPage<T>(path: string, fields: readonly string[], read: (path: string) => Promise<T>, defaultLimit = 50) {
  const [base, search] = path.split("?");
  const query = new URLSearchParams(search);
  for (;;) {
    try {
      return await read(path);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 422 || error.code !== "PAGE_TOO_LARGE") throw error;
      let reduced = false;
      for (const field of fields) {
        const limit = Number(query.get(field) ?? defaultLimit);
        if (!Number.isSafeInteger(limit) || limit <= 1 || limit > 100) continue;
        query.set(field, String(Math.floor(limit / 2)));
        reduced = true;
      }
      if (!reduced) throw error;
      path = base + "?" + query;
    }
  }
}
