const INTERNAL_URL_ORIGIN = "https://mcmods.local";

export function normalizeInternalPath(value: unknown) {
  if (typeof value !== "string") return "";
  const path = value.trim();
  if (!path || path.length > 2048 || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "";
  try {
    const parsed = new URL(path, INTERNAL_URL_ORIGIN);
    const decodedPath = decodeURIComponent(parsed.pathname);
    if (parsed.origin !== INTERNAL_URL_ORIGIN || decodedPath.startsWith("//") || decodedPath.includes("\\")) return "";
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
