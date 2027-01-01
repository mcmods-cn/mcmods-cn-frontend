import type { IconName } from "../_components/ui/icon";
import type { ModContentSection, ModContentTemplate } from "./mod-content-api.ts";
import { normalizeContentLanguage } from "./content-language.ts";

export type UnifiedCatalogCategory = {
  key: string;
  title: string;
  description: string;
  icon: IconName;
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

const tints = {
  green: "text-[var(--accent)] bg-[var(--accent-soft)]",
  blue: "text-[var(--blue)] bg-[color-mix(in_srgb,var(--blue)_10%,var(--panel))]",
  violet: "text-[var(--violet)] bg-[color-mix(in_srgb,var(--violet)_10%,var(--panel))]",
  amber: "text-[var(--warning)] bg-[var(--warning-soft)]",
  red: "text-[var(--red)] bg-[var(--red-soft)]",
  neutral: "text-[var(--muted)] bg-[var(--panel-subtle)]",
} as const;
const contentCategoryAppearance: Record<string, [IconName, keyof typeof tints]> = {
  itemsBlocks: ["package", "green"], fluids: ["droplets", "blue"], dimensions: ["portal", "violet"],
  biomes: ["compass", "green"], entities: ["paw", "blue"], enchantments: ["wand", "violet"],
  buffs: ["bolt", "red"], naturalGeneration: ["mountain", "green"], worldStructures: ["castle", "amber"],
  keybinds: ["keyboard", "blue"], achievements: ["trophy", "amber"], lootTables: ["gift", "amber"],
  gameSettings: ["settings", "neutral"], industrialMedia: ["flask", "blue"], multiblocks: ["boxes", "amber"],
  commands: ["terminal", "neutral"], skills: ["medal", "violet"], elements: ["flame", "red"],
  items: ["sword", "green"], blocks: ["cube", "green"], gas: ["wind", "blue"], pigment: ["palette", "violet"],
  slurry: ["beaker", "blue"], tag: ["tag", "neutral"], recipe: ["hammer", "amber"],
  machine: ["gear", "neutral"], villager_trade: ["store", "green"], creative_tab: ["grid", "violet"],
};

export function buildCatalogCategories(sections: ModContentSection[], templates: ModContentTemplate[], locale: string, t: (key: string, values?: Record<string, string | number>) => string) {
  const categories: UnifiedCatalogCategory[] = [];
  for (const section of sections) {
    if (section.parentPublicId || section.parentId) continue;
    const code = sectionCode(section);
    const key = code && Object.hasOwn(contentTemplateCategoryMap, code) ? contentTemplateCategoryMap[code] : `custom:${section.publicId}`;
    const template = templates.find((item) => item.publicId === section.templatePublicId);
    const localization = localizedSection(section, template, locale);
    const raw = (section.systemKey || section.code || section.templateCode || "").toLowerCase();
    const extra = raw === "gases" ? "gas" : raw === "slurries" ? "slurry" : raw === "gas" ? raw : raw.replace(/s$/, "");
    const iconKey = code === "items" || code === "blocks" ? code : code ? key : extra;
    const [icon, tint] = Object.hasOwn(contentCategoryAppearance, iconKey)
      ? contentCategoryAppearance[iconKey] : ["folder" as const, "neutral" as const];
    const standardCategory = !key.startsWith("custom:");
    categories.push({
      key: section.publicId,
      title: localizedSectionName(section, locale, t, template),
      description: localization?.summary || (standardCategory ? t(`mods.detail.dataDescriptions.${key}`) : t("mods.detail.dataDescriptions.customPages")),
      icon,
      tone: tints[tint],
      count: section.subtreeCount ?? section.resourceCount,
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
  if (!code || (section.templateBuiltin === false && !system) || ((section.parentPublicId || section.parentId) && !system))
    return name || section.templateCode || section.publicId;
  if (name && !canonical(name)) return name;
  if (code === "items" || code === "blocks") return t(`mods.detail.dataCategories.${code}`);
  return t(`modContent.templates.${code}`);
}
