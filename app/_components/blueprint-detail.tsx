"use client";

import { TicketAction } from "./ticket-action";
import { ProgressBar } from "./ui/progress-bar";
import { pollDelay, scheduleVisible, terminalPollError } from "../_lib/job-polling.mts";
import { IconButton, IconLink } from "./ui/icon-button";
import Image from "next/image";
import { useLibraryReturn } from "./use-library-location";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";

import { PickerDialog } from "./picker-dialog";
import { csvCell } from "../_lib/blueprint-csv.mts";
import { retainBlueprintAssetIndex, type BlueprintDetailRecord, type BlueprintMaterial } from "../_lib/blueprint-api";
import { useAuthSnapshot } from "../_lib/auth";
import { FavoriteAction, useFavoriteStatus } from "./favorite-status";
import { useI18n } from "../_lib/i18n-provider";
import { loadOwnedResolvedContent, loadResolvedContent } from "../_lib/editor-api";
import { minecraftLocale, modExportAssetURL } from "../_lib/mod-export-api";
import { formatBytes } from "../_lib/oss-upload";
import { notifySite } from "../_lib/site-notice";
import { MarkdownRenderer } from "./markdown-renderer";
import { BlueprintRequiredMods, statusText } from "./blueprint-library";
import { FavoritePickerModal } from "./favorite-picker-modal";
import { CommentSection } from "./comment-section";
import { blueprintMaterialDetailsURL, BlueprintViewer } from "./blueprint-viewer";
import { UnifiedReportButton } from "./unified-report-dialog";
import { ProjectFollowButton } from "./project-follow-button";
import { ProjectEditorApplicationButton } from "./project-editor-application";
import { PageFeedback } from "./page-feedback";

export function BlueprintDetail({ publicId }: { publicId: string }) {
  const { token, user } = useAuthSnapshot();
  return <BlueprintDetailContent key={`${user?.id || "guest"}:${publicId}:${token}`} publicId={publicId} />;
}

