import type { SimpleProjectPayload, SimpleProjectConfig } from "./simple-project-api";

export const linkTypeGroups = [
  {
    key: "sites",
    types: [
      "official",
      "curseforge",
      "modrinth",
      "mcmod",
      "klpbbs",
      "minebbs",
      "redstoneRelay",
      "mcbbsMemorial",
      "mcbbsArchive",
      "sourceforge",
      "minecraftForum",
      "planetMinecraft",
      "mcpedl",
      "spigotmc",
      "wiki",
    ],
  },
  {
    key: "code",
    types: [
      "github",
      "gitlab",
      "gitee",
      "gitea",
      "gitpod",
      "gitcode",
      "bitbucket",
      "maven",
      "crowdin",
      "mastodon",
      "issue",
    ],
  },
  {
    key: "drives",
    types: [
      "baiduPan",
      "aliyunDrive",
      "quarkDrive",
      "weiyun",
      "lanzou",
      "chinaMobileCloud",
      "tianyiCloud",
      "cowTransfer",
      "googleDrive",
      "oneDrive",
      "dropbox",
      "mediaFire",
    ],
  },
  {
    key: "community",
    types: [
      "bilibili",
      "weibo",
      "tieba",
      "zhihu",
      "bcy",
      "ftb",
      "patreon",
      "buyMeACoffee",
      "kofi",
      "aifadian",
      "kook",
      "discord",
      "twitter",
      "youtube",
      "reddit",
      "other",
    ],
  },
] as const;

export function hasProjectTranslation(item: {
  name: string;
  summary: string;
  bodyMarkdown?: string;
  contentMarkdown?: string;
}) {
  return !!(item.name.trim() || item.summary.trim() || item.contentMarkdown?.trim() || item.bodyMarkdown?.trim());
}

