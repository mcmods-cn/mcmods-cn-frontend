"use client";

import { retryAt } from "../_lib/use-deadline";
import { scheduleVisible } from "../_lib/job-polling.mts";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  createFavoriteModpackExport,
  downloadFavoriteModpackExport,
  FavoriteModpackExportDetail,
  FavoriteModpackExportItem,
  FavoriteModpackExportPreview,
  FavoriteModpackExportStatus,
  FavoriteModpackExportTask,
  loadExportStatus,
  loadFavoriteModpackExport,
  loadFavoriteModpackExports,
  preflightFavoriteModpackExport,
  rebuildFavoriteModpackExportPreview,
} from "../_lib/favorite-api";
import { ApiError } from "../_lib/api";
import { formatBytes } from "../_lib/oss-upload";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { MinecraftVersionPicker } from "./minecraft-version-picker";
import { ChoiceSelect } from "./ui/choice-select";
import { minecraftLoaderCodeKey } from "../_lib/minecraft-version-selection.mts";

const packLoaders = [
  { value: "neoforge", label: "NeoForge" },
  { value: "fabric", label: "Fabric" },
  { value: "forge", label: "Forge" },
];
function loaderName(code: string) {
  return packLoaders.find(item => item.value === minecraftLoaderCodeKey(code))?.label ?? code;
}

type Props = {
  token: string;
  collectionId: string;
  collectionName: string;
  initialTaskId?: string;
};

export function FavoriteModpackExport(props: Props) {
  const { user } = useAuthSnapshot();
  return <FavoriteModpackExportSession key={`${user?.id || "guest"}:${props.token}:${props.collectionId}`} {...props} />;
}

