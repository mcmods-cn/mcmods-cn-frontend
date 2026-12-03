import type { UILocale } from "./ui-locale.mts";

export type Messages = { [key: string]: string | Messages };
export type LocaleDictionary = { default: Messages; ownMessages?: Messages };

const loaders: Record<UILocale, () => Promise<LocaleDictionary>> = {
  "zh-CN": () => import("../_locales/zh-CN.ts"),
  "zh-TW": () => import("../_locales/zh-TW.ts"),
  "en-US": () => import("../_locales/en-US.ts"),
  "de-DE": () => import("../_locales/de.ts"),
  "es-ES": () => import("../_locales/es.ts"),
  "fr-FR": () => import("../_locales/fr.ts"),
  "ja-JP": () => import("../_locales/ja.ts"),
  "ru-RU": () => import("../_locales/ru.ts"),
};
const dictionaries = new Map<UILocale, Promise<LocaleDictionary>>();

export function loadLocaleDictionary(locale: UILocale) {
  let pending = dictionaries.get(locale);
  if (!pending) {
    pending = loaders[locale]().catch(error => {
      dictionaries.delete(locale);
      throw error;
    });
    dictionaries.set(locale, pending);
  }
  return pending;
}

export function readMessage(messages: Messages, key: string): string | undefined {
  let current: Messages | string = messages;
  for (const segment of key.split(".")) {
    if (typeof current === "string" || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return typeof current === "string" ? current : undefined;
}
