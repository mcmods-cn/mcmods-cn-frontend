import { apiRequest, API_BASE_URL } from "./api";
import { loadResourceVersions } from "./global-catalog-api";
import type { CatalogResourceVersion } from "./editor-types";
import { parseModContentCapabilities, type ModContentCapabilities } from "./mod-content-capabilities.mts";

export type ModContentLocalization = { locale: string; name: string; summary: string; contentMarkdown: string };
type ModContentLocalizedNames = Record<string, string>;
export type ModContentEntryFieldType = "number" | "range" | "text" | "boolean" | "list" | "reference" | "reference-list" | "json";
export type ModContentEntryFieldFormat = "integer" | "float" | "health" | "armor" | "range" | "text" | "boolean" | "text-list" | "resource" | "entity" | "tag" | "enchantment" | "item" | "json";
export type ModContentEntryField = {
  code: string;
  type: ModContentEntryFieldType;
  format?: ModContentEntryFieldFormat;
  names: ModContentLocalizedNames;
  paths: string[][];
  referenceKind?: string;
  referenceRegistry?: string;
  enabled?: boolean;
  editable?: boolean;
};
type ModContentEntryGroup = {
  code: string;
  names: ModContentLocalizedNames;
  descriptions?: ModContentLocalizedNames;
  fields: ModContentEntryField[];
};
export type ModContentEntryType = {
  code: string;
  kindCodes?: string[];
  names: ModContentLocalizedNames;
  groups: ModContentEntryGroup[];
  enabled?: boolean;
};
export type ModContentTemplateDefinition = Record<string, unknown> & {
  resourceKinds?: string[];
  entryTypes?: ModContentEntryType[];
};

export type ModContentVersion = {
  publicId: string;
  label: string;
  minecraftVersions: string[];
  loaders: string[];
  modVersion: string;
  status: "active" | "pending" | "superseded" | "archived";
  publishedRevisionId?: string;
  createdAt: string;
  updatedAt: string;
};

export type ModContentTemplate = {
  publicId: string;
  code: string;
  builtin: boolean;
  i18nKey: string;
  defaultLocale: string;
  defaultDisplayMode: "compact" | "large";
  definition: ModContentTemplateDefinition;
  status: string;
  publishedRevisionId?: string;
  localizations: ModContentLocalization[];
};

export type ModContentSectionResource = {
  versionPublicId: string;
  resourcePublicId: string;
  sectionPublicId: string;
  kindCode: string;
  canonicalId?: string;
  ordinal: number;
  similarGroupId?: string;
  revisionId?: string;
  iconPath?: string;
  iconUrl?: string;
  iconFileId?: string;
  names?: Record<string, string>;
  hasDetailDescription: boolean;
  definition: Record<string, unknown>;
};

export type ModContentLayoutSummary = {
  versionPublicId: string;
  resourcePublicId: string;
  sectionPublicId: string;
  label: string;
  ordinal: number;
  similarGroupId?: string;
  advancement?: {
    parentResourcePublicId: string;
    groupId: string;
    x: number;
    y: number;
    frame?: string;
  };
};

export type ModContentSection = {
  parentId?: string;
  depth?: number;
  directCount?:number;
  subtreeCount?:number;
  translationsComplete?:boolean;
  layoutGeneration?:number;
  publicId: string;
  versionPublicId: string;
  templatePublicId: string;
  code?: string;
  displayName?: string;
  templateCode: string;
  templateBuiltin: boolean;
  templateI18nKey: string;
  parentPublicId: string;
  systemKey?: string;
  defaultLocale: string;
  displayMode: "compact" | "large";
  ordinal: number;
  status: string;
  publishedRevisionId?: string;
  localizations: ModContentLocalization[];
  resourceCount: number;
  definition?: ModContentTemplateDefinition;
};

export type ModContentMutationResult = { publicId: string; revisionId: string; changeRequestId: string; reviewStatus: "pending" | "approved"; activityEventId: string };
type ModContentResourceVersionDetail = {
  importGeneration?: string;
  versionPublicId: string;
  sectionPublicId?: string;
  entryTypeCode: string;
  definitionSchemaVersion: number;
  defaultLocale: string;
  definition: Record<string, unknown>;
  schemaDefinition?: ModContentTemplateDefinition;
  iconSmallFilePublicId?: string;
  iconFilePublicId?: string;
  renderFilePublicId?: string;
  status: string;
  publishedRevisionId?: string;
  localizations: Array<ModContentLocalization & { provenance?: string }>;
};
export type ModContentResource = { entityId: string; publicId: string; kindCode: string; canonicalId: string; details: ModContentResourceVersionDetail[]; versions: CatalogResourceVersion[]; capabilities: ModContentCapabilities };
export type ModContentSimilarResource = Pick<ModContentSectionResource,
  "versionPublicId" | "resourcePublicId" | "kindCode" | "canonicalId" | "revisionId" | "iconPath" | "iconFileId" | "names"
