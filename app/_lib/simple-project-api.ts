import { importSourceSpecs } from "./project-import-source.mts";
import type { BackendModAuthor, BackendModGalleryImage, BackendModRecord } from "./mod-api";
import { API_BASE_URL, apiRequest } from "./api";
import {
  normalizeSimpleProjectParentFacetPage,
  simpleProjectParentFacetPagePath,
  type SimpleProjectParentFacetPage,
} from "./simple-project-facets.mts";

export type { SimpleProjectParentFacet, SimpleProjectParentFacetPage } from "./simple-project-facets.mts";

const simpleProjectTypes = ["plugin", "map", "resource_pack", "shader_pack", "datapack", "addon"] as const;
export type SimpleProjectType = (typeof simpleProjectTypes)[number];

export type SimpleProjectLocalization = {
  locale: string;
  name: string;
  summary: string;
  bodyMarkdown: string;
};

export type SimpleProjectCardLocalization = Omit<SimpleProjectLocalization, "bodyMarkdown">;

export type SimpleProjectParent = {
  publicId?: string;
  type: "mod" | "modpack" | SimpleProjectType;
  identifier?: string;
  name?: string;
  siteId?: string;
  iconUrl?: string;
  unresolved?: boolean;
};

export type SimpleProjectRecord = {
  id: string;
  projectType: SimpleProjectType;
  siteId: string;
  defaultLocale: string;
  localizations: SimpleProjectLocalization[];
  abbreviation: string;
  suggestedLoaders?: string[];
  unmappedVersions?: string[];
  loaderEvidence?: "provider" | "suggestion";
  minecraftVersions: string[];
  loaders: string[];
  categories: string[];
  features: string[];
  resolution: string;
  performance: string;
  mapSize: string;
  officialStatus: "active" | "lowFrequency" | "discontinued" | "archived" | "development";
  sourceStatus: "open" | "partial" | "closed" | "unknown";
  license: string;
  curseforgeProjectId: string;
  modrinthProjectId: string;
  iconUrl: string;
  searchKeywords: string[];
  submissionMethod: "manual" | "modrinth" | "curseforge";
  authors: BackendModAuthor[];
  links: BackendModRecord["links"];
  galleryImages: BackendModGalleryImage[];
  parentProjects: SimpleProjectParent[];
  reviewStatus: "pending" | "approved" | "rejected";
  submittedBy?: string;
  publishedRevisionId?: string;
  submissionRevisionId?: string;
  changeRequestId?: string;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  canEdit?: boolean;
};

export type SimpleProjectCard = Pick<
  SimpleProjectRecord,
  | "id"
  | "projectType"
  | "siteId"
  | "defaultLocale"
  | "abbreviation"
  | "minecraftVersions"
  | "loaders"
  | "categories"
  | "features"
  | "resolution"
  | "performance"
  | "mapSize"
  | "officialStatus"
  | "sourceStatus"
  | "license"
  | "iconUrl"
  | "reviewStatus"
  | "createdAt"
  | "updatedAt"
  | "publishedAt"
> & {
  localizations: SimpleProjectCardLocalization[];
  authors: Array<Pick<BackendModAuthor, "name" | "role">>;
  parentProjects: Array<
    Pick<SimpleProjectParent, "publicId" | "type" | "identifier" | "name" | "siteId" | "unresolved">
  >;
};

export type SimpleProjectPayload = Omit<
  SimpleProjectRecord,
  | "id"
  | "reviewStatus"
  | "submittedBy"
  | "publishedRevisionId"
  | "submissionRevisionId"
  | "changeRequestId"
  | "createdAt"
  | "updatedAt"
  | "publishedAt"
  | "canEdit"
>;
export type SimpleProjectList = { items: SimpleProjectCard[]; total: number };

export async function loadSimpleProjectParentFacetPage(
  projectType: SimpleProjectType,
  cursor: string,
  selected: string[],
  token?: string,
  signal?: AbortSignal,
): Promise<SimpleProjectParentFacetPage> {
  const response = await apiRequest<unknown>(
    simpleProjectParentFacetPagePath(projectType, cursor, selected),
    { signal },
    token,
  );
  return normalizeSimpleProjectParentFacetPage(response);
}

export type SimpleProjectImportProvider = "modrinth" | "curseforge";
export type SimpleProjectImportJob = {
  id: string;
  projectType: SimpleProjectType;
  provider: SimpleProjectImportProvider;
  sourceUrl: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  result?: SimpleProjectPayload;
  error?: string;
};

export type SimpleProjectConfig = {
  type: SimpleProjectType;
  path: string;
  providers: readonly SimpleProjectImportProvider[];
  loaders: readonly string[];
  categories: readonly string[];
  features: readonly string[];
  selector?: "resolution" | "performance" | "mapSize";
  selectorOptions?: readonly string[];
};

const resourcePackCategories = [
  "combat",
  "cursed",
  "decoration",
  "modded",
  "realistic",
  "simplistic",
  "themed",
  "tweaks",
  "utility",
  "vanilla_like",
] as const;
const resourcePackFeatures = [
  "audio",
  "blocks",
  "core_shaders",
  "entities",
  "environment",
  "equipment",
  "fonts",
  "gui",
  "items",
  "locale",
  "models",
] as const;

function catalogSource(type: SimpleProjectType) {
  const { basePath, providers } = importSourceSpecs[type];
  return { type, path: basePath, providers: providers.filter((provider) => provider !== "github") };
}

