"use client";

import { useEffect, useState } from "react";
import { contentLanguages } from "../_lib/content-language-api";
import { loadResolvedContent } from "../_lib/editor-api";
import { useI18n } from "../_lib/i18n-provider";

type Content = Awaited<ReturnType<typeof loadResolvedContent>>;

export function useProjectTranslation(publicId: string | undefined, token: string) {
  const { locale } = useI18n();
  const [resolved, setResolved] = useState<{ publicId: string; locale: string; token: string; content?: Content }>();
  useEffect(() => {
    if (!publicId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void contentLanguages(token, locale).then(async ({ primaryLocale, secondaryLocale }) => {
      if (signal.aborted) return;
      // Prefer the active UI language, then the reader's preferred alternative.
      const fallback = primaryLocale === locale ? secondaryLocale : primaryLocale;
      const content = await loadResolvedContent(publicId, locale, fallback, token, signal).catch(() => undefined);
      if (!signal.aborted) setResolved({ publicId, locale, token, content });
    });
    return () => controller.abort();
  }, [publicId, token, locale]);
  const current = resolved && resolved.publicId === publicId && resolved.token === token && resolved.locale === locale ? resolved : undefined;
  const translation = current?.content?.localization;
  return { translation, resolvedLocale: current?.content?.resolvedLocale, fallback: !!current && !translation };
}
