export const reviewPreviewTypes = ["mod", "modpack", "plugin", "map", "resource_pack", "shader_pack", "datapack", "addon", "project_changelog"] as const;
export type ReviewPreviewType = typeof reviewPreviewTypes[number];
export type RevisionPreview = { id: string; entityType: ReviewPreviewType; projectId: string; status: "pending"; snapshot: Record<string, unknown> };

type Check = (value: unknown) => boolean;
type Shape = Record<string, Check>;
const text: Check = (value) => typeof value === "string";
const boolean: Check = (value) => typeof value === "boolean";
const number: Check = (value) => typeof value === "number" && Number.isFinite(value);
const optional = (check: Check): Check => (value) => value === undefined || value === null || check(value);
// Go nil slices encode as null; this is a valid empty collection in this contract.
const list = (check: Check): Check => (value) => value === null || (Array.isArray(value) && value.length <= 10_000 && value.every(check));
const texts = list(text);
function shape(fields: Shape): Check {
  return (value) => isObject(value) && Object.keys(value).every((key) => Object.hasOwn(fields, key)) && Object.entries(fields).every(([key, check]) => check(value[key]));
}
function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
const optionalText = optional(text);
const member = shape({ creatorId: text, kind: text, name: text, avatarUrl: text, roleId: optionalText, role: text, title: optionalText });
const author = shape({ creatorId: optionalText, kind: optionalText, name: optionalText, avatarUrl: optionalText, roleId: optionalText, role: optionalText, members: optional(list(member)) });
const link = shape({ type: text, url: text, note: text });
const gallery = shape({ publicId: optionalText, fileId: text, name: optionalText, contentType: optionalText, sizeBytes: optional(number), url: optionalText });
const compatibility = shape({ loader: text, versions: texts });
const modLocalization = shape({ locale: text, name: text, summary: text, contentMarkdown: text, provenance: optionalText, sourceLocale: optionalText, editable: optional(boolean), reviewStatus: optionalText });
const common: Shape = { siteId: text, defaultLocale: text, abbreviation: text, officialStatus: text, sourceStatus: text, license: text, curseforgeProjectId: text, modrinthProjectId: text, iconUrl: text, searchKeywords: texts, submissionMethod: text, authors: list(author), links: list(link), galleryImages: list(gallery) };
const catalog: Shape = { ...common, primaryName: text, secondaryName: text, summary: text, environment: text, primaryCategory: text, compatibilities: list(compatibility), tags: texts, bodyMarkdown: text };
const relationship = shape({ type: text, relatedModId: optionalText, relatedModSiteId: optionalText, relatedModName: text, relatedModIdentifier: optionalText });
const mod = shape({ ...catalog, githubProjectPath: text, localizations: list(modLocalization), modIds: list(shape({ identifier: text, primary: boolean, minecraftVersionMin: optionalText, minecraftVersionMax: optionalText, minecraftVersions: texts })), relationshipGroups: list(shape({ label: text, loader: text, minecraftVersions: texts, modVersion: text, direction: optionalText, relationships: list(relationship) })) });
const packMod = shape({ modPublicId: optionalText, modSiteId: optionalText, modName: text, iconUrl: optionalText, provider: text, providerProjectId: optionalText, providerVersionId: optionalText, identifier: optionalText, fileName: optionalText, clientRequired: boolean, serverRequired: boolean, resolved: boolean });
const modpack = shape({ ...catalog, packType: text, packagingMethod: text, mods: list(packMod), importSelection: optional(shape({ provider: text, projectId: text, versionId: text, versionName: text, fileId: text, fileName: text, releaseType: text, publishedAt: text })) });
const simple = shape({ ...common, projectType: text, localizations: list(shape({ locale: text, name: text, summary: text, bodyMarkdown: text })), minecraftVersions: texts, loaders: texts, categories: texts, features: texts, resolution: text, performance: text, mapSize: text, parentProjects: list(shape({ publicId: optionalText, type: text, identifier: optionalText, name: optionalText, siteId: optionalText, iconUrl: optionalText, unresolved: optional(boolean) })) });
const changelog = shape({ baseRevisionId: (value) => value === undefined || (typeof value === "string" && /^[a-z0-9]{9}$/.test(value)), eventAt: (value) => typeof value === "string" && Number.isFinite(Date.parse(value)), minecraftVersions: texts, projectVersion: text, defaultLocale: text, categoryId: optionalText, newCategory: optional(shape({ defaultLocale: text, localizations: list(shape({ locale: text, name: text })) })), localizations: list(shape({ locale: text, bodyMarkdown: text })), reason: optionalText });

// This validates the server's typed allowlist before displaying anything. It
// deliberately renders text only; URLs, Markdown and HTML remain inert strings.
export function parseRevisionPreview(value: unknown, revisionId: string): RevisionPreview {
  const invalid = () => { throw new Error("Invalid review preview response"); };
  if (!isObject(value) || Object.keys(value).some((key) => !["id", "entityType", "projectId", "status", "snapshot"].includes(key))) return invalid();
  if (value.id !== revisionId || !/^[a-z0-9]{9}$/.test(revisionId) || typeof value.projectId !== "string" || !/^[a-z0-9]{9}$/.test(value.projectId) || value.status !== "pending") return invalid();
  if (typeof value.entityType !== "string" || !reviewPreviewTypes.some((type) => type === value.entityType) || !isObject(value.snapshot)) return invalid();
  const entityType = value.entityType as ReviewPreviewType;
  const check = entityType === "mod" ? mod : entityType === "modpack" ? modpack : entityType === "project_changelog" ? changelog : simple;
  if (!check(value.snapshot) || (check === simple && value.snapshot.projectType !== entityType)) return invalid();
  return { id: revisionId, entityType, projectId: value.projectId, status: "pending", snapshot: value.snapshot };
}

