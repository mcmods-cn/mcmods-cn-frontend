import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { ApiError, apiRequest } from "../_lib/api";
import { FileDropZone } from "./file-drop-zone";
import { useI18n } from "../_lib/i18n-provider";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import type { ModContentVersion } from "../_lib/mod-content-api";
import { ImportProgress } from "./import-progress";
import { captureAuthenticatedSession } from "../_lib/auth";
import { uploadUserFileToOSS } from "../_lib/oss-upload";
import { ModExportImportModal } from "./mod-catalog-data";
import {
  cancelModExportJob,
  confirmModExportMODIDMismatch,
  retryCatalogImportJob,
  type CatalogImportSource,
  type ModExportJob,
  type SubmittedImportJob,
  type ModExportUploadProgress,
  uploadEmbeddedIconCatalog,
  waitForCatalogImportJob,
} from "../_lib/mod-export-api";
import { MODIDConfirmationCard } from "./modid-confirmation-card";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { combineCatalogFiles } from "../_lib/combine-catalog-files.mts";

export type ImportSource = "" | "icon" | "exporter" | CatalogImportSource;
function errorText(value: unknown) {
  return value instanceof Error ? value.message : String(value);
}

export function ExporterImportPanel({
  siteId,
  subjectId,
  token,
  version,
  blocked,
  onImported,
  onBusyChange,
}: {
  siteId: string;
  subjectId: string;
  token: string;
  version: ModContentVersion;
  blocked: boolean;
  onImported: () => Promise<unknown>;
  onBusyChange: (source: ImportSource, busy: boolean, hasOperation?: boolean) => void;
}) {
  const notifyBusy = useCallback(
    (active: boolean, hasOperation?: boolean) => onBusyChange("exporter", active, hasOperation),
    [onBusyChange],
  );
  return (
    <ModExportImportModal
      disabled={blocked || version.status !== "active"}
      inline
      onBusyChange={notifyBusy}
      onImported={async () => {
        await onImported();
      }}
      siteId={siteId}
      subjectId={subjectId}
      targetVersionId={version.publicId}
      targetVersionLabel={version.label}
      token={token}
    />
  );
}

type StagedFile = { id: string; name: string; objectKey: string; scanStatus: string };
function stagedFiles(key: string): StagedFile[] {
  try {
    const parsed = JSON.parse(readBrowserStorage(key, true) || "[]");
    if (Array.isArray(parsed))
      return parsed.filter(
        (file) => file && ["id", "name", "objectKey", "scanStatus"].every((k) => typeof file[k] === "string"),
      );
  } catch {
    return [];
  }
  return [];
}

