"use client";

import { useId } from "react";
import { type Locale, useI18n } from "../_lib/i18n-provider";

export function useDefaultLocaleName(defaultLocale: Locale, name: string, select: (locale: Locale) => void) {
  const { t } = useI18n();
  const inputId = useId();
  function focus(locale: Locale) {
    select(locale);
    requestAnimationFrame(() => document.getElementById(inputId)?.focus());
  }
  const hint = !name.trim() && (
    <button type="button" className="focus-ring block min-h-10 text-left font-bold underline" onClick={() => focus(defaultLocale)}>
      {t("interaction.needsName", { locale: defaultLocale })}
    </button>
  );
  return { inputId, focus, hint };
}
