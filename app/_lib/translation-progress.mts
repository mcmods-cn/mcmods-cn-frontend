import type { UILocale } from "./ui-locale.mts";

// Rounded down. The locale contract test recomputes these from ownMessages.
export const translationProgress: Record<UILocale, number> = {
  "zh-CN": 100, "en-US": 100, "zh-TW": 11, "ja-JP": 10,
  "de-DE": 10, "es-ES": 10, "fr-FR": 10, "ru-RU": 10,
};
