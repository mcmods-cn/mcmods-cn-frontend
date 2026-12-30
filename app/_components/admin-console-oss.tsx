"use client";

import { SecretField } from "./ui/password-input";

import { Button, Badge } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { ossAccessDiagnostic, ossSaveDiagnostic, type OSSDiagnostic } from "../_lib/api-error.mts";
import { useLayoutEffect } from "react";
import { pollDelay, scheduleVisible, terminalPollError } from "../_lib/job-polling.mts";
import { pendingEdit } from "../_lib/editor-state.mts";
import { ReadStatus, usePanelRead } from "./admin-panel-read";
import { AdminPanelHeading, useAdminDirty } from "./admin-navigation";
import { OSSDiagnosticView, OSSLifecyclePanel } from "./admin-oss-lifecycle";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { captureAuthenticatedSession } from "../_lib/auth";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes, uploadBoundFile } from "../_lib/oss-upload";
import { EmptyState, InlineMessage, LogPage, LogRetentionConfig, LogRow, OSSConfig, OSSFile, RuntimeLogEntry, RuntimeLogResponse, cleanError, cleanOSSError, displayCell, defaultOSSConfig, formatDateTime, logCategoryTitle } from "./admin-console-shared";

function normalizeDownloadTTL(minutes: number) {
  return minutes > 0 ? Math.max(1, Math.min(minutes, 60)) : 10;
}

function ossConfigDraft({ allowedExtensions, ...config }: OSSConfig) {
  return {
    ...config,
    downloadUrlTtlMinutes: normalizeDownloadTTL(config.downloadUrlTtlMinutes),
    downloadUrlMode: "oss_presigned",
    extensionText: normalizeExtensionList(allowedExtensions).join(", "),
    accessKeySecret: "",
    securityToken: "", clearSecurityToken: false, restoreDefaultExtensions: false,
  };
}

function previewEndpoint(value: string, fallback: string) {
  const endpoint = value || fallback;
  return endpoint.startsWith("http://") || endpoint.startsWith("https://") ? endpoint : `https://${endpoint}`;
}

function splitExtensionText(value: string) {
  return normalizeExtensionList(value.split(/[\s,;，；]+/));
}

function normalizeExtensionList(values: string[] | undefined) {
  const fallback = defaultOSSConfig.allowedExtensions;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values ?? fallback) {
    let ext = String(value ?? "").trim().toLowerCase();
    if (!ext) continue;
    if (!ext.startsWith(".")) ext = `.${ext}`;
    if (!/^\.[a-z0-9_+-]+$/.test(ext)) continue;
    if (seen.has(ext)) continue;
    seen.add(ext);
    result.push(ext);
  }
  return result;
}

function isAllowedFileName(fileName: string, allowedExtensions: string[]) {
  const lowerName = fileName.toLowerCase();
  return normalizeExtensionList(allowedExtensions).some((ext) => lowerName.endsWith(ext));
}

const storageFields = ["enabled", "region", "endpoint", "publicEndpoint", "bucket", "accessKeyId", "useCName", "prefix",
  "downloadUrlTtlMinutes", "downloadUrlMode", "allowedExtensions", "hasAccessKeySecret", "hasSecurityToken"] as const;

function storageChanges(before: OSSConfig, next: OSSConfig) {
  return storageFields.filter(key => JSON.stringify(before[key]) !== JSON.stringify(next[key]));
}

