export function downloadTicket(result: { url: string; expiresAt?: string }, api: string, origins: string, now = Date.now()) {
  if (typeof result?.url !== "string" || !/^https?:\/\//i.test(result.url) || /[\\\s#\u0000-\u001f]/.test(result.url)) return;
  try {
    const url = new URL(result.url);
    const apiOrigin = new URL(api).origin;
    if (url.username || url.password || (url.origin !== apiOrigin &&
        (url.protocol !== "https:" || !origins.split(",").some(item => item.trim().replace(/\/$/, "") === url.origin)))) return;
    const expires = result.expiresAt === undefined ? now + 60_000 : Date.parse(result.expiresAt);
    if (!Number.isFinite(expires) || expires <= now) return;
    // Preserve the original byte spelling of the signed query. Never persist it.
    return { href: result.url, expires: Math.min(expires, now + 300_000) };
  } catch { return; }
}

export function ticketOrigins(storage: string, source?: string) {
  if (source === "modrinth") return "https://cdn.modrinth.com";
  if (source === "curseforge") return "https://edge.forgecdn.net,https://mediafilez.forgecdn.net,https://media.forgecdn.net";
  return storage || "https://oss.mcmods.cn";
}
