"use client";

import { withVerifiedSession } from "../_lib/verified-session-write";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { computeFileSHA256 } from "../_lib/oss-upload";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { buildCatalogCategories, type UnifiedCatalogCategory } from "../_lib/mod-content-catalog.mts";
import {
  cancelModExportJob,
  cancelModExportUpload,
  confirmModExportMODIDMismatch,
  getActiveModExportJob,
  type SubmittedImportJob,
  ModExportJob,
  ModExportUploadProgress,
  retryModExportJob,
  uploadModExportPackage,
  waitForModExportJob,
} from "../_lib/mod-export-api";
import {
  claimUploadTask,
  withUploadOwnership,
  createPersistedModExportUploadTask,
  deletePersistedModExportUploadTask,
  modExportUploadTaskKey,
  uploadResumeIdentity,
  persistedModExportUploadTaskBelongsToSubject,
  type PersistedModExportUploadTask,
  readPersistedModExportUploadTask,
  updatePersistedModExportUploadTask,
} from "../_lib/mod-export-upload-store";
import { loadModContentSections, loadModContentTemplates, loadModContentVersions, type ModContentSection, type ModContentTemplate, type ModContentVersion } from "../_lib/mod-content-api";
import { ImportProgress } from "./import-progress";
import { useI18n } from "../_lib/i18n-provider";
import { IconFont } from "./iconfont";
import { FileDropZone } from "./file-drop-zone";
import { MODIDConfirmationCard } from "./modid-confirmation-card";

type Props = {
  siteId: string;
  token: string;
  canEdit: boolean;
};

export function ModCatalogData(props: Props) {
  const { user } = useAuthSnapshot();
  return <ModCatalogDataSession key={`${user?.id || "guest"}:${props.token}:${props.siteId}`} {...props} />;
}