function OSSConfigPanelV2({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => ossConfigDraft(defaultOSSConfig));
  const [message, setMessage] = useState("");
  const [loadedToken, setLoadedToken] = useState<string>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const savePending = useRef(false);
  const [base, setBase] = useState<OSSConfig>();
  const [latest, setLatest] = useState<OSSConfig>();
  const stored = latest ?? base;
  const dirty = !!base && JSON.stringify(draft) !== JSON.stringify(ossConfigDraft(base));
  const [uncertain, setUncertain] = useState(false);
  const [failure, setSaveError] = useState<OSSDiagnostic | ApiError>();
  const saveError = failure instanceof ApiError ? ossSaveDiagnostic(failure, t) : failure;
  const [cooling, setCooling] = useState(0);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(0), Math.min(2147483647, cooling * 1000));
    return () => clearTimeout(timer);
  }, [cooling]);
  useEffect(() => {
    if (saving || !(failure || latest)) return;
    const root = section.current;
    const target = root?.querySelector<HTMLElement>('[aria-describedby="oss-error"]:enabled') ?? root?.querySelector<HTMLElement>('#oss-error, [role="alert"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [failure, latest, saving]);
  function diagnostic(field?: OSSDiagnostic["field"]) {
    if (!saveError || saveError.field !== field) return null;
    return <OSSDiagnosticView id="oss-error" diagnostic={saveError} />;
  }
  function fieldStatus(field: OSSDiagnostic["field"]) {
    if (saveError?.field === field) return { "aria-invalid": true, "aria-describedby": "oss-error" };
  }
  useAdminDirty(dirty);

  async function compareStored() {
    if (savePending.current) return;
    savePending.current = true;
    setSaving(true);
    try {
      const session = captureAuthenticatedSession(token);
      const current = await apiRequest<OSSConfig>("/api/v1/admin/config/oss", { cache: "no-store", signal: session.signal }, token);
      if (session.isCurrent()) {
        setUncertain(false);
        setSaveError(undefined);
        if (current.revision !== base?.revision) conflict(current);
        else setMessage(t("editorFlow.ossUnchanged"));
      }
    } catch {
      setSaveError({ text: t("editorFlow.ossUnknown"), uncertain: true });
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }
  function accept(value: OSSConfig, keep = false) {
    const next = ossConfigDraft(value);
    if (keep && base) {
      const previous = ossConfigDraft(base);
      for (const key of [...storageFields.filter(key => key !== "allowedExtensions"), "extensionText"] as const) {
        if (key === "hasSecurityToken" || key === "hasAccessKeySecret") continue;
        if (draft[key] !== previous[key]) Object.assign(next, { [key]: draft[key] });
      }
    }
    setBase(value); setDraft(next); setLatest(undefined); setMessage(""); setSaveError(undefined);
  }
  function conflict(value: OSSConfig) {
    setLatest(value);
    setDraft(current => ({ ...current, accessKeySecret: "", securityToken: "", clearSecurityToken: false }));
    setMessage("");
  }
  const uploadEndpointPreview = previewEndpoint(draft.endpoint, "https://oss-cn-beijing.aliyuncs.com");
  const publicEndpointPreview = previewEndpoint(draft.publicEndpoint.trim(), uploadEndpointPreview);
  const objectPrefix = (draft.prefix || "mcmods").replace(/^\/+|\/+$/g, "");

  useEffect(() => {
    if (loadedToken === token) return;
    let cancelled = false;
    apiRequest<OSSConfig>("/api/v1/admin/config/oss", {}, token)
      .then((config) => {
        if (!cancelled) {
          setDraft(ossConfigDraft(config)); setBase(config); setLatest(undefined);
          setLoadedToken(token);
          setMessage("");
        }
      })
      .catch((error) => {
        if (!cancelled) setMessage(cleanOSSError(error, t));
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt, loadedToken, token, t]);

  async function save() {
    if (cooling || uncertain || !canWrite || !base || latest || loadedToken !== token || savePending.current) return;
    savePending.current = true;
    setSaving(true);
    setSaveError(undefined);
    setMessage("");
    let sent = false;
    try {
      // Hold the shared session lock from the baseline read through the PUT.
      // A server conflict also covers changes during its namespace checks.
      const session = captureAuthenticatedSession(token);
      await withVerifiedSession(token, session, async verify => {
        const current = await apiRequest<OSSConfig>("/api/v1/admin/config/oss", { cache: "no-store", signal: session.signal }, token);
        if (base.revision !== current.revision || storageChanges(base, current).length) { conflict(current); return; }
        if (!draft.restoreDefaultExtensions && draft.extensionText.split(/[\s,;，；]+/).some(ext => ext && !/^\.?[a-z0-9_+-]+$/i.test(ext))) {
          setSaveError({ text: t("adminUI.ossInvalidExt"), uncertain: false, field: "extensionText" }); return;
        }
        const payload = {
          revision: base.revision,
          enabled: draft.enabled,
          region: draft.region,
          endpoint: draft.endpoint,
          publicEndpoint: draft.publicEndpoint.trim(),
          bucket: draft.bucket,
          accessKeyId: draft.accessKeyId,
          accessKeySecret: draft.accessKeySecret,
          securityToken: draft.securityToken,
          useCName: draft.useCName,
          prefix: draft.prefix,
          downloadUrlTtlMinutes: draft.downloadUrlTtlMinutes,
          downloadUrlMode: draft.downloadUrlMode,
          clearSecurityToken: draft.clearSecurityToken,
          restoreDefaultExtensions: draft.restoreDefaultExtensions,
          allowedExtensions: draft.restoreDefaultExtensions ? undefined : splitExtensionText(draft.extensionText),
        };
        await verify();
        sent = true;
        const saved = await apiRequest<OSSConfig>(
          "/api/v1/admin/config/oss",
          { method: "PUT", signal: session.signal, body: JSON.stringify(payload) },
          token,
        );
        accept(saved);
        setMessage(t("admin.oss.configSaved"));
        try {
          const checked = await apiRequest<OSSConfig>("/api/v1/admin/config/oss", { cache: "no-store", signal: session.signal }, token);
          if (saved.revision !== checked.revision || storageChanges(saved, checked).length) conflict(checked);
          else { accept(checked); setMessage(t("admin.oss.configSaved")); }
        } catch (readError) { setMessage(t("admin.oss.configSaved") + " · " + cleanOSSError(readError, t)); }
      });
    } catch (error) {
      if (error instanceof ApiError && error.retryAfter > 0) setCooling(error.retryAfter);
      if (error instanceof ApiError && error.code === "OSS_CONFIG_CHANGED") {
        setDraft(current => ({ ...current, accessKeySecret: "", securityToken: "", clearSecurityToken: false }));
        try { conflict(await apiRequest<OSSConfig>("/api/v1/admin/config/oss", {}, token)); }
        catch (readError) {
          setUncertain(true);
          setSaveError({ ...ossSaveDiagnostic(error, t), text: t("adminUI.ossChanged") + " " + cleanOSSError(readError, t), uncertain: true });
        }
      } else if (!sent) {
        setSaveError({ text: cleanOSSError(error, t), uncertain: false });
      } else {
        const diagnostic = ossSaveDiagnostic(error, t);
        setUncertain(diagnostic.uncertain);
        setSaveError(error instanceof ApiError ? error : diagnostic);
      }
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }

  return (
    <section ref={section} className="min-w-0 space-y-4 [&_label]:min-w-0">
      {latest && base && <section className="surface grid min-w-0 gap-2 p-4 wrap-anywhere" role="alert" tabIndex={-1}>
        <strong>{t("admin.oss.changedFields")} · {t("admin.oss.reviewCredentials")}</strong>
        {storageChanges(base, latest).map(key => <p key={key}>{key}{key !== "accessKeyId" && key !== "endpoint" && key !== "publicEndpoint" && <> · {JSON.stringify(base[key])} → {JSON.stringify(latest[key])}</>}</p>)}
        <button type="button" className="button-secondary" onClick={() => accept(latest, true)}>{t("admin.ai.applyEdits")}</button>
        <button type="button" className="button-secondary" onClick={() => { if (window.confirm(t("admin.flow.discard"))) accept(latest); }}>{t("admin.ai.discardEdits")}</button>
      </section>}
      <div className="surface rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {base && <>
                <Badge tone={(latest ?? base).enabled ? "accent" : undefined}>
                  {t("editorFlow.ossCurrent")} · {t((latest ?? base).enabled ? "admin.oss.enabled" : "admin.oss.disabled")}
                </Badge>
                {stored?.bucketAccess?.state === "private" && <Badge>{t("admin.oss.connectedByPrivateBucket")}</Badge>}
                {stored?.useCName && <Badge>{t("admin.oss.cnameMode")}</Badge>}
              </>}
            </div>
            <p className="max-w-3xl text-sm text-[var(--muted)]">
              {t("admin.oss.configIntro")} <a className="target-link text-[var(--accent)] font-medium hover:underline" href="#oss-signing">{t("admin.oss.settingsLink")}</a>
            </p>
          </div>
          {canWrite && <Button variant="primary" busy={saving} disabled={loadedToken !== token || !!latest || !!cooling || checking}
            onClick={uncertain ? compareStored : save}>
            {t(uncertain ? "editorFlow.ossReload" : "admin.oss.saveConfig")}
          </Button>}
        </div>
        {diagnostic()}
        {stored?.enabled && stored.bucketAccess && stored.bucketAccess.state !== "private" &&
          <OSSDiagnosticView id="oss-access" diagnostic={ossAccessDiagnostic(stored.bucketAccess, t)} current />}
        {loadedToken === token && message && <InlineMessage text={message} />}

        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-semibold">{t("adminUI.ossDraft")}</summary>
          <div className="mt-2 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3">
            <div className="text-xs font-bold uppercase text-[var(--muted)]">{t("admin.oss.uploadEndpoint")}</div>
            <div className="mt-1 truncate font-mono text-sm">{uploadEndpointPreview}</div>
          </div>
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3">
            <div className="text-xs font-bold uppercase text-[var(--muted)]">{t("admin.oss.publicEndpoint")}</div>
            <div className="mt-1 truncate font-mono text-sm">{publicEndpointPreview}</div>
          </div>
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3">
            <div className="text-xs font-bold uppercase text-[var(--muted)]">Bucket</div>
            <div className="mt-1 truncate font-mono text-sm">{draft.bucket || t("admin.notConfigured")}</div>
          </div>
          <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3">
            <div className="text-xs font-bold uppercase text-[var(--muted)]">{t("admin.oss.temporaryUrl")}</div>
            <div className="mt-1 truncate text-sm font-semibold">{t("admin.oss.downloadModeOSSPresignedShort")}</div>
          </div>
          </div>
        </details>
      </div>

      {loadedToken !== token ? <div role="status" className="surface rounded-lg p-4"><p>{message || t("common.loading")}</p>{message ? <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setMessage(""); setLoadAttempt((value) => value + 1); }} /> : null}</div> : null}
      <fieldset disabled={!canWrite || loadedToken !== token || saving} className="grid min-w-0 grid-cols-1 gap-4">
      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="surface min-w-0 p-4 sm:p-5">
          <div className="mb-4">
            <h2 className="text-lg">{t("admin.oss.connection")}</h2>
            <p className="text-sm text-[var(--muted)]">{t("admin.oss.connectionDesc")}</p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 md:col-span-2">
              <input
                name="enabled" checked={draft.enabled}
                type="checkbox"
                onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))}
              />
              <span>
                <span className="block font-bold">{t("admin.oss.enableOSS")}</span>
                <span className="text-sm text-[var(--muted)]">{t("admin.oss.enableOSSDesc")}</span>
              </span>
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Region
              <input
                className="field"
                placeholder="cn-beijing…"
                value={draft.region} name="region" spellCheck={false} autoComplete="off"
                onChange={(event) => setDraft((current) => ({ ...current, region: event.target.value }))}
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Bucket
              <input
                className="field"
                placeholder="mcmods-cn…"
                value={draft.bucket} name="bucket" spellCheck={false} autoComplete="off"
                onChange={(event) => setDraft((current) => ({ ...current, bucket: event.target.value }))}
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold md:col-span-2">
              {t("admin.oss.uploadEndpoint")}
              <input
                className="field font-mono"
                placeholder="https://oss-cn-beijing.aliyuncs.com…"
                {...fieldStatus("endpoint")} type="url" inputMode="url" value={draft.endpoint} name="endpoint" spellCheck={false} autoComplete="off"
                onChange={(event) => setDraft((current) => ({ ...current, endpoint: event.target.value }))}
              />
              {diagnostic("endpoint")}
            </label>
            <div className="grid min-w-0 gap-1 text-sm md:col-span-2">
              <label className="font-semibold" htmlFor="oss-delivery">{t("admin.oss.publicEndpoint")}</label>
              <input
                id="oss-delivery"
                className="field font-mono"
                placeholder="https://oss-cn-beijing.aliyuncs.com…"
                aria-describedby="oss-delivery-help" {...fieldStatus("publicEndpoint")}
                type="url" inputMode="url" value={draft.publicEndpoint} name="publicEndpoint" spellCheck={false} autoComplete="off"
                onChange={(event) => setDraft((current) => ({ ...current, publicEndpoint: event.target.value }))}
              />
              <span id="oss-delivery-help" className="text-xs text-[var(--muted)]">{t("adminUI.lifecycle.delivery")}</span>
              {diagnostic("publicEndpoint")}
            </div>
            <label className="flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 md:col-span-2">
              <input
                name="useCName" checked={draft.useCName}
                type="checkbox"
                onChange={(event) => setDraft((current) => ({ ...current, useCName: event.target.checked }))}
              />
              <span>
                <span className="block font-bold">{t("admin.oss.useCName")}</span>
                <span className="text-sm text-[var(--muted)]">{t("admin.oss.useCNameDesc")}</span>
              </span>
            </label>
          </div>
        </div>

        <div className="surface min-w-0 p-4 sm:p-5">
          <div className="mb-4">
            <h2 className="text-lg">{t("admin.oss.credentials")}</h2>
            <p className="text-sm text-[var(--muted)]">{t("admin.oss.credentialsDesc")}</p>
          </div>
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-semibold">
              AccessKey ID
              <input
                className="field font-mono"
                value={draft.accessKeyId} name="accessKeyId" spellCheck={false} autoComplete="off"
                onChange={(event) => setDraft((current) => ({ ...current, accessKeyId: event.target.value }))}
              />
            </label>
            <div className="grid min-w-0 gap-1">
              <SecretField label="AccessKey Secret" aria-describedby="oss-secret-hint"
                value={draft.accessKeySecret} name="accessKeySecret" spellCheck={false} autoComplete="new-password"
                onChange={(event) => setDraft((current) => ({ ...current, accessKeySecret: event.target.value }))}
              />
              <span id="oss-secret-hint" className="text-xs font-normal text-[var(--muted)]">{draft.hasAccessKeySecret && t("admin.oss.secretPlaceholderSaved")}</span>
            </div>
            <div className="col-span-full grid min-w-0 gap-1">
              <SecretField label="SecurityToken / STS Token" aria-describedby="oss-token-hint"
                disabled={draft.clearSecurityToken} value={draft.securityToken} name="securityToken" spellCheck={false} autoComplete="new-password"
                onChange={(event) => setDraft((current) => ({ ...current, securityToken: event.target.value }))}
              />
              <span id="oss-token-hint" className="text-xs font-normal text-[var(--muted)]">{draft.hasSecurityToken ? t("admin.oss.tokenPlaceholderSaved") : t("admin.oss.tokenPlaceholderEmpty")}</span>
            </div>
            {draft.hasSecurityToken && <label className="col-span-full flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.clearSecurityToken}
              onChange={event => {
                if (!event.target.checked || window.confirm(t("adminUI.ossClear"))) setDraft({ ...draft, securityToken: "", clearSecurityToken: event.target.checked });
              }} /> {t("admin.oss.clearSTS")}</label>}
          </div>
        </div>
      </div>

      <div className="surface rounded-lg p-5">
        <div className="mb-4">
          <h2 className="text-lg">{t("admin.oss.storagePolicy")}</h2>
          <p className="text-sm text-[var(--muted)]">{t("admin.oss.storagePolicyDesc")}</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">
            {t("admin.oss.objectKeyPrefix")}
            <input
              className="field font-mono"
              placeholder="mcmods…"
              {...fieldStatus("prefix")} name="prefix" spellCheck={false} autoComplete="off" value={draft.prefix}
              onChange={(event) => setDraft((current) => ({ ...current, prefix: event.target.value }))}
            />
              {diagnostic("prefix")}
          </label>
          <label id="oss-signing" className="grid scroll-mt-24 gap-1 text-sm font-semibold">
            {t("admin.oss.downloadUrlMode")}
            <div className="field bg-[var(--panel-subtle)]" aria-readonly="true">
              {t("admin.oss.downloadModeOSSPresigned")}
            </div>
            <span className="text-xs font-normal text-[var(--muted)]">{t("admin.oss.downloadUrlModeDesc")}</span>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            {t("admin.oss.temporaryUrlMinutes")}
            <input
              className="field"
              min={1}
              max={60}
              type="number"
              value={draft.downloadUrlTtlMinutes}
              onChange={(event) => setDraft((current) => ({
                ...current,
                downloadUrlTtlMinutes: normalizeDownloadTTL(Number(event.target.value)),
              }))}
            />
          </label>
          <label className="grid gap-1 text-sm font-semibold md:col-span-2">
            {t("admin.oss.allowedExtensions")}
            <textarea
              className="field min-h-28 font-mono"
              disabled={draft.restoreDefaultExtensions} {...fieldStatus("extensionText")} name="extensionText" spellCheck={false} autoComplete="off" value={draft.extensionText}
              onChange={(event) => setDraft((current) => ({ ...current, extensionText: event.target.value }))}
            />
              {diagnostic("extensionText")}
            <span className="text-xs font-normal text-[var(--muted)]">{t("admin.oss.allowedExtensionsDesc")}</span>
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.restoreDefaultExtensions}
          onChange={event => setDraft({ ...draft, restoreDefaultExtensions: event.target.checked })} /> {t("admin.oss.restoreExtensions")}</label>
        <div className="mt-4 min-w-0 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm text-[var(--muted)]">
          {t("admin.oss.objectKeyExample")}
          {["text/c123abc/550e8400-e29b-41d4-a716-446655440000.webp", "releases/550e8400-e29b-41d4-a716-446655440000.jar"].map(path => {
            const key = objectPrefix + "/project/mods/m123abc/files/" + path;
            return <div className="my-2 min-w-0" key={path}>
              <code className="block text-[var(--foreground)] [overflow-wrap:anywhere]">{key.split("/").map((segment, i) =>
                <span key={i}>{i > 0 && <>/<wbr /></>}{segment}</span>)}</code>
              <IconButton icon="copy" label={t("admin.oss.copy") + " · " + path.split("/")[0]} onClick={async () => {
                try { await navigator.clipboard.writeText(key); setMessage(t("admin.oss.copy") + " ✓"); }
                catch { setMessage(key); }
              }} />
            </div>;
          })}
        </div>
      </div>

      </fieldset>
      {canWrite && loadedToken === token && <OSSLifecyclePanel token={token} disabled={saving || !!cooling} onBusy={setChecking} />}
    </section>
  );
}