>;
type SectionReadOptions = {locale?:string; query?:string; limit?:number; cursor?:string; categoryLimit?:number; categoryCursor?:string; categoryId?:string};
export type ModContentSectionResourcePage = {
  categoryHasMore?:boolean;
  nextCategoryCursor?:string;
  section: ModContentSection;
  versionLabel: string;
  categories: ModContentSection[];
  items: ModContentSectionResource[];
  total: number;
  limit: number;
  hasMore: boolean;
  nextCursor?: string;
  capabilities: ModContentCapabilities;
};
export type ModContentLayoutSummaryPage = Omit<ModContentSectionResourcePage, "items"> & {
  items: ModContentLayoutSummary[];
};
export type ModContentLayoutPatchPayload = {
  versionPublicId: string;
  rootSectionPublicId: string;
  displayMode: "compact" | "large";
  baseLayoutGeneration?:number;
  removedCategories?:string[];
  categoryChanges?: Array<Pick<ModContentSection, "publicId" | "parentPublicId" | "defaultLocale" | "ordinal" | "localizations">>;
  resources?: Array<Pick<ModContentLayoutSummary, "resourcePublicId" | "sectionPublicId" | "ordinal"> & {
    similarGroupId?: string;
    advancement?: ModContentLayoutSummary["advancement"];
  }>;
  reason: string;
  baseRevisionId?: string | null;
};

const modPath = (siteId: string) => `/api/v1/mods/${encodeURIComponent(siteId)}`;

export function loadModContentVersions(siteId: string, token = "", signal?: AbortSignal) { return apiRequest<{ items: ModContentVersion[] }>(`${modPath(siteId)}/content-versions`, { signal }, token).then((value) => value.items); }
export function createModContentVersion(siteId: string, payload: Omit<ModContentVersion, "publicId" | "status" | "publishedRevisionId" | "createdAt" | "updatedAt"> & { reason: string }, token: string) { return apiRequest<ModContentMutationResult>(`${modPath(siteId)}/content-versions`, { method: "POST", body: JSON.stringify(payload) }, token); }
export function updateModContentVersion(siteId: string, versionId: string, payload: { label: string; minecraftVersions: string[]; loaders: string[]; modVersion: string; reason: string; baseRevisionId?: string }, token: string) { return apiRequest<ModContentMutationResult>(`${modPath(siteId)}/content-versions/${encodeURIComponent(versionId)}`, { method: "PUT", body: JSON.stringify(payload) }, token); }

export function loadModContentTemplates(siteId: string, token = "", signal?: AbortSignal) { return apiRequest<{ items: ModContentTemplate[] }>(`${modPath(siteId)}/content-templates`, { signal }, token).then((value) => value.items); }
function writeContent(path: string, method: "POST" | "PUT", payload: TemplatePayload | ResourcePayload, token: string, signal?: AbortSignal) {
  return apiRequest<ModContentMutationResult>(path, { method, body: JSON.stringify(payload), signal }, token);
}

type TemplatePayload = {
  code: string;
  defaultLocale: string;
  defaultDisplayMode: "compact" | "large";
  definition: Record<string, unknown>;
  localizations: ModContentLocalization[];
  reason: string;
};

export function createModContentTemplate(
  siteId: string, payload: TemplatePayload, token: string, signal?: AbortSignal,
) {
  return writeContent(`${modPath(siteId)}/content-templates`, "POST", payload, token, signal);
}

export function updateModContentTemplate(
  siteId: string, templateId: string,
  payload: TemplatePayload & { baseRevisionId?: string },
  token: string, signal?: AbortSignal,
) {
  return writeContent(`${modPath(siteId)}/content-templates/${encodeURIComponent(templateId)}`, "PUT", payload, token, signal);
}

