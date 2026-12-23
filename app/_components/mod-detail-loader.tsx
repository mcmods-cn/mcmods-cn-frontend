"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { BackendModRecord, backendModToCatalogEntry } from "../_lib/mod-api";
import { contentLanguages } from "../_lib/content-language-api";
import { useI18n } from "../_lib/i18n-provider";
import { loadResolvedContent } from "../_lib/editor-api";
import { ModDetail } from "./mod-detail";
import { ProjectDetailLoadFeedback, useProjectDetailQuery } from "./project-detail-load-boundary";

export function ModDetailLoader({ siteId }: { siteId: string }) {
  const { t } = useI18n();
  const auth = useAuthSnapshot();
  const { token } = auth;
  const load = useCallback(async (signal: AbortSignal) => {
    const record = await apiRequest<BackendModRecord>(
      `/api/v1/mods/${encodeURIComponent(siteId)}`,
      { signal },
      token,
    );
    return record;
  }, [siteId, token]);
  const { state, retry } = useProjectDetailQuery(auth, siteId, load);

  if (state.status === "ready") {
    const record = state.data;
    if (record.reviewStatus !== "approved") return <ModDetail mod={backendModToCatalogEntry(record)} />;
    return <LocalizedDetail key={`${auth.generation}:${record.uniqueId}`} record={record} token={token} />;
  }
  return <ProjectDetailLoadFeedback errorTitle={t("mods.detail.loadFailed")} notFoundTitle={t("mods.detail.notFound")} onRetry={retry} state={state} />;
}

function LocalizedDetail({ record, token }: { record: BackendModRecord; token: string }) {
  const { locale } = useI18n();
  const [resolved, setResolved] = useState<{ locale: string; content?: Awaited<ReturnType<typeof loadResolvedContent>> }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void contentLanguages(token, locale).then(async ({ primaryLocale, secondaryLocale }) => {
      if (signal.aborted) return;
      const content = await loadResolvedContent(record.uniqueId, primaryLocale, secondaryLocale, token, signal).catch(() => undefined);
      if (!signal.aborted) setResolved({ locale, content });
    });
    return () => controller.abort();
  }, [record.uniqueId, token, locale]);
  const current = resolved?.locale === locale ? resolved : undefined;
  const translation = current?.content?.localization;
  const base = backendModToCatalogEntry(record);
  const mod = translation ? {
    ...base,
    localizedName: translation.fields.name || base.localizedName,
    summary: translation.fields.summary || base.summary,
    bodyMarkdown: translation.fields.contentMarkdown,
  } : base;
  return <ModDetail mod={mod} translatedName={translation?.fields.name}
    bodyLanguage={translation?.locale || current?.content?.resolvedLocale || record.defaultLocale}
    fallback={!!current && !translation} />;
}
