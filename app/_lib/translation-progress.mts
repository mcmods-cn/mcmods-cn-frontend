import type { UILocale } from "./ui-locale.mts";

// Rounded down. The locale contract test recomputes these from ownMessages.
export const translationProgress: Record<UILocale, number> = {
  "zh-CN": 100, "en-US": 100, "zh-TW": 11, "ja-JP": 11,
  "de-DE": 11, "es-ES": 11, "fr-FR": 11, "ru-RU": 11,
};