type ReviewTarget = { id: string; source: string; modSiteId: string; title: string; creatorKind?: string };
const routes = new Map(Object.entries({
  blueprint: "blueprints", skin: "skins", tutorial: "tutorials", issue: "issues", news: "news", discussion: "discussions",
  revision: "mods", mod_content: "mods", entry: "mods", mod: "mods", modpack: "modpacks", plugin: "plugins",
  map: "maps", resource_pack: "resource-packs", shader_pack: "shaders", datapack: "datapacks", addon: "addons",
}));

export function contentReviewHistoryHref(item: ReviewTarget) {
  const { source, modSiteId } = item;
  if (!modSiteId) return "";
  if (source === "changelog") return /^\/(?!\/)[\w/-]+$/.test(modSiteId) ? modSiteId + "?tab=changelog" : "";
  if (modSiteId === "." || modSiteId === "..") return "";
  const id = encodeURIComponent(modSiteId);
  if (source === "creator") {
    // The queue currently projects kind as the fixed SQL title prefix.
    const kind = item.creatorKind ?? (/^Team: /.test(item.title) ? "team" : /^Author: /.test(item.title) ? "author" : "");
    return kind === "team" ? "/teams/" + id : kind === "author" ? "/authors/" + id : "";
  }
  if (source === "export") return "/mods/" + id + "/history?importRevisionId=" + encodeURIComponent(item.id);
  const route = routes.get(source);
  if (!route) return "";
  const detail = ["blueprint", "skin", "tutorial", "issue", "news", "discussion"].includes(source);
  return "/" + route + "/" + id + (detail ? "" : "/history");
}

export type ReviewChange = { field: string; path: string; before?: unknown; after?: unknown };

export function reviewChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes: ReviewChange[] = [];
  function compare(field: string, path: string, left: unknown, right: unknown) {
    if (Object.is(left, right)) return;
    if (Array.isArray(left) || Array.isArray(right)) {
      const a = Array.isArray(left) ? left : [];
      const b = Array.isArray(right) ? right : [];
      const localized = field === "localizations" && [...a, ...b].every(value => isObject(value) && typeof value.locale === "string");
      if (localized && new Set(a.map(value => value.locale)).size === a.length && new Set(b.map(value => value.locale)).size === b.length) {
        const byLanguage = (rows: Record<string, unknown>[]) => Object.fromEntries(rows.map(row => [String(row.locale), row]));
        compare(field, path, byLanguage(a), byLanguage(b));
      } else {
        for (let i = 0; i < Math.max(a.length, b.length); i++) compare(field, path + "[" + (i + 1) + "]", a[i], b[i]);
      }
    } else if (isObject(left) || isObject(right)) {
      const a = isObject(left) ? left : {};
      const b = isObject(right) ? right : {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        compare(field, path + " · " + key, a[key], b[key]);
      }
    } else if (!((left == null || left === "") && (right == null || right === ""))) {
      changes.push({ field, path, before: left, after: right });
    }
  }
  for (const field of new Set([...Object.keys(after), ...Object.keys(before)])) {
    if (field !== "baseRevisionId") compare(field, "", before[field], after[field]);
  }
  return changes;
}

const catalogFields = new Set(["operation", "reason", "kind", "publicId", "parentPublicId", "ownerModId", "defaultLocale", "localizations", "resource", "tag", "recipeType", "template", "recipe"]);
const localizationFields = new Set(["subjectPublicId", "subjectType", "locale", "name", "summary", "contentMarkdown", "provenance", "sourceLocale", "sourceRevisionNo", "editable", "reviewStatus", "aiTaskId"]);

export function parseCatalogPreview(value: unknown, id: string, aggregate: string) {
  const invalid = () => { throw new Error("Invalid catalog proposal"); };
  if (!isObject(value) || value.id !== id || !/^[a-z0-9]{9}$/.test(id) || value.aggregateType !== aggregate ||
      value.status !== "pending" || typeof value.targetId !== "string" || !/^[a-z0-9]{9}$/.test(value.targetId)) return invalid();
  const target = value.targetId;
  function snapshot(row: unknown) {
    if (!isObject(row)) return invalid();
    if (aggregate === "catalog_localization") {
      if (row.subjectPublicId !== target || typeof row.subjectType !== "string" || typeof row.locale !== "string" ||
          !text(row.name) || !text(row.contentMarkdown) || Object.keys(row).some(k => !localizationFields.has(k))) return invalid();
    } else {
      const kind = String(row.kind);
      if (!["resource", "tag", "recipe_type", "recipe_template", "recipe"].includes(kind) || aggregate !== "catalog_editor_" + kind ||
          row.publicId !== target || Object.keys(row).some(k => !catalogFields.has(k))) return invalid();
      const field = kind === "recipe_type" ? "recipeType" : kind === "recipe_template" ? "template" : kind;
      if (row.operation !== "delete" && !isObject(row[field])) return invalid();
    }
    return row;
  }
  const before = value.before === null ? null : snapshot(value.before);
  const after = snapshot(value.after);
  if (before && (before.locale !== after.locale || before.subjectType !== after.subjectType)) return invalid();
  return { target, before, after };
}
