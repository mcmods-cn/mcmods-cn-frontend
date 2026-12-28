import { apiRequest } from "./api";
import { collectWindows, readSizedPage, type CollectionWindow } from "./collection-pages.mts";

export function readCollection<T>(path: string, fields: readonly string[], options: RequestInit, token?: string, defaultLimit?: number) {
  return readSizedPage(path, fields, url => apiRequest<T>(url, options, token), defaultLimit);
}

// Administration and selection lists must include all available choices.
export async function readItemCollection<T>(path: string, options: RequestInit, token?: string) {
  type Page = CollectionWindow & { items: T[] };
  const read = (url: string) => readCollection<Page>(url, ["limit"], options, token);
  const first = await read(path);
  const items = await collectWindows(first, p => p.items, p => p,
    (offset, limit) => read(path + "?offset=" + offset + "&limit=" + limit), options.signal ?? undefined);
  return { items };
}