type DownloadTicket = { url: string; expiresAt: string };
type ScanDraft = { note: string; status: string; version: string };
function scanVersion(file: OSSFile) {
  return JSON.stringify([file.storedSha256, file.scanStatus, file.updatedAt]);
}

type FilePage = { items: OSSFile[]; hasMore: boolean; nextCursor: string };

function OSSFilesPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [files, setFiles] = useState<OSSFile[]>([]);
  const [message, setMessage] = useState("");
  const [category, setCategory] = useState("project");
  const [source, setSource] = useState("admin");
  const config = usePanelRead<OSSConfig>("/api/v1/admin/config/oss", canWrite ? token : undefined);
  const allowedExtensions = config.value ? normalizeExtensionList(config.value.allowedExtensions) : [];
  const [scanDrafts, setScanDrafts] = useState<Record<string, ScanDraft>>({});
  const [uploadName, setUploadName] = useState("");
  const [listError, setListError] = useState<{ error: unknown; cursor: string }>();
  const [loaded, setLoaded] = useState(false);
  useAdminDirty(!!Object.keys(scanDrafts).length);
  const pinned = useRef(scanDrafts);
  useLayoutEffect(() => { pinned.current = scanDrafts; }, [scanDrafts]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [cursor, setCursor] = useState("");
  const [reading, setReading] = useState(false);
  const [tickets, setTickets] = useState<Record<string, DownloadTicket>>({});
  const [reviewReceipt, setReviewReceipt] = useState<LogRow>();
  const [reviewing, setReviewing] = useState(false);
  const reviewLock = useRef(false);
  const signing = useRef(new Set<string>());
  const uploadPending = useRef<AbortController | null>(null);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (next = "") => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    try {
      const page = await apiRequest<FilePage>("/api/v1/admin/oss/files" + (next ? "?cursor=" + encodeURIComponent(next) : ""), { signal: controller.signal }, token);
      if (controller.signal.aborted) return;
      const edits = new Set(Object.keys(pinned.current));
      setFiles(previous => {
        const rows = new Map(previous.filter(row => next || edits.has(row.id)).map(row => [row.id, row]));
        for (const row of page.items) rows.set(row.id, row);
        return [...rows.values()];
      });
      setListError(undefined);
      setLoaded(true);
      setCursor(page.hasMore ? page.nextCursor : "");
    } catch (error) {
      if (!controller.signal.aborted) setListError({ error, cursor: next });
    } finally { if (!controller.signal.aborted) setReading(false); }
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer); request.current?.abort(); uploadPending.current?.abort();
    };
  }, [canWrite, load, token, t]);

  useEffect(() => {
    const earliest = Math.min(...Object.values(tickets).map(ticket => Date.parse(ticket.expiresAt)));
    if (!Number.isFinite(earliest)) return;
    const timer = window.setTimeout(() => setTickets(current => Object.fromEntries(
      Object.entries(current).filter(([, ticket]) => Date.parse(ticket.expiresAt) > Date.now())
    )), Math.max(0, earliest - Date.now()));
    return () => window.clearTimeout(timer);
  }, [tickets]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || uploadPending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File)) {
      setMessage(t("admin.oss.selectFile"));
      return;
    }
    if (!isAllowedFileName(file.name, allowedExtensions)) {
      setMessage(t("admin.oss.fileTypeNotAllowed"));
      return;
    }
    const controller = new AbortController();
    uploadPending.current = controller; setUploadName(file.name); setProgress(0);
    setUploading(true);
    setMessage("");
    try {
      let reused = "";
      await uploadBoundFile(file, token, {
        root: "/api/v1/admin/oss/uploads", category, source, signal: controller.signal,
        onProgress: (loaded, total) => setProgress(Math.floor(100 * loaded / Math.max(1, total))), onReused: record => { reused = record.id; },
      });
      setMessage(reused ? t("admin.oss.fileReused", { id: reused }) : t("admin.oss.uploadSuccess"));
      form.reset();
      await load();
    } catch (error) {
      if (controller.signal.aborted) { setMessage(t("admin.oss.interrupted")); if (form.isConnected) await load(); }
      else setMessage(cleanOSSError(error, t, "upload"));
    } finally {
      uploadPending.current = null;
      setUploading(false);
    }
  }

  async function copyDownloadLink(fileId: string) {
    if (reviewLock.current || signing.current.has(fileId)) return;
    const session = captureAuthenticatedSession(token);
    if (!session.isCurrent()) return;
    signing.current.add(fileId);
    try {
      let result = tickets[fileId];
      if (!result || Date.parse(result.expiresAt) <= Date.now()) {
        result = await withVerifiedSession(token, session, () => apiRequest<DownloadTicket>("/api/v1/admin/oss/files/presign",
          { method: "POST", signal: session.signal, body: JSON.stringify({ fileId }) }, token));
        if (!session.isCurrent() || reviewLock.current) return;
        if (!result.url || !(Date.parse(result.expiresAt) > Date.now())) throw new Error(t("common.loadFailed"));
        setTickets(current => ({ ...current, [fileId]: result }));
      }
      try {
        await navigator.clipboard.writeText(result.url);
        setMessage(t("admin.oss.tempUrlCopied", { time: formatDateTime(result.expiresAt) }));
      } catch { setMessage(t("admin.oss.manualCopy")); }
    } catch (error) { setMessage(cleanOSSError(error, t)); }
    finally { signing.current.delete(fileId); }
  }

  async function refreshScan(file: OSSFile) {
    const session = captureAuthenticatedSession(token);
    if (!session.isCurrent()) return;
    try {
      const page = await apiRequest<FilePage>("/api/v1/admin/oss/files?fileId=" + encodeURIComponent(file.id),
        { signal: session.signal, cache: "no-store" }, token);
      const latest = page.items.find(row => row.id === file.id);
      if (!latest) throw new Error(t("common.loadFailed"));
      if (!session.isCurrent()) return;
      setFiles(rows => rows.map(row => row.id === file.id ? latest : row));
      setScanDrafts(current => current[file.id] ? { ...current, [file.id]: { ...current[file.id], version: "conflict" } } : current);
    } catch (reason) { if (session.isCurrent()) setMessage(cleanOSSError(reason, t)); }
  }

  async function review(event: FormEvent<HTMLFormElement>, file: OSSFile) {
    event.preventDefault();
    if (!canWrite || reviewLock.current || scanDrafts[file.id]?.version !== scanVersion(file)) return;
    const values = new FormData(event.currentTarget);
    const note = String(values.get("note")).trim(), status = String(values.get("status"));
    if (!note || new TextEncoder().encode(note).length > 1000) { setMessage(t("admin.oss.scanNote") + " · 1–1000 B"); return; }
    if (!window.confirm([file.originalName, file.id, file.scanStatus + " → " + status, note].join("\n"))) return;
    const session = captureAuthenticatedSession(token);
    reviewLock.current = true; setReviewing(true); setReviewReceipt(undefined); setMessage("");
    try {
      const receipt = await withVerifiedSession(token, session, (_, signal) =>
        apiRequest<{ id: string; scanStatus: string; status: string }>("/api/v1/admin/oss/files/" + encodeURIComponent(file.id) + "/scan",
          { method: "PATCH", signal, body: JSON.stringify({ status, note, expectedStoredSha256: file.storedSha256 || undefined }) }, token));
      if (receipt.id !== file.id || receipt.scanStatus !== status) throw new Error(t("common.loadFailed"));
      setScanDrafts(current => pendingEdit(current, file.id));
      setTickets({}); setMessage(receipt.id + " · " + receipt.scanStatus);
      setFiles(current => current.map(item => item.id === receipt.id ? { ...item, ...receipt } : item));
      // The scan log lists engine reports by internal numeric ID. Manual
      // dispositions are audited separately. Read back the public record.
      setReviewReceipt({ ...receipt, previousStatus: file.scanStatus, note });
      const page = await apiRequest<FilePage>("/api/v1/admin/oss/files?fileId=" + encodeURIComponent(file.id),
        { signal: session.signal, cache: "no-store" }, token);
      const updated = page.items.find(item => item.id === file.id);
      if (!updated) throw new Error(t("common.loadFailed"));
      setFiles(current => current.map(item => item.id === updated.id ? updated : item));
      setReviewReceipt({ ...receipt, previousStatus: file.scanStatus, note, currentStatus: updated.scanStatus, updatedAt: updated.updatedAt });
    } catch (error) {
      if (!session.isCurrent()) return;
      if (error instanceof ApiError && error.status === 409) {
        setTickets({});
        setScanDrafts(current => ({ ...current, [file.id]: { note, status, version: "" } }));
        await refreshScan(file);
      }
      setMessage(current => [current, cleanOSSError(error, t)].filter(Boolean).join(" · "));
    }
    finally { reviewLock.current = false; setReviewing(false); }
  }

  return (
    <section className="surface rounded-lg p-4">
      <div className="mb-4">
        <AdminPanelHeading>{t("admin.oss.filesTitle")}</AdminPanelHeading>
        <p className="text-sm text-[var(--muted)]">{t("admin.oss.filesDesc")}</p>
      </div>
      {canWrite && !config.value && <ReadStatus error={config.error} retry={config.refresh} />}
      {canWrite && <form className="mb-4 grid grid-cols-1 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_160px_160px_auto]" onSubmit={upload}>
        <fieldset className="contents" disabled={uploading}>
        <label>{t("adminUI.file")}<input className="field" accept={allowedExtensions.join(",")} name="file" required type="file" /></label>
        <label>{t("admin.oss.category")}<input className="field" name="category" autoComplete="off" spellCheck={false} value={category} onChange={(event) => setCategory(event.target.value)} /></label>
        <label>{t("adminUI.sourceFile")}<input className="field" name="source" autoComplete="off" spellCheck={false} value={source} onChange={(event) => setSource(event.target.value)} /></label>
        <button className="button-primary focus-ring" disabled={uploading || !allowedExtensions.length} type="submit">
          {uploading ? t("admin.oss.uploading") : t("admin.oss.uploadFile")}
        </button>
        </fieldset>
        {uploading && <div><progress aria-label={t("admin.oss.uploading") + " · " + uploadName} max={100} value={progress} /> {progress}%
          <button type="button" className="button-secondary" onClick={() => uploadPending.current?.abort()}>{t("common.cancel")}</button></div>}
      </form>}
      {reviewReceipt && <RowsPanel title={t("admin.oss.scan")} rows={[reviewReceipt]} />}
      {message ? <InlineMessage text={message} /> : null}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[960px] text-left text-sm">
          <thead className="text-[var(--muted)]">
            <tr>
              <th scope="col" className="border-b border-[var(--line)] py-2">{t("admin.oss.file")}</th>
              <th scope="col" className="border-b border-[var(--line)] py-2">{t("admin.oss.category")}</th>
              <th scope="col" className="border-b border-[var(--line)] py-2">{t("admin.oss.size")}</th>
              <th scope="col" className="border-b border-[var(--line)] py-2">{t("admin.oss.scan")}</th>
              <th scope="col" className="border-b border-[var(--line)] py-2">{t("admin.oss.uploadedAt")}</th>
              <th scope="col" className="border-b border-[var(--line)] py-2">{t("admin.oss.operation")}</th>
            </tr>
          </thead>
          <tbody>
            {files.map((file) => (
              <tr key={file.id}>
                <td className="border-b border-[var(--line)] py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{file.originalName || file.objectKey}</span>
                    {file.converted ? <span className="rounded-md bg-[var(--panel-subtle)] px-2 py-0.5 text-xs font-bold text-[var(--accent)]">{t("admin.oss.convertedToWebP")}</span> : null}
                  </div>
                  {file.converted ? <div className="mt-1 text-xs text-[var(--muted)]">{t("admin.oss.sourceFile")}: {file.sourceOriginalName}</div> : null}
                  <div className="font-mono text-xs text-[var(--muted)]">ID: {file.id}</div>
                  <div className="max-w-xl wrap-anywhere font-mono text-xs text-[var(--muted)]">{file.objectKey}</div>
                  {(file.storedSha256 || file.sha256) && <div className="max-w-xl wrap-anywhere font-mono text-xs text-[var(--muted)]">SHA-256 {file.storedSha256 || file.sha256}</div>}
                </td>
                <td className="border-b border-[var(--line)] py-2">{file.category}</td>
                <td className="border-b border-[var(--line)] py-2">
                  {file.converted ? (
                    <div className="space-y-1 text-xs">
                      <div>{t("admin.oss.sourceSize")}: <strong>{formatBytes(file.sourceSizeBytes ?? file.sizeBytes)}</strong></div>
                      <div>{t("admin.oss.storedSize")}: <strong>{formatBytes(file.sizeBytes)}</strong></div>
                    </div>
                  ) : formatBytes(file.sizeBytes)}
                </td>
                <td className="border-b border-[var(--line)] py-2">{file.scanStatus}
                  {canWrite && file.status !== "deleted" && <details>
                    <summary className="focus-ring cursor-pointer">{t("admin.oss.scan")}</summary>
                    <FileReviewForm file={file} reviewing={reviewing || reading} review={review} draft={scanDrafts[file.id]} retry={() => void refreshScan(file)}
                    update={draft => setScanDrafts(current => pendingEdit(current, file.id, draft))} />
                  </details>}
                </td>
                <td className="border-b border-[var(--line)] py-2">{formatDateTime(file.createdAt)}</td>
                <td className="border-b border-[var(--line)] py-2">
                  <IconButton icon="copy" label={t("admin.oss.copyTempUrl")} disabled={file.source === "report_evidence" || file.status === "deleted" || !(["clean", "trusted_generated"].includes(file.scanStatus)) || reviewing} onClick={() => void copyDownloadLink(file.id)} />
                  {tickets[file.id] && <label className="block">{formatDateTime(tickets[file.id].expiresAt)}
                    <input className="field" readOnly value={tickets[file.id].url} onFocus={event => event.target.select()} /></label>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {cursor && <button type="button" className="button-secondary" disabled={reading} onClick={() => void load(cursor)}>{t("admin.logs.loadMore")}</button>}
        {listError && !reading && <ReadStatus error={listError.error} retry={() => void load(listError.cursor)} />}
        {loaded && !listError && files.length === 0 && !reading ? <EmptyState text={t("admin.oss.noFiles")} /> : null}
      </div>
    </section>
  );
}

function FileReviewForm({ file, reviewing, review, draft, update, retry }: {
  retry: () => void;
  file: OSSFile; reviewing: boolean; review: (event: FormEvent<HTMLFormElement>, file: OSSFile) => Promise<void>;
  draft?: ScanDraft; update: (draft?: ScanDraft) => void;
}) {
  const { t } = useI18n();
  const statuses = ["pending", "clean", "rejected"].filter(status => status !== file.scanStatus);
  const version = scanVersion(file);
  const value = draft ?? { note: "", status: statuses[0], version };
  const stale = value.version !== version;
  function change(next: ScanDraft) {
    update(next.note || next.status !== statuses[0] ? next : undefined);
  }
  return <form className="grid min-w-48 gap-2" onSubmit={event => void review(event, file)}>
    <fieldset className="grid min-w-0 gap-2" disabled={reviewing}>
      {stale && <div role="alert">{t("drafts.revisionConflict")}
        {value.version ? <button type="button" className="button-secondary"
          onClick={() => change({ ...value, version, status: statuses.includes(value.status) ? value.status : statuses[0] })}>{t("admin.ai.applyEdits")}</button>
          : <button type="button" className="button-secondary" onClick={retry}>{t("common.retry")}</button>}
      </div>}
      <label>{t("adminUI.newStatus")}<select className="field" name="status" value={value.status} disabled={stale}
        onChange={event => change({ ...value, status: event.target.value })}>
        {statuses.map(status => <option key={status}>{status}</option>)}
      </select></label>
      <label>{t("admin.oss.scanNote")}<textarea className="field" required name="note" maxLength={1000}
        value={value.note} readOnly={stale} onChange={event => change({ ...value, note: event.target.value })} /></label>
      <button className="button-secondary" type="submit" disabled={stale}>{t("common.save")}</button>
      {draft && <button type="button" className="button-secondary" onClick={() => { if (window.confirm(t("common.discardChangesConfirm"))) update(); }}>{t("common.clear")}</button>}
    </fieldset>
  </form>;
}

function OSSRowsPanel({ token, title, endpoint }: { token: string; title: string; endpoint: string }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<LogRow[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    apiRequest<LogRow[]>(endpoint, {}, token)
      .then(setRows)
      .catch((error) => setMessage(cleanOSSError(error, t)));
  }, [endpoint, token, t]);
  return <RowsPanel title={title} rows={rows} message={message} />;
}

function LogsPanel({ token, title, category, canInspect }: { canInspect: boolean; token: string; title: string; category: string }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [level, setLevel] = useState("");
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState("100");
  const [applied, setApplied] = useState({ query: "", from: "", to: "", level: "", status: "", limit: 100 });
  const [readAttempt, setReadAttempt] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const displayTitle = logCategoryTitle(category, t) || title;
  const params = new URLSearchParams({ category, limit: String(applied.limit) });
  if (applied.query.trim()) params.set("q", applied.query.trim());
  if (applied.from) params.set("from", applied.from);
  if (applied.to) params.set("to", applied.to);
  if (applied.level) params.set("level", applied.level);
  if (applied.status) params.set("status", applied.status);
  const pageQuery = params.toString();
  const application = !["login_security", "permission_change", "file_upload"].includes(category);

  return (
    <section className="surface rounded-lg p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <AdminPanelHeading className="text-lg font-bold">{displayTitle}</AdminPanelHeading>
          <h2 className="text-base" id="log-filters">{t("adminUI.fields")}</h2>
          <p className="text-sm text-[var(--muted)]">{t("admin.logs.titleDesc")}</p>
        </div>
        <div className="flex items-center gap-2">
          <IconButton icon={filtersOpen ? "up" : "down"} label={t("adminUI.filterToggle")} expanded={filtersOpen}
            controls="admin-log-query" onClick={() => setFiltersOpen(!filtersOpen)} />
          <Button variant="primary" type="submit" form="admin-log-query">{t("admin.logs.query")}</Button>
        </div>
      </div>

      <form id="admin-log-query" aria-labelledby="log-filters" data-admin-filter="" className={filtersOpen ? "mb-4 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" : "hidden"} onSubmit={event => {
        event.preventDefault();
        setApplied({ query, from, to, level: application ? level : "", status: category === "permission_change" ? "" : status, limit: Number(limit) });
        setReadAttempt(current => current + 1);
      }}>
        <label>{t("common.search")}<input name="query" type="search" autoComplete="off" className="field" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("admin.logs.searchPlaceholder") + "…"} /></label>
        <label>{t("adminUI.from")}<input name="from" className="field" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>{t("adminUI.to")}<input name="to" className="field" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        {application && <label>{t("adminUI.level")}<select name="level" className="field" value={level} onChange={(event) => setLevel(event.target.value)}>
          <option value="">{t("admin.logs.allLevels")}</option>
          <option value="info">info</option>
          <option value="warn">warn</option>
          <option value="error">error</option>
        </select></label>}
        {category !== "permission_change" && <label>{t("admin.logs.status")}<input name="status" className="field" value={status} onChange={(event) => setStatus(event.target.value)} /></label>}
        <label>{t("adminUI.limit")}<input name="limit" className="field" required min={1} max={500} type="number" value={limit} onChange={event => setLimit(event.target.value)} /></label>
      </form>

      <LogResults key={JSON.stringify([token, pageQuery, readAttempt])} canInspect={canInspect} title={displayTitle} pageQuery={pageQuery} token={token} />
    </section>
  );
}

function LogResults({ title, pageQuery, token, canInspect }: { canInspect: boolean; title: string; pageQuery: string; token: string }) {
  const { t } = useI18n();
  const [page, setPage] = useState<LogPage>();
  const [readError, setReadError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const appendRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<LogPage>(`/api/v1/admin/logs?${pageQuery}`, { signal: controller.signal }, token)
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(error => { if (!controller.signal.aborted) setReadError(error); });
    return () => {
      controller.abort();
      appendRequest.current?.abort();
    };
  }, [pageQuery, token, attempt]);

  async function loadMoreLogs() {
    if (!page?.hasMore || !page.nextCursor || appendRequest.current) return;
    const controller = new AbortController();
    appendRequest.current = controller;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams(pageQuery);
      params.set("cursor", page.nextCursor);
      const result = await apiRequest<LogPage>(`/api/v1/admin/logs?${params}`, { signal: controller.signal }, token);
      if (controller.signal.aborted) return;
      setPage({ ...result, items: [...page.items, ...result.items] });
      setMessage("");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(cleanError(error));
    } finally {
      appendRequest.current = null;
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  if (readError) return <div role="alert">{cleanError(readError)}
    <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setReadError(undefined); setAttempt(n => n + 1); }} /></div>;
  if (!page) return <p role="status">{t("common.loading")}</p>;
  return <>
    <RowsPanel embedded inspect={canInspect ? { token, category: new URLSearchParams(pageQuery).get("category")! } : undefined} title={title} rows={page.items} message={message} />
    {page?.hasMore && (
      <div className="mt-4 flex justify-center">
        <button className="button-secondary focus-ring" disabled={loadingMore} type="button" onClick={() => void loadMoreLogs()}>
          {loadingMore ? t("admin.logs.loadingMore") : t("admin.logs.loadMore")}
        </button>
      </div>
    )}
  </>;
}

