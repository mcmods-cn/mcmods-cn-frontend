import { localizedCatalogResourceName } from "./content-language";
import { catalogQueryLocales } from "./global-catalog-api";
import { apiRecord as objectValue, apiText as stringValue, apiStringRecord } from "./api-normalizers.ts";
import { apiRequest } from "./api";
import { unresolvedPublicID } from "./resource-selection.mts";
import { catalogRegistryForKind } from "./catalog-resource-identifiers";
import { parseLocalizedContentVersions, parseOptionalPublishedReviewStatus, parsePublishedReviewStatus } from "./localization-boundary.mts";
import type {
  CatalogEditResult,
  RecipeMutation,
  RecipeRecord,
  RecipeSourceVersionOption,
  RecipeTemplateMutation,
  RecipeTemplateRecord,
  RecipeTypeOption,
} from "./recipe-editor-types";

type RawMutationResult = Partial<CatalogEditResult> & {
  publicId?: string;
};

async function recipeOptions(locale: string, params: Record<string, string>, token: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ ...catalogQueryLocales(locale), view: "options", ...params });
  const result = await apiRequest<{ items: unknown[]; nextCursor?: string }>(
    `/api/v1/recipe-types?${query}`, { signal }, token || undefined,
  );
  const items = result.items.map(row => normalizeRecipeTypeOption(row, locale)).filter((item): item is RecipeTypeOption => !!item);
  return { items, next: result.nextCursor ?? "" };
}

export function loadRecipeTypeOptions(locale: string, search: string, cursor: string, token = "", signal?: AbortSignal) {
  return recipeOptions(locale, { limit: "24", q: search.trim(), cursor }, token, signal);
}

export async function loadSelectedRecipeType(id: string, locale: string, token: string, signal: AbortSignal) {
  const result = await recipeOptions(locale, { limit: "1", publicId: id }, token, signal);
  return result.items.find(item => item.publicId === id);
}

export async function loadRecipeSourceVersions(token = "", signal?: AbortSignal, query = "", cursor = "") {
  const value = await apiRequest<unknown>(
    `/api/v1/catalog/recipe-source-versions?${new URLSearchParams({ q: query.trim(), limit: "50", ...(cursor ? {cursor} : {}) })}`,
    { signal },
    token || undefined,
  );
  const items = arrayFromEnvelope(value, "items").map(normalizeRecipeSourceVersion).filter((item): item is RecipeSourceVersionOption => Boolean(item));
  const page = value as {hasMore?:boolean;nextCursor?:string};
  return {items, next: page.hasMore && page.nextCursor ? page.nextCursor : ""};
}

export async function loadRecipeTemplates(recipeTypePublicId: string, token = "", signal?: AbortSignal) {
  const items: RecipeTemplateRecord[] = [];
  const seen = new Set<string>();
  let cursor = "";
  do {
    signal?.throwIfAborted();
    const query = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
    const value = await apiRequest<unknown>("/api/v1/recipe-types/" + encodeURIComponent(recipeTypePublicId) + "/templates?" + query, { signal }, token || undefined);
    const rows = arrayFromEnvelope(value, "items", "templates");
    items.push(...rows.map(row => normalizeRecipeTemplate(row, recipeTypePublicId, false)).filter((item): item is RecipeTemplateRecord => Boolean(item)));
    const page = objectValue(value);
    if (!page.hasMore) break;
    cursor = stringValue(page.nextCursor);
    if (!cursor || seen.has(cursor) || !rows.length) throw new Error("Invalid template continuation");
    seen.add(cursor);
  } while (cursor);
  return items;
}

export async function loadRecipeTemplate(publicId: string, token = "", signal?: AbortSignal) {
  const value = await apiRequest<unknown>(
    `/api/v1/recipe-templates/${encodeURIComponent(publicId)}`,
    { signal },
    token || undefined,
  );
  const row = objectValue(value);
  const recipeTypePublicId = stringValue(row.recipeTypePublicId);
  const template = normalizeRecipeTemplate(value, recipeTypePublicId, true);
  return template;
}

