"use client";

import { useCallback, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes, OSSFileRecord } from "../_lib/oss-upload";
import { useHistoryPage } from "./use-history-page";
import { useSectionData } from "./use-section-data";
import { SectionStatus } from "./section-status";

type FileQuota = {
  storageAvailable: boolean;
  daily: QuotaItem;
  total: QuotaItem;
  single: Pick<QuotaItem, "limitBytes" | "unlimited">;
  allowedExtensions: string[];
};

type QuotaItem = {
  usedBytes: number;
  limitBytes: number;
  sourceUsedBytes?: number;
  storedUsedBytes?: number;
  unlimited: boolean;
};

type FilePage = { items: (OSSFileRecord & { canDownload: boolean })[]; hasMore: boolean; nextCursor: string };

export function UserFilesPanel({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [message, setMessage] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(new Set<string>());
  const pages = useHistoryPage(true, useCallback((cursor: string, signal: AbortSignal) => {
    const query = new URLSearchParams({ limit: "30" });
    if (cursor) query.set("cursor", cursor);
    return apiRequest<FilePage>(`/api/v1/users/me/files?${query}`, { signal }, token);
  }, [token]), t("user.readFilesFailed"));
  const quota = useSectionData(useCallback((signal: AbortSignal) => apiRequest<FileQuota>("/api/v1/users/me/files/quota", { signal }, token), [token]));
  const files = pages.committed?.items.filter(file => !deleted.has(file.id)) ?? [];

  async function downloadFile(file: OSSFileRecord) {
    if (!token) return;
    try {
      const result = await apiRequest<{ url: string }>("/api/v1/users/me/files/presign", { method: "POST", body: JSON.stringify({ objectKey: file.objectKey }) }, token);
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("user.downloadFailed"));
    }
  }

  async function deleteFile(file: OSSFileRecord) {
    if (!token || file.locked) return;
    const name = file.originalName || file.objectKey;
    if (!window.confirm(t("user.deleteConfirm", { name }))) return;
    setDeleting(true);
    setMessage("");
    try {
      await apiRequest<{ deleted: boolean }>(
        "/api/v1/users/me/files",
        { method: "DELETE", body: JSON.stringify({ objectKey: file.objectKey }) },
        token,
      );
      setMessage(t("user.deleted"));
      setDeleted(previous => new Set(previous).add(file.id));
      if (files.length === 1 && pages.canGoBack) pages.previous();
      else pages.refresh();
      void quota.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("user.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }
  return <section className="surface min-w-0 rounded-lg p-4 [overflow-wrap:anywhere]">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-lg font-bold">{t("user.userFiles")}</h2>
        <p className="text-sm text-[var(--muted)]">{t("user.userFilesDescription")}</p></div>
      <button className="button-secondary focus-ring" disabled={deleting} type="button" onClick={() => { pages.refresh(); void quota.refresh(); }}>{t("user.refresh")}</button>
    </div>
    {message && <p role="status">{message}</p>}
    <SectionStatus {...quota} retry={quota.refresh} />
    {quota.data && <FileQuotaSummary quota={quota.data} />}
    <SectionStatus loading={pages.loading} error={pages.message} retry={pages.retry} />
    {pages.page && !pages.message && !files.length && <p>{t("user.noUserFiles")}</p>}
    {files.map(file => <article key={file.id} className="grid min-w-0 grid-cols-1 items-center gap-3 border-b border-[var(--line)] py-4 text-sm md:grid-cols-[minmax(0,1fr)_auto_auto]">
      <div>
        <strong>{file.originalName || file.objectKey}</strong>
        {file.locked && <p>{t("user.reviewFileLocked")}</p>}
        <p>{file.source || file.category} · {formatBytes(file.sizeBytes)}</p>
        <details><summary className="focus-ring cursor-pointer text-xs">{t("social.fileKey")}</summary>
          <code>{file.objectKey}</code>
          {file.converted && <p>{t("user.convertedToWebP")} · {file.sourceOriginalName} · {formatBytes(file.sourceSizeBytes ?? file.sizeBytes)}</p>}
        </details>
      </div>
      <time>{file.createdAt && new Date(file.createdAt).toLocaleString(locale)}</time>
      <div className="flex flex-wrap gap-2">
        <button className="button-secondary focus-ring" disabled={!file.canDownload} type="button" onClick={() => void downloadFile(file)}>{t("user.download")}</button>
        <button className="button-secondary focus-ring text-[var(--red)]" disabled={deleting || file.locked} type="button" onClick={() => void deleteFile(file)}>{t("common.delete")}</button>
      </div>
    </article>)}
    {pages.hasPagination && <div className="mt-3 flex flex-wrap justify-between gap-2">
      <button className="button-secondary focus-ring" type="button" disabled={deleting || !pages.canGoBack} onClick={pages.previous}>{t("common.previous")}</button>
      <button className="button-secondary focus-ring" type="button" disabled={deleting || !pages.canGoNext} onClick={pages.next}>{t("common.next")}</button>
    </div>}
  </section>;
}

function FileQuotaSummary({ quota }: { quota: FileQuota }) {
  const { t } = useI18n();
  return (
    <div className="mb-4 grid gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <QuotaProgress title={t("user.dailyUpload")} quota={quota.daily} />
        <QuotaProgress title={t("user.totalUpload")} quota={quota.total} />
      </div>
      <div className="grid gap-3 md:grid-cols-[260px_1fr]">
        <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
          <div className="text-sm font-bold">{t("user.singleFileLimit")}</div>
          <div className="mt-1 text-lg font-black text-[var(--accent)]">{quota.single.unlimited ? t("user.unlimited") : formatBytes(quota.single.limitBytes)}</div>
        </div>
        <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
          <div className="text-sm font-bold">{t("user.allowedFormats")}</div>
          <div className="mt-2 flex max-h-24 flex-wrap gap-2 overflow-y-auto">
            {!quota.storageAvailable ? t("social.storageUnavailable") : quota.allowedExtensions.map((extension) => (
              <span key={extension} className="rounded-md bg-[var(--panel-subtle)] px-2 py-1 font-mono text-xs font-bold text-[var(--muted)]">
                {extension}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function QuotaProgress({ title, quota }: { title: string; quota: QuotaItem }) {
  const { t } = useI18n();
  const percent = quota.unlimited || quota.limitBytes <= 0 ? 0 : Math.min(100, Math.round((quota.usedBytes / quota.limitBytes) * 100));
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs font-semibold text-[var(--muted)]">
          {formatBytes(quota.usedBytes)} / {quota.unlimited ? t("user.unlimited") : formatBytes(quota.limitBytes)}
        </span>
      </div>
      {!quota.unlimited && <progress aria-label={title} className="mt-3 h-3 w-full accent-[var(--accent)]" max={100} value={percent}>{percent}%</progress>}
      {quota.sourceUsedBytes !== undefined && quota.storedUsedBytes !== undefined ? (
        <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-[var(--muted)]">
          <span>{t("user.sourceSize")}: {formatBytes(quota.sourceUsedBytes)}</span>
          <span>{t("user.storedSize")}: {formatBytes(quota.storedUsedBytes)}</span>
        </div>
      ) : null}
    </div>
  );
}