export function loadModContentSections(siteId: string, token = "", signal?: AbortSignal, locale?: string) {
  const query = locale ? "?locale=" + encodeURIComponent(locale) : "";
  return apiRequest<{ items: ModContentSection[] }>(`${modPath(siteId)}/content-sections${query}`, { signal }, token)
    .then(value => value.items);
}
export function loadModContentSectionResources(siteId: string, sectionId: string, options: SectionReadOptions = {}, token = "", signal?:AbortSignal) {
  const parameters = new URLSearchParams();
  if (options.locale) parameters.set("locale", options.locale);
  if (options.query?.trim()) parameters.set("q", options.query.trim());
  if (options.cursor) parameters.set("cursor", options.cursor);
  if (options.categoryLimit) parameters.set("categoryLimit",String(options.categoryLimit));
  if (options.categoryCursor) parameters.set("categoryCursor",options.categoryCursor);
  if (options.categoryId) parameters.set("categoryId",options.categoryId);
  parameters.set("limit", String(options.limit ?? 120));
  return apiRequest<ModContentSectionResourcePage>(`${modPath(siteId)}/content-sections/${encodeURIComponent(sectionId)}/resources?${parameters}`, {signal}, token)
    .then((value) => ({ ...value, capabilities: parseModContentCapabilities(value.capabilities) }));
}

export function loadModContentAdvancementGraph(siteId: string, sectionId: string, options: SectionReadOptions = {}, token = "", signal?:AbortSignal) {
  return loadModContentResourceStreamPage(siteId, sectionId, "resource-graph", options, token, signal);
}

export function loadModContentLayoutSnapshot(siteId: string, sectionId: string, options: SectionReadOptions = {}, token: string, signal?: AbortSignal) {
  return loadModContentResourceStreamPage(siteId, sectionId, "layout", options, token, signal);
}

function loadModContentResourceStreamPage(siteId: string, sectionId: string, endpoint: "resource-graph" | "layout", options: SectionReadOptions, token: string, signal?: AbortSignal) {
  const parameters = new URLSearchParams();
  if (options.locale) parameters.set("locale", options.locale);
  if (options.query?.trim()) parameters.set("q", options.query.trim());
  if (options.cursor) parameters.set("cursor", options.cursor);
  if (options.categoryLimit) parameters.set("categoryLimit",String(options.categoryLimit));
  if (options.categoryCursor) parameters.set("categoryCursor",options.categoryCursor);
  if (options.categoryId) parameters.set("categoryId",options.categoryId);
  parameters.set("limit", String(options.limit ?? 500));
  return apiRequest<ModContentLayoutSummaryPage>(`${modPath(siteId)}/content-sections/${encodeURIComponent(sectionId)}/${endpoint}?${parameters}`, { signal }, token)
    .then((value) => ({ ...value, capabilities: parseModContentCapabilities(value.capabilities) }));
}
type ModContentSectionPayload = Omit<ModContentSection, "publicId" | "templateCode" | "templateBuiltin" | "templateI18nKey" | "status" | "publishedRevisionId" | "resourceCount"> & {
  resources: Array<Pick<ModContentSectionResource, "versionPublicId" | "resourcePublicId" | "ordinal">>;
};
export function createModContentSection(siteId: string, payload: ModContentSectionPayload & { reason: string }, token: string, signal?: AbortSignal) { return apiRequest<ModContentMutationResult>(`${modPath(siteId)}/content-sections`, { method: "POST", body: JSON.stringify(payload), signal }, token); }
export function archiveModContentSection(siteId: string, sectionId: string, token: string) { return apiRequest<ModContentMutationResult>(`${modPath(siteId)}/content-sections/${encodeURIComponent(sectionId)}`, { method: "DELETE" }, token); }
export function patchModContentLayout(siteId: string, sectionId: string, payload: ModContentLayoutPatchPayload, token: string, signal?: AbortSignal) { return apiRequest<ModContentMutationResult>(`${modPath(siteId)}/content-sections/${encodeURIComponent(sectionId)}/layout`, { method: "PATCH", body: JSON.stringify(payload), signal }, token); }
export async function loadModContentResource(siteId: string, resourceId: string, token = "", signal?: AbortSignal, version = "") {
  const path = modPath(siteId) + "/content-resources/" + encodeURIComponent(resourceId);
  const query = new URLSearchParams(version ? { version } : {});
  type Page = ModContentResource & { nextCursor?: string; hasMore?: boolean; limit?: number };
  const read = () => apiRequest<Page>(path + (query.size ? "?" + query : ""), { signal }, token);
  const first = await read();
  const versions = [...first.versions];
  const seen = new Set<string>();
  let page = first;
  while (page.hasMore) {
    signal?.throwIfAborted();
    if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error("Invalid resource continuation");
    seen.add(page.nextCursor);
    query.set("cursor", page.nextCursor);
    if (page.limit) query.set("limit", String(page.limit));
    page = await read();
    versions.push(...page.versions);
  }
  // Pre-index servers put manual media IDs on the selected detail only.
  for (const detail of first.details) {
    const row = versions.find(item => item.publicId === detail.versionPublicId);
    if (!row) continue;
    row.iconFileId ||= detail.iconFilePublicId;
    row.iconSmallFileId ||= detail.iconSmallFilePublicId;
    row.renderFileId ||= detail.renderFilePublicId;
  }
  return { ...first, versions, capabilities: parseModContentCapabilities(first.capabilities) };
}
// Older mod responses only include the version index. Keep the selected
// version's permissions and manual files separate from the import snapshot.
export async function resolveResourceImport(
  current: CatalogResourceVersion, siteId: string, resourceId: string, locale: string, token: string, signal: AbortSignal,
): Promise<CatalogResourceVersion> {
  if (current.sourceRevisionId) return { ...current, revisionId: current.sourceRevisionId };
  if (current.revisionId || current.sourceKind === "manual") return current;
  const versions = await loadResourceVersions(resourceId, locale, token, signal);
  const match = versions.find(row => row.publicId === current.publicId && row.hasDetail && (row.sourceRevisionId || row.revisionId) &&
    (!row.modSiteId || row.modSiteId === (current.modSiteId || siteId)));
  if (!match) return current;
  return {
    ...current, revisionId: match.sourceRevisionId || match.revisionId, registry: match.registry || current.registry,
    objectId: match.objectId || current.objectId, previewPath: match.previewPath, iconPath: match.iconPath,
    iconFileId: current.iconFileId || match.iconFileId, iconSmallFileId: current.iconSmallFileId || match.iconSmallFileId,
    renderFileId: current.renderFileId || match.renderFileId,
  };
}

