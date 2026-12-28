import type { ChangelogTargetType } from "./project-changelog-api";

export const changelogCollections = {
  mod: "mods", modpack: "modpacks", plugin: "plugins", map: "maps", resource_pack: "resource-packs",
  shader_pack: "shaders", datapack: "datapacks", addon: "addons", minecraft_server: "servers",
} satisfies Record<ChangelogTargetType, string>;

type Value = string | string[] | undefined;
export type ResourceQuery = { version?: Value; section?: Value };
export type ChangelogQuery = { targetType?: Value; targetId?: Value };

export function publicId(value: Value) {
  return typeof value === "string" && /^[a-z0-9]{9}$/i.test(value) ? value.toLowerCase() : null;
}

export function parseResourceQuery({ version, section }: ResourceQuery) {
  const versionId = version === undefined ? "" : publicId(version);
  const sectionId = section === undefined ? "" : publicId(section);
  return versionId === null || sectionId === null ? null : { version: versionId, section: sectionId };
}

export function parseChangelogQuery({ targetType, targetId }: ChangelogQuery) {
  const id = publicId(targetId);
  if (!id || typeof targetType !== "string" || !Object.hasOwn(changelogCollections, targetType)) return null;
  return { targetId: id, targetType: targetType as ChangelogTargetType };
}

// Older import and comparison links can contain opaque revision identifiers.
export function revisionId(value: Value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{5,63}$/i.test(value) ? value : null;
}

export function comparisonIds(query: { before?: Value; after?: Value }) {
  const before = revisionId(query.before);
  const after = revisionId(query.after);
  return before && after && before !== after ? { before, after } : null;
}