function BlueprintDetailContent({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const library = useLibraryReturn("/blueprints", publicId, user?.id);
  const [record, setRecord] = useState<BlueprintDetailRecord | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [materialBusy, setMaterialBusy] = useState(false);
  const materialRequest = useRef<AbortController | null>(null);
  useEffect(() => () => materialRequest.current?.abort(), [publicId, locale, token]);
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [favoriteOpen, setFavoriteOpen] = useState(false);
  const favorites = useFavoriteStatus("blueprint", [publicId]);

  const loadGeneration = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const failures = useRef(0);
  const retryRequest = useRef<AbortController | null>(null);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => () => retryRequest.current?.abort(), []);
  const processing = Boolean(record && ["uploading", "queued", "processing"].includes(record.status));

  const load = useCallback(async (polling = false) => {
    if (polling && loadController.current) return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const generation = ++loadGeneration.current;
    try {
      const params = new URLSearchParams({ locale: minecraftLocale(locale) });
      const result = await apiRequest<BlueprintDetailRecord>(`/api/v1/blueprints/${encodeURIComponent(publicId)}?${params}`, { signal: controller.signal }, token);
      if (controller.signal.aborted) return;
      const content = result.canEdit && token
        ? await loadOwnedResolvedContent("blueprints", publicId, locale, token, "en-US", controller.signal).catch(() => undefined)
        : await loadResolvedContent(publicId, locale, "en-US", token, controller.signal).catch(() => undefined);
      const fields = content?.localization?.fields;
      if (controller.signal.aborted || generation !== loadGeneration.current) return;
      const localized = fields ? { ...result, title: fields.name || result.title, description: fields.contentMarkdown || result.description } : result;
      setRecord(previous => retainBlueprintAssetIndex(previous, localized));
      failures.current = 0;
      setNotFound(false);
      setLoadError("");
    } catch (error) {
      if (controller.signal.aborted || generation !== loadGeneration.current) return;
      if (terminalPollError(error)) {
        setRecord(null);
        materialRequest.current?.abort();
        if (error instanceof ApiError && error.status === 404) setNotFound(true);
        else setLoadError(cleanError(error));
        return -1;
      }
      setLoadError(cleanError(error));
      return pollDelay(++failures.current, error instanceof ApiError ? error.retryAfter : 0);
    } finally {
      if (loadController.current === controller) loadController.current = null;
    }
  }, [locale, publicId, token]);

  const cancelLoad = useCallback(() => {
    loadGeneration.current++;
    loadController.current?.abort();
    loadController.current = null;
  }, []);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(); });
    return () => { cancelled = true; cancelLoad(); };
  }, [cancelLoad, load, ready]);
  useEffect(() => {
    if (!processing || notFound) return;
    let stopped = false;
    let cancel = scheduleVisible(refresh, 3000);
    async function refresh() {
      const delay = await load(true);
      if (!stopped && delay !== -1) cancel = scheduleVisible(refresh, delay ?? 3000);
    }
    return () => { stopped = true; cancel(); };
  }, [load, notFound, processing]);

  const availableFormats = useMemo(() => new Set(record?.variants.filter((item) => item.status === "ready").map((item) => normalizeBlueprintFormat(item.format)) ?? []), [record?.variants]);

  const convertible = record?.status === "ready" || record?.status === "partial";

  async function retry() {
    if (!token || retryRequest.current || loadError || record?.status !== "failed" || !record.canEdit) return;
    const controller = new AbortController();
    retryRequest.current = controller;
    setRetrying(true);
    try {
      await apiRequest(`/api/v1/blueprints/${encodeURIComponent(publicId)}/retry`, { method: "POST", signal: controller.signal }, token);
      if (!controller.signal.aborted) await load();
    } catch (error) {
      if (!controller.signal.aborted) notifySite(cleanError(error), t("blueprints.title"), "danger");
    } finally {
      retryRequest.current = null;
      if (!controller.signal.aborted) setRetrying(false);
    }
  }

  async function showMaterials(csv = false) {
    if (!record || materialBusy) return;
    const controller = materialRequest.current = new AbortController();
    setMaterialBusy(true);
    try {
      let page = record;
      const materials = [...record.materials];
      while (page.materialsHasMore) {
        controller.signal.throwIfAborted();
        const offset = materials.length;
        if (!page.materials.length || offset > 8192) throw new Error();
        const query = new URLSearchParams({ locale: minecraftLocale(locale), materialLimit: String(page.materialLimit || 50), materialOffset: String(offset) });
        page = await apiRequest<BlueprintDetailRecord>("/api/v1/blueprints/" + encodeURIComponent(publicId) + "?" + query, { signal: controller.signal }, token);
        if (page.materialOffset !== offset || page.publishedRevisionId !== record.publishedRevisionId) throw new Error();
        materials.push(...page.materials);
      }
      if (controller.signal.aborted) return;
      setRecord(current => current === record ? { ...current, materials, materialsHasMore: false } : current);
      if (csv) exportMaterialsCSV(materials);
      else setMaterialsOpen(true);
    } catch {
      if (!controller.signal.aborted) notifySite(t("common.loadFailed"), t("blueprints.materials"), "danger");
    } finally {
      if (materialRequest.current === controller) { setMaterialBusy(false); materialRequest.current = null; }
    }
  }

  function exportMaterialsCSV(materials: BlueprintDetailRecord["materials"]) {
    if (!record) return;
    const rows = [[t("blueprints.materialName"), t("blueprints.materialId"), t("blueprints.materialCount")], ...materials.map((item) => [item.name || item.blockId, item.blockId, String(item.count)])];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${record.id}-materials.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (notFound) return <main className="grid min-h-[65vh] place-items-center px-4 text-center"><div><h1 className="text-3xl font-black">{t("blueprints.notFound")}</h1><Link className="button-primary focus-ring mt-6 inline-flex" href={library}>{t("blueprints.title")}</Link></div></main>;
  if (!record && loadError) return <PageFeedback tone="danger" title={t("blueprints.loadFailed")} description={loadError} action={<button className="button-secondary focus-ring" type="button" onClick={() => void load()}>{t("common.retry")}</button>} />;
  if (!record) return <main className="grid min-h-[65vh] place-items-center text-[var(--muted)]">{t("common.loading")}</main>;
  const visibleMaterials = record.materials.slice(0, 12);

  return <main className="min-h-screen overflow-x-hidden bg-[var(--background)] text-[var(--foreground)]">
    {loadError ? <p role="alert" className="mx-auto max-w-7xl p-4 text-[var(--red)]">{loadError}<button className="button-secondary focus-ring ml-3" type="button" onClick={() => void load()}>{t("common.retry")}</button></p> : null}
<header className="border-b border-[var(--line)] bg-[var(--panel)]"><div className="mx-auto max-w-7xl px-4 py-7"><div className="flex flex-wrap items-start justify-between gap-4"><div><Link className="text-sm font-bold text-[var(--accent)]" href={library}>{t("blueprints.title")}</Link><h1 className="mt-2 text-3xl font-black">{record.title}</h1><div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-[var(--muted)]"><code>{record.id}</code><span>{record.sourceFormat.toUpperCase()}</span><span className="font-bold text-[var(--accent)]">{statusText(t, record.status)}</span></div></div><div className="flex flex-wrap gap-2">{token ? <FavoriteAction title={record.title} value={favorites.value(publicId)} onClick={() => setFavoriteOpen(true)} /> : null}<UnifiedReportButton targetAuthor={record.uploader.username} targetId={publicId} targetSummary={record.title} targetType="blueprint" /><ProjectEditorApplicationButton canEdit={record.canEdit} projectId={publicId} projectName={record.title} projectType="blueprint" returnPath={`/blueprints/${publicId}`} />{record.canEdit ? <IconLink icon="edit" label={t("blueprints.edit")} href={`/blueprints/${publicId}/edit`} target="_blank" rel="noopener noreferrer" /> : null}</div></div>{favorites.notice}<dl className="mt-6 grid gap-4 sm:grid-cols-3"><Metric label={t("blueprints.dimensions")} value={record.size.join(" × ")} /><Metric label={t("blueprints.blocks")} value={record.blockCount.toLocaleString()} /><Metric label={t("blueprints.uploader")} value={record.uploader.username} /></dl><BlueprintRequiredMods mods={record.requiredMods} /></div></header>
    {processing ? <section className="mx-auto max-w-7xl px-4 py-8"><div className="surface rounded-lg border border-[var(--line)] p-6"><p className="font-bold">{t("blueprints.processing")}</p><div className="mt-4 h-1 overflow-hidden rounded bg-[var(--panel-subtle)]"><ProgressBar label={t("blueprints.processing")} /></div></div></section> : null}
    {record.status === "failed" ? <section className="mx-auto max-w-7xl px-4 py-8"><div className="rounded-lg border border-[var(--red)] p-6"><h2 className="text-xl font-black text-[var(--red)]">{t("blueprints.failed")}</h2><p className="mt-2 text-sm text-[var(--muted)]">{record.lastError}</p>{record.canEdit ? <button className="button-primary focus-ring mt-4" type="button" aria-busy={retrying} disabled={retrying || !!loadError} onClick={() => void retry()}>{t("blueprints.retry")}</button> : null}</div></section> : null}

    {record.renderAvailable ? <BlueprintViewer publicId={publicId} record={record} token={token} /> : null}

    <div className="mx-auto grid max-w-7xl gap-10 px-4 py-10 lg:grid-cols-[minmax(0,1fr)_360px]"><div className="min-w-0"><section><h2 className="text-2xl font-black">{t("blueprints.introduction")}</h2><div className="mt-4 border-t border-[var(--line)] pt-5"><MarkdownRenderer markdown={record.description} emptyText={t("blueprints.noIntroduction")} /></div></section><section className="mt-10"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-black">{t("blueprints.materials")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("blueprints.materialKinds", { count: record.materialCount ?? record.materials.length })}</p></div><button className="button-secondary focus-ring" type="button" disabled={materialBusy} onClick={() => void showMaterials(true)}>{t("blueprints.exportCSV")}</button></div><MaterialList items={visibleMaterials} />{(record.materialsHasMore || record.materials.length > visibleMaterials.length) ? <button className="button-secondary focus-ring mt-4 w-full" type="button" disabled={materialBusy} onClick={() => void showMaterials()}>{t("blueprints.showAllMaterials", { count: record.materialCount ?? record.materials.length })}</button> : null}</section></div>
      <aside className="space-y-8">
        <section>
          <h2 className="text-xl font-black">{t("blueprints.downloadFormats")}</h2>
          <div className="mt-3 grid gap-2">{record.variants.map((variant) => <div key={variant.id} className="surface rounded-lg border border-[var(--line)] p-4"><div className="flex items-start justify-between gap-2"><strong className="uppercase">{variant.format}</strong><div className="flex gap-1">{variant.original ? <Badge>{t("blueprints.original")}</Badge> : null}{variant.recommended ? <Badge>{t("blueprints.recommended")}</Badge> : null}</div></div><p className="mt-2 truncate text-xs text-[var(--muted)]">{variant.originalName} · {formatBytes(variant.sizeBytes)}</p>{variant.status === "ready" ? <TicketAction token={token} stamped fileName={variant.originalName}
            path={`/api/v1/blueprints/${encodeURIComponent(publicId)}/variants/${encodeURIComponent(variant.id)}/download`}>{t("blueprints.download")}</TicketAction> : null}</div>)}</div>
          {token && user ? <div className="mt-3 grid gap-2">
            {(["nbt", "schem", "litematic"] as const).map(format => (
              <ConversionAction key={format} format={format} publicId={publicId} actor={user.id} token={token}
                available={availableFormats.has(format)} enabled={convertible} load={load} />
            ))}
            {!convertible && availableFormats.size < 3 ? <p className="text-sm">{t("interaction.convertWait")}</p> : null}
          </div> : null}
        </section>
<section><h2 className="text-xl font-black">{t("blueprints.uploader")}</h2><Link className="mt-3 block border-y border-[var(--line)] py-4 font-bold text-[var(--accent)]" href={`/user/${record.uploader.id}`}>{record.uploader.username}<span className="mt-1 block text-xs font-normal text-[var(--muted)]">{t("blueprints.viewUploader")}</span></Link></section>
      </aside></div>
    <div className="mx-auto max-w-7xl px-4 pb-10"><div className="mb-4"><ProjectFollowButton publicId={publicId} /></div><CommentSection targetKey={publicId} targetType="blueprint" /></div>

    {materialsOpen ? <PickerDialog layout="form" aria-label={t("blueprints.materials")} className="max-w-5xl" onDismiss={() => setMaterialsOpen(false)}><header className="flex items-center justify-between gap-3 border-b border-[var(--line)] p-4"><div><h2 className="text-xl font-black">{t("blueprints.materials")}</h2><p className="text-sm text-[var(--muted)]">{t("blueprints.materialKinds", { count: record.materialCount ?? record.materials.length })}</p></div><IconButton icon="close" label={t("common.close")} onClick={() => setMaterialsOpen(false)} /></header><div className="min-h-0 overflow-y-auto p-4"><MaterialList items={record.materials} /></div></PickerDialog> : null}
    {favoriteOpen && token ? <FavoritePickerModal entityType="blueprint" entityPublicId={publicId} title={record.title} token={token} onClose={() => setFavoriteOpen(false)} onSaved={(selected) => { favorites.commit(publicId, selected); setFavoriteOpen(false); notifySite(t(selected ? "mods.notices.favorited" : "mods.notices.unfavorited"), t("blueprints.title"), "success"); }} /> : null}
  </main>;
}

