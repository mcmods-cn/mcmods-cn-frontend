import { useMemo, useState } from "react";
import { createEmptyLocalizedContent, dirtyLocalizedContent, ensureLocalizedContent, findLocalizationVersion, toEditableContentLanguage, updateLocalizedContent } from "../../_lib/content-language";
import type { LocalizationVersion, LocalizedContentFields } from "../../_lib/editor-types";
import type { Locale } from "../../_lib/i18n-provider";

type Version = LocalizationVersion<LocalizedContentFields>;

export function useRecipeLocalizations(initial: Version[] | undefined, defaultLocale: string | undefined, fallback: Locale) {
  const [contentDefaultLocale] = useState(() => toEditableContentLanguage(defaultLocale) ?? fallback);
  const [versions, setVersions] = useState(() => initial?.length ? initial : [createEmptyLocalizedContent(contentDefaultLocale)]);
  const [baseline, setBaseline] = useState(versions);
  const [activeLocale, setActiveLocale] = useState(contentDefaultLocale);
  const currentVersion = findLocalizationVersion(versions, activeLocale);
  const dirtyLocales = useMemo(() => dirtyLocalizedContent(versions, baseline), [versions, baseline]);

  function selectLocale(locale: Locale) {
    setActiveLocale(locale);
    setVersions((current) => ensureLocalizedContent(current, locale));
  }

  function changeLocalizedField(field: keyof LocalizedContentFields, value: string) {
    setVersions((current) => updateLocalizedContent(current, activeLocale, { [field]: value }, { humanEdit: true, keepReviewStatus: true }));
  }

  // Async submissions capture the particular versions acknowledged by the server.
  function markApproved() {
    setBaseline(versions);
  }
  return { contentDefaultLocale, activeLocale, versions, currentVersion, dirtyLocales, selectLocale, changeLocalizedField, markApproved };
}

export function recipeMutationLocalizations(versions: Version[], dirtyLocales: ReadonlySet<string>, defaultLocale: Locale, editing: boolean) {
  const defaultVersion = findLocalizationVersion(versions, defaultLocale);
  return versions.filter((version) => editing ? dirtyLocales.has(version.locale)
    : version === defaultVersion || Object.values(version.fields).some((field) => field.trim()))
    .map((version) => ({ locale: version.locale, ...version.fields }));
}
