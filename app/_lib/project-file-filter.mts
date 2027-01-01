import type { ProjectFilesResponse } from "./project-download-api";

export type FileFilter = { version: string; loader: string; channel?: string; build?: string };

// Project compatibility uses loader IDs such as "forge", while release metadata
// can carry a display name such as "Forge". Keep the first spelling for display.
export function uniqueLoaders(...lists: string[][]) {
  const labels = new Map<string, string>();
  for (const list of lists) for (const value of list) {
    const label = value.trim();
    const key = label.toLowerCase();
    if (key && !labels.has(key)) labels.set(key, label);
  }
  return [...labels.values()];
}

// Limit upstream work even when a rare combination only occurs on very old releases.
export async function filteredFilePage(
  filter: FileFilter,
  cursor: string,
  read: (cursor: string) => Promise<ProjectFilesResponse>,
) {
  const versions = new Set<string>(),
    loaders = new Set<string>();
  const build = filter.build?.trim().toLowerCase();
  const loader = filter.loader.trim().toLowerCase();
  const seen = new Set<string>();
  for (let count = 1; ; count++) {
    if (seen.has(cursor)) throw new Error("Invalid file cursor");
    seen.add(cursor);
    const page = await read(cursor);
    if (page.warnings?.[page.source] || page.warnings?.providers) return page;
    for (const value of page.versions) versions.add(value);
    for (const value of page.loaders) loaders.add(value);
    const items = page.items.filter(
      (item) =>
        (!filter.version || item.gameVersions.includes(filter.version)) &&
        (!loader || item.loaders.some(value => value.trim().toLowerCase() === loader)) &&
        (!filter.channel || item.releaseChannel === filter.channel) &&
        (!build || [item.versionName, item.fileName, item.displayName, item.id].some(value => value?.toLowerCase().includes(build))),
    );
    if (page.hasMore && (!page.nextCursor || seen.has(page.nextCursor))) throw new Error("Invalid file cursor");
    if (items.length || !page.hasMore || count === 3)
      return { ...page, items, versions: [...versions], loaders: uniqueLoaders([...loaders]) };
    cursor = page.nextCursor;
  }
}
export function decodeFileCursor(scope: string, encoded: string) {
  if (!encoded) return "";
  try {
    const [value, cursor] = JSON.parse(Buffer.from(encoded, "base64url").toString());
    if (value === scope && typeof cursor === "string" && cursor.length <= 4096 && /^[a-z0-9_-]+$/i.test(cursor))
      return cursor;
  } catch {}
  return null;
}
export function encodeFileCursor(scope: string, cursor: string) {
  return cursor ? Buffer.from(JSON.stringify([scope, cursor])).toString("base64url") : "";
}