function MaterialName({ material }: { material: BlueprintMaterial }) {
  const { t } = useI18n();
  const href = blueprintMaterialDetailsURL(material);
  const name = material.name || material.blockId;
  return href ? <Link className="block truncate font-bold hover:text-[var(--accent)]" href={href}>{name}</Link>
    : <span className="block [overflow-wrap:anywhere]">{name} <small>{t("interaction.noDetails")}</small></span>;
}

type Conversion = { jobId: string; started: number };

function readConversion(key: string): Conversion | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (typeof value?.jobId === "string" && Number.isFinite(value.started) && value.started <= Date.now()) return value;
  } catch { /* Storage can be disabled. Poll in memory in that case. */ }
  return null;
}

function ConversionAction({ actor, publicId, token, format, available, enabled, load }: {
  actor: string; publicId: string; token: string; format: string;
  available: boolean; enabled: boolean; load: (polling: boolean) => Promise<number | undefined>;
}) {
  const { t } = useI18n();
  const key = `blueprint-conversion:${actor}:${publicId}:${format}`;
  const [job, setJob] = useState(() => available ? null : readConversion(key));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const locked = useRef(false);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  useEffect(() => {
    if (available) {
      try { localStorage.removeItem(key); } catch { /* Optional persistence. */ }
      return;
    }
    if (!job) return;
    let cancelled = false;
    let delay = 1500;
    let cancel: () => void;
    async function poll() {
      await load(true);
      delay = Math.min(delay * 2, 15000);
      if (!cancelled) cancel = scheduleVisible(poll, delay);
    }
    cancel = scheduleVisible(poll, delay);
    const timeout = window.setTimeout(() => {
      cancelled = true;
      cancel();
      setMessage(t("interaction.checkConversion", { id: job.jobId }));
      setJob(null);
      try { localStorage.removeItem(key); } catch { /* Optional persistence. */ }
    }, Math.max(0, job.started + 180000 - Date.now()));
    return () => { cancelled = true; cancel(); clearTimeout(timeout); };
  }, [available, job, key, load, t]);

  function track(jobId: string) {
    const pending = { jobId, started: Date.now() };
    setJob(pending);
    try { localStorage.setItem(key, JSON.stringify(pending)); } catch { /* Keep polling in memory. */ }
  }
  async function convert() {
    if (locked.current || !enabled || available || job || cooldown) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await apiRequest<{ jobId?: string; status: string }>(`/api/v1/blueprints/${encodeURIComponent(publicId)}/convert`,
        { method: "POST", body: JSON.stringify({ format }) }, token);
      if (result.status === "ready") await load(false);
      else track(result.jobId || "");
    } catch (error) {
      if (error instanceof ApiError && error.code === "BLUEPRINT_CONVERSION_ALREADY_QUEUED") track("");
      else {
        setMessage(cleanError(error));
        if (error instanceof ApiError && error.retryAfter > 0) setCooldown(error.retryAfter);
      }
    } finally { locked.current = false; setBusy(false); }
  }

  if (available) return null;
  return <div>
    <button className="button-secondary focus-ring w-full" type="button" disabled={!enabled || busy || !!job || !!cooldown} onClick={convert}>
      {t("blueprints.convertTo", { format: format.toUpperCase() })}
      {cooldown ? t("commentFeedback.retryAfter", { seconds: cooldown }) : message ? " · " + t("common.retry") : null}
    </button>
    <p role="status" className="text-sm [overflow-wrap:anywhere]">{job ? `${t("blueprints.conversionQueuedNotice")} ${job.jobId}` : message}</p>
  </div>;
}