export function loadModContentSimilarResources(siteId: string, resourceId: string, versionId: string, locale: string, token = "", signal?: AbortSignal) {
  const parameters = new URLSearchParams({ version: versionId, locale });
  return apiRequest<{ groupId: string; items: ModContentSimilarResource[] }>(`${modPath(siteId)}/content-resources/${encodeURIComponent(resourceId)}/similar?${parameters}`, { signal }, token);
}
type ResourcePayload = {
  resourcePublicId?: string;
  kindCode: string;
  canonicalId: string;
  versionPublicId: string;
  sectionPublicId?: string;
  entryTypeCode: string;
  defaultLocale: string;
  definition: Record<string, unknown>;
  iconSmallFilePublicId?: string;
  iconFilePublicId?: string;
  renderFilePublicId?: string;
  localizations: ModContentLocalization[];
  reason: string;
};

export function createModContentResource(
  siteId: string, payload: ResourcePayload, token: string, signal?: AbortSignal,
) {
  return writeContent(`${modPath(siteId)}/content-resources`, "POST", payload, token, signal);
}

export function updateModContentResource(
  siteId: string, resourceId: string,
  payload: ResourcePayload & { baseRevisionId?: string } & { resourcePublicId: string; baseImportGeneration?: string },
  token: string, signal?: AbortSignal,
) {
  return writeContent(`${modPath(siteId)}/content-resources/${encodeURIComponent(resourceId)}`, "PUT", payload, token, signal);
}
export function archiveModContentResource(siteId: string, resourceId: string, versionId: string, token: string, signal?: AbortSignal) {
  const parameters = new URLSearchParams({ version: versionId });
  return apiRequest<ModContentMutationResult>(`${modPath(siteId)}/content-resources/${encodeURIComponent(resourceId)}?${parameters}`, { method: "DELETE", signal }, token);
}

export function modContentResourceAssetURL(resourceId: string, versionId: string, kind: "icon" | "icon-small" | "render") {
  const parameters = new URLSearchParams();
  if (versionId) parameters.set("version", versionId);
  const query = parameters.size ? `?${parameters}` : "";
  return `${API_BASE_URL}/api/v1/catalog/resources/${encodeURIComponent(resourceId)}/${kind}${query}`;
}