function FavoriteModpackExportSession({ token, collectionId, collectionName, initialTaskId = "" }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<{ name: string; id: string; taskId: string; source: "current_collection" | "original_snapshot" }>();
  const activeCollectionId = origin?.id ?? collectionId;
  const reading = useRef<AbortController | null>(null);
  const automatic = useRef<AbortController | null>(null);
  const [writing, setWriting] = useState(false);
  const [history, setHistory] = useState<FavoriteModpackExportTask[]>([]);
  const [historyStatus, setHistoryStatus] = useState<FavoriteModpackExportStatus>("all");
  const [historyCursor, setHistoryCursor] = useState("");
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [minecraftVersions, setMinecraftVersions] = useState<string[]>([]);
  const [loader, setLoader] = useState("neoforge");
  const [preview, setPreview] = useState<FavoriteModpackExportPreview | null>(null);
  const [detail, setDetail] = useState<FavoriteModpackExportDetail | null>(null);
  const [unreadTaskId, setUnreadTaskId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [autoTask, setAutoTask] = useState("");
  const downloads = useRef(new Set<string>());
  const [downloadStates, setDownloadStates] = useState<Record<string, string>>({});
  const [pollError, setPollError] = useState<{ id: string; message: string }>();
  const [acceptedTaskId, setAcceptedTaskId] = useState("");
  const mutationInFlight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const node = dialog.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    node?.showModal();
    return () => {
      node?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (writing) dialog.current?.focus({ preventScroll: true });
  }, [writing]);

  useEffect(() => () => {
    reading.current?.abort();
    automatic.current?.abort();
  }, []);

  function resetContext() {
    automatic.current?.abort();
    setAutoTask("");
    setOrigin(undefined);
    setPreview(null);
    setDetail(null);
    setShowHistory(false);
    setError("");
    setUnreadTaskId("");
  }

  function close() {
    if (mutationInFlight.current) return;
    reading.current?.abort();
    setBusy(false);
    resetContext();
    setOpen(false);
    if (initialTaskId) {
      const url = new URL(window.location.href);
      if (url.searchParams.get("exportTask") === initialTaskId) {
        url.searchParams.delete("exportTask");
        window.history.replaceState(null, "", url);
      }
    }
  }

  async function read(action: (signal: AbortSignal) => Promise<void>) {
    if (mutationInFlight.current) return;
    reading.current?.abort();
    const request = new AbortController();
    reading.current = request;
    setBusy(true);
    setError("");
    try {
      await action(request.signal);
    } catch (reason) {
      if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const openTask = useCallback(async (id: string, signal: AbortSignal) => {
    const value = await loadFavoriteModpackExport(token, id, signal);
    signal.throwIfAborted();
    setDetail(value);
    setAcceptedTaskId(saved => saved === id ? "" : saved);
    setUnreadTaskId("");
  }, [token]);

  useEffect(() => {
    if (!initialTaskId) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setOpen(true);
      setUnreadTaskId(initialTaskId);
      void read(signal => openTask(initialTaskId, signal));
    });
    return () => { cancelled = true; reading.current?.abort(); };
  }, [initialTaskId, openTask]);

  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => {
      setPreview(null);
      setError(t("social.expired"));
    }, Math.min(2_147_483_647, Math.max(0, Date.parse(preview.expiresAt) - Date.now())));
    return () => window.clearTimeout(timer);
  }, [preview, t]);

  const hasOmissions = Boolean(preview && preview.skippedItemCount + preview.failedItemCount > 0);
  const selectedVersion = minecraftVersions[0] ?? "";

  async function inspect() {
    if (!selectedVersion || busy || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setWriting(true);
    setBusy(true);
    setPreview(null);
    setError("");
    setDetail(null);
    try {
      const next = origin?.source === "original_snapshot"
        ? await rebuildFavoriteModpackExportPreview(token, origin.taskId, origin.source)
        : await preflightFavoriteModpackExport(token, activeCollectionId, selectedVersion, loader);
      if (next.collectionId !== activeCollectionId || (origin && next.rebuildSource !== origin.source) || next.minecraftVersion !== selectedVersion || minecraftLoaderCodeKey(next.loader) !== loader) throw new Error(t("social.expired"));
      setPreview(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("favorites.modpackExport.preflightFailed"));
    } finally {
      mutationInFlight.current = false;
      setWriting(false);
      setBusy(false);
    }
  }

  async function createExport() {
    if (!preview || unreadTaskId || busy || mutationInFlight.current) return;
    if (preview.collectionId !== activeCollectionId || preview.minecraftVersion !== selectedVersion || minecraftLoaderCodeKey(preview.loader) !== loader
      || !(Date.parse(preview.expiresAt) > Date.now()) || preview.items.some(item => item.reasonCode === "REQUIRED_DEPENDENCY_UNRESOLVED")) {
      setPreview(null);
      setError(t("social.expired"));
      return;
    }
    mutationInFlight.current = true;
    setWriting(true);
    setBusy(true);
    setError("");
    let id = "";
    try {
      const result = await createFavoriteModpackExport(token, activeCollectionId, preview, preview.allowCompatibleOnly || hasOmissions);
      id = result.taskId;
      setAcceptedTaskId(id);
      setUnreadTaskId(id);
      setAutoTask(id);
      setPreview(null);
    } catch (reason) {
      if (reason instanceof ApiError && reason.code?.startsWith("MODPACK_EXPORT_PREVIEW_")) {
        setPreview(null);
        setError(t("social.expired"));
      } else setError(reason instanceof Error ? reason.message : t("favorites.modpackExport.createFailed"));
    } finally {
      mutationInFlight.current = false;
      setWriting(false);
      setBusy(false);
    }
    if (id && dialog.current?.open) await read(signal => openTask(id, signal));
  }

  async function changeHistoryStatus(status: FavoriteModpackExportStatus, cursor = "") {
    setHistoryStatus(status);
    if (!cursor) {
      setHistory([]);
      setHistoryHasMore(false);
    }
    await read(async signal => {
      const page = await loadFavoriteModpackExports(token, { status, cursor, signal });
      signal.throwIfAborted();
      setHistory(current => cursor ? [...new Map([...current, ...page.items].map(task => [task.id, task])).values()] : page.items);
      setHistoryCursor(page.nextCursor);
      setHistoryHasMore(page.hasMore && !!page.nextCursor);
    });
  }

  function showExportHistory() {
    resetContext();
    setShowHistory(true);
    return changeHistoryStatus(historyStatus);
  }

  function loadMoreHistory() {
    return changeHistoryStatus(historyStatus, historyCursor);
  }

  async function openHistoryTask(task: FavoriteModpackExportTask) {
    await read(signal => openTask(task.id, signal));
  }

  async function rebuildFromHistory(source: "current_collection" | "original_snapshot") {
    if (!detail || busy || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setWriting(true);
    setBusy(true);
    setError("");
    setPreview(null);
    setAutoTask("");
    try {
      const next = await rebuildFavoriteModpackExportPreview(token, detail.task.id, source);
      if (next.collectionId !== detail.task.collectionId || next.rebuildSource !== source) throw new Error(t("social.expired"));
      setMinecraftVersions([next.minecraftVersion]);
      setLoader(minecraftLoaderCodeKey(next.loader));
      setOrigin({ name: next.collectionName, id: next.collectionId, taskId: detail.task.id, source });
      setShowHistory(false);
      setUnreadTaskId("");
      setDetail(null);
      setPreview(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      mutationInFlight.current = false;
      setWriting(false);
      setBusy(false);
    }
  }

  const polledTaskID = detail?.task.id;
  const polledTaskStatus = detail?.task.status;
  useEffect(() => {
    if (!open || !polledTaskID || !["pending", "processing"].includes(polledTaskStatus || "")) return;
    let cancelled = false;
    const controller = new AbortController();
    let cancel: () => void;
    const refresh = async () => {
      let delay = 2500;
      try {
        const status = await loadExportStatus(token, polledTaskID, controller.signal);
        if (status.status === polledTaskStatus && status.reportVersion === detail?.task.reportVersion) {
          setPollError(undefined);
          return;
        }
        const next = await loadFavoriteModpackExport(token, polledTaskID, controller.signal);
        if (!cancelled) { setDetail(next); setPollError(undefined); }
      } catch (reason) {
        delay = Math.max(delay, retryAt(reason) - Date.now());
        if (!cancelled) setPollError({ id: polledTaskID, message: reason instanceof Error ? reason.message : String(reason) });
      } finally {
        if (!cancelled) cancel = scheduleVisible(refresh, delay);
      }
    };
    cancel = scheduleVisible(refresh, 1500);
    return () => {
      cancelled = true;
      controller.abort();
      cancel();
    };
  }, [polledTaskID, polledTaskStatus, detail?.task.reportVersion, open, token]);

  const downloadTask = useCallback(async (task: FavoriteModpackExportTask, signal?: AbortSignal) => {
    if (downloads.current.has(task.id)) return;
    downloads.current.add(task.id);
    setDownloadStates(states => ({ ...states, [task.id]: "loading" }));
    let result = "";
    try {
      await downloadFavoriteModpackExport(token, task.id, exportFilename(task), signal);
    } catch (reason) { if (!signal?.aborted) result = favoriteModpackExportDownloadErrorKey(reason); }
    finally {
      downloads.current.delete(task.id);
      setDownloadStates(states => ({ ...states, [task.id]: result }));
    }
  }, [token]);

  useEffect(() => {
    if (!open || !dialog.current?.open || !autoTask || autoTask !== detail?.task.id || !detail.downloadAvailable || detail.task.status !== "ready") return;
    const controller = new AbortController();
    automatic.current = controller;
    void downloadTask(detail.task, controller.signal);
    queueMicrotask(() => setAutoTask(""));
  }, [open, autoTask, detail, downloadTask]);

  const downloadState = detail && downloadStates[detail.task.id];
  const visibleError = error || (pollError?.id === detail?.task.id && pollError?.message)
    || (downloadState && downloadState !== "loading" && t(downloadState));

  return (
    <>
      <button
        className="button-primary focus-ring"
        type="button"
        onClick={() => {
          resetContext();
          setUnreadTaskId(acceptedTaskId);
          setOpen(true);
        }}
      >
        {t("favorites.modpackExport.open")}
      </button>
      {open ? (
        <dialog
          ref={dialog}
          tabIndex={-1}
          aria-busy={busy}
          aria-labelledby={titleId}
          className="surface fixed inset-0 m-auto max-h-[92vh] w-[calc(100%_-_1.5rem)] max-w-5xl overflow-y-auto overscroll-contain rounded-2xl p-4 [overflow-wrap:anywhere] backdrop:bg-black/55 md:p-6"
          onKeyDown={event => {
            // A write disables all controls. Keep focus inside the modal until it completes.
            if (writing && event.key === "Tab") {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
          onCancel={(event) => { event.preventDefault(); close(); }}
          onClick={(event) => { if (event.currentTarget === event.target) close(); }}
        >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h2 className="text-xl font-black" id={titleId}>{t("favorites.modpackExport.title")}</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">{preview?.collectionName || detail?.task.packName || origin?.name || (showHistory ? t("favorites.modpackExport.history") : collectionName)}</p>
                {origin && <p>{t(origin.source === "original_snapshot" ? "favorites.modpackExport.rebuildOriginalSnapshot" : "favorites.modpackExport.rebuildCurrentCollection")}</p>}
              </div>
              <div className="flex gap-2">
                <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void showExportHistory()}>
                  {t("favorites.modpackExport.history")}
                </button>
                <button aria-label={t("common.close")} className="button-secondary focus-ring" type="button" disabled={writing} onClick={close}>
                  ×
                </button>
              </div>
            </div>

          <fieldset className="min-w-0" disabled={busy}>
            {busy && <p role="status">{t("common.loading")}</p>}
            {(origin || detail || unreadTaskId) && <button className="button-secondary focus-ring mt-2" type="button" onClick={resetContext}>{t("social.returnFolder", { name: collectionName })}</button>}
            {!detail && !showHistory && !unreadTaskId ? (
              <div className="mt-5 grid grid-cols-1 gap-4 text-sm font-semibold md:grid-cols-2">
                <fieldset className="contents" disabled={origin?.source === "original_snapshot"}>
                  <label className="grid min-w-0 gap-1">
                    {t("favorites.modpackExport.minecraftVersion")}
                    <MinecraftVersionPicker
                      multiple={false}
                      label={t("favorites.modpackExport.minecraftVersion")}
                      values={minecraftVersions}
                      onChange={values => {
                        setMinecraftVersions(values.slice(0, 1));
                        setError("");
                        setPreview(null);
                      }}
                    />
                  </label>
                  <ChoiceSelect name="packLoader" label={t("favorites.modpackExport.loader")} options={packLoaders}
                    value={loader} onChange={value => { setPreview(null); setError(""); setLoader(value); }} />
                </fieldset>
                <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2">
                  <p className="min-w-0 flex-1 basis-56 text-sm font-normal text-[var(--muted)]">{t("favorites.modpackExport.exactVersion")}</p>
                  <button className="button-primary focus-ring" disabled={!selectedVersion || busy} type="button" onClick={() => void inspect()}>
                    {busy ? t("common.loading") : t("favorites.modpackExport.preflight")}
                  </button>
                </div>
              </div>
            ) : null}

            {visibleError ? (
              <p aria-live="polite" className="mt-4 rounded-lg border border-[var(--red)] bg-[var(--danger-soft)] p-3 text-sm font-bold text-[var(--red)]">
                {visibleError}
              </p>
            ) : null}
            {unreadTaskId && !detail && !showHistory ? <div className="mt-4">
              <p>{unreadTaskId === acceptedTaskId ? t("favorites.modpackExport.savedTask", { id: unreadTaskId }) : unreadTaskId}</p>
              <button className="button-secondary focus-ring mt-2" disabled={busy} type="button" onClick={() => void read(signal => openTask(unreadTaskId, signal))}>{t("common.retry")}</button>
            </div> : null}
            {preview && !detail && !showHistory && !unreadTaskId ? <ExportPreview preview={preview} busy={busy} onCreate={() => void createExport()} /> : null}
            {showHistory && !detail ? (
              <ExportHistory
                busy={busy}
                failed={Boolean(error)}
                hasMore={historyHasMore}
                history={history}
                status={historyStatus}
                onBack={resetContext}
                onLoadMore={loadMoreHistory}
                onSelect={openHistoryTask}
                onStatusChange={changeHistoryStatus}
              />
            ) : null}
            {detail ? (
              <ExportResult
                busy={busy}
                detail={detail}
                downloading={downloadState === "loading"}
                onDownload={() => downloadTask(detail.task)}
                onRebuildCurrent={() => rebuildFromHistory("current_collection")}
                onRebuildOriginal={() => rebuildFromHistory("original_snapshot")}
              />
            ) : null}
            {detail?.hasMore && detail.nextCursor && <button className="button-secondary focus-ring" type="button" onClick={() => void read(async signal => {
              const next = await loadFavoriteModpackExport(token, detail.task.id, signal, detail.nextCursor);
              signal.throwIfAborted();
              setDetail({ ...next, items: [...detail.items, ...next.items] });
            })}>{t("social.more")}</button>}
          </fieldset>
        </dialog>
      ) : null}
    </>
  );
}

type ExportHistoryProps = {
  busy: boolean;
  hasMore: boolean;
  history: FavoriteModpackExportTask[];
  failed: boolean;
  status: FavoriteModpackExportStatus;
  onBack: () => void;
  onLoadMore: () => Promise<void>;
  onSelect: (task: FavoriteModpackExportTask) => Promise<void>;
  onStatusChange: (status: FavoriteModpackExportStatus) => Promise<void>;
};

function ExportHistory({ busy, hasMore, history, failed, status, onBack, onLoadMore, onSelect, onStatusChange }: ExportHistoryProps) {
  const { locale, t } = useI18n();
  const statuses: FavoriteModpackExportStatus[] = ["all", "pending", "processing", "ready", "failed", "expired", "cancelled"];
  return (
    <div className="mt-5 grid gap-3">
      <label className="grid max-w-xs gap-2 text-sm font-bold">
        {t("favorites.modpackExport.historyStatus")}
        <select className="field" disabled={busy} value={status} onChange={(event) => void onStatusChange(event.target.value as FavoriteModpackExportStatus)}>
          {statuses.map((value) => (
            <option key={value} value={value}>
              {value === "all" ? t("favorites.modpackExport.statusAll") : t(`favorites.modpackExport.status.${value}`)}
            </option>
          ))}
        </select>
      </label>
      {busy && history.length === 0 ? <p>{t("common.loading")}</p> : null}
      {!busy && !failed && history.length === 0 ? (
        <p className="py-10 text-center text-[var(--muted)]">{t("favorites.modpackExport.historyEmpty")}</p>
      ) : null}
      {history.map((task) => (
        <button
          className="focus-ring rounded-lg border border-[var(--line)] p-3 text-left hover:border-[var(--accent)]"
          key={task.id}
          type="button"
          onClick={() => void onSelect(task)}
        >
          <strong className="block">{task.packName} · {task.packVersion}</strong>
          <span className="mt-1 block text-sm text-[var(--muted)]">
            Minecraft {task.minecraftVersion} · {task.loader} {task.loaderVersion} · {t(`favorites.modpackExport.status.${task.status}`)} · {new Date(task.createdAt).toLocaleString(locale)}
          </span>
        </button>
      ))}
      <div className="flex flex-wrap justify-between gap-2">
        <button className="button-secondary focus-ring" type="button" onClick={onBack}>
          {t("common.back")}
        </button>
        {hasMore ? (
          <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void onLoadMore()}>
            {busy ? t("common.loading") : t("favorites.modpackExport.loadMoreHistory")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ExportPreview({ preview, busy, onCreate }: { preview: FavoriteModpackExportPreview; busy: boolean; onCreate: () => void }) {
  const { t } = useI18n();
  const successful = preview.items.filter((item) => item.resultType === "exported");
  const dependencies = preview.items.filter((item) => item.resultType === "auto_dependency");
  const omitted = preview.items.filter((item) => item.resultType === "skipped" || item.resultType === "failed");
  return (
    <div className="mt-4 grid grid-cols-1 gap-3">
      <p role="status" className={`rounded-lg p-3 text-sm font-semibold tabular-nums ${omitted.length || !successful.length ? "bg-[var(--warning-soft)] text-[var(--warning)]" : "bg-[var(--accent-soft)] text-[var(--accent)]"}`}>
        Minecraft {preview.minecraftVersion} · {loaderName(preview.loader)} {preview.loaderVersion} ·{" "}
        {t("favorites.modpackExport.compatibility", { count: preview.exportedModCount, total: preview.collectionItemCount })}
      </p>
      <SummaryGrid values={[
        [t("favorites.modpackExport.collectionItems"), preview.collectionItemCount],
        [t("favorites.modpackExport.exported"), preview.exportedModCount],
        [t("favorites.modpackExport.dependencies"), preview.autoDependencyCount],
        [t("favorites.modpackExport.skipped"), preview.skippedItemCount],
        [t("favorites.modpackExport.failed"), preview.failedItemCount],
      ]} />
      <ExportItemGroup items={successful} title={t("favorites.modpackExport.exportedItems")} />
      <ExportItemGroup items={dependencies} title={t("favorites.modpackExport.autoDependencies")} />
      <ExportItemGroup items={omitted} title={t("favorites.modpackExport.omittedItems")} />
      {successful.length === 0 ? (
        <p className="text-sm font-bold text-[var(--red)]">{t("favorites.modpackExport.noCompatibleMods")}</p>
      ) : null}
      <div className="flex justify-end">
        <button className="button-primary focus-ring" disabled={busy || omitted.some(item => item.reasonCode === "REQUIRED_DEPENDENCY_UNRESOLVED") || successful.length === 0} type="button" onClick={onCreate}>
          {preview.allowCompatibleOnly || preview.failedItemCount + preview.skippedItemCount > 0 ? t("favorites.modpackExport.exportCompatible") : t("favorites.modpackExport.create")}
        </button>
      </div>
    </div>
  );
}

function ExportResult({
  busy,
  detail,
  downloading,
  onDownload,
  onRebuildCurrent,
  onRebuildOriginal,
}: {
  busy: boolean;
  detail: FavoriteModpackExportDetail;
  downloading: boolean;
  onDownload: () => Promise<void>;
  onRebuildCurrent: () => Promise<void>;
  onRebuildOriginal: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [copyError, setCopyError] = useState("");
  const groups = useMemo(() => ({
    exported: detail.items.filter((item) => item.resultType === "exported"),
    dependencies: detail.items.filter((item) => item.resultType === "auto_dependency"),
    skipped: detail.items.filter((item) => item.resultType === "skipped"),
    failed: detail.items.filter((item) => item.resultType === "failed"),
  }), [detail.items]);
  async function copyFailed() {
    setCopyError("");
    try { await navigator.clipboard.writeText(groups.failed.map(item => item.sourceProjectName).join("\n")); }
    catch { setCopyError(t("common.copyFailed")); }
  }
  return (
    <div className="mt-6 grid gap-4">
      <div aria-live="polite" className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
        <strong className="text-lg">{t(`favorites.modpackExport.status.${detail.task.status}`)}</strong>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Minecraft {detail.task.minecraftVersion} · {detail.task.loader} {detail.task.loaderVersion}
        </p>
      </div>
      <SummaryGrid values={[
        [t("favorites.modpackExport.collectionItems"), detail.task.collectionItemCount],
        [t("favorites.modpackExport.exported"), detail.task.exportedModCount],
        [t("favorites.modpackExport.dependencies"), detail.task.autoDependencyCount],
        [t("favorites.modpackExport.skipped"), detail.task.skippedItemCount],
        [t("favorites.modpackExport.failed"), detail.task.failedItemCount],
        [t("favorites.modpackExport.fileSize"), formatBytes(detail.task.fileSize)],
        [t("favorites.modpackExport.finalFiles"), detail.task.finalFileCount],
      ]} />
      <div className="rounded-lg border border-[var(--line)] p-3 text-sm text-[var(--muted)]">
        <p><strong>{detail.task.packName}</strong> · {detail.task.packVersion}</p>
        <p>
          {new Date(detail.task.createdAt).toLocaleString(locale)} {detail.task.expiresAt ? `· ${t("favorites.modpackExport.expiresAt")} ${new Date(detail.task.expiresAt).toLocaleString(locale)}` : ""}
        </p>
        {detail.task.resultSha256 ? <p className="break-all font-mono text-xs">SHA-256 {detail.task.resultSha256}</p> : null}
      </div>
      <ExportItemGroup items={groups.exported} title={t("favorites.modpackExport.exportedItems")} />
      <ExportItemGroup items={groups.dependencies} title={t("favorites.modpackExport.autoDependencies")} />
      <ExportItemGroup items={groups.skipped} title={t("favorites.modpackExport.skippedItems")} />
      <ExportItemGroup items={groups.failed} title={t("favorites.modpackExport.failedItems")} />
      {copyError ? <p role="alert" className="text-sm font-bold text-[var(--danger)]">{copyError}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {groups.failed.length ? (
          <button
            className="button-secondary focus-ring"
            type="button"
            onClick={() => void copyFailed()}
          >
            {t("favorites.modpackExport.copyFailed")}
          </button>
        ) : null}
        <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void onRebuildCurrent()}>
          {t("favorites.modpackExport.rebuildCurrentCollection")}
        </button>
        <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void onRebuildOriginal()}>
          {t("favorites.modpackExport.rebuildOriginalSnapshot")}
        </button>
        {detail.downloadAvailable ? (
          <button
            className="button-primary focus-ring"
            type="button"
            disabled={downloading}
            onClick={() => void onDownload()}
          >
            {t("favorites.modpackExport.download")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function SummaryGrid({ values }: { values: Array<[string, string | number]> }) {
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
      {values.map(([label, value]) => (
        <div className="rounded-lg border border-[var(--line)] p-3" key={label}>
          <div className="text-xs font-bold text-[var(--muted)]">{label}</div>
          <div className="mt-1 text-xl font-black">{value}</div>
        </div>
      ))}
    </div>
  );
}

function ExportItemGroup({ items, title }: { items: FavoriteModpackExportItem[]; title: string }) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <details className="rounded-lg border border-[var(--line)]" open={items.some(item => item.resultType === "failed" || item.resultType === "skipped")}>
      <summary className="cursor-pointer p-3 font-black">{title} ({items.length})</summary>
      <div className="grid gap-2 border-t border-[var(--line)] p-3 md:grid-cols-2">
        {items.map((item, index) => (
          <article className="min-w-0 rounded-lg bg-[var(--panel-subtle)] p-3" key={`${item.sourceProjectId ?? item.modrinthProjectId ?? index}:${item.selectedFileName ?? item.reasonCode}`}>
            <h4 className="truncate font-bold">{item.sourceProjectName}</h4>
            {item.selectedVersionName ? <p className="mt-1 truncate text-sm">{item.selectedVersionName} · {item.selectedFileName}</p> : null}
            {item.sourceProjectId ? <p className="text-xs text-[var(--muted)]">MCMods {item.sourceProjectId}</p> : null}
            {item.modrinthProjectId ? <p className="text-xs text-[var(--muted)]">Modrinth {item.modrinthProjectId} · {item.modrinthVersionId}</p> : null}
            {item.fileSize ? <p className="text-xs text-[var(--muted)]">{formatBytes(item.fileSize)} · {item.releaseType}</p> : null}
            {item.dependencyOf?.length ? (
              <p className="mt-1 text-xs text-[var(--muted)]">
                {t("favorites.modpackExport.dependencySource")}: {item.dependencyOf.join("、")}
              </p>
            ) : null}
            {item.reasonCode ? (
              <p className="mt-1 text-sm font-bold text-[var(--red)]">
                {t(`favorites.modpackExport.reasons.${item.reasonCode}`)}{item.reasonDetail ? `: ${item.reasonDetail}` : ""}
              </p>
            ) : null}
            {item.sha1 ? (
              <details className="mt-2 text-xs text-[var(--muted)]">
                <summary className="cursor-pointer">{t("favorites.modpackExport.checksums")}</summary>
                <p className="mt-1 break-all font-mono">SHA-1 {item.sha1}</p>
                <p className="break-all font-mono">SHA-512 {item.sha512}</p>
              </details>
            ) : null}
          </article>
        ))}
      </div>
    </details>
  );
}

function exportFilename(task: FavoriteModpackExportDetail["task"]) {
  return `${task.packName}-${task.minecraftVersion}-${task.loader}.mrpack`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-");
}

function favoriteModpackExportDownloadErrorKey(reason: unknown) {
  if (reason instanceof ApiError) {
    if (reason.code === "MODPACK_EXPORT_DOWNLOAD_EXPIRED" || reason.status === 410) {
      return "favorites.modpackExport.downloadExpired";
    }
    if (reason.status === 401 || reason.status === 403) {
      return "favorites.modpackExport.downloadForbidden";
    }
  }
  return "favorites.modpackExport.downloadFailed";
}