function RuntimeLogsPanel({ token, title }: { token: string; title: string }) {
  const { t } = useI18n();
  const [entries, setEntries] = useState<RuntimeLogEntry[]>([]);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [level, setLevel] = useState("");
  const [limit, setLimit] = useState(300);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [followTail, setFollowTail] = useState(true);
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const outputRef = useRef<HTMLDivElement>(null);

  const request = useCallback(async (afterId: number, signal: AbortSignal, source?: RuntimeLogResponse) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (afterId > 0) {
      params.set("afterId", String(afterId));
      if (source?.instanceId && source.bootId) {
        params.set("instanceId", source.instanceId); params.set("bootId", source.bootId);
      }
    }
    if (query.trim()) params.set("q", query.trim());
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (level) params.set("level", level);
    return apiRequest<RuntimeLogResponse>(`/api/v1/admin/runtime-logs?${params.toString()}`, { signal }, token);
  }, [from, level, limit, query, to, token]);

  useEffect(() => {
    const controller = new AbortController();
    let cancel: () => void;
    let cursor = 0;
    let failures = 0;
    let source: RuntimeLogResponse | undefined;
    let first = true;
    async function poll() {
      let delay = 2500;
      try {
        const result = await request(cursor, controller.signal, source);
        failures = 0;
        if (result.hasMore && !result.resetNeeded && result.lastId > cursor) delay = 100;
        source = result;
        if (controller.signal.aborted) return;
        if (first || result.resetNeeded) setEntries(result.items);
        else if (result.items.length) setEntries((current) => {
          const rows = new Map(current.map((entry) => [entry.id, entry]));
          for (const entry of result.items) rows.set(entry.id, entry);
          return [...rows.values()].slice(-limit);
        });
        cursor = result.lastId;
        first = false;
        setMessage("");
      } catch (error) {
        if (controller.signal.aborted) return;
        setMessage(cleanError(error));
        if (terminalPollError(error)) return;
        delay = pollDelay(++failures, error instanceof ApiError ? error.retryAfter : 0);
      }
      if (autoRefresh && !controller.signal.aborted) cancel = scheduleVisible(poll, delay);
    }
    cancel = scheduleVisible(poll, 300);
    return () => { controller.abort(); cancel(); };
  }, [autoRefresh, limit, refreshAttempt, request]);

  useEffect(() => {
    if (!followTail || !outputRef.current) return;
    outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [entries, followTail]);

  async function copyVisibleLogs() {
    try {
      await navigator.clipboard.writeText(entries.map((entry) => entry.line).join("\n"));
      setMessage(t("admin.runtimeLogs.copied"));
    } catch (error) {
      setMessage(cleanError(error));
    }
  }

  return (
    <section data-admin-filter className="surface rounded-lg p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <AdminPanelHeading className="text-lg font-bold">{title}</AdminPanelHeading>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.runtimeLogs.description")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <IconButton icon="copy" label={t("admin.runtimeLogs.copy")} onClick={() => void copyVisibleLogs()} />
          <IconButton icon="refresh" label={t("admin.runtimeLogs.refresh")} onClick={() => setRefreshAttempt(value => value + 1)} />
        </div>
      </div>

      <div data-admin-filter="" className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1.5fr_repeat(4,minmax(130px,0.6fr))]">
        <label>{t("common.search")}<input name="query" type="search" autoComplete="off" className="field" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("admin.runtimeLogs.searchPlaceholder") + "…"} /></label>
        <label>{t("adminUI.from")}<input name="from" className="field" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>{t("adminUI.to")}<input name="to" className="field" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <label>{t("adminUI.level")}<select name="level" className="field" value={level} onChange={(event) => setLevel(event.target.value)}>
          <option value="">{t("admin.logs.allLevels")}</option>
          <option value="info">info</option>
          <option value="warn">warn</option>
          <option value="error">error</option>
        </select></label>
        <label>{t("admin.runtimeLogs.limit")}<input name="limit" className="field" min={50} max={1000} type="number" value={limit} onChange={(event) => setLimit(Math.min(1000, Math.max(50, Number(event.target.value) || 300)))} /></label>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 font-semibold"><input checked={autoRefresh} type="checkbox" onChange={(event) => setAutoRefresh(event.target.checked)} />{t("admin.runtimeLogs.autoRefresh")}</label>
          <label className="flex items-center gap-2 font-semibold"><input checked={followTail} type="checkbox" onChange={(event) => setFollowTail(event.target.checked)} />{t("admin.runtimeLogs.followTail")}</label>
        </div>
        <span className="text-[var(--muted)]">{t("admin.logs.records", { count: entries.length })}</span>
      </div>

      {message ? <div className="mt-3"><InlineMessage text={message} /></div> : null}
      <div ref={outputRef} className="mt-4 h-[min(65vh,760px)] overflow-auto rounded-lg border border-black/40 bg-[#111814] p-4 font-mono text-[13px] leading-6 text-[#d7e1da]" role="log" aria-live="polite">
        {entries.length ? entries.map((entry) => (
          <div className={entry.level === "error" ? "text-[#ff8d8d]" : entry.level === "warn" ? "text-[#ffd47a]" : "text-[#d7e1da]"} key={entry.id}>
            <span className="select-none pr-3 text-[#718078]">{entry.id}</span>{entry.line}
          </div>
        )) : <p className="text-[#8d9a92]">{t("admin.runtimeLogs.empty")}</p>}
      </div>
      <p className="mt-3 text-xs leading-5 text-[var(--muted)]">{t("admin.runtimeLogs.scopeHint")}</p>
    </section>
  );
}

function LogCleanupPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [retention, setRetention] = useState<LogRetentionConfig | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [published, setPublished] = useState<LogRetentionConfig>();
  const [latest, setLatest] = useState<LogRetentionConfig>();
  const [receipt, setReceipt] = useState<unknown>();
  const lock = useRef(false);
  const dirty = !!published && !!retention && JSON.stringify(published) !== JSON.stringify(retention);
  useAdminDirty(dirty);
  const [attempt, setAttempt] = useState(0);
  const cutoff = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
  function failed(error: unknown) {
    if (error instanceof ApiError && error.code === "LOG_RETENTION_CONFLICT") setLatest(error.details as LogRetentionConfig);
    if (error instanceof ApiError && error.code === "LOG_CLEANUP_FAILED") setReceipt(error.details);
    setMessage(cleanError(error));
  }

  useEffect(() => {
    if (published) return;
    let cancelled = false;
    apiRequest<LogRetentionConfig>("/api/v1/admin/logs/config", {}, token)
      .then((value) => { if (!cancelled) { setRetention(value); setPublished(value); } })
      .catch((error) => { if (!cancelled) setMessage(cleanError(error)); });
    return () => { cancelled = true; };
  }, [token, attempt, published]);

  const categories = useMemo(() => retention ? Object.keys(retention.categoryDays).sort() : [], [retention]);

  const validDays = retention && Number.isInteger(retention.defaultDays) && retention.defaultDays >= 1 && retention.defaultDays <= 3650
    && Object.values(retention.categoryDays).every(days => Number.isInteger(days) && days >= 0 && days <= 3650);

  async function saveRetention() {
    if (!canWrite || !retention?.revision || !validDays || saving || cleaning || lock.current || latest) return;
    lock.current = true; setSaving(true); setReceipt(undefined);
    setMessage("");
    try {
      const result = await apiRequest<{ config: LogRetentionConfig }>(
        "/api/v1/admin/logs/config",
        { method: "PUT", body: JSON.stringify(retention) },
        token,
      );
      setRetention(result.config); setPublished(result.config);
      setMessage(t("admin.logs.policySaved"));
    } catch (error) {
      failed(error);
    } finally {
      lock.current = false; setSaving(false);
    }
  }

  async function runCleanup() {
    if (!canWrite || !published?.enabled || !published.revision || dirty || !validDays || saving || cleaning || latest || lock.current) return;
    if (!window.confirm([t("admin.oss.confirmCleanup"), "v" + published.revision + " · " + cutoff(published.defaultDays),
      ...categories.map(category => category + " · " + cutoff(published.categoryDays[category] || published.defaultDays))].join("\n"))) return;
    lock.current = true; setCleaning(true); setReceipt(undefined);
    setMessage("");
    try {
      const result = await apiRequest<{ config: LogRetentionConfig; deleted: Record<string, number>; remainingCounts?: Record<string, number>; hasMore?: boolean }>(
        "/api/v1/admin/logs/cleanup",
        { method: "POST", body: JSON.stringify({ revision: published.revision }) },
        token,
      );
      setPublished(result.config); setRetention(result.config); setReceipt(result);
      const deletedCount = Object.values(result.deleted ?? {}).reduce((sum, value) => sum + Number(value || 0), 0);
      const remaining = Object.entries(result.remainingCounts ?? {}).map(([name, count]) => name + " " + (count < 0 ? "—" : count));
      setMessage(result.hasMore ? t("admin.logs.loadMore") + " · " + remaining.join(" · ") : t("admin.logs.cleanupComplete", { count: deletedCount }));
    } catch (error) {
      failed(error);
    } finally {
      lock.current = false; setCleaning(false);
    }
  }

  if (!retention) {
    return <section className="surface rounded-lg p-5 text-sm text-[var(--muted)]">{message || t("common.loading")}{message && <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setMessage(""); setAttempt(n => n + 1); }} />}</section>;
  }

  return (
    <section className="surface rounded-lg p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <AdminPanelHeading>{t("admin.logCleanup.title")}</AdminPanelHeading>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.logCleanup.description")}</p>
        </div>
        {canWrite && <div className="flex flex-wrap gap-2">
          <button className="button-secondary focus-ring" disabled={cleaning || saving || !!latest || !validDays || !published?.enabled || !published.revision || dirty} type="button" onClick={() => void runCleanup()}>
            {cleaning ? t("common.loading") : t("admin.logs.cleanupNow")}
          </button>
          <button className="button-primary focus-ring" disabled={saving || cleaning || !validDays || !retention.revision || !!latest} type="button" onClick={() => void saveRetention()}>
            {saving ? t("common.saving") : t("common.save")}
          </button>
        </div>}
      </div>
      {published && <details open={dirty} className="my-3">
        <summary>{t("admin.ai.serverVersion")} · v{published.revision} · {published.defaultDays} d · {t(published.enabled ? "common.enabled" : "admin.disabled")} {dirty && " / " + t("admin.ai.localDraft")}</summary>
        {categories.map(key => <p key={key}>{logCategoryTitle(key, t)} · {published.categoryDays[key] || published.defaultDays} d</p>)}
      </details>}
      {latest && <div role="alert"><pre className="max-h-48 overflow-auto">{JSON.stringify(latest, null, 2)}</pre>
        <button type="button" className="button-secondary" onClick={() => { setPublished(latest); setRetention(latest); setLatest(undefined); setMessage(""); }}>{t("admin.ai.discardEdits")}</button>
      </div>}
      {!!receipt && <details><summary>{t("admin.logs.cleanupNow")}</summary><pre className="max-h-60 overflow-auto">{JSON.stringify(receipt, null, 2)}</pre></details>}
      {message ? <div className="mt-4"><InlineMessage text={message} /></div> : null}
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <label className="flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4 font-bold">
          <input disabled={!canWrite || saving || cleaning} checked={retention.enabled} type="checkbox" onChange={(event) => setRetention({ ...retention, enabled: event.target.checked })} />
          {t("admin.logs.enableRollingCleanup")}
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          {t("admin.logs.defaultRetentionDays")}
          <input disabled={!canWrite || saving || cleaning} className="field" min={1} max={3650} type="number" value={retention.defaultDays || ""} onChange={(event) => setRetention({ ...retention, defaultDays: Number(event.target.value) })} />
        </label>
      </div>
      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <caption className="mb-2 text-left text-sm text-[var(--muted)]">{t("admin.logCleanup.inheritDays")}</caption>
          <thead><tr className="text-[var(--muted)]"><th scope="col" className="border-b border-[var(--line)] p-3">{t("admin.logCleanup.category")}</th><th scope="col" className="border-b border-[var(--line)] p-3">{t("admin.logCleanup.retentionDays")}</th></tr></thead>
          <tbody>{categories.map(category => <tr key={category}>
            <th scope="row" className="border-b border-[var(--line)] p-3 font-semibold">{logCategoryTitle(category, t)}</th>
            <td className="border-b border-[var(--line)] p-3">
              <input aria-label={logCategoryTitle(category, t)} disabled={!canWrite || saving || cleaning} className="field max-w-52"
                min={0} max={3650} type="number" placeholder={String(retention.defaultDays || "")} value={retention.categoryDays[category] || ""}
                onChange={event => setRetention({ ...retention, categoryDays: { ...retention.categoryDays, [category]: Number(event.target.value) } })} />
            </td>
          </tr>)}</tbody>
        </table>
      </div>
      {canWrite && <p className="mt-4 text-xs leading-5 text-[var(--muted)]">{t("admin.logCleanup.saveEffect")}</p>}
    </section>
  );
}

