export function pageNumber(raw: string | null) {
  return raw && /^[1-9]\d*$/.test(raw) && Number(raw) <= 50 ? Number(raw) : 1;
}

export function updateLocation(values: Record<string, string | number | null>, replace = false) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === 1) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  url.hash = "";
  if (url.href !== location.href) {
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  }
}

// Only the ordinal belongs in the address. The caller owns this chain for
// the lifetime of a single viewer, query and sort order.
export async function readCursorPage<T extends { nextCursor?: string; hasMore?: boolean }>(
  chain: string[], target: number, signal: AbortSignal, read: (cursor: string, signal: AbortSignal) => Promise<T>,
) {
  let index = Math.min(target, chain.length) - 1;
  for (;;) {
    signal.throwIfAborted();
    const page = await read(chain[index], signal);
    signal.throwIfAborted();
    const next = page.hasMore !== false && page.nextCursor;
    chain.length = index + 1;
    if (next) {
      if (chain.includes(next)) throw new Error("Repeated continuation");
      chain.push(next);
    }
    if (++index >= target || !next) return { page, number: index };
  }
}
