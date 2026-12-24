import type { ModContentSection } from "./mod-content-api.ts";
import type { LocalizationVersion } from "./editor-types.ts";
import { mergeDefinitions } from "./mod-definition.mts";

export type EditorMode = "create" | "edit";
export type LocalizedFields = { name: string; summary?: string; contentMarkdown: string };
export type EditorLocalization = LocalizationVersion<LocalizedFields>;
export type ResourceFields = {
  canonicalId: string;
  kindCode: string;
  entryTypeCode: string;
  defaultLocale: string;
  localizations: EditorLocalization[];
  definition: Record<string, unknown>;
  selectedSectionId: string;
  iconPair: { small: string; large: string };
  renderFilePublicId: string;
};
export type ModResourceAutoDraft = {
  baseline?: ResourceFields;
  publishedRevisionId?: string;
  importGeneration?: string;
  activeVersionId: string;
  canonicalId: string;
  defaultLocale: string;
  definition: Record<string, unknown>;
  entryTypeCode: string;
  iconFilePublicId: string;
  iconSmallFilePublicId: string;
  kindCode: string;
  localizations: EditorLocalization[];
  reason: string;
  renderFilePublicId: string;
  selectedSectionId: string;
};

export function resolveRootSection(sections: ModContentSection[], requestedSectionId: string, versionPublicId: string) {
  const active = sections.filter(
    (section) => section.versionPublicId === versionPublicId && (!section.status || section.status === "active"),
  );
  const byId = new Map(active.map((item) => [item.publicId, item]));
  let current = requestedSectionId ? byId.get(requestedSectionId) : active.find((item) => !item.parentPublicId);
  const seen = new Set<string>();
  while (current?.parentPublicId) {
    if (seen.has(current.publicId)) return;
    seen.add(current.publicId);
    current = byId.get(current.parentPublicId);
  }
  return current;
}

export function sectionsForRoot(sections: ModContentSection[], root: ModContentSection) {
  const result = [root];
  const added = new Set([root.publicId]);
  for (;;) {
    const next = sections
      .filter(
        (item) =>
          (!item.status || item.status === "active") &&
          item.versionPublicId === root.versionPublicId &&
          added.has(item.parentPublicId) &&
          !added.has(item.publicId),
      )
      .sort((a, b) => a.ordinal - b.ordinal || a.publicId.localeCompare(b.publicId));
    if (!next.length) return result;
    for (const item of next) {
      added.add(item.publicId);
      result.push(item);
    }
  }
}

export function resourceEditorEditURL(
  mode: EditorMode,
  siteId: string,
  resourceId: string,
  versionId: string,
  sectionId: string,
) {
  const path =
    mode === "edit"
      ? `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}/edit`
      : `/mods/${encodeURIComponent(siteId)}/resources/new`;
  const query = new URLSearchParams();
  if (versionId) query.set("version", versionId);
  if (sectionId) query.set("section", sectionId);
  return query.size ? `${path}?${query}` : path;
}

export function restoreResource(payload: ModResourceAutoDraft, published: ResourceFields) {
  const small = payload.iconSmallFilePublicId || "",
    large = payload.iconFilePublicId || "";
  const incomplete =
    Boolean(small) !== Boolean(large) && (published.iconPair.small !== small || published.iconPair.large !== large);
  const base = payload.baseline ?? published;
  const fields: ResourceFields = {
    iconPair: incomplete ? published.iconPair : { small, large },
    kindCode: payload.kindCode,
    canonicalId: payload.canonicalId,
    defaultLocale: payload.defaultLocale,
    localizations: payload.localizations.map((item) =>
      item.fields.summary === undefined
        ? {
            ...item,
            fields: {
              ...item.fields,
              summary: base.localizations.find((v) => v.locale === item.locale)?.fields.summary,
            },
          }
        : item,
    ),
    definition: mergeDefinitions(base.definition, payload.definition),
    entryTypeCode: payload.entryTypeCode,
    selectedSectionId: payload.selectedSectionId,
    renderFilePublicId: payload.renderFilePublicId,
  };
  return { incomplete, fields };
}
export function resourceConflict(payload: ModResourceAutoDraft, revision?: string, generation?: string) {
  return (
    !payload.baseline ||
    (payload.publishedRevisionId || "") !== (revision || "") ||
    (payload.importGeneration || "") !== (generation || "")
  );
}
export function matchesResourceDraft(
  stored: string,
  payload: ModResourceAutoDraft,
  mode: EditorMode,
  site: string,
  version: string,
  resource: string,
  sections: ModContentSection[],
) {
  if (payload.activeVersionId !== version) return false;
  if (mode === "edit") {
    const key = "mod-resource:" + site + ":edit:" + resource;
    return stored === key || stored === key + ":" + version;
  }
  const prefix = "mod-resource:" + site + ":create:" + version + ":";
  return sections.some((section) => section.versionPublicId === version && prefix + section.publicId === stored);
}
