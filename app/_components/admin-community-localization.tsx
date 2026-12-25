"use client";

import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { useId, useState } from "react";
import { type Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { apiRecord, apiText } from "../_lib/api-normalizers";
import { detectTextLocale } from "./admin-console-shared";

type TranslationFields = {
  name: string;
  description: string;
};

export function LocalizedFieldsEditor({
  readOnly,
  translations,
  onChange,
}: {
  readOnly: boolean;
  translations: Record<string, unknown>;
  onChange: (translations: Record<string, unknown>) => void;
}) {
  const { locale, t } = useI18n();
  const [sourceLocale, setSourceLocale] = useState<Locale>("zh-CN");
  const [targetLocale, setTargetLocale] = useState<Locale>(() => (locale === "zh-CN" ? "en-US" : locale));
  const panel = useId();
  const source = translationFields(translations, sourceLocale);
  const target = translationFields(translations, targetLocale);

  return (
    <section className="rounded-lg border border-[var(--line)] p-4">
      <h3 className="font-semibold">{t("admin.community.localizedContent")}</h3>
      <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.community.localizedContentDescription")}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <select
          className="field w-auto"
          aria-label={t("admin.sourceLanguage")} value={sourceLocale}
          onChange={(event) => setSourceLocale(event.target.value as Locale)}
        >
          {supportedLocales.map((item) => (
            <option key={item.code} value={item.code}>
              {t("admin.sourceLanguage")}: {item.label}
            </option>
          ))}
        </select>
      </div>
      <CompactLocaleTabs panelId={panel} label={t("admin.targetLanguage")} value={targetLocale}
        defaultLocale={sourceLocale} onChange={setTargetLocale} locales={supportedLocales.map(item => {
          const text = translationFields(translations, item.code);
          return { ...item, complete: !!text.name.trim() && !!text.description.trim() };
        })}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid content-start gap-3 rounded-md bg-[var(--panel-subtle)] p-4">
          <strong>{sourceLocale} {t("admin.reference")}</strong>
          <div className="font-bold">{source.name || t("admin.emptyTranslation")}</div>
          <div className="whitespace-pre-wrap text-sm text-[var(--muted)]">
            {source.description || t("admin.emptyTranslation")}
          </div>
        </div>
        <div className="grid gap-3">
          <input
            readOnly={readOnly}
            key={`${targetLocale}:name`}
            aria-label={`${targetLocale} ${t("admin.community.name")}`}
            className="field"
            placeholder={t("admin.community.name")}
            value={target.name}
            onChange={(event) =>
              onChange(setTranslationFields(translations, targetLocale, { ...target, name: event.target.value }))
            }
          />
          <textarea
            readOnly={readOnly}
            key={`${targetLocale}:description`}
            aria-label={`${targetLocale} ${t("admin.community.description")}`}
            className="field min-h-24"
            placeholder={t("admin.community.description")}
            value={target.description}
            onChange={(event) =>
              onChange(setTranslationFields(translations, targetLocale, { ...target, description: event.target.value }))
            }
          />
        </div>
      </div>
      </CompactLocaleTabs>
    </section>
  );
}

function translationFields(translations: Record<string, unknown>, locale: Locale): TranslationFields {
  const record = apiRecord(translations[locale]);
  return { name: apiText(record.name), description: apiText(record.description) };
}

function setTranslationFields(
  translations: Record<string, unknown>,
  locale: string,
  value: TranslationFields,
): Record<string, unknown> {
  return { ...translations, [locale]: value };
}

type LocalizedItem = TranslationFields & { translations: Record<string, unknown> };

export function localizedPersistenceFields(translations: Record<string, unknown>): TranslationFields {
  const order = new Set<Locale>(["zh-CN", "en-US", ...supportedLocales.map(item => item.code)]);
  const fields = [...order].map(locale => translationFields(translations, locale));
  const first = (key: keyof TranslationFields) => fields.map(item => item[key].trim()).find(Boolean) ?? "";
  return { name: first("name"), description: first("description") };
}

export function withLocalizedPersistenceFields<T extends LocalizedItem>(value: T, original?: LocalizedItem): T {
  const fields = localizedPersistenceFields(value.translations);
  if (!original) return { ...value, ...fields };
  // Compare with the same basis used by the editor. Changing a translation outside
  // the fallback chain must not rewrite unrelated stored scalar fields.
  const initial = ensureBaseTranslation(original.translations, original.name, original.description);
  if (JSON.stringify(value.translations) === JSON.stringify(initial)) {
    return { ...value, translations: original.translations, name: original.name, description: original.description };
  }
  const before = localizedPersistenceFields(initial);
  return {
    ...value,
    name: fields.name === before.name ? original.name : fields.name,
    description: fields.description === before.description ? original.description : fields.description,
  };
}

export function ensureBaseTranslation(
  translations: Record<string, unknown>,
  name: string,
  description: string,
): Record<string, unknown> {
  const result = structuredCloneSafe(translations);
  const baseText = `${name} ${description}`.trim();
  if (!baseText) return result;
  const locale = detectTextLocale(baseText, "en-US");
  const current = translationFields(result, locale);
  return setTranslationFields(result, locale, {
    name: current.name || name,
    description: current.description || description,
  });
}

export function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? {})) as T;
}
