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
