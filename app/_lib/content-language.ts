import { uiLocaleCodes, type UILocale as Locale } from "./ui-locale.mts";
import type { CatalogResourceRef, ContentLanguageTag, LocalizedContentFields, LocalizationVersion } from "./editor-types";

export const editableContentLanguages = uiLocaleCodes;

const editableLanguageSet = new Set<string>(editableContentLanguages);

const contentLanguageAliasesByCode: Readonly<Record<string, Locale>> = {
  zh: "zh-CN",
  "zh-hans": "zh-CN",
  "zh-hans-cn": "zh-CN",
  "zh-hans-sg": "zh-CN",
  "zh-hant": "zh-TW",
  en: "en-US",
  ja: "ja-JP",
  fr: "fr-FR",
  de: "de-DE",
  es: "es-ES",
  ru: "ru-RU",
};

const minecraftLocaleAliases: Record<Locale, readonly string[]> = {
  "zh-CN": ["zh-CN", "zh_cn", "zh-Hans", "zh_hans"],
  "zh-TW": ["zh-TW", "zh_tw", "zh-Hant", "zh_hant"],
  "en-US": ["en-US", "en", "en_us"],
  "ja-JP": ["ja-JP", "ja", "ja_jp"],
  "fr-FR": ["fr-FR", "fr", "fr_fr"],
  "de-DE": ["de-DE", "de", "de_de"],
  "es-ES": ["es-ES", "es", "es_es"],
  "ru-RU": ["ru-RU", "ru", "ru_ru"],
};

export function normalizeContentLanguage(value: ContentLanguageTag | null | undefined) {
  const candidate = value?.trim().replaceAll("_", "-") ?? "";
  if (!candidate) return "";
  const key = candidate.toLowerCase();
  if (Object.hasOwn(contentLanguageAliasesByCode, key)) return contentLanguageAliasesByCode[key];
  try {
    return Intl.getCanonicalLocales(candidate)[0] ?? candidate;
  } catch {
    return candidate;
  }
}

export function toEditableContentLanguage(value: ContentLanguageTag | null | undefined): Locale | undefined {
  const normalized = normalizeContentLanguage(value);
  if (!normalized) return undefined;
  if (editableLanguageSet.has(normalized)) return normalized as Locale;
  const [language = "", region = ""] = normalized.toLowerCase().split("-");
  if (language === "zh") {
    return ["tw", "hk", "mo", "hant"].includes(region) || normalized.toLowerCase().includes("hant")
      ? "zh-TW"
      : "zh-CN";
  }
  return editableContentLanguages.find((item) => item.toLowerCase().startsWith(`${language}-`));
}

export function contentLanguageCandidates(
  primary: ContentLanguageTag,
  secondary = "",
  defaultLanguage: ContentLanguageTag = "en-US",
) {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const normalized = normalizeContentLanguage(value);
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(normalized);
  };
  const addWithChineseSibling = (value: string) => {
    add(value);
    const editable = toEditableContentLanguage(value);
    if (editable === "zh-CN") add("zh-TW");
    if (editable === "zh-TW") add("zh-CN");
  };

  addWithChineseSibling(primary);
  addWithChineseSibling(secondary);
  addWithChineseSibling(defaultLanguage);
  add("en-US");
  return result;
}

export function findLocalizationVersion<TFields>(
  versions: readonly LocalizationVersion<TFields>[],
  locale: ContentLanguageTag,
) {
  const requestedKey = comparableLanguageKey(locale);
  return versions.find((version) => comparableLanguageKey(version.locale) === requestedKey);
}

export function resolveAvailableLocalization<TFields>(
  versions: readonly LocalizationVersion<TFields>[],
  primary: ContentLanguageTag,
  secondary = "",
  defaultLanguage: ContentLanguageTag = "en-US",
) {
  for (const candidate of contentLanguageCandidates(primary, secondary, defaultLanguage)) {
    const version = findLocalizationVersion(versions, candidate);
    if (version) return version;
  }
  return undefined;
}

export function localizedCatalogResourceName(
  resource: Pick<CatalogResourceRef, "id" | "names" | "resolvedName">,
  primary: ContentLanguageTag,
  secondary = "",
  defaultLanguage: ContentLanguageTag = "en-US",
) {
  if (resource.resolvedName?.trim()) return resource.resolvedName.trim();
  const values = new Map<string, string>();
  for (const [locale, value] of Object.entries(resource.names ?? {})) {
    if (!value.trim()) continue;
    values.set(locale.toLowerCase(), value);
    const normalized = normalizeContentLanguage(locale);
    if (normalized) values.set(normalized.toLowerCase(), value);
  }

  for (const candidate of contentLanguageCandidates(primary, secondary, defaultLanguage)) {
    for (const alias of contentLanguageAliases(candidate)) {
      const value = values.get(alias.toLowerCase());
      if (value) return value;
    }
  }
  return resource.id;
}

export function createEmptyLocalizedContent(locale: Locale): LocalizationVersion<LocalizedContentFields> {
  return {
    locale,
    fields: { name: "", summary: "", contentMarkdown: "" },
    provenance: "human",
    reviewStatus: "draft",
    editable: true,
  };
}

export function ensureLocalizedContent(
  items: LocalizationVersion<LocalizedContentFields>[],
  locale: Locale,
) {
  return findLocalizationVersion(items, locale) ? items : [...items, createEmptyLocalizedContent(locale)];
}

export function humanEditProvenance(previous?: string) {
  return previous === "ai" || previous === "human_corrected" ? "human_corrected" as const : "human" as const;
}

export function updateLocalizedContent(
  items: LocalizationVersion<LocalizedContentFields>[],
  locale: Locale,
  patch: Partial<LocalizedContentFields>,
  options: { humanEdit?: boolean; keepReviewStatus?: boolean } = {},
) {
  const previous = findLocalizationVersion(items, locale);
  const current = previous ?? createEmptyLocalizedContent(locale);
  const next: LocalizationVersion<LocalizedContentFields> = {
    ...current,
    ...(options.humanEdit ? { locale, provenance: humanEditProvenance(current.provenance) } : {}),
    editable: options.humanEdit && !options.keepReviewStatus ? true : current.editable,
    reviewStatus: options.keepReviewStatus ? current.reviewStatus : "draft",
    fields: { ...current.fields, ...patch },
  };
  return previous ? items.map((item) => item === previous ? next : item) : [...items, next];
}

export function dirtyLocalizedContent(
  versions: readonly LocalizationVersion<LocalizedContentFields>[],
  baseline: readonly LocalizationVersion<LocalizedContentFields>[],
) {
  const dirty = new Set<string>();
  for (const { locale, fields } of versions) {
    const previous = findLocalizationVersion(baseline, locale)?.fields;
    if (fields.name !== (previous?.name ?? "") || fields.summary !== (previous?.summary ?? "")
      || fields.contentMarkdown !== (previous?.contentMarkdown ?? "")) dirty.add(locale);
  }
  return dirty;
}

function contentLanguageAliases(value: ContentLanguageTag) {
  const editable = toEditableContentLanguage(value);
  const normalized = normalizeContentLanguage(value);
  const aliases = editable ? minecraftLocaleAliases[editable] : [normalized];
  return [...new Set([normalized, ...aliases].filter(Boolean))];
}

function comparableLanguageKey(value: ContentLanguageTag) {
  return normalizeContentLanguage(value).toLowerCase();
}
