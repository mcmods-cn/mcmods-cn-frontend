import type { UILocale } from "./ui-locale.mts";

// Rounded down. The locale contract test recomputes these from ownMessages.
export const translationProgress: Record<UILocale, number> = {
  "zh-CN": 100, "en-US": 100, "zh-TW": 100, "ja-JP": 100,
  "de-DE": 100, "es-ES": 100, "fr-FR": 100, "ru-RU": 100,
};
