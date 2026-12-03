"use client";

import { useState } from "react";
import { type Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { apiRecord, apiText } from "../_lib/api-normalizers";
import { detectTextLocale } from "./admin-console-shared";

type TranslationFields = {
  name: string;
  description: string;
};

const emptyTranslation: TranslationFields = { name: "", description: "" };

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
  const source = translationFields(translations, sourceLocale);
  const target = translationFields(translations, targetLocale);

  return (
    <section className="rounded-lg border border-[var(--line)] p-4">
      <h3 className="font-black">{t("admin.community.localizedContent")}</h3>
      <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.community.localizedContentDescription")}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <select
          className="field w-auto py-2"
          value={sourceLocale}
          onChange={(event) => setSourceLocale(event.target.value as Locale)}
        >
          {supportedLocales.map((item) => (
            <option key={item.code} value={item.code}>
              {t("admin.sourceLanguage")}: {item.label}
            </option>
          ))}
        </select>
        <select
          className="field w-auto py-2"
          value={targetLocale}
          onChange={(event) => setTargetLocale(event.target.value as Locale)}
        >
          {supportedLocales.map((item) => (
            <option key={item.code} value={item.code}>
              {t("admin.targetLanguage")}: {item.label}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-4 grid gap-5 lg:grid-cols-2">
        <div className="grid content-start gap-3 rounded-md bg-[var(--panel-subtle)] p-4">
          <strong>{sourceLocale} {t("admin.reference")}</strong>
          <div className="font-bold">{source.name || t("admin.emptyTranslation")}</div>
          <div className="whitespace-pre-wrap text-sm text-[var(--muted)]">
            {source.description || t("admin.emptyTranslation")}
          </div>
        </div>
        <div className="grid gap-3">
          <strong>{targetLocale}</strong>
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

export function localizedPersistenceFields(translations: Record<string, unknown>, preferredLocale: Locale): TranslationFields {
  const localeOrder = [preferredLocale, "zh-CN", "en-US", ...supportedLocales.map((item) => item.code)];
  for (const locale of new Set(localeOrder)) {
    const fields = translationFields(translations, locale as Locale);
    if (fields.name.trim()) {
      return { name: fields.name.trim(), description: fields.description.trim() };
    }
  }
  return emptyTranslation;
}

export function withLocalizedPersistenceFields<
  T extends { name: string; description: string; translations: Record<string, unknown> },
>(value: T, preferredLocale: Locale): T {
  // The API and database still require scalar fields; the multilingual record is the editor's sole source of truth.
  return { ...value, ...localizedPersistenceFields(value.translations, preferredLocale) };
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
