"use client";

import { Button, Select, Textarea } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { PickerDialog, dialogBody, dialogFooter } from "./picker-dialog";
import { useHistoryPage } from "./use-history-page";
import { FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { processEvidenceUploadBatch } from "../_lib/report-evidence-batch";
import {
  uploadBoundFile,
  formatBytes,
} from "../_lib/oss-upload";
import { FileDropZone } from "./file-drop-zone";

export type ReportTargetType =
  | "mod" | "modpack" | "plugin" | "map" | "shader" | "resource_pack" | "datapack" | "addon"
  | "discussion" | "bug" | "news" | "tutorial" | "skin" | "blueprint" | "server"
  | "comment" | "user";

type ReportReason = {
  code: string;
  i18nKey: string;
  requiresCustomText: boolean;
};

type UploadedEvidence = {
  id: string;
  originalName: string;
  sizeBytes: number;
};

type EvidenceUploadFailure = {
  file: File;
  message: string;
  originalName: string;
};

type ReportDialogProps = {
  open: boolean;
  targetType: ReportTargetType;
  targetId: string;
  targetSummary: string;
  targetAuthor?: string;
  onClose: () => void;
  onSubmitted?: () => void;
};

export function UnifiedReportButton({
  targetType,
  targetId,
  targetSummary,
  targetAuthor,
  className,
  label,
  onSubmitted,
}: Omit<ReportDialogProps, "open" | "onClose"> & { className?: string; label?: string }) {
  const { t } = useI18n();
  const { token, user } = useAuthSnapshot();
  const [open, setOpen] = useState(false);
  if (!token || !hasPermission(user, "report.create")) return null;
  return <>
    <IconButton className={className} icon="flag" aria-haspopup="dialog" label={label || t("reports.action")}
      tooltip={`${label || t("reports.action")} · ${targetSummary.slice(0, 72)}`} onClick={() => setOpen(true)} />
    <UnifiedReportDialog
      open={open}
      targetAuthor={targetAuthor}
      targetId={targetId}
      targetSummary={targetSummary}
      targetType={targetType}
      onSubmitted={onSubmitted}
      onClose={() => setOpen(false)}
    />
  </>;
}

export function UnifiedReportDialog(props: ReportDialogProps) {
  const { generation, token, user } = useAuthSnapshot();
  if (!props.open || !token || !hasPermission(user, "report.create")) return null;
  return <ReportDialogContent key={`${generation}:${user?.id || "guest"}:${props.targetType}:${props.targetId}:${token}`} {...props} token={token} />;
}

function ReportDialogContent({ targetType, targetId, targetSummary, targetAuthor, onClose, onSubmitted, token }: ReportDialogProps & { token: string }) {
  const { t } = useI18n();
  const { user } = useAuthSnapshot();
  const [reasons, setReasons] = useState<ReportReason[]>([]);
  const [reasonCode, setReasonCode] = useState("");
  const [customReason, setCustomReason] = useState("");
  const [detail, setDetail] = useState("");
  const [evidence, setEvidence] = useState<UploadedEvidence[]>([]);
  const [evidenceFailures, setEvidenceFailures] = useState<EvidenceUploadFailure[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const customInput = useRef<HTMLTextAreaElement>(null);
  const [reasonAttempt, retryReasons] = useState(0);
  const [reasonError, setReasonError] = useState("");
  const [progress, setProgress] = useState("");
  const [receipt, setReceipt] = useState<{ id: string; status: string }>();
  const [changedReason, setChangedReason] = useState(false);
  const dirty = changedReason || !!(detail || customReason || evidence.length || evidenceFailures.length);
  const titleId = useId();
  const busy = loading || uploading;
  const mutationInFlight = useRef<AbortController | null>(null);
  useEffect(() => () => mutationInFlight.current?.abort(), []);

  function cancel() {
    if (!busy && (!dirty || window.confirm(t("interaction.discardReport")))) onClose();
  }

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ items: ReportReason[] }>(`/api/v1/reports/reasons?targetType=${encodeURIComponent(targetType)}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setReasonError(result.items.length ? "" : t("reports.loadFailed"));
        setReasons(result.items);
        setReasonCode((current) => result.items.some((item) => item.code === current) ? current : result.items[0]?.code || "");
      })
      .catch((error) => { if (!controller.signal.aborted) setReasonError(error instanceof Error ? error.message : t("reports.loadFailed")); });
    return () => controller.abort();
  }, [t, targetType, reasonAttempt]);

  const selectedReason = reasons.find((item) => item.code === reasonCode);

  const invalidReason = !!selectedReason?.requiresCustomText && !customReason.trim();

  async function uploadEvidenceFiles(files: File[], retry?: EvidenceUploadFailure) {
    if (!token || files.length === 0) return;
    if (busy || mutationInFlight.current) return;
    if (files.length + evidence.length + evidenceFailures.length - (retry ? 1 : 0) > 5) {
      setMessage(t("reports.maximumEvidence"));
      return;
    }
    const request = new AbortController();
    mutationInFlight.current = request;
    setUploading(true);
    setMessage("");
    if (retry) setEvidenceFailures(current => current.filter(item => item !== retry));
    try {
      await processEvidenceUploadBatch(files, async (file) => {
        setProgress(file.name);
        const completed = await uploadBoundFile(file, token, {
          root: "/api/v1/reports/evidence/uploads", signal: request.signal,
          category: "report_evidence", source: "report_evidence",
          onProgress: (loaded, total, metrics) => setProgress(`${file.name} · ${formatBytes(loaded)} / ${formatBytes(total)} ${metrics.stalled ? t("interaction.stalled") : ""}`),
        });
        return { id: completed.id, originalName: completed.originalName || file.name, sizeBytes: completed.sizeBytes ?? file.size };
      }, (uploaded) => {
        setEvidence((current) => current.some((item) => item.id === uploaded.id) ? current : [...current, uploaded]);
      }, (file, error) => {
        setEvidenceFailures((current) => [...current, { file, message: error instanceof Error ? error.message : t("reports.uploadFailed"), originalName: file.name }]);
        setMessage(t("reports.someEvidenceFailed"));
      }, request.signal);
    } finally {
      mutationInFlight.current = null;
      if (!request.signal.aborted) setUploading(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token || busy || mutationInFlight.current || !selectedReason || reasonError || evidenceFailures.length || receipt) return;
    if (invalidReason) { customInput.current?.focus(); return; }
    const request = new AbortController();
    mutationInFlight.current = request;
    setLoading(true);
    setMessage("");
    try {
      const result = await apiRequest<{ id: string; status: string }>("/api/v1/reports", {
        method: "POST",
        signal: request.signal,
        body: JSON.stringify({
          targetType,
          targetId,
          reasonCode,
          ...(selectedReason.requiresCustomText ? { customReason: customReason.trim() } : {}),
          detail: detail.trim(),
          evidenceIds: evidence.map((item) => item.id),
        }),
      }, token);
      if (request.signal.aborted) return;
      setReasonCode("");
      setCustomReason("");
      setDetail("");
      setEvidence([]);
      setEvidenceFailures([]);
      setReceipt(result);
      onSubmitted?.();
    } catch (error) {
      if (!request.signal.aborted) setMessage(error instanceof Error ? error.message : t("reports.submitFailed"));
    } finally {
      mutationInFlight.current = null;
      if (!request.signal.aborted) setLoading(false);
    }
  }

  return <PickerDialog layout="form" className="max-w-2xl" aria-labelledby={titleId} dismissOnBackdrop={!busy && (!dirty || !!receipt)} onDismiss={() => { if (receipt || (!busy && !dirty)) onClose(); }}>
    {receipt ? <section className={dialogBody}>
      <h2 id={titleId} role="status" className="text-lg font-bold">{t("interaction.received", receipt)}</h2>
      <button autoFocus type="button" className="button-secondary focus-ring my-3" onClick={onClose}>{t("common.close")}</button>
      {hasPermission(user, "report.view_own") && <ReportHistory token={token} />}
    </section> : <form className="flex min-h-0 min-w-0 flex-col" aria-labelledby={titleId} noValidate onSubmit={submit}>
      <div className={dialogBody}>
      <fieldset className="min-w-0" disabled={busy}>
      <div className="flex items-start justify-between gap-4">
        <div><h2 className="text-xl font-black" id={titleId}>{t("reports.title")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("reports.targetType")}: {t(`reports.targets.${targetType}`)}</p></div>
        <IconButton icon="close" label={t("common.close")} disabled={busy} onClick={cancel} />
      </div>
      <section className="mt-5 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
        <strong className="block break-words">{targetSummary}</strong>
        {targetAuthor ? <span className="mt-1 block text-sm text-[var(--muted)]">{t("reports.targetAuthor")}: {targetAuthor}</span> : null}
        <span className="mt-1 block font-mono text-xs text-[var(--muted)]">{targetId}</span>
      </section>
      {reasonError && <p role="alert">{reasonError} <button className="button-secondary focus-ring" type="button" onClick={() => retryReasons(x => x + 1)}>{t("common.retry")}</button></p>}
      <label className="mt-5 block"><span className="mb-2 block text-sm font-semibold">{t("reports.reason")}</span><Select name="reason" disabled={busy} required value={reasonCode} onChange={(event) => { setReasonCode(event.target.value); setChangedReason(true); setCustomReason(""); }}>{reasons.map((item) => <option key={item.code} value={item.code}>{t(item.i18nKey)}</option>)}</Select></label>
      {selectedReason?.requiresCustomText ? <label className="mt-4 block"><span className="mb-2 block text-sm font-semibold">{t("reports.customReason")}</span><Textarea name="customReason" rows={3} ref={customInput} aria-invalid={invalidReason} aria-describedby={invalidReason ? titleId + "-error" : undefined} disabled={busy} maxLength={500} required value={customReason} onChange={(event) => setCustomReason(event.target.value)} />{invalidReason && <span className="text-[var(--red)]" id={titleId + "-error"}>{t("interaction.enterReason")}</span>}</label> : null}
      <label className="mt-4 block"><span className="mb-2 block text-sm font-semibold">{t("reports.detail")}</span><Textarea name="detail" disabled={busy} maxLength={4000} value={detail} onChange={(event) => setDetail(event.target.value)} /></label>
      <div className="mt-4">
        <span className="block text-sm font-semibold">{t("reports.evidence")}</span>
        <FileDropZone
          accept=""
          className="mt-2 min-h-28 p-4"
          disabled={busy || evidence.length + evidenceFailures.length >= 5}
          hint={t("reports.dragEvidence")}
          multiple
          title={uploading ? t("reports.uploading") : t("reports.addEvidence")}
          onFiles={(files) => void uploadEvidenceFiles(files)}
        />
        <div className="mt-3 grid gap-2">
          {uploading && <p role="status">{progress}</p>}
          {evidence.map((item) => (
            <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-sm" key={item.id}>
              <span className="min-w-0 truncate">{item.originalName} · {formatBytes(item.sizeBytes)}</span>
              <button className="text-[var(--red)]" disabled={busy} type="button" onClick={() => setEvidence((current) => current.filter((value) => value.id !== item.id))}>{t("common.delete")}</button>
            </div>
          ))}
          {evidenceFailures.map((item, index) => (
            <div className="rounded-md border border-[var(--red)] bg-[var(--panel)] px-3 py-2 text-sm text-[var(--red)]" key={`${item.originalName}-${index}`}>
              <strong className="block truncate">{item.originalName}</strong>
              <span>{item.message}</span>
              <button className="button-secondary focus-ring" type="button" onClick={() => void uploadEvidenceFiles([item.file], item)}>{t("common.retry")}</button>
              <button className="button-secondary focus-ring" type="button" onClick={() => setEvidenceFailures(current => current.filter(value => value !== item))}>{t("common.delete")}</button>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-5 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4 text-sm leading-6 text-[var(--muted)]">{t("reports.notice")}</p>
      </fieldset>
      </div>
      <footer className={dialogFooter}>
        {(message || evidenceFailures.length > 0) && <p role="alert" className="max-h-16 w-full overflow-auto text-sm text-[var(--red)] [overflow-wrap:anywhere]">{message || t("reports.someEvidenceFailed")}</p>}
        <button className="button-secondary focus-ring" type="button" disabled={busy} onClick={cancel}>{t("common.cancel")}</button>
        <Button variant="primary" busy={loading} disabled={uploading || !selectedReason || !!reasonError || !!evidenceFailures.length} type="submit">{t("reports.submit")}</Button>
      </footer>
    </form>}
  </PickerDialog>;
}

function ReportHistory({ token }: { token: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const pages = useHistoryPage(open, useCallback((cursor, signal) =>
    apiRequest<{ items: { id: string; status: string }[]; hasMore: boolean; nextCursor: string }>(
      "/api/v1/reports/me?limit=20" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""), { signal }, token),
  [token]), t("reports.loadFailed"));
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring cursor-pointer font-bold">{t("interaction.history")}</summary>
    {pages.message && <p role="alert">{pages.message} <button type="button" onClick={pages.retry}>{t("common.retry")}</button></p>}
    {pages.loading && <p role="status">{t("common.loading")}</p>}
    {pages.committed?.items.map(row => <p key={row.id}>{row.id} · {row.status}</p>)}
    {pages.hasPagination && <div className="flex gap-3">
      <button disabled={!pages.canGoBack} type="button" onClick={pages.previous}>{t("common.previous")}</button>
      <button disabled={!pages.canGoNext} type="button" onClick={pages.next}>{t("common.next")}</button>
    </div>}
  </details>;
}