export async function loadRecipe(publicId: string, token = "", signal?: AbortSignal): Promise<RecipeRecord | undefined> {
  const value = await apiRequest<unknown>(
    `/api/v1/catalog/recipes/${encodeURIComponent(publicId)}`,
    { signal },
    token || undefined,
  );
  const row = objectValue(value);
  const recipeTypePublicId = stringValue(row.recipeTypePublicId);
  const templatePublicId = stringValue(row.templatePublicId);
  if (!recipeTypePublicId) return undefined;
  const bindingRows = objectValue(row.bindings);
  return {
    publicId: stringValue(row.publicId) || publicId,
    recipeTypePublicId,
    templatePublicId,
    sourceVersionPublicId: stringValue(row.sourceVersionPublicId) || undefined,
    sourceVersion: normalizeRecipeSourceVersion(row.sourceVersion),
    applicableVersionIds: arrayValue(row.applicableVersions).map((value) => stringValue(objectValue(value).id) || stringValue(value)).filter(Boolean),
    canonicalSourceId: stringValue(row.canonicalSourceId),
    definition: objectValue(row.definition),
    bindings: Object.fromEntries(Object.entries(bindingRows).map(([slotKey, value]) => {
      const binding = objectValue(value);
      return [slotKey, {
        definition: objectValue(binding.definition),
        candidates: arrayValue(binding.candidates).map((candidate) => {
          const item = objectValue(candidate);
          const canonicalId = stringValue(item.canonicalId) || stringValue(item.id) || stringValue(item.rawResourceId) || stringValue(item.resourcePublicId);
          const rawIdentifier = stringValue(item.rawResourceId);
          const publicId = stringValue(item.resourcePublicId) || stringValue(item.publicId);
          const unresolved = item.unresolved === true || (!publicId && Boolean(rawIdentifier));
          const probability = optionalNumber(item.probability);
          const kind = stringValue(item.kindCode) || stringValue(item.kind);
          const registry = stringValue(item.registry) || catalogRegistryForKind(kind) || "";
          const names = apiStringRecord(item.names);
          const displayName = stringValue(item.displayName) || stringValue(item.name);
          const site = stringValue(item.modSiteId) || stringValue(item.sourceModSiteId);
          const version = stringValue(item.versionPublicId) || stringValue(item.sourceVersionPublicId);
          return {
            resource: {
              publicId: publicId || (unresolved && kind && rawIdentifier ? unresolvedPublicID(kind, rawIdentifier, registry) : ""),
              id: canonicalId,
              registry,
              kind,
              names: Object.keys(names).length || !displayName ? names : { [stringValue(row.defaultLocale) || "en-US"]: displayName },
              resolvedName: displayName || undefined,
              detailUrl: stringValue(item.detailUrl) || (site && version && publicId
                ? `/mods/${encodeURIComponent(site)}/resources/${encodeURIComponent(publicId)}?version=${encodeURIComponent(version)}`
                : undefined),
              iconUrl: stringValue(item.iconUrl) || undefined,
              unresolved,
              rawIdentifier: unresolved ? rawIdentifier || canonicalId : undefined,
            },
            amount: optionalNumber(item.amount),
            probability,
            byproduct: item.byproduct === true,
            definition: objectValue(item.definition),
          };
        }),
      }];
    })),
    defaultLocale: stringValue(row.defaultLocale) || undefined,
    localizations: parseLocalizedContentVersions(row.localizations),
    publishedRevisionId: stringValue(row.publishedRevisionId) || undefined,
    reviewStatus: parseOptionalPublishedReviewStatus(row.reviewStatus),
  };
}

function normalizeRecipeSourceVersion(value: unknown): RecipeSourceVersionOption | undefined {
  const row = objectValue(value);
  const publicId = stringValue(row.publicId);
  if (!publicId) return undefined;
  return {
    publicId,
    modPublicId: stringValue(row.modPublicId),
    modSiteId: stringValue(row.modSiteId),
    modName: stringValue(row.modName),
    label: stringValue(row.label),
    minecraftVersions: arrayValue(row.minecraftVersions).map(stringValue).filter(Boolean),
    loaders: arrayValue(row.loaders).map(stringValue).filter(Boolean),
    modVersion: stringValue(row.modVersion),
  };
}

export async function saveRecipeTemplate(
  recipeTypePublicId: string,
  publicId: string | undefined,
  payload: RecipeTemplateMutation,
  token: string,
  signal?: AbortSignal,
) {
  const path = publicId
    ? `/api/v1/recipe-templates/${encodeURIComponent(publicId)}`
    : `/api/v1/recipe-types/${encodeURIComponent(recipeTypePublicId)}/templates`;
  const result = await apiRequest<RawMutationResult>(path, {
    method: publicId ? "PUT" : "POST",
    signal,
    body: JSON.stringify(payload),
  }, token);
  return normalizeMutationResult(result, publicId);
}

export async function deleteRecipeTemplate(publicId: string, baseRevisionId: string | undefined, reason: string, token: string, signal?: AbortSignal) {
  const result = await apiRequest<RawMutationResult>(
    `/api/v1/recipe-templates/${encodeURIComponent(publicId)}`,
    { method: "DELETE", signal, body: JSON.stringify({ baseRevisionId, reason }) },
    token,
  );
  return normalizeMutationResult(result, publicId);
}

