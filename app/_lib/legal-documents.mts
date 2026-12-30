import type { UILocale } from "./ui-locale.mts";

export const effectiveDate = "2026-12-30";
export const legalVersion = "v1.0";

export const sectionIds = {
  terms: ["scope", "account", "content", "conduct", "levels", "copyright", "enforcement", "liability", "contact"],
  privacy: ["scope", "collection", "purposes", "storage", "sharing", "retention", "controls", "minors", "contact"],
} as const;

export type LegalKind = keyof typeof sectionIds;
export type LegalSection = readonly [heading: string, first: string, second: string, ...more: string[]];
export type LegalDocuments = {
  [K in LegalKind]: {
    summary: string;
    sections: Record<(typeof sectionIds)[K][number], LegalSection>;
  };
};

// The route loads one language. Reuse the promise on re-render and when switching documents.
const loaders = {
  "zh-CN": () => import("./legal/zh-CN.ts"),
  "zh-TW": () => import("./legal/zh-TW.ts"),
  "en-US": () => import("./legal/en-US.ts"),
  "ja-JP": () => import("./legal/ja-JP.ts"),
  "fr-FR": () => import("./legal/fr-FR.ts"),
  "de-DE": () => import("./legal/de-DE.ts"),
  "es-ES": () => import("./legal/es-ES.ts"),
  "ru-RU": () => import("./legal/ru-RU.ts"),
} satisfies Record<UILocale, () => Promise<{ default: LegalDocuments }>>;

const documents = new Map<UILocale, Promise<LegalDocuments>>();
export function loadLegalDocuments(locale: UILocale) {
  let pending = documents.get(locale);
  if (!pending) {
    pending = loaders[locale]().then(module => module.default);
    documents.set(locale, pending);
  }
  return pending;
}
