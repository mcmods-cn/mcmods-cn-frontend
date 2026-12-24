import { apiRequest } from "./api";
import { ExpiringPromiseCache } from "./sticker-catalog-cache.mts";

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

const catalogCache = new ExpiringPromiseCache<StickerCatalog>(STICKER_CATALOG_STALE_TIME_MS);

export function mergeStickerPage<S extends { code: string }, P extends { code: string; stickers: S[] }>(
  packs: Map<string, P>, page: P[],
) {
  for (const pack of page) {
    const items = packs.get(pack.code)?.stickers ?? [];
    const stickers = [...new Map([...items, ...pack.stickers].map(item => [item.code, item])).values()];
    packs.set(pack.code, { ...pack, stickers });
  }
}

export function loadStickerCatalog(locale: string): Promise<StickerCatalog> {
  return catalogCache.get(locale, async () => {
    const packs = new Map<string, StickerCatalogPack>();
    const query = new URLSearchParams({ locale });
    const seen = new Set<string>();
    for (;;) {
      const page = await apiRequest<StickerCatalog>(`/api/v1/stickers?${query}`);
      mergeStickerPage(packs, page.packs);
      if (!page.hasMore) return { ...page, packs: [...packs.values()] };
      if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error("Invalid sticker catalog cursor");
      seen.add(page.nextCursor);
      query.set("cursor", page.nextCursor);
      query.set("limit", String(page.limit));
    }
  });
}

export function invalidateStickerCatalog(locale?: string) {
  catalogCache.invalidate(locale);
}

export function stickerToken(packCode: string, stickerCode: string) {
  return `[sticker:${packCode}:${stickerCode}]`;
}

export function stickerCatalogKey(packCode: string, stickerCode: string) {
  return `${packCode}:${stickerCode}`;
}
