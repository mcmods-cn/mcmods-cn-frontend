import type { UILocale } from "./ui-locale.mts";

// Shared by server metadata and the mounted catalog pages.
export const catalogSections = new Map(Object.entries({
  "": "home.heroTitle", mods: "nav.mods", modpacks: "nav.modpacks", plugins: "nav.plugins",
  maps: "nav.maps", shaders: "nav.shaders", datapacks: "nav.datapacks", addons: "nav.addons",
  "resource-packs": "nav.resourcePacks",
}));

export function catalogPageRequest(endpoint: string, query: string, filters: {
  page: number; pageSize: number; sort: string; sortDirection: string;
}, locale: UILocale) {
  const params = new URLSearchParams(query);
  for (const key of ["view", "page", "size", "locale"]) params.delete(key);
  params.set("sort", filters.sort);
  params.set("order", filters.sortDirection);
  params.set("limit", String(filters.pageSize));
  params.set("offset", String((filters.page - 1) * filters.pageSize));
  const path = endpoint + "?" + params;
  params.set("locale", locale);
  return { path, url: endpoint + "?" + params };
}