function ModCatalogDataSession({ siteId, token, canEdit }: Props) {
  const { locale, t } = useI18n();
  const [contentVersions, setContentVersions] = useState<ModContentVersion[]>([]);
  const [contentSections, setContentSections] = useState<ModContentSection[]>([]);
  const [contentTemplates, setContentTemplates] = useState<ModContentTemplate[]>([]);
  const [contentVersionId, setContentVersionId] = useState("");
  const [message, setMessage] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);

  const loadCatalog = useCallback(async () => {
    const [versions, sections, templates] = await Promise.all([
      loadModContentVersions(siteId, token),
      loadModContentSections(siteId, token),
      loadModContentTemplates(siteId, token),
    ]);
    const catalogVersions = versions.filter((item) => item.status === "active");
    setMessage("");
    setContentVersions(catalogVersions);
    setContentSections(sections);
    setContentTemplates(templates);
    setContentVersionId((current) => catalogVersions.some((item) => item.publicId === current) ? current : catalogVersions[0]?.publicId ?? "");
  }, [siteId, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCatalog().catch((reason) => setMessage(errorText(reason, t("mods.exportImport.errors.load"))));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAttempt, loadCatalog, t]);

  const selectedSections = contentSections.filter((item) => item.versionPublicId === contentVersionId);
  const categories = useMemo(
    () => buildCatalogCategories(selectedSections, contentTemplates, locale, t),
    [contentTemplates, locale, selectedSections, t],
  );

  function openCategory(category: UnifiedCatalogCategory) {
    window.open(
      `/mods/${encodeURIComponent(siteId)}/data/sections/${encodeURIComponent(category.section.publicId)}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  if (!contentVersions.length && !canEdit && !message) return null;

  return <section className="space-y-4">
    <header className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] pb-3">
      <div className="min-w-0 flex-1"><h2 className="text-lg font-black">{t("mods.exportImport.catalogTitle")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("mods.exportImport.description")}</p></div>
      {canEdit ? <Link className="button-primary focus-ring" href={`/mods/${encodeURIComponent(siteId)}/data/edit`}>{t("mods.exportImport.importAction")}</Link> : null}
    </header>
    {message ? <p role="alert" className="rounded-lg border border-[var(--red)] p-3 text-sm font-bold text-[var(--red)]">{message}<button className="button-secondary focus-ring ml-3" type="button" onClick={() => setLoadAttempt(value => value + 1)}>{t("common.retry")}</button></p> : null}
    {contentVersions.length ? <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
      <strong className="text-sm">{t("mods.exportImport.dataVersion")}</strong>
      <select aria-label={t("mods.exportImport.dataVersion")} className="field min-w-56 flex-1 sm:max-w-md" value={contentVersionId} onChange={(event) => setContentVersionId(event.target.value)}>
        {contentVersions.map((item) => <option key={item.publicId} value={item.publicId}>{item.label}</option>)}
      </select>
    </div> : null}
    {categories.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{categories.map((category) => <UnifiedCategoryCard category={category} key={category.key} onClick={() => openCategory(category)} />)}</div> : <div className="rounded-lg border border-dashed border-[var(--line)] bg-[var(--panel)] p-8 text-center text-[var(--muted)]">{t("mods.exportImport.empty")}</div>}
  </section>;
}

function UnifiedCategoryCard({ category, onClick }: { category: UnifiedCatalogCategory; onClick: () => void }) {
  const { t } = useI18n();
  const content = <><span className="flex items-start gap-3"><span className={`grid h-10 w-10 shrink-0 place-items-center rounded-md text-xl ${category.tone}`}><IconFont name={category.icon} fallback={category.title.slice(0, 1).toUpperCase()} /></span><span className="min-w-0"><strong className="block text-lg">{category.title}</strong><small className="mt-2 block line-clamp-2 leading-6 text-[var(--muted)]">{category.description}</small></span></span><span className="mt-4 block text-xs font-bold text-[var(--muted)]">{t("mods.detail.entries", { count: category.count })}</span></>;
  const className = "focus-ring relative min-h-36 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 text-left transition-transform";
  return <button className={`${className} hover:-translate-y-0.5 hover:border-[var(--accent)]`} type="button" onClick={onClick}>{content}</button>;
}

export function ModExportImportModal({ siteId, subjectId, token, targetVersionId, targetVersionLabel, onClose, onImported, onBusyChange, inline = false, disabled = false }: { siteId: string; subjectId: string; token: string; targetVersionId: string; targetVersionLabel: string; onClose?: () => void; onImported: () => Promise<void>; onBusyChange?: (busy: boolean, hasOperation?: boolean) => void; inline?: boolean; disabled?: boolean }) {
  const { t } = useI18n();
  const { generation } = useAuthSnapshot();
  const [job, setJob] = useState<ModExportJob | null>(null);
  const [busy, setBusy] = useState(false);
  const importStarting = useRef(false);
  const cancelling = useRef(false);
  const [checkingRecovery, setCheckingRecovery] = useState(true);
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [statusReadFailed, setStatusReadFailed] = useState(false);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [error, setError] = useState("");
  const [upload, setUpload] = useState<ModExportUploadProgress | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [hasActiveTask, setHasActiveTask] = useState(false);
  const polling = useRef<AbortController | null>(null);
  const uploading = useRef<AbortController | null>(null);
  const activeTask = useRef<PersistedModExportUploadTask | null>(null);
  const completedParts = useRef(new Set<number>());
  const pageFile = useRef<File | undefined>(undefined);
  const [storageWarning, setStorageWarning] = useState("");
  const [watching, setWatching] = useState(false);
  const owned = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const persistenceQueue = useRef(Promise.resolve());
  const activeSubject = useRef(subjectId);
  const taskKey = useMemo(
    () => modExportUploadTaskKey(siteId, targetVersionId, subjectId),
    [siteId, subjectId, targetVersionId],
  );

  useEffect(() => () => {
    uploading.current?.abort();
    polling.current?.abort();
  }, []);
  useLayoutEffect(() => {
    const session = captureAuthenticatedSession(token, subjectId);
    const stop = () => {
      activeSubject.current = "";
      uploading.current?.abort();
      polling.current?.abort();
    };
    activeSubject.current = subjectId;
    session.signal.addEventListener("abort", stop, { once: true });
    return () => { session.signal.removeEventListener("abort", stop); stop(); };
  }, [subjectId, token, taskKey, generation]);
  // Reserve the workspace before the other importers can receive a file
  // selection. The initial recovery check may discover an existing writer.
  useLayoutEffect(() => {
    onBusyChange?.(busy || checkingRecovery, busy || hasActiveTask);
    return () => onBusyChange?.(false);
  }, [busy, checkingRecovery, hasActiveTask, onBusyChange]);
  useEffect(() => {
    const bus = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(taskKey);
    channel.current = bus;
    if (bus) bus.onmessage = ({ data }) => {
      if (!owned.current && data?.phase) setUpload(data);
    };
    return () => { channel.current = null; bus?.close(); };
  }, [taskKey]);

  async function exclusive(run: () => Promise<void>) {
    await withUploadOwnership(taskKey, async () => {
      assertCurrentSubject();
      owned.current = true;
      setWatching(false);
      try {
        await run();
      } finally {
        await persistenceQueue.current.catch(() => undefined);
        owned.current = false;
      }
    }, () => setWatching(true));
  }

  async function readLocal() {
    try {
      const persisted = await readPersistedModExportUploadTask(taskKey, subjectId);
      if (persisted) persisted.task = await claimUploadTask(persisted.task);
      return persisted;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      setStorageWarning(t("importReceipt.pageOnly"));
      return undefined;
    }
  }

  async function forgetTask() {
    const remote = activeTask.current;
    if (remote?.jobId && !remote.attempt) {
      // A remote job must be observable even if opening IndexedDB fails.
      // Only reconcile a matching receipt, never discard an unrelated upload.
      const saved = await readPersistedModExportUploadTask(taskKey, subjectId).catch(() => undefined);
      if (saved?.task.jobId === remote.jobId) {
        const claimed = await claimUploadTask(saved.task);
        await deletePersistedModExportUploadTask(taskKey, subjectId, claimed.attempt);
      }
    }
    if (!pageFile.current && activeTask.current?.attempt) {
      await deletePersistedModExportUploadTask(taskKey, subjectId, activeTask.current?.attempt);
    }
    pageFile.current = undefined;
    activeTask.current = null;
    setHasActiveTask(false);
  }

  function closeModal() {
    if ((busy || importStarting.current || cancelling.current) && !job) return;
    polling.current?.abort();
    onClose?.();
  }

  function persistTaskPatch(
    patch: Partial<Omit<PersistedModExportUploadTask, "key" | "subjectId" | "siteId" | "targetVersionId" | "createdAt">>,
  ) {
    const current = activeTask.current;
    if (!current || activeSubject.current !== subjectId || !persistedModExportUploadTaskBelongsToSubject(current, subjectId)) {
      return Promise.resolve();
    }
    activeTask.current = { ...current, ...patch, updatedAt: Date.now() };
    if (pageFile.current || !current.attempt) return Promise.resolve();
    const persistedPatch = { ...patch };
    persistenceQueue.current = persistenceQueue.current
      .catch(() => undefined)
      .then(() => {
        assertCurrentSubject();
        return updatePersistedModExportUploadTask(taskKey, subjectId, persistedPatch, current.attempt);
      });
    return persistenceQueue.current;
  }

  function assertCurrentSubject() {
    if (activeSubject.current !== subjectId || !captureAuthenticatedSession(token, subjectId).isCurrent()) {
      throw new DOMException("The authenticated account changed during upload recovery.", "AbortError");
    }
  }

  function readActiveJob() {
    const session = captureAuthenticatedSession(token, subjectId);
    return withVerifiedSession(token, session, () => getActiveModExportJob(siteId, targetVersionId, token, session.signal));
  }

  async function monitorJob(initialJob: SubmittedImportJob) {
    assertCurrentSubject();
    setRecoveryFailed(false);
    setStatusReadFailed(false);
    setJob("status" in initialJob ? initialJob : null);
    setUpload(null);
    await persistTaskPatch({ phase: "importing", jobId: initialJob.id });
    assertCurrentSubject();
    polling.current?.abort();
    polling.current = new AbortController();
    const completed = await waitForModExportJob(siteId, initialJob.id, token, (nextJob) => {
      if (activeSubject.current === subjectId) {
        setJob(nextJob);
        channel.current?.postMessage({ phase: "importing", percent: nextJob.progress });
      }
    }, polling.current.signal).catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === "AbortError") throw reason;
      if (activeSubject.current === subjectId) setStatusReadFailed(true);
      throw new Error(t("importReceipt.statusUnavailable", { id: initialJob.id }), { cause: reason });
    });
    assertCurrentSubject();
    if (completed.status === "confirmation_required") {
      setError("");
      setBusy(false);
      return;
    }
    if (completed.status === "failed") {
      const key = `mods.exportImport.jobErrors.${completed.errorCode}`;
      const translated = t(key);
      throw new Error(translated === key ? String(completed.errorDetail.message ?? completed.errorCode ?? t("mods.exportImport.errors.upload")) : translated);
    }
    if (completed.status === "cancelled") {
      await forgetTask();
      throw new Error(t("mods.exportImport.stages.cancelled"));
    }
    await forgetTask();
    await onImported();
  }

  async function runPersistedUpload(task: PersistedModExportUploadTask, file: File | undefined, initialDigest?: string) {
    assertCurrentSubject();
    if (!persistedModExportUploadTaskBelongsToSubject(task, subjectId)) {
      throw new DOMException("The persisted upload belongs to another account.", "AbortError");
    }
    activeTask.current = task;
    setHasActiveTask(true);
    completedParts.current = new Set(task.completedPartNumbers);
    uploading.current?.abort();
    uploading.current = new AbortController();
    const controller = uploading.current;
    const session = captureAuthenticatedSession(token, subjectId);
    const initialTicket = task.ticket;
    if (!task.sha256 && !initialTicket?.sha256) throw new Error(t("mods.exportImport.errors.upload"));
    const importedJob = await uploadModExportPackage(
      file,
      siteId,
      token,
      {
        targetVersionPublicId: targetVersionId,
        overwriteExistingImportData: task.overwriteExistingImportData,
      },
      (progress) => {
        if (activeSubject.current === subjectId) { setUpload(progress); channel.current?.postMessage(progress); }
      },
      {
        signal: AbortSignal.any([controller.signal, session.signal]),
        authorize: write => withVerifiedSession(token, session, write, controller.signal),
        allNamespacesMessage: t("mods.exportImport.namespaceScopeHint"),
        resumeTicket: initialTicket,
        initialDigest,
        expectedDigest: task.sha256,
        registration: task.completion,
        fileId: task.fileId,
        onConfirming: ticket => persistTaskPatch({ phase: "confirming", completion: { category: ticket.category, source: ticket.source } }),
        onRegistered: fileId => persistTaskPatch({ fileId, phase: "importing" }),
        completedPartNumbers: completedParts.current,
        onTicket: async (ticket) => {
          assertCurrentSubject();
          await persistTaskPatch({ ticket: uploadResumeIdentity(ticket) });
        },
        onPartComplete: (partNumber) => {
          if (activeSubject.current !== subjectId) return;
          completedParts.current.add(partNumber);
          void persistTaskPatch({ completedPartNumbers: [...completedParts.current].sort((left, right) => left - right) }).catch(() => controller.abort());
        },
      },
    );
    assertCurrentSubject();
    await monitorJob(importedJob);
  }

  useEffect(() => {
    let cancelled = false;
    const recoveryTimer = window.setTimeout(() => {
      if (cancelled) return;
      uploading.current?.abort();
      polling.current?.abort();
      activeTask.current = null;
      completedParts.current.clear();
      persistenceQueue.current = Promise.resolve();
      setHasActiveTask(false);
      setCheckingRecovery(true);
      setRecoveryFailed(false);
      setStatusReadFailed(false);
      setBusy(false);
      setJob(null);
      setUpload(null);
      setError("");
      void exclusive(async () => {
        const activeJob = await readActiveJob();
        if (cancelled) return;
        const persisted = activeJob ? undefined : await readLocal();
        if (cancelled) return;
        assertCurrentSubject();
        // An accepted receipt takes precedence over any subsequent job on the same version.
        if (persisted?.task.jobId) {
          activeTask.current = persisted.task;
          setHasActiveTask(true);
          setBusy(true);
          setOverwrite(persisted.task.overwriteExistingImportData);
          await monitorJob({ id: persisted.task.jobId });
          return;
        }
        if (activeJob) {
          const now = Date.now();
          activeTask.current = {
            key: taskKey,
            subjectId,
            siteId,
            targetVersionId,
            overwriteExistingImportData: activeJob.overwriteExistingImportData,
            phase: "importing",
            completedPartNumbers: [],
            jobId: activeJob.id,
            createdAt: now,
            updatedAt: now,
          };
          setHasActiveTask(true);
          setOverwrite(activeJob.overwriteExistingImportData);
          setBusy(true);
          setError("");
          await monitorJob(activeJob);
          return;
        }
        if (!persisted) return;
        activeTask.current = persisted.task;
        setHasActiveTask(true);
        completedParts.current = new Set(persisted.task.completedPartNumbers);
        setOverwrite(persisted.task.overwriteExistingImportData);
        setBusy(true);
        setError("");
        await runPersistedUpload(persisted.task, persisted.file);
      }).catch((reason) => {
        if (!cancelled) {
          setRecoveryFailed(true);
          setError(errorText(reason, t("mods.exportImport.errors.upload")));
        }
      }).finally(() => {
        if (cancelled) return;
        setCheckingRecovery(false);
        if (!cancelling.current) setBusy(false);
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(recoveryTimer);
      uploading.current?.abort();
      polling.current?.abort();
    };
    // Recovery restarts whenever the authenticated subject or target changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveryAttempt, siteId, subjectId, targetVersionId, taskKey, token, generation]);

  async function importFile(file?: File) {
    if (!file || disabled || busy || checkingRecovery || recoveryFailed || importStarting.current || cancelling.current || hasActiveTask) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setError(t("mods.exportImport.errors.zipOnly"));
      return;
    }
    importStarting.current = true;
    setBusy(true); setError(""); setJob(null); setUpload(null);
    try {
      const now = Date.now();
      assertCurrentSubject();
      const controller = new AbortController();
      uploading.current = controller;
      const sha256 = await computeFileSHA256(file, { signal: controller.signal });
      assertCurrentSubject();
      const task: PersistedModExportUploadTask = {
        sha256,
        attempt: crypto.randomUUID(),
        key: taskKey,
        subjectId,
        siteId,
        targetVersionId,
        overwriteExistingImportData: overwrite,
        phase: "uploading",
        completedPartNumbers: [],
        createdAt: now,
        updatedAt: now,
      };
      await exclusive(async () => {
        controller.signal.throwIfAborted();
        try {
          await createPersistedModExportUploadTask(task, file);
        } catch (reason) {
          if (reason instanceof DOMException && reason.name === "ConstraintError") {
            setRecoveryAttempt(value => value + 1);
            return;
          }
          pageFile.current = file;
          setStorageWarning(t(reason instanceof DOMException && reason.name === "QuotaExceededError" ? "importReceipt.quota" : "importReceipt.pageOnly"));
        }
        controller.signal.throwIfAborted();
        await runPersistedUpload(task, file, sha256);
      });
    } catch (reason) {
      if (activeSubject.current === subjectId && !(reason instanceof DOMException && reason.name === "AbortError")) setError(errorText(reason, t("mods.exportImport.errors.upload")));
    } finally {
      importStarting.current = false;
      if (activeSubject.current === subjectId && !cancelling.current) setBusy(false);
    }
  }

  async function resumeUpload() {
    if (disabled || busy || checkingRecovery || importStarting.current || cancelling.current) return;
    importStarting.current = true;
    setBusy(true); setError("");
    try {
      await exclusive(async () => {
        const acceptedId = activeTask.current?.jobId;
        if (acceptedId) {
          if (activeTask.current?.attempt && !pageFile.current) activeTask.current = await claimUploadTask(activeTask.current);
          await monitorJob({ id: acceptedId });
          return;
        }
        const current = await readActiveJob();
        assertCurrentSubject();
        if (current) { await monitorJob(current); return; }
        const persisted = pageFile.current && activeTask.current ? { file: pageFile.current, task: activeTask.current } : await readLocal();
        if (!persisted) throw new Error(t("mods.exportImport.errors.upload"));
        if (persisted.task.jobId) await monitorJob({ id: persisted.task.jobId });
        else await runPersistedUpload(persisted.task, persisted.file);
      });
    } catch (reason) {
      if (activeSubject.current === subjectId && !(reason instanceof DOMException && reason.name === "AbortError")) setError(errorText(reason, t("mods.exportImport.errors.upload")));
    } finally {
      importStarting.current = false;
      if (activeSubject.current === subjectId && !cancelling.current) setBusy(false);
    }
  }

  async function retryImport() {
    if (!job || disabled || busy || checkingRecovery || importStarting.current || cancelling.current) return;
    importStarting.current = true;
    setBusy(true); setError("");
    try {
      await exclusive(async () => {
        if (activeTask.current?.attempt && !pageFile.current) activeTask.current = await claimUploadTask(activeTask.current);
        const session = captureAuthenticatedSession(token, subjectId);
        await monitorJob(await withVerifiedSession(token, session, () => retryModExportJob(siteId, job.id, token)));
      });
    } catch (reason) {
      if (activeSubject.current === subjectId && !(reason instanceof DOMException && reason.name === "AbortError")) setError(errorText(reason, t("mods.exportImport.errors.retry")));
    } finally {
      importStarting.current = false;
      if (activeSubject.current === subjectId && !cancelling.current) setBusy(false);
    }
  }

  async function confirmMODIDMismatch() {
    if (!job?.modidConfirmationRequired || disabled || busy || checkingRecovery || importStarting.current || cancelling.current) return;
    importStarting.current = true;
    setBusy(true); setError("");
    try {
      await exclusive(async () => {
        if (activeTask.current?.attempt && !pageFile.current) activeTask.current = await claimUploadTask(activeTask.current);
        const session = captureAuthenticatedSession(token, subjectId);
        await monitorJob(await withVerifiedSession(token, session, () => confirmModExportMODIDMismatch(siteId, job, token)));
      });
    } catch (reason) {
      if (activeSubject.current === subjectId && !(reason instanceof DOMException && reason.name === "AbortError")) setError(errorText(reason, t("mods.exportImport.errors.retry")));
    } finally {
      importStarting.current = false;
      if (activeSubject.current === subjectId && !cancelling.current) setBusy(false);
    }
  }

  async function cancelImport() {
    if (cancelling.current) return;
    const currentTask = activeTask.current;
    if (!currentTask && !job) return;
    cancelling.current = true;
    uploading.current?.abort();
    polling.current?.abort();
    setBusy(true);
    setError("");
    try {
      const cancel = async () => {
        if (currentTask?.attempt && !pageFile.current) activeTask.current = await claimUploadTask(currentTask);
        const session = captureAuthenticatedSession(token, subjectId);
        const jobId = currentTask?.jobId || job?.id;
        if (jobId) {
          await withVerifiedSession(token, session, () => cancelModExportJob(siteId, jobId, token));
        } else if (currentTask?.ticket && !currentTask.completion) {
          await withVerifiedSession(token, session, () => cancelModExportUpload(siteId, currentTask.ticket!, token));
        }
        assertCurrentSubject();
        await forgetTask();
        completedParts.current.clear();
        setJob(null);
        setUpload(null);
        setError(t("mods.exportImport.stages.cancelled"));
      };
      // Queue behind our own aborted transfer before claiming the cancellation.
      if (owned.current) await navigator.locks.request("mcmods:" + taskKey, cancel);
      else await exclusive(cancel);
    } catch (reason) {
      if (activeSubject.current === subjectId && !(reason instanceof DOMException && reason.name === "AbortError")) setError(errorText(reason, t("mods.exportImport.errors.upload")));
    } finally {
      cancelling.current = false;
      if (activeSubject.current === subjectId && !cancelling.current) setBusy(false);
    }
  }

  const running = job?.status === "queued" || job?.status === "validating" || job?.status === "importing";
  const imported = job?.status === "ready" || job?.status === "partial";
  const stage = running ? job.currentStage || job.status : job?.status;

  const form = watching ? <div role="status" className="mt-4">
    {t("importReceipt.watching")} {upload?.percent ?? 0}%
    <button type="button" className="button-secondary focus-ring" onClick={() => setRecoveryAttempt(value => value + 1)}>{t("importReceipt.refresh")}</button>
  </div> : <>
    {storageWarning && <p role="status">{storageWarning}</p>}
    <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4"><input className="mt-1 h-4 w-4 accent-[var(--accent)]" type="checkbox" disabled={busy || checkingRecovery || recoveryFailed || disabled || hasActiveTask} checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)} /><span><strong className="block">{t("mods.exportImport.overwriteExisting")}</strong><small className="mt-1 block leading-5 text-[var(--muted)]">{t("mods.exportImport.overwriteExistingHint")}</small></span></label>
    <p className="mt-4 text-sm text-[var(--muted)]">{t("mods.exportImport.namespaceScopeHint")}</p>
    <FileDropZone
      accept=".zip,application/zip"
      className="mt-4 min-h-36 p-4 sm:min-h-44"
      disabled={busy || checkingRecovery || recoveryFailed || disabled || hasActiveTask}
      title={upload && !job ? t(`mods.exportImport.uploadPhases.${upload.phase}`) : t("mods.exportImport.drop")}
      hint={t("mods.exportImport.dropHint")}
      onFiles={([file]) => void importFile(file)}
      onRejected={() => setError(t("mods.exportImport.errors.zipOnly"))}
    />
    {upload && !job ? <ImportProgress label={t(`mods.exportImport.uploadPhases.${upload.phase}`)} percent={upload.percent} upload={upload} /> : null}
    {job && <>
      {running && <p className="mt-4 rounded-md bg-[var(--accent-soft)] p-3 text-sm">{t("mods.exportImport.importInBackground")}</p>}
      <ImportProgress label={t(`mods.exportImport.stages.${stage}`)} percent={job.progress} />
      {job.status === "confirmation_required" && <MODIDConfirmationCard busy={busy} job={job} onCancel={() => void cancelImport()} onConfirm={() => void confirmMODIDMismatch()} />}
      {imported && job.reviewRequired && <p className="mt-3 text-sm text-[var(--warning)]">{t("mods.exportImport.reviewNotice")}</p>}
    </>}
    {(busy || hasActiveTask) && !["ready", "partial", "failed", "cancelled"].includes(job?.status || "") ? <div className="mt-4 flex justify-end"><button className="button-secondary focus-ring text-[var(--red)]" type="button" onClick={() => void cancelImport()}>{t("common.cancel")}</button></div> : null}
    {error ? <div className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-[var(--red)] p-3 text-sm font-bold text-[var(--red)]"><p className="min-w-0 flex-1">{error}</p>{recoveryFailed && !statusReadFailed ? <button className="button-secondary focus-ring" disabled={busy || checkingRecovery} type="button" onClick={() => setRecoveryAttempt(value => value + 1)}>{t("common.retry")}</button> : job?.status === "failed" ? <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void retryImport()}>{t("mods.exportImport.retry")}</button> : hasActiveTask && (!job || running) ? <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void resumeUpload()}>{t(statusReadFailed ? "importReceipt.refresh" : "mods.exportImport.retry")}</button> : null}</div> : null}
  </>;
  if (inline) return <section className="mt-6"><h3 className="text-lg font-black">{t("mods.exportImport.modalTitle")}</h3><p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("mods.exportImport.targetDescription", { version: targetVersionLabel })}</p>{form}</section>;
  return <div className="fixed inset-0 z-[80] grid place-items-center bg-black/55 p-4" role="presentation" onMouseDown={closeModal}><div className="surface max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-[var(--line)] p-5 shadow-2xl" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}><header className="flex items-start justify-between gap-3"><div><h2 className="text-xl font-black">{t("mods.exportImport.modalTitle")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("mods.exportImport.modalDescription")}</p></div><button className="button-secondary focus-ring" disabled={busy && !job} type="button" onClick={closeModal}>{t("common.close")}</button></header><p className="mt-5 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm"><strong>{t("mods.exportImport.dataVersion")}：</strong>{targetVersionLabel}</p>{form}</div></div>;
}

function errorText(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}