function MaterialList({ items }: { items: BlueprintMaterial[] }) {
  return <div className="mt-4 divide-y divide-[var(--line)] border-y border-[var(--line)]">{items.map((material) => <div key={material.state} className="flex items-center justify-between gap-4 py-3"><div className="flex min-w-0 items-center gap-3">{material.iconPath && material.sourceRevisionId ? <Image unoptimized alt="" className="h-10 w-10 shrink-0 object-contain [image-rendering:pixelated]" height={40} width={40} src={modExportAssetURL(material.sourceRevisionId, material.iconPath)} /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded bg-[var(--panel-subtle)] text-xs font-black">BL</span>}<div className="min-w-0"><MaterialName material={material} /><p className="mt-1 truncate font-mono text-xs text-[var(--muted)]">{material.blockId}</p></div></div><strong className="shrink-0 tabular-nums">× {material.count.toLocaleString()}</strong></div>)}</div>;
}

function Metric({ label, value }: { label: string; value: string }) { return <div><dt className="text-sm text-[var(--muted)]">{label}</dt><dd className="mt-1 text-lg font-black">{value}</dd></div>; }
function Badge({ children }: { children: React.ReactNode }) { return <span className="rounded bg-[var(--accent-soft)] px-2 py-1 text-[10px] font-black text-[var(--accent)]">{children}</span>; }
function normalizeBlueprintFormat(value: string) { const normalized = value.toLowerCase().replace(/^\./, ""); return normalized === "schematic" ? "schem" : normalized; }
function cleanError(error: unknown) { return error instanceof Error ? error.message : String(error); }
