"use client";

import { useCallback } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { BackendModRecord, backendModToCatalogEntry } from "../_lib/mod-api";
import { useProjectTranslation } from "./use-project-translation";
import { useI18n } from "../_lib/i18n-provider";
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
  const { translation, resolvedLocale, fallback } = useProjectTranslation(record.uniqueId, token);
  const local = record.localizations?.find(item => item.locale === locale);
  const fields = translation?.fields ?? local;
  const base = backendModToCatalogEntry(record);
  const mod = fields ? {
    ...base,
    summary: fields.summary?.trim() || base.summary,
    bodyMarkdown: fields.contentMarkdown || base.bodyMarkdown,
  } : base;
  return <ModDetail mod={mod} translatedName={fields?.name?.trim()}
    bodyLanguage={translation?.locale || local?.locale || resolvedLocale || record.defaultLocale}
    fallback={fallback && !local} />;
}
