"use client";

import { useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";
import { CompactLocaleTabs } from "../ui/compact-locale-tabs";
import { findLocalizationVersion, toEditableContentLanguage } from "../../_lib/content-language";
import type { LocalizationVersion } from "../../_lib/editor-types";
import { supportedLocales, type Locale, useI18n } from "../../_lib/i18n-provider";
import { LocalizationStatusBadge, type LocalizationStatusLabels } from "./localization-status-badge";

export function requestedEditorLocale(fallback: Locale): Locale {
  const selected = new URLSearchParams(window.location.search).get("editLocale");
  return supportedLocales.find(item => item.code === selected && toEditableContentLanguage(item.code))?.code ?? fallback;
}

export function selectEditorLocale(code: Locale, onChange: (code: Locale) => void) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("editLocale") !== code) {
    url.searchParams.set("editLocale", code);
    window.history.pushState(null, "", url);
  }
  onChange(code);
}

export function ContentLanguageSwitcher<TFields>({
  value, versions, onChange, panelId, defaultLocale, disabled = false, errorIds, labels = {}, children, dirtyLocales,
}: {
  value: Locale;
  versions: readonly LocalizationVersion<TFields>[];
  onChange: (locale: Locale) => void;
  panelId?: string;
  defaultLocale: string;
  disabled?: boolean;
  errorIds?: Readonly<Record<string, string>>;
  labels?: LocalizationStatusLabels & { title?: string; unavailable?: string };
  children?: ReactNode;
  dirtyLocales?: ReadonlySet<string>;
}) {
  const { t } = useI18n();
  const id = useId();
  const [initial] = useState(value);
  const selected = findLocalizationVersion(versions, value);
  const primary = toEditableContentLanguage(defaultLocale) || initial;
  const locales = supportedLocales.map(item => {
    const version = findLocalizationVersion(versions, item.code);
    const fields = version?.fields as Record<string, unknown> | undefined;
    const complete = Boolean(fields && (typeof fields.name === "string" ? fields.name.trim() :
      Object.values(fields).some(field => typeof field === "string" && field.trim() && field !== item.code)));
    const source = version?.provenance;
    const hint = source === "ai" ? labels.ai ?? "AI" : source === "human_corrected" ? labels.humanCorrected ?? t("common.edit")
      : dirtyLocales?.has(item.code) ? t("interaction.unsaved") : !complete ? t("editorFlow.untranslated") : undefined;
    return { ...item, complete, disabled: !toEditableContentLanguage(item.code) || version?.editable === false,
      descriptionId: errorIds?.[item.code], error: errorIds?.[item.code] ? t("editorFlow.invalid") : undefined, hint };
  });

  const restore = useEffectEvent((first: boolean) => {
    const code = new URLSearchParams(window.location.search).get("editLocale");
    if (!code && first) return;
    const item = locales.find(item => item.code === (code || initial));
    if (!disabled && item && !item.disabled && value !== item.code) onChange(item.code);
  });
  useEffect(() => {
    restore(true);
    const pop = () => restore(false);
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const item = locales.find(item => item.code === value);
  const status = <div className="locale-status">
    {!item?.complete ? t("editorFlow.untranslated") :
      <LocalizationStatusBadge version={selected} labels={labels} />}
    {dirtyLocales?.has(value) && <span>{t("interaction.unsaved")}</span>}
  </div>;
  return <div className="min-w-0">
    <CompactLocaleTabs locales={locales} value={value} panelId={panelId ?? id} label={labels.title}
      defaultLocale={primary} disabled={disabled} onChange={code => selectEditorLocale(code, onChange)}>
      {panelId ? undefined : <>{status}{children}</>}
    </CompactLocaleTabs>
    {panelId && status}
  </div>;
}

export function contentLanguageTabId(panelId: string, locale: string) {
  return panelId + "-tab-" + locale;
}