const simpleProjectConfigs: Record<SimpleProjectType, SimpleProjectConfig> = {
  plugin: {
    ...catalogSource("plugin"),
    loaders: ["bukkit", "spigot", "paper", "purpur", "folia", "sponge", "bungeecord", "waterfall", "velocity"],
    categories: [
      "administration",
      "chat",
      "economy",
      "gameplay",
      "minigame",
      "permissions",
      "protection",
      "roleplay",
      "utility",
      "world_management",
    ],
    features: [],
  },
  map: {
    ...catalogSource("map"),
    loaders: [],
    categories: [
      "puzzle",
      "parkour",
      "survival",
      "redstone",
      "city",
      "rpg",
      "adventure",
      "pvp",
      "minigame",
      "horror",
      "creation",
      "story",
      "education",
    ],
    features: [],
    selector: "mapSize",
    selectorOptions: ["tiny", "small", "medium", "large", "huge"],
  },
  resource_pack: {
    ...catalogSource("resource_pack"),
    loaders: [],
    categories: resourcePackCategories,
    features: resourcePackFeatures,
    selector: "resolution",
    selectorOptions: ["8x_or_lower", "16x", "32x", "48x", "64x", "128x", "256x", "512x_or_higher"],
  },
  shader_pack: {
    ...catalogSource("shader_pack"),
    loaders: ["optifine", "iris", "oculus", "canvas"],
    categories: ["cartoon", "semi_realistic", "realistic", "vanilla", "functional"],
    features: ["ambient_light", "bloom", "colored_lighting", "pbr", "reflection", "shadows"],
    selector: "performance",
    selectorOptions: ["potato", "low", "medium", "high", "cinematic", "supercomputer"],
  },
  datapack: {
    ...catalogSource("datapack"),
    loaders: ["vanilla", "fabric", "forge", "neoforge", "quilt"],
    categories: [
      "adventure",
      "building",
      "decoration",
      "game_mechanics",
      "magic",
      "technology",
      "utility",
      "world_generation",
      "challenge",
      "optimization",
    ],
    features: [],
  },
  addon: {
    ...catalogSource("addon"),
    loaders: ["vanilla", "fabric", "forge", "neoforge", "quilt", "bukkit", "spigot", "paper"],
    categories: [],
    features: [],
  },
};

export function simpleProjectConfig(type: SimpleProjectType) {
  return simpleProjectConfigs[type];
}

export function largeProjectPath(type: string, siteId: string) {
  const paths: Record<string, string> = {
    mod: "/mods",
    modpack: "/modpacks",
    plugin: "/plugins",
    map: "/maps",
    resource_pack: "/resource-packs",
    shader_pack: "/shaders",
    datapack: "/datapacks",
    addon: "/addons",
  };
  return `${paths[type] || "/mods"}/${siteId}`;
}

export function simpleProjectIconURL(record: Pick<SimpleProjectRecord, "projectType" | "siteId" | "iconUrl">) {
  return record.iconUrl
    ? `${API_BASE_URL}/api/v1/content-projects/${encodeURIComponent(record.projectType)}/${encodeURIComponent(record.siteId)}/icon`
    : "";
}

export function largeProjectIconURL(project: Pick<SimpleProjectParent, "type" | "siteId" | "iconUrl">) {
  if (!project.iconUrl || !project.siteId) return project.iconUrl || "";
  if (project.type === "mod") return `${API_BASE_URL}/api/v1/mods/${encodeURIComponent(project.siteId)}/icon`;
  if (project.type === "modpack") return `${API_BASE_URL}/api/v1/modpacks/${encodeURIComponent(project.siteId)}/icon`;
  return `${API_BASE_URL}/api/v1/content-projects/${encodeURIComponent(project.type)}/${encodeURIComponent(project.siteId)}/icon`;
}

export function localizedSimpleProject(
  record: { defaultLocale: string; localizations: Array<SimpleProjectCardLocalization & { bodyMarkdown?: string }> },
  locale: string,
): SimpleProjectLocalization & { summaryLocale: string; bodyLocale: string } {
  const localization =
    record.localizations.find((item) => item.locale === locale) ||
    record.localizations.find((item) => item.locale.toLowerCase().startsWith(locale.slice(0, 2).toLowerCase())) ||
    record.localizations.find((item) => item.locale === record.defaultLocale) ||
    record.localizations[0];
  const fallback = record.localizations.find((item) => item.locale === record.defaultLocale);
  const summary = localization?.summary?.trim() ? localization : fallback;
  const body = localization?.bodyMarkdown?.trim() ? localization : fallback;
  return {
    locale: localization?.locale || record.defaultLocale,
    name: localization?.name || fallback?.name || "",
    summary: summary?.summary || "",
    summaryLocale: summary?.locale || "",
    bodyMarkdown: body?.bodyMarkdown || "",
    bodyLocale: body?.locale || "",
  };
}

export function emptySimpleProject(type: SimpleProjectType): SimpleProjectPayload {
  const config = simpleProjectConfig(type);
  return {
    projectType: type,
    siteId: "",
    defaultLocale: "zh-CN",
    localizations: [{ locale: "zh-CN", name: "", summary: "", bodyMarkdown: "" }],
    abbreviation: "",
    minecraftVersions: [],
    loaders: config.loaders.length === 1 ? [config.loaders[0]] : [],
    categories: [],
    features: [],
    resolution: "",
    performance: "",
    mapSize: "",
    officialStatus: "development",
    sourceStatus: "unknown",
    license: "Custom",
    curseforgeProjectId: "",
    modrinthProjectId: "",
    iconUrl: "",
    searchKeywords: [],
    submissionMethod: "manual",
    authors: [],
    links: [],
    galleryImages: [],
    parentProjects: [],
  };
}

export function isSimpleProjectType(value: string): value is SimpleProjectType {
  return (simpleProjectTypes as readonly string[]).includes(value);
}
