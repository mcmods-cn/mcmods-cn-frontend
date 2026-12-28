import { apiRequest } from "./api";

export type StickerCatalogItem = {
  code: string;
  name: string;
  imageURL: string;
  mimeType: "image/png" | "image/gif";
  width: number;
  height: number;
};

export type StickerCatalogPack = {
  code: string;
  name: string;
  stickers: StickerCatalogItem[];
};

export type StickerCatalog = {
  locale: string;
  packs: StickerCatalogPack[];
  hasMore: boolean;
  limit: number;
  nextCursor: string;
  truncated: boolean;
};

export const STICKER_CATALOG_STALE_TIME_MS = 30_000;

type CatalogRead = { controller: AbortController; users: number; expires: number; result: Promise<StickerCatalog> };
const pages = new Map<string, CatalogRead>();

export function mergeStickerPage<S extends { code: string }, P extends { code: string; stickers: S[] }>(
  packs: Map<string, P>, page: P[],
) {
  for (const pack of page) {
    const items = packs.get(pack.code)?.stickers ?? [];
    const stickers = [...new Map([...items, ...pack.stickers].map(item => [item.code, item])).values()];
    packs.set(pack.code, { ...pack, stickers });
  }
}

async function readPage(locale: string, cursor: string, limit: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const key = JSON.stringify([locale, cursor, limit]);
  let read = pages.get(key);
  if (!read || read.expires < Date.now() || read.controller.signal.aborted) {
    const query = new URLSearchParams({ locale, ...(cursor ? { cursor, limit: String(limit) } : {}) });
    const controller = new AbortController();
    const entry: CatalogRead = {
      controller, users: 0, expires: Infinity,
      result: apiRequest<StickerCatalog>("/api/v1/stickers?" + query, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
        .then(page => {
          entry.expires = Date.now() + STICKER_CATALOG_STALE_TIME_MS;
          return page;
        }).catch(error => {
          if (pages.get(key) === entry) pages.delete(key);
          throw error;
        }),
    };
    for (const [id, cached] of pages) if (cached.expires < Date.now() || (pages.size >= 64 && !cached.users)) pages.delete(id);
    pages.set(key, entry);
    read = entry;
  }
  const owner = read;
  owner.users++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (!--owner.users && owner.expires === Infinity) owner.controller.abort();
  };
  signal?.addEventListener("abort", release, { once: true });
  try {
    const page = await owner.result;
    signal?.throwIfAborted();
    return page;
  } finally {
    signal?.removeEventListener("abort", release);
    release();
  }
}

// The public endpoint only accepts locale, limit and cursor. Share individual
// pages, stop at the last required code and bound missing-token lookups.
export async function loadStickerCatalog(locale: string, signal?: AbortSignal, requested?: readonly string[]): Promise<StickerCatalog> {
  const missing = new Set(requested);
  const index = new Map<string, Map<string, StickerCatalogItem>>();
  const seen = new Set<string>();
  let cursor = "";
  let limit = 0;
  let page: StickerCatalog;
  const packs = new Map<string, StickerCatalogPack>();
  do {
    page = await readPage(locale, cursor, limit, signal);
    for (const pack of page.packs) {
      for (const item of pack.stickers) {
        if (requested && !missing.delete(stickerCatalogKey(pack.code, item.code))) continue;
        const entries = index.get(pack.code) ?? new Map<string, StickerCatalogItem>();
        entries.set(item.code, item);
        index.set(pack.code, entries);
        if (!packs.has(pack.code)) packs.set(pack.code, pack);
      }
    }
    if (!page.hasMore || (requested && !missing.size)) break;
    if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error("Invalid sticker continuation");
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
    limit = page.limit;
  } while (seen.size < (requested ? 8 : 128));
  return { ...page, packs: Array.from(packs, ([code, pack]) => ({ ...pack, stickers: [...index.get(code)!.values()] })) };
}

export function invalidateStickerCatalog(locale?: string) {
  for (const key of pages.keys()) if (!locale || JSON.parse(key)[0] === locale) pages.delete(key);
}

export function stickerToken(packCode: string, stickerCode: string) {
  return `[sticker:${packCode}:${stickerCode}]`;
}

export function stickerCatalogKey(packCode: string, stickerCode: string) {
  return `${packCode}:${stickerCode}`;
}
