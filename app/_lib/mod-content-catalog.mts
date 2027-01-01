import type { ModContentSection, ModContentTemplate } from "./mod-content-api.ts";
import { normalizeContentLanguage } from "./content-language.ts";

export type UnifiedCatalogCategory = {
  key: string;
  title: string;
  description: string;
  icon: string;
  tone: string;
  count: number;
  section: ModContentSection;
};

const contentTemplateCategoryMap: Record<string, string> = {
  item_block: "itemsBlocks",
  fluid: "fluids",
  dimension: "dimensions",
  biome: "biomes",
  entity: "entities",
  enchantment: "enchantments",
  mob_effect: "buffs",
  natural_generation: "naturalGeneration",
  world_structure: "worldStructures",
  key_mapping: "keybinds",
  advancement: "achievements",
  loot_table: "lootTables",
  game_setting: "gameSettings",
  chemical: "industrialMedia",
  multiblock: "multiblocks",
  command: "commands",
  skill: "skills",
  element: "elements",
};

const contentCategoryAppearance: Record<string, { icon: string; tone: string }> = {
  itemsBlocks: { icon: "cube", tone: "text-emerald-600 bg-emerald-500/10" },
  fluids: { icon: "fluid", tone: "text-cyan-700 bg-cyan-500/10" },
  dimensions: { icon: "database", tone: "text-indigo-700 bg-indigo-500/10" },
  biomes: { icon: "biome", tone: "text-lime-700 bg-lime-500/10" },
  entities: { icon: "entity", tone: "text-blue-600 bg-blue-500/10" },
  enchantments: { icon: "enchantment", tone: "text-violet-600 bg-violet-500/10" },
  buffs: { icon: "effect", tone: "text-rose-600 bg-rose-500/10" },
  naturalGeneration: { icon: "biome", tone: "text-green-700 bg-green-500/10" },
  worldStructures: { icon: "structure", tone: "text-amber-700 bg-amber-500/10" },
  keybinds: { icon: "keyboard", tone: "text-sky-700 bg-sky-500/10" },
  achievements: { icon: "achievement", tone: "text-yellow-700 bg-yellow-500/10" },
  lootTables: { icon: "database", tone: "text-yellow-700 bg-yellow-500/10" },
  gameSettings: { icon: "database", tone: "text-slate-700 bg-slate-500/10" },
  industrialMedia: { icon: "fluid", tone: "text-cyan-700 bg-cyan-500/10" },
  multiblocks: { icon: "structure", tone: "text-orange-700 bg-orange-500/10" },
  commands: { icon: "code", tone: "text-slate-700 bg-slate-500/10" },
  skills: { icon: "achievement", tone: "text-violet-700 bg-violet-500/10" },
  elements: { icon: "effect", tone: "text-rose-700 bg-rose-500/10" },
};

export function buildCatalogCategories(sections: ModContentSection[], templates: ModContentTemplate[], locale: string, t: (key: string, values?: Record<string, string | number>) => string) {
  const categories: UnifiedCatalogCategory[] = [];
  for (const section of sections) {
    if (section.parentPublicId) continue;
    const code = sectionCode(section);
    const key = code && Object.hasOwn(contentTemplateCategoryMap, code) ? contentTemplateCategoryMap[code] : `custom:${section.publicId}`;
    const template = templates.find((item) => item.publicId === section.templatePublicId);
    const localization = localizedSection(section, template, locale);
    const appearance = contentCategoryAppearance[key] ?? { icon: "database", tone: "text-emerald-700 bg-emerald-500/10" };
    const standardCategory = !key.startsWith("custom:");
    categories.push({
      key: section.publicId,
      title: localizedSectionName(section, locale, t, template),
      description: localization?.summary || (standardCategory ? t(`mods.detail.dataDescriptions.${key}`) : t("mods.detail.dataDescriptions.customPages")),
      icon: appearance.icon,
      tone: appearance.tone,
      count: section.resourceCount,
      section,
    });
  }
  return categories;
}

// Old imports used title-cased registry codes even for translated rows.
const aliases = new Map<string, string>();
for (const [code, category] of Object.entries(contentTemplateCategoryMap)) {
  aliases.set(code.replaceAll("_", ""), code);
  aliases.set(category.toLowerCase(), code);
}
for (const [code, words] of Object.entries({
  item_block: ["itemsandblocks", "itemblocks"], items: ["item", "items"], blocks: ["block", "blocks"],
  entity: ["entitytype", "entitytypes"], mob_effect: ["effect", "effects", "mobeffects", "statuseffects"],
  natural_generation: ["worldgen", "worldgeneration"], world_structure: ["structure", "structures"],
  key_mapping: ["keybinding", "keybindings", "keymappings"], advancement: ["advancements"],
  chemical: ["chemicals"],
})) for (const word of words) aliases.set(word, code);

function canonical(value?: string) {
  return aliases.get((value ?? "").toLowerCase().replace(/[\s_\-/&]+/g, ""));
}

function sectionCode(section: ModContentSection) {
  return canonical(section.systemKey) ?? canonical(section.templateCode) ?? canonical(section.code)
    ?? canonical(section.templateI18nKey?.split(".").at(-1));
}

function localizedSection(section: ModContentSection, template: ModContentTemplate | undefined, locale: string) {
  const values = section.localizations?.length ? section.localizations : template?.localizations || [];
  const find = (language: string) => values.find(item => normalizeContentLanguage(item.locale) === normalizeContentLanguage(language));
  return find(locale) ?? find(section.defaultLocale) ?? find("en-US") ?? values[0];
}

export function localizedSectionName(section: ModContentSection, locale: string, t: (key: string) => string, template?: ModContentTemplate) {
  const row = localizedSection(section, template, locale);
  const exact = row && normalizeContentLanguage(row.locale) === normalizeContentLanguage(locale);
  const localized = exact ? row.name?.trim() : undefined;
  const display = section.displayName?.trim();
  const name = localized && !canonical(localized) ? localized : display || localized || row?.name?.trim();
  const code = sectionCode(section) ?? canonical(name);
  const system = canonical(section.systemKey);
  // User-named categories inherit their parent's template but own their title.
  if (!code || (section.templateBuiltin === false && !system) || (section.parentPublicId && !system))
    return name || section.templateCode || section.publicId;
  if (name && !canonical(name)) return name;
  if (code === "items" || code === "blocks") return t(`mods.detail.dataCategories.${code}`);
  return t(`modContent.templates.${code}`);
}
