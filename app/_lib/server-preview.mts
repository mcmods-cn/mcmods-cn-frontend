import type { ServerDetail } from "./server-api.ts";

export const projectModPageSize = 24;
export type ServerPreview = Omit<ServerDetail, "declaredMods" | "detectedMods"> & {
  reviewStatus: "approved";
  canEdit: false;
  modCount: number;
  moreMods?: boolean;
};

// Only the anonymous metadata read can seed a page. Explicitly project the
// fields used by readers so future API fields and edit evidence stay off RSC.
export function serverPreview(id: string, raw: Record<string, unknown> | undefined): ServerPreview | undefined {
  if (!raw || raw.id !== id || raw.reviewStatus !== "approved" || raw.canEdit ||
    !Array.isArray(raw.mods) || !Array.isArray(raw.minecraftVersions) ||
    !Array.isArray(raw.languages) || !Array.isArray(raw.links) || typeof raw.name !== "string") return;
  const data = raw as ServerDetail;
  const { name, shortDescription, iconUrl, modded, loader, languages, primaryTag, minecraftVersions,
    online, latencyMs, playersOnline, playersMax, lastCheckedAt, address, bodyMarkdown, dedicatedClient,
    hasWhitelist, onlineMode, motd, minecraftVersion, modListComplete, profileVersion, lastCompleteAt,
    createdAt, updatedAt } = data;
  return {
    id, name, shortDescription, iconUrl, modded, loader, languages, primaryTag, minecraftVersions,
    online, latencyMs, playersOnline, playersMax, lastCheckedAt, address, bodyMarkdown, dedicatedClient,
    hasWhitelist, onlineMode, motd, minecraftVersion, modListComplete, profileVersion, lastCompleteAt,
    createdAt, updatedAt, canEdit: false, reviewStatus: "approved",
    links: data.links.map(({ kind, label, url }) => ({ kind, label, url })),
    modCount: data.mods.length,
    ...(data.modPage?.hasMore ? { moreMods: true } : {}),
    mods: data.mods.slice(0, projectModPageSize).map(({ id, version, source, confidence, resolved, modId, modName, modSlug, iconUrl }) =>
      ({ id, version, source, confidence, resolved, modId, modName, modSlug, iconUrl })),
  };
}