export function IconExportPanel({
  siteId,
  subjectId,
  token,
  version,
  blocked,
  onBusyChange,
}: {
  subjectId: string;
  siteId: string;
  token: string;
  version: ModContentVersion;
  blocked: boolean;
  onBusyChange: (source: ImportSource, busy: boolean) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(), []);
  const [message, setMessage] = useState("");
  const key = JSON.stringify(["staged-icon", subjectId, siteId, version.publicId]);
  const [files, setFiles] = useState(() => stagedFiles(key));
  function remember(next: StagedFile[]) {
    setFiles(next);
    writeBrowserStorage(key, JSON.stringify(next), true);
  }
  async function manage(file: StagedFile, remove: boolean) {
    if (
      busy ||
      transfer.current ||
      blocked ||
      (remove && !window.confirm(t("editorFlow.removeStaged", { name: file.name })))
    )
      return;
    const controller = new AbortController();
    transfer.current = controller;
    const session = captureAuthenticatedSession(token, subjectId);
    const signal = AbortSignal.any([controller.signal, session.signal]);
    setBusy(true);
    setMessage("");
    try {
      if (remove) {
        await withVerifiedSession(
          token,
          session,
          () =>
            apiRequest(
              "/api/v1/users/me/files",
              { method: "DELETE", signal, body: JSON.stringify({ objectKey: file.objectKey }) },
              token,
            ),
          signal,
        );
        signal.throwIfAborted();
        remember(stagedFiles(key).filter((item) => item.id !== file.id));
      } else {
        const result = await apiRequest<{ url: string }>(
          "/api/v1/users/me/files/presign",
          { method: "POST", body: JSON.stringify({ fileId: file.id }), signal },
          token,
        );
        signal.throwIfAborted();
        const url = new URL(result.url, location.origin);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error(t("common.loadFailed"));
        const a = document.createElement("a");
        a.href = url.href;
        a.download = file.name;
        a.rel = "noopener";
        a.target = "_blank";
        a.click();
      }
    } catch (cause) {
      if (!signal.aborted) setMessage(errorText(cause));
    } finally {
      transfer.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  const [upload, setUpload] = useState<ModExportUploadProgress | null>(null);
  useEffect(() => {
    onBusyChange("icon", busy);
    return () => onBusyChange("icon", false);
  }, [busy, onBusyChange]);
  async function uploadFile(file?: File) {
    if (!file || transfer.current || blocked || version.status !== "active") return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setMessage(t("modContent.iconImport.zipOnly"));
      return;
    }
    const controller = new AbortController();
    transfer.current = controller;
    onBusyChange("icon", true);
    setBusy(true);
    setMessage("");
    setUpload({ phase: "hashing", percent: 0 });
    try {
      const uploaded = await uploadUserFileToOSS(
        file,
        token,
        `iconexport:${siteId}:${version.publicId}:preserve`,
        (loaded, total, metrics) =>
          setUpload({ phase: "uploading", percent: total > 0 ? Math.round((loaded / total) * 100) : 0, ...metrics }),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      remember([
        { id: uploaded.id, name: file.name, objectKey: uploaded.objectKey, scanStatus: uploaded.scanStatus || "" },
        ...stagedFiles(key).filter((item) => item.id !== uploaded.id),
      ]);
      setMessage(t("editorFlow.staged"));
    } catch (reason) {
      if (!controller.signal.aborted) setMessage(errorText(reason));
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="mt-6">
      <h3 className="text-lg font-black">{t("modContent.iconImport.title")}</h3>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("editorFlow.stagedOnly")}</p>
      <Link href="/user?section=files" className="focus-ring underline">
        {t("user.fileManager")}
      </Link>
      {files.map((file) => (
        <article className="mt-3 grid gap-2 break-all rounded border border-[var(--line)] p-3" key={file.id}>
          <strong>{file.name}</strong>
          <code>
            {file.id} · {file.scanStatus}
          </code>
          <button
            type="button"
            disabled={busy}
            onClick={() => void manage(file, false)}
            className="button-secondary focus-ring"
          >
            {t("editorFlow.reuse")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void manage(file, true)}
            className="button-secondary focus-ring"
          >
            {t("common.delete")}
          </button>
        </article>
      ))}
      <FileDropZone
        accept=".zip,application/zip"
        className="mt-5 min-h-56 p-8"
        disabled={busy || blocked || version.status !== "active"}
        hint=".zip"
        title={busy ? t("modContent.iconImport.uploading") : t("modContent.iconImport.choose")}
        onFiles={(files) => void uploadFile(files[0])}
      />
      {upload && busy ? (
        <ImportProgress
          label={t(`mods.exportImport.uploadPhases.${upload.phase}`)}
          percent={upload.percent}
          upload={upload}
        />
      ) : null}
      {message ? <p className="mt-4 rounded-lg border border-[var(--line)] p-3 text-sm font-bold">{message}</p> : null}
    </section>
  );
}

export function EmbeddedIconImportPanel({
  siteId,
  subjectId,
  token,
  version,
  source,
  blocked,
  onImported,
  onBusyChange,
}: {
  siteId: string;
  subjectId: string;
  token: string;
  version: ModContentVersion;
  source: CatalogImportSource;
  blocked: boolean;
  onImported: () => Promise<unknown>;
  onBusyChange: (source: ImportSource, busy: boolean) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const receiptKey = JSON.stringify(["catalog-import", subjectId, siteId, version.publicId, source]);
  const [acceptedId, setAcceptedId] = useState(() => readBrowserStorage(receiptKey, true) || "");
  const [held, setHeld] = useState<File[]>([]);
  const [checked, setChecked] = useState("");
  const [previous, setPrevious] = useState(() => readBrowserStorage(receiptKey + ":previous", true) || "");
  const [jobs, setJobs] = useState<ModExportJob[]>([]);
  const [nextCursor, setNextCursor] = useState("");
  const [checking, setChecking] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(true);
  const [overwrite, setOverwrite] = useState(false);
  const [message, setMessage] = useState("");
  const [job, setJob] = useState<ModExportJob | null>(null);
  const [upload, setUpload] = useState<ModExportUploadProgress | null>(null);
  const polling = useRef<AbortController | null>(null);
  const transfer = useRef<AbortController | null>(null);
  const importerName = importSourceLabel(source);
  const supportsMultipleFiles = source === "iconrenderer" || source === "irr";
  const hintKey =
    source === "iconrenderer"
      ? "modContent.catalogImport.iconRendererHint"
      : source === "irr"
        ? "modContent.catalogImport.irrHint"
        : "modContent.catalogImport.hint";

  const accepted = (file: File) =>
    supportsMultipleFiles ? /\.(nd)?json$/i.test(file.name) : /\.json$/i.test(file.name);
  async function lookup(cursor = "") {
    if (checking || busy || blocked || inFlight.current) return;
    const controller = new AbortController();
    polling.current = controller;
    setChecking(true);
    try {
      const query = new URLSearchParams({
        source,
        targetVersionId: version.publicId,
        limit: "10",
        ...(cursor ? { cursor } : {}),
      });
      const result = await apiRequest<{ jobs: ModExportJob[]; hasMore: boolean; nextCursor: string }>(
        "/api/v1/mods/" + encodeURIComponent(siteId) + "/catalog-imports/active?" + query,
        { signal: controller.signal },
        token,
      );
      if (!controller.signal.aborted) {
        setJobs((current) => (cursor ? [...current, ...result.jobs] : result.jobs));
        setNextCursor(result.hasMore ? result.nextCursor : "");
      }
    } catch (cause) {
      if (!controller.signal.aborted) setMessage(errorText(cause));
    } finally {
      if (active.current) setChecking(false);
    }
  }
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      polling.current?.abort();
      transfer.current?.abort();
    };
  }, []);
  useEffect(() => {
    onBusyChange(source, busy);
    return () => onBusyChange(source, false);
  }, [busy, onBusyChange, source]);

  function clearReceipt(id: string) {
    const saved = readBrowserStorage(receiptKey, true);
    if (saved === id) writeBrowserStorage(receiptKey, "", true);
    setAcceptedId(saved && saved !== id ? saved : "");
  }

  function verifyWrite<T>(write: () => Promise<T>) {
    const session = captureAuthenticatedSession(token, subjectId);
    return withVerifiedSession(token, session, write, session.signal);
  }

  async function monitor(initialJob: SubmittedImportJob) {
    if (!active.current) return;
    writeBrowserStorage(receiptKey, initialJob.id, true);
    setAcceptedId(initialJob.id);
    setChecked("");
    setJob("status" in initialJob ? initialJob : null);
    setUpload(null);
    polling.current?.abort();
    polling.current = new AbortController();
    const completed = await waitForCatalogImportJob(
      siteId,
      initialJob.id,
      token,
      (value) => {
        if (active.current) setJob(value);
      },
      polling.current.signal,
    ).catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === "AbortError") throw reason;
      if (active.current) setChecked(initialJob.id);
      if (reason instanceof ApiError && [404, 410].includes(reason.status))
        throw new Error(t("editorFlow.expired") + " · " + initialJob.id);
      throw new Error(t("importReceipt.statusUnavailable", { id: initialJob.id }), { cause: reason });
    });
    if (!active.current) return;
    if (completed.status === "confirmation_required") {
      setMessage("");
      return;
    }
    clearReceipt(initialJob.id);
    if (completed.status === "failed")
      throw new Error(
        String(completed.errorDetail.message || completed.errorCode || t("modContent.catalogImport.failed")),
      );
    if (completed.status === "cancelled") throw new Error(t("modContent.catalogImport.cancelled"));
    const result =
      completed.status === "partial"
        ? [t("mods.exportImport.stages.partial"), completed.reviewRequired && t("mods.exportImport.reviewNotice")]
            .filter(Boolean)
            .join(" ")
        : t(completed.reviewRequired ? "modContent.catalogImport.reviewPending" : "modContent.catalogImport.complete");
    try {
      await onImported();
      if (active.current) setMessage(result);
    } catch (reason) {
      if (active.current) setMessage(`${result} ${errorText(reason)}`);
    }
  }

  async function uploadFile(files?: FileList | File[]) {
    const selectedFiles = Array.from(files || []);
    if (!selectedFiles.length || checking || inFlight.current || acceptedId || blocked || version.status !== "active")
      return;
    const existingReceipt = readBrowserStorage(receiptKey, true);
    if (existingReceipt) {
      setJob(null);
      setMessage("");
      setAcceptedId(existingReceipt);
      return;
    }
    if (
      selectedFiles.some((file) => !accepted(file)) ||
      (!supportsMultipleFiles && selectedFiles.length !== 1) ||
      selectedFiles.length > 8
    ) {
      setHeld(selectedFiles);
      setMessage(
        t(
          supportsMultipleFiles && selectedFiles.length > 8
            ? "editorFlow.batchSize"
            : supportsMultipleFiles
              ? "editorFlow.jsonLines"
              : "editorFlow.jsonSingle",
        ),
      );
      return;
    }
    const controller = new AbortController();
    const session = captureAuthenticatedSession(token, subjectId);
    const signal = AbortSignal.any([controller.signal, session.signal]);
    transfer.current = controller;
    inFlight.current = true;
    onBusyChange(source, true);
    setBusy(true);
    setMessage("");
    setJob(null);
    setUpload(null);
    try {
      const file = supportsMultipleFiles
        ? await combineCatalogFiles(selectedFiles, source, importerName, t, signal)
        : selectedFiles[0];
      setHeld([]);
      const initial = await uploadEmbeddedIconCatalog(
        file,
        siteId,
        token,
        source,
        {
          targetVersionPublicId: version.publicId,
          overwriteExistingImportData: overwrite,
        },
        setUpload,
        session,
        signal,
      );
      signal.throwIfAborted();
      await monitor(initial);
    } catch (reason) {
      if (!active.current) return;
      if (reason instanceof Error && !reason.cause) setHeld(selectedFiles);
      setUpload(null);
      if (!(reason instanceof DOMException && reason.name === "AbortError")) setMessage(errorText(reason));
    } finally {
      transfer.current = null;
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function retry() {
    if ((!acceptedId && !job) || checking || inFlight.current || blocked) return;
    inFlight.current = true;
    onBusyChange(source, true);
    setBusy(true);
    setMessage("");
    try {
      if (acceptedId) await monitor({ id: acceptedId });
      else if (job?.status === "failed" && job.actions?.includes("retry"))
        await monitor(await verifyWrite(() => retryCatalogImportJob(siteId, job.id, token)));
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) setMessage(errorText(reason));
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function confirmMODIDMismatch() {
    if (!job?.actions?.includes("confirm") || !job.modidConfirmationRequired || inFlight.current || blocked) return;
    inFlight.current = true;
    onBusyChange(source, true);
    setBusy(true);
    setMessage("");
    try {
      await monitor(await verifyWrite(() => confirmModExportMODIDMismatch(siteId, job, token)));
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) setMessage(errorText(reason));
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function cancelMODIDMismatch() {
    if (!job?.actions?.includes("cancel") || inFlight.current || blocked) return;
    inFlight.current = true;
    onBusyChange(source, true);
    setBusy(true);
    setMessage("");
    try {
      await verifyWrite(() => cancelModExportJob(siteId, job.id, token));
      clearReceipt(job.id);
      setJob(null);
      setMessage(t("modContent.catalogImport.cancelled"));
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  const progress = job?.progress ?? upload?.percent ?? 0;
  const phase = job
    ? t(`modContent.catalogImport.stages.${job.currentStage || job.status}`)
    : upload
      ? t(`mods.exportImport.uploadPhases.${upload.phase}`)
      : "";
  return (
    <section className="mt-6">
      <h3 className="text-lg font-black">{t("modContent.catalogImport.title", { importer: importerName })}</h3>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">
        {t("modContent.catalogImport.description", { importer: importerName, version: version.label })}
      </p>
      <ImportOverwriteChoice checked={overwrite} disabled={busy || blocked || !!acceptedId} onChange={setOverwrite} />
      <FileDropZone
        accept={supportsMultipleFiles ? ".json,.ndjson" : ".json"}
        className="mt-5 min-h-56 p-8"
        disabled={busy || checking || blocked || !!acceptedId || version.status !== "active"}
        hint={
          t(hintKey, { importer: importerName }) +
          " " +
          t(supportsMultipleFiles ? "editorFlow.jsonLines" : "editorFlow.jsonSingle") +
          (supportsMultipleFiles ? " " + t("editorFlow.batchSize") : "")
        }
        multiple={supportsMultipleFiles}
        title={
          busy
            ? t("modContent.catalogImport.processing")
            : t("modContent.catalogImport.choose", { importer: importerName })
        }
        onFiles={(files) => void uploadFile(files)}
      />
      {held.length > 0 && !acceptedId && (
        <div className="grid gap-2">
          {held.map((file, i) => (
            <p key={i} className="break-all">
              {file.name} {!accepted(file) && t("editorFlow.invalid")}
              <button
                type="button"
                className="focus-ring underline"
                onClick={() => setHeld(held.filter((_, index) => index !== i))}
              >
                {t("common.delete")}
              </button>
            </p>
          ))}
          <button
            type="button"
            className="button-secondary focus-ring"
            disabled={busy || held.some((file) => !accepted(file)) || held.length > (supportsMultipleFiles ? 8 : 1)}
            onClick={() => void uploadFile(held)}
          >
            {t("common.retry")}
          </button>
        </div>
      )}
      <div className="my-4 grid gap-2">
        <button
          type="button"
          className="button-secondary focus-ring"
          disabled={busy || checking}
          onClick={() => void lookup()}
        >
          {t("editorFlow.reconcile")}
        </button>
        {jobs.map((item) => (
          <button
            type="button"
            key={item.id}
            disabled={busy || checking || !!acceptedId}
            onClick={() => {
              setJob(null);
              setAcceptedId(item.id);
              writeBrowserStorage(receiptKey, item.id, true);
            }}
          >
            {t("editorFlow.reopenJob")} · {item.id} · {item.status}
          </button>
        ))}
        {nextCursor && (
          <button type="button" disabled={busy || checking} onClick={() => void lookup(nextCursor)}>
            {t("common.next")}
          </button>
        )}
        {acceptedId && checked === acceptedId && !busy && (
          <button
            type="button"
            className="button-secondary focus-ring"
            onClick={() => {
              if (!window.confirm(t("editorFlow.duplicateRisk"))) return;
              writeBrowserStorage(receiptKey + ":previous", acceptedId, true);
              setPrevious(acceptedId);
              clearReceipt(acceptedId);
              setMessage("");
              setJob(null);
              setHeld([]);
            }}
          >
            {t("editorFlow.release")}
          </button>
        )}
        {!acceptedId && previous && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setJob(null);
              setAcceptedId(previous);
              writeBrowserStorage(receiptKey, previous, true);
            }}
          >
            {t("editorFlow.reopenJob")} · {previous}
          </button>
        )}
      </div>
      {job || upload ? (
        <ImportProgress label={phase} percent={progress} upload={job ? undefined : (upload ?? undefined)} />
      ) : null}
      {job?.status === "confirmation_required" ? (
        <MODIDConfirmationCard
          busy={busy}
          job={job}
          onCancel={() => void cancelMODIDMismatch()}
          onConfirm={() => void confirmMODIDMismatch()}
        />
      ) : null}
      {message || (acceptedId && !busy && !job) ? (
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-[var(--line)] p-3 text-sm font-bold">
          <p className="min-w-0 flex-1">{message || t("importReceipt.statusUnavailable", { id: acceptedId })}</p>
          {acceptedId || job?.actions?.includes("retry") ? (
            <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => void retry()}>
              {t(acceptedId ? "importReceipt.refresh" : "mods.exportImport.retry")}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ImportOverwriteChoice({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
      <input
        className="mt-1 h-4 w-4 accent-[var(--accent)]"
        type="checkbox"
        disabled={disabled}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <strong className="block">{t("mods.exportImport.overwriteExisting")}</strong>
        <small className="mt-1 block leading-5 text-[var(--muted)]">
          {t("mods.exportImport.overwriteExistingHint")}
        </small>
      </span>
    </label>
  );
}

export function importSourceLabel(source: ImportSource | null) {
  switch (source) {
    case "exporter":
      return "mcmods_exporter";
    case "icon":
      return "IconExporter";
    case "iconrenderer":
      return "IconRenderer";
    case "letmeseesee":
      return "LetMeSeeSee (YourCode)";
    case "irr":
      return "IRR";
    default:
      return "";
  }
}