const linkTypes = new Set<string>(linkTypeGroups.flatMap((group) => [...group.types]));
const bytes = (text: string) => new TextEncoder().encode(text).length;
export type ProjectIssue = { field: string; label: string; locale?: string };
export function prepareSimpleProject(
  draft: SimpleProjectPayload,
  config: SimpleProjectConfig,
  locales: readonly string[],
  editing = false,
) {
  const issues: ProjectIssue[] = [];
  function issue(field: string, label: string, locale?: string) {
    issues.push({ field, label, locale });
  }
  const localizations = draft.localizations
    .filter((item) => item.locale === draft.defaultLocale || hasProjectTranslation(item))
    .map(({ locale, name, summary, bodyMarkdown }) => ({
      locale,
      name: name.trim(),
      summary: summary.trim(),
      bodyMarkdown: bodyMarkdown.trim(),
    }));
  if (!locales.includes(draft.defaultLocale)) issue("defaultLocale", "mods.submission.defaultLocale");
  if (!localizations.some((item) => item.locale === draft.defaultLocale))
    issue("name", "largeProjects.fields.name", draft.defaultLocale);
  const seen = new Set<string>();
  for (const item of localizations) {
    if (seen.has(item.locale) || !locales.includes(item.locale))
      issue("defaultLocale", "mods.submission.defaultLocale", item.locale);
    if (!item.name || Array.from(item.name).length > 160) issue("name", "largeProjects.fields.name", item.locale);
    if (Array.from(item.summary).length > 500) issue("summary", "largeProjects.fields.summary", item.locale);
    if (bytes(item.bodyMarkdown) > 1048576) issue("body", "mods.submission.sections.body", item.locale);
    seen.add(item.locale);
  }
  if ((editing || draft.siteId) && !/^[a-z0-9](?:[a-z0-9_-]{0,98}[a-z0-9])?$/.test(draft.siteId))
    issue("siteId", "mods.submission.fields.siteId");
  const minecraftVersions = [...new Set(draft.minecraftVersions.map((v) => v.trim()).filter(Boolean))];
  if (!minecraftVersions.length || minecraftVersions.length > 500)
    issue("versions", "largeProjects.fields.minecraftVersions");
  const suggested = draft.suggestedLoaders?.length;
  if (
    !draft.loaders.length &&
    (config.type === "plugin" || config.type === "shader_pack" || (config.type === "datapack" && suggested))
  )
    issue("loaders", "largeProjects.fields.loaders");
  for (const key of ["loaders", "categories", "features"] as const)
    if (draft[key].some((item) => !config[key].includes(item))) issue(key, "largeProjects.fields." + key);
  if (config.selector && draft[config.selector] && !config.selectorOptions?.includes(draft[config.selector]))
    issue("classification", "largeProjects.fields." + config.selector);
  if (
    config.type === "addon" &&
    (!draft.parentProjects.length ||
      draft.parentProjects.some((parent) => {
        if (!["mod", "modpack", "plugin", "map", "resource_pack", "shader_pack", "datapack"].includes(parent.type))
          return true;
        if (parent.publicId) return !/^[a-z0-9]{9}$/.test(parent.publicId);
        const ref = parent.identifier?.trim();
        return (
          !ref ||
          bytes(ref) > 256 ||
          /[,\r\n\t]/.test(ref) ||
          (ref.includes(":") && !/^(modrinth|curseforge):[^ :]+$/.test(ref))
        );
      }))
  )
    issue("parents", "largeProjects.fields.parentProjects");
  const links: SimpleProjectPayload["links"] = [];
  const notes = new Map<string, string>();
  if (!draft.links.length) issue("links", "largeProjects.editor.linksRequired");
  draft.links.forEach((link, i) => {
    const note = link.note?.trim() || "",
      url = link.url.trim(),
      type = link.type.trim();
    if (!type && !url && !note) return;
    try {
      const parsed = new URL(url);
      const key = JSON.stringify([
        type,
        parsed.protocol,
        parsed.host,
        parsed.username,
        parsed.password,
        url.replace(/^https?:\/\/[^/?#]+/i, ""),
      ]);
      if (
        !/^https?:\/\//i.test(url) ||
        !linkTypes.has(type) ||
        bytes(url) > 2048 ||
        /[\r\n\t]/.test(url) ||
        bytes(note) > 240 ||
        (notes.has(key) && notes.get(key) !== note)
      )
        throw new Error();
      if (!notes.has(key)) links.push({ ...link, url, note });
      notes.set(key, note);
    } catch {
      issue("links[" + i + "]", "editorFlow.incompleteLink");
    }
  });
  if (draft.links.length && !links.length && !issues.some((item) => item.field.startsWith("links")))
    issue("links", "largeProjects.editor.linksRequired");
  const ids = draft.galleryImages.map((image) => image.fileId.trim().toLowerCase());
  if (ids.length > 32 || ids.some((id) => !id) || new Set(ids).size !== ids.length)
    issue("gallery", "mods.submission.sections.gallery");
  const snapshot: SimpleProjectPayload = {
    localizations,
    minecraftVersions,
    links,
    projectType: config.type,
    siteId: draft.siteId,
    defaultLocale: draft.defaultLocale,
    abbreviation: draft.abbreviation,
    suggestedLoaders: draft.suggestedLoaders,
    unmappedVersions: draft.unmappedVersions,
    loaderEvidence: draft.loaderEvidence,
    loaders: draft.loaders,
    categories: draft.categories,
    features: draft.features,
    resolution: draft.resolution,
    performance: draft.performance,
    mapSize: draft.mapSize,
    officialStatus: draft.officialStatus,
    sourceStatus: draft.sourceStatus,
    license: draft.license,
    curseforgeProjectId: draft.curseforgeProjectId,
    modrinthProjectId: draft.modrinthProjectId,
    iconUrl: draft.iconUrl,
    searchKeywords: draft.searchKeywords,
    submissionMethod: draft.submissionMethod,
    authors: draft.authors,
    parentProjects: draft.parentProjects,
    galleryImages: draft.galleryImages.map(({ publicId }, i) => ({ publicId, fileId: ids[i] })),
  };
  return { snapshot, issues };
}