export async function saveRecipe(
  recipeTypePublicId: string,
  publicId: string | undefined,
  payload: RecipeMutation,
  token: string,
  signal?: AbortSignal,
) {
  const path = publicId
    ? `/api/v1/catalog/recipes/${encodeURIComponent(publicId)}`
    : `/api/v1/recipe-types/${encodeURIComponent(recipeTypePublicId)}/recipes`;
  const result = await apiRequest<RawMutationResult>(path, {
    method: publicId ? "PUT" : "POST",
    signal,
    body: JSON.stringify(payload),
  }, token);
  return normalizeMutationResult(result, publicId);
}

export async function deleteRecipe(publicId: string, baseRevisionId: string | undefined, reason: string, token: string, signal?: AbortSignal) {
  const result = await apiRequest<RawMutationResult>(
    `/api/v1/catalog/recipes/${encodeURIComponent(publicId)}`,
    { method: "DELETE", signal, body: JSON.stringify({ baseRevisionId, reason }) },
    token,
  );
  return normalizeMutationResult(result, publicId);
}

function normalizeMutationResult(value: RawMutationResult, fallbackPublicId = ""): CatalogEditResult {
  return {
    objectPublicId: stringValue(value.objectPublicId) || stringValue(value.publicId) || fallbackPublicId,
    operation: stringValue(value.operation),
    revisionId: stringValue(value.revisionId) || undefined,
    changeRequestId: stringValue(value.changeRequestId),
    reviewStatus: parsePublishedReviewStatus(value.reviewStatus),
    activityEventId: stringValue(value.activityEventId),
  };
}

export function recipeTypeName(item: Pick<RecipeTypeOption, "names" | "name">, locale: string) {
  const languages = catalogQueryLocales(locale);
  return localizedCatalogResourceName({ id: item.name, names: item.names ?? {} }, languages.locale, languages.secondaryLocale) || item.name;
}

function normalizeRecipeTypeOption(value: unknown, locale: string): RecipeTypeOption | undefined {
  const row = objectValue(value);
  const publicId = stringValue(row.publicId) || stringValue(row.entityPublicId);
  const canonicalId = stringValue(row.canonicalId);
  if (!publicId || !canonicalId) return undefined;
  const names = Object.fromEntries(Object.entries(objectValue(row.names))
    .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  return {
    publicId,
    canonicalId,
    names,
    name: recipeTypeName({ names, name: stringValue(row.name) || canonicalId }, locale),
    templateCount: optionalNumber(row.templateCount),
  };
}

function normalizeRecipeTemplate(value: unknown, recipeTypePublicId: string, detailLoaded: boolean): RecipeTemplateRecord | undefined {
  const row = objectValue(value);
  const canvasRow = objectValue(row.canvas);
  const definition = objectValue(row.definition);
  const width = numberValue(canvasRow.width, 176);
  const height = numberValue(canvasRow.height, 86);
  const templateKey = stringValue(row.templateKey) || stringValue(row.key);
  if (!templateKey) return undefined;
  return {
    publicId: stringValue(row.publicId) || undefined,
    detailLoaded,
    recipeTypePublicId: stringValue(row.recipeTypePublicId) || recipeTypePublicId,
    templateKey,
    backgroundFileId: stringValue(row.backgroundFileId) || undefined,
    backgroundUrl: stringValue(row.backgroundUrl) || stringValue(row.backgroundAccessUrl) || stringValue(definition.backgroundUrl) || undefined,
    canvas: {
      width,
      height,
      imageScale: numberValue(canvasRow.imageScale, 1),
      definition: objectValue(canvasRow.definition),
    },
    definition,
    slots: arrayValue(row.slots).map((slot, ordinal) => {
      const item = objectValue(slot);
      const rect = objectValue(item.rect);
      const role = stringValue(item.role);
      return {
        slotKey: stringValue(item.slotKey),
        role: role === "output" || role === "catalyst" ? role : "input",
        outputIndex: optionalNumber(item.outputIndex),
        ordinal: numberValue(item.ordinal, ordinal),
        rect: {
          x: numberValue(rect.x),
          y: numberValue(rect.y),
          width: numberValue(rect.width, 18),
          height: numberValue(rect.height, 18),
        },
        definition: objectValue(item.definition),
      };
    }),
    slotCount: optionalNumber(row.slotCount) ?? arrayValue(row.slots).length,
    defaultLocale: stringValue(row.defaultLocale) || undefined,
    localizations: parseLocalizedContentVersions(row.localizations),
    publishedRevisionId: stringValue(row.publishedRevisionId) || undefined,
    reviewStatus: parseOptionalPublishedReviewStatus(row.reviewStatus),
  };
}

function arrayFromEnvelope(value: unknown, ...keys: string[]) {
  if (Array.isArray(value)) return value;
  const row = objectValue(value);
  for (const key of keys) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  return [];
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numberValue(value: unknown, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function optionalNumber(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return undefined;
  const number = numberValue(value, Number.NaN);
  return Number.isFinite(number) ? number : undefined;
}
