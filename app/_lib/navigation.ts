const INTERNAL_URL_ORIGIN = "https://mcmods.local";

export function normalizeInternalPath(value: unknown) {
  if (typeof value !== "string") return "";
  const path = value.trim();
  if (!path || path.length > 2048 || !path.startsWith("/") || path.startsWith("//") || path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return "";
  try {
    const parsed = new URL(path, INTERNAL_URL_ORIGIN);
    const decodedPath = decodeURIComponent(parsed.pathname);
    if (parsed.origin !== INTERNAL_URL_ORIGIN || decodedPath.startsWith("//") || decodedPath.includes("\\") || /[\u0000-\u001f\u007f]/.test(decodedPath)) return "";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "";
  }
}

export function loginReturnHref(fallback: string, pathname: string | null, search: string) {
  const target = normalizeInternalPath(fallback) || "/";
  const destination = new URL(target, INTERNAL_URL_ORIGIN);
  if (pathname === "/login" && destination.pathname === "/login") {
    const next = normalizeInternalPath(new URLSearchParams(search).get("next"));
    return next && new URL(next, INTERNAL_URL_ORIGIN).pathname !== "/login"
      ? `/login?next=${encodeURIComponent(next)}` : "/login";
  }
  // Some inline editors intentionally carry a destination on a different route.
  const current = pathname === destination.pathname ? normalizeInternalPath(pathname + (search ? `?${search}` : "")) : "";
  const next = current && (search || !destination.search) ? current : target;
  return `/login?next=${encodeURIComponent(next)}`;
}

// API metadata may describe a local content destination, never a provider,
// arbitrary handler, protocol-relative URL or another site's origin.
export function contentPath(value: unknown) {
  const safe = normalizeInternalPath(value);
  if (!safe) return "";
  const { pathname } = new URL(safe, INTERNAL_URL_ORIGIN);
  return /^\/(?:(?:mods|modpacks|datapacks|plugins|resource-packs|addons|maps|shaders|servers|blueprints|skins|authors|tutorials|news|discussions|issues|mods-tag|recipe-types|content|changelogs|admin\/global-resources|site-affairs)(?:\/[^/]+)*|[a-z0-9]{9})$/i.test(pathname) ? safe : "";
}

export function resourcePath(value: unknown) {
  const path = contentPath(value);
  return /^\/(?:mods\/[^/?#]+\/resources\/[^/?#]+|admin\/global-resources)(?:[?#]|$)/.test(path) ? path : "";
}