type LogInspection = { category: string; token: string };

function SensitiveLogDetails({ row, inspect }: { row: LogRow; inspect: LogInspection }) {
  const { t } = useI18n();
  const [value, setValue] = useState<LogRow>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const purpose = String(new FormData(event.currentTarget).get("purpose") || "");
    if (request.current || new TextEncoder().encode(purpose.trim()).length < 3 || new TextEncoder().encode(purpose).length > 256) {
      setMessage(t("admin.oss.purpose") + " · 3–256 B"); return;
    }
    const controller = new AbortController();
    request.current = controller; setBusy(true); setMessage("");
    try {
      const detail = await apiRequest<LogRow>("/api/v1/admin/logs/detail", {
        method: "POST", signal: controller.signal,
        body: JSON.stringify({ id: row.id, category: row.category || inspect.category, purpose }),
      }, inspect.token);
      if (!controller.signal.aborted) setValue(detail);
    } catch (error) { if (!controller.signal.aborted) setMessage(cleanError(error)); }
    finally { request.current = null; setBusy(false); }
  }
  return <details onToggle={event => { if (!event.currentTarget.open) { request.current?.abort(); setValue(undefined); } }}>
    <summary className="cursor-pointer focus-ring">{t("admin.automation.details")}</summary>
    <form className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={read}><label>{t("admin.oss.purpose")}<input className="field" name="purpose" required /></label>
      <button className="button-secondary" disabled={busy} type="submit">{t("admin.logs.query")}</button></form>
    <InlineMessage text={message} />
    {value && <pre className="max-h-72 overflow-auto whitespace-pre-wrap wrap-anywhere select-all">{JSON.stringify(value, null, 2)}</pre>}
  </details>;
}

