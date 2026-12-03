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
    const key = Object.hasOwn(contentTemplateCategoryMap, section.templateCode) ? contentTemplateCategoryMap[section.templateCode] : `custom:${section.publicId}`;
    const template = templates.find((item) => item.publicId === section.templatePublicId);
    const localization = localizedSection(section, template, locale);
    const appearance = contentCategoryAppearance[key] ?? { icon: "database", tone: "text-emerald-700 bg-emerald-500/10" };
    const standardCategory = !key.startsWith("custom:");
    categories.push({
      key: section.publicId,
      title: localization?.name || (standardCategory ? t(`mods.detail.dataCategories.${key}`) : localizedSectionName(section, template, locale, t)),
      description: localization?.summary || (standardCategory ? t(`mods.detail.dataDescriptions.${key}`) : t("mods.detail.dataDescriptions.customPages")),
      icon: appearance.icon,
      tone: appearance.tone,
      count: section.resourceCount,
      section,
    });
  }
  return categories;
}

function localizedSectionName(section: ModContentSection, template: ModContentTemplate | undefined, locale: string, t: (key: string, values?: Record<string, string | number>) => string) {
  const values = section.localizations.length ? section.localizations : template?.localizations || [];
  return values.find((item) => item.locale === locale)?.name || values.find((item) => normalizeContentLanguage(item.locale) === "en-US")?.name || values[0]?.name || t(`modContent.templates.${section.templateCode}`);
}

function localizedSection(section: ModContentSection, template: ModContentTemplate | undefined, locale: string) {
  const values = section.localizations.length ? section.localizations : template?.localizations || [];
  return values.find((item) => item.locale === locale) || values.find((item) => normalizeContentLanguage(item.locale) === "en-US") || values[0];
}