function RowsPanel({ title, rows, message, inspect, embedded }: { embedded?: boolean; inspect?: LogInspection; title: string; rows: LogRow[]; message?: string }) {
  const { t } = useI18n();
  const keys = useMemo(() => orderedLogKeys(rows), [rows]);
  return (
    <section className={embedded ? "border-t border-[var(--line)] pt-3" : "surface p-4"} aria-label={title}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {!embedded && <AdminPanelHeading className="text-lg font-bold">{title}</AdminPanelHeading>}
          <span className="text-sm text-[var(--muted)]">{t("admin.logs.records", { count: rows.length })}</span>
      </div>
      {message ? <InlineMessage text={message} /> : null}
      <div className="focus-scroll max-h-[calc(100vh-14rem)] overflow-auto">
        <table aria-label={title} className="w-full min-w-[900px] text-left text-sm">
          <thead className="sticky top-0 bg-[var(--panel)] text-[var(--muted)]">
            <tr>{inspect && <th scope="col">{t("admin.operation")}</th>}{keys.map((key) => <th scope="col" key={key} className="border-b border-[var(--line)] px-3 py-2">{key}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {inspect && <td className="min-w-52">{Number.isSafeInteger(row.id) && <SensitiveLogDetails row={row} inspect={inspect} />}</td>}
                {keys.map((key) => (
                  <td key={key} className="min-w-32 max-w-xs border-b border-[var(--line)] px-3 py-2 wrap-anywhere">
                    {typeof row[key] === "string" && /^\d{4}-\d\d-\d\dT/.test(String(row[key])) ?
                      <details><summary className="cursor-pointer focus-ring">{displayCell(row[key])}</summary><code>{String(row[key])}</code></details>
                      : row[key] && (typeof row[key] === "object" || String(row[key]).length > 64) ?
                        <details><summary className="focus-ring cursor-pointer">{t("admin.automation.details")}</summary>
                          <pre className="max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere select-all">{typeof row[key] === "string" ? String(row[key]) : JSON.stringify(row[key], null, 2)}</pre>
                        </details> : displayCell(row[key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <EmptyState text={t("admin.logs.noRecords")} /> : null}
      </div>
    </section>
  );
}

function orderedLogKeys(rows: LogRow[]) {
  const allKeys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const preferred = [
    "id",
    "actor_username",
    "operator_username",
    "target_username",
    "username",
    "uploader_username",
    "actor_id",
    "operator_id",
    "target_user_id",
    "user_id",
    "uploader_id",
    "category",
    "level",
    "action",
    "method",
    "path",
    "status",
    "success",
    "result",
    "ip",
    "created_at",
  ];
  return [...preferred.filter((key) => allKeys.includes(key)), ...allKeys.filter((key) => !preferred.includes(key))];
}

export { OSSConfigPanelV2, OSSFilesPanel, OSSRowsPanel, LogsPanel, RuntimeLogsPanel, LogCleanupPanel };
