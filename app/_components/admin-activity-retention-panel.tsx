"use client";

import { AdminPanelHeading, useAdminDirty } from "./admin-navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { deletableCleanupActions, parseActivityCleanupObjects } from "../_lib/activity-cleanup-filter.mts";
import { useI18n } from "../_lib/i18n-provider";

type Policy = { enabled: boolean; allowDelete: boolean; retentionDays: number; batchSize: number };
type RetentionConfig = { version: number; enabled: boolean; runIntervalMinutes: number; default: Policy; actions: Record<string, Policy> };
type RetentionResponse = { config: RetentionConfig; actions: string[]; objectTypes: string[] };
type AdminUserOption = { id: string; username: string };
type CleanupExecution = { previewId: string; deletedCount: number; status: "completed" | "audit_pending" };
type CleanupPreview = {
  previewId: string;
  confirmationToken: string;
  confirmationText: string;
  dangerous: boolean;
  matchedCount: number;
  byAction: Record<string, number>;
  byObjectType: Record<string, number>;
  byUser: Record<string, number>;
  samples: Array<Record<string, unknown>>;
  snapshotBefore: string;
  expiresInSeconds: number;
};

const emptyPolicy: Policy = { enabled: false, allowDelete: false, retentionDays: 365, batchSize: 1000 };

export function AdminActivityRetentionPanel({ token, canWrite, canReadUsers }: { token: string; canWrite: boolean; canReadUsers: boolean }) {
  const { t } = useI18n();
  const [data, setData] = useState<RetentionResponse | null>(null);
  const [config, setConfig] = useState<RetentionConfig | null>(null);
  const [selectedActions, setSelectedActions] = useState<string[]>(["view"]);
  const [selectedObjectTypes, setSelectedObjectTypes] = useState<string[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<AdminUserOption[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [userResults, setUserResults] = useState<AdminUserOption[]>([]);
  const [objectsText, setObjectsText] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [expires, setExpires] = useState(0);
  const [expired, setExpired] = useState(false);
  const [progress, setProgress] = useState("");
  const [latest, setLatest] = useState<RetentionConfig>();
  const [previewKey, setPreviewKey] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const translation = useRef(t);
  useEffect(() => { translation.current = t; }, [t]);
  const allowedActions = data ? deletableCleanupActions(data.actions, data.config) : [];
  const actions = selectedActions.filter((action) => allowedActions.includes(action));
  const filterKey = JSON.stringify([selectedUsers.map((item) => item.id), objectsText, selectedObjectTypes, actions, from, to]);
  const currentPreview = !expired && previewKey === filterKey ? preview : null;
  const dirty = !!config && !!data && JSON.stringify(config) !== JSON.stringify(data.config);
  useAdminDirty(dirty);
  useEffect(() => {
    if (!expires || !preview) return;
    const timer = window.setTimeout(() => { setExpired(true); setConfirmation(""); }, Math.max(0, expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expires, preview]);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (data) return;
    const controller = new AbortController();
    let cancelled = false;
    apiRequest<RetentionResponse>("/api/v1/admin/activity-logs/retention", { signal: controller.signal }, token)
      .then((value) => { if (!cancelled) {
        setData(value);
        setConfig(value.config);
        setSelectedActions((current) => deletableCleanupActions(current, value.config));
      } })
      .catch((error) => { if (!cancelled) setMessage(error instanceof Error ? error.message : translation.current("admin.activityRetention.loadFailed")); });
    return () => { cancelled = true; controller.abort(); };
  }, [token, data, attempt]);

  useEffect(() => {
    const query = userQuery.trim();
    if (!canReadUsers || !canWrite || query.length < 2) {
      const timer = window.setTimeout(() => setUserResults([]), 0);
      return () => window.clearTimeout(timer);
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiRequest<{ items: AdminUserOption[] }>(`/api/v1/admin/users?q=${encodeURIComponent(query)}`, {}, token)
        .then(({ items }) => { if (!cancelled) setUserResults(items.map((item) => ({ id: item.id, username: item.username }))); })
        .catch(() => { if (!cancelled) setUserResults([]); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [canReadUsers, canWrite, token, userQuery]);

  const parsedObjects = useMemo(() => parseActivityCleanupObjects(objectsText), [objectsText]);

  function policyFor(action: string) {
    return config?.actions[action] ?? config?.default ?? emptyPolicy;
  }

  function updatePolicy(action: string, patch: Partial<Policy>) {
    setConfig((current) => current ? { ...current, actions: { ...current.actions, [action]: { ...policyFor(action), ...patch } } } : current);
  }

  async function saveConfig() {
    if (!canWrite || !config || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { version: expectedVersion, ...fields } = config;
      const saved = await apiRequest<RetentionConfig>("/api/v1/admin/activity-logs/retention", { method: "PUT", body: JSON.stringify({ ...fields, expectedVersion }) }, token);
      setLatest(undefined);
      setConfig(saved);
      setData((current) => current && { ...current, config: saved });
      setSelectedActions((current) => deletableCleanupActions(current, saved));
      setPreview(null);
      setConfirmation("");
      setMessage(t("admin.activityRetention.saved"));
    } catch (error) {
      if (error instanceof ApiError && error.code === "RETENTION_VERSION_CONFLICT") setLatest((error.details as { config: RetentionConfig }).config);
      setMessage(error instanceof Error ? error.message : t("admin.activityRetention.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function createPreview(started: number) {
    if (!canWrite || !actions.length || busy) return;
    if (parsedObjects.invalidEntries.length) {
      setMessage(t("admin.activityRetention.invalidObjects", { count: parsedObjects.invalidEntries.length }));
      return;
    }
    setBusy(true);
    setMessage("");
    setPreview(null);
    try {
      const result = await apiRequest<CleanupPreview>("/api/v1/admin/activity-logs/cleanup/preview", {
        method: "POST",
        body: JSON.stringify({
          users: selectedUsers.map((item) => item.id), objects: parsedObjects.objects, objectTypes: selectedObjectTypes,
          actions, from: localDateTimeToRFC3339(from), to: localDateTimeToRFC3339(to),
        }),
      }, token);
      setExpires(started + result.expiresInSeconds * 1000); setExpired(false); setPreview(result);
      setPreviewKey(filterKey);
      setConfirmation("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("admin.activityRetention.previewFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function executeCleanup() {
    if (Date.now() >= expires) { setExpired(true); setConfirmation(""); return; }
    if (!canWrite || !currentPreview || confirmation !== currentPreview.confirmationText || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await apiRequest<CleanupExecution>("/api/v1/admin/activity-logs/cleanup/execute", {
        method: "POST",
        body: JSON.stringify({ previewId: currentPreview.previewId, confirmationToken: currentPreview.confirmationToken, confirmation }),
      }, token);
      setProgress(result.status === "audit_pending" ? result.previewId : "");
      setMessage(result.status === "audit_pending"
        ? t("admin.activityRetention.auditPending", { count: result.deletedCount })
        : t("admin.activityRetention.deleted", { count: result.deletedCount }));
      setPreview(null);
      setConfirmation("");
    } catch (error) {
      setExpired(true); setConfirmation("");
      if (error instanceof ApiError && error.code === "ACTIVITY_CLEANUP_FAILED") {
        const partial = error.details as CleanupExecution;
        setProgress(partial.previewId); setMessage(error.message + " · " + t("admin.activityRetention.deleted", { count: partial.deletedCount }));
      } else setMessage(error instanceof Error ? error.message : t("admin.activityRetention.executeFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function checkProgress() {
    try {
      const result = await apiRequest<CleanupExecution>("/api/v1/admin/activity-logs/cleanup/" + encodeURIComponent(progress), {}, token);
      setMessage(result.status + " · " + result.deletedCount);
      if (result.status === "completed") setProgress("");
    } catch (error) { setMessage(String(error)); }
  }

  if (!data || !config) return <section className="surface mt-4 p-5 text-sm text-[var(--muted)]">{message ? <div role="alert" className="flex items-center gap-3">
    {message}<button className="button-secondary" type="button" onClick={() => { setMessage(""); setAttempt(value => value + 1); }}>{t("common.retry")}</button>
  </div> : t("common.loading")}</section>;
  return (
    <section className="surface mt-4 grid min-w-0 grid-cols-1 gap-6 p-5 wrap-anywhere [&_fieldset]:min-w-0">
      <div><AdminPanelHeading className="text-xl font-semibold">{t("admin.activityRetention.title")}</AdminPanelHeading><p className="mt-1 text-sm text-[var(--muted)]">{t("admin.activityRetention.description")}</p></div>
      {message ? <p role="status" className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm">{message}</p> : null}

      {latest && <div role="alert"><pre className="max-h-52 overflow-auto">{JSON.stringify(latest, null, 2)}</pre>
        <button type="button" className="button-secondary" onClick={() => { setConfig(latest); setData({ ...data, config: latest }); setLatest(undefined); setPreview(null); }}>{t("admin.ai.discardEdits")}</button>
      </div>}
      {progress && <button className="button-secondary" type="button" onClick={() => void checkProgress()}>{t("common.refresh")} · {progress}</button>}
      <fieldset className="rounded-lg border border-[var(--line)] p-4" disabled={!canWrite || busy}>
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">{t("admin.activityRetention.automatic")}</h3><p className="text-sm text-[var(--muted)]">{t("admin.activityRetention.automaticDescription")}</p></div>{canWrite && <button className="button-primary focus-ring" type="button" onClick={() => void saveConfig()}>{t("common.save")}</button>}</div>
        <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
          <label className="col-span-full flex items-center gap-2 border-b border-[var(--line)] pb-3 text-sm font-medium"><input checked={config.enabled} type="checkbox" onChange={(event) => setConfig({ ...config, enabled: event.target.checked })} />{t("admin.activityRetention.enableAutomatic")}</label>
          <label className="text-sm font-semibold">{t("admin.activityRetention.interval")}<input className="field" min={10} max={1440} type="number" value={config.runIntervalMinutes} onChange={(event) => setConfig({ ...config, runIntervalMinutes: Number(event.target.value) })} /></label>
        </div>
        <div className="@container mt-4">
          <table className="w-full text-left text-sm @max-2xl:block">
            <thead className="@max-2xl:sr-only"><tr className="text-[var(--muted)]">
              {(["action", "enabled", "allowDelete", "days", "batch"] as const).map(key =>
                <th scope="col" key={key} className="border-b border-[var(--line)] p-2">{t(`admin.activityRetention.${key}`)}</th>)}
            </tr></thead>
            <tbody className="@max-2xl:block">
              <PolicyRow action={t("admin.activityRetention.defaultPolicy")} policy={config.default}
                onChange={(patch) => setConfig({ ...config, default: { ...config.default, ...patch } })} />
              {data.actions.map(action => <PolicyRow action={action} key={action} policy={policyFor(action)}
                onChange={patch => updatePolicy(action, patch)} />)}
            </tbody>
          </table>
        </div>
      </fieldset>

      {canWrite && <div className="rounded-lg border border-[var(--line)] p-4">
        <h3 className="font-semibold">{t("admin.activityRetention.manual")}</h3><p className="text-sm text-[var(--muted)]">{t("admin.activityRetention.manualDescription")}</p>
        {dirty && <p role="status">{t("admin.ai.localDraft")} · {t("admin.ai.serverVersion")} v{data.config.version}
          <button type="button" className="button-secondary" disabled={busy} onClick={() => void saveConfig()}>{t("common.save")}</button></p>}
        <fieldset className="mt-4"><legend className="text-sm font-semibold">{t("admin.activityRetention.actions")}</legend><div className="mt-2 flex flex-wrap gap-2">{data.actions.map((action) => <label className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${allowedActions.includes(action) ? "border-[var(--line)]" : "border-[var(--line)] opacity-45"}`} key={action}><input className="mr-1.5" checked={actions.includes(action)} disabled={!allowedActions.includes(action)} type="checkbox" onChange={() => setSelectedActions((current) => toggleValue(current, action))} />{action}</label>)}</div></fieldset>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div><label className="text-sm font-semibold">{t("admin.activityRetention.users")}<input className="field" disabled={!canReadUsers} value={userQuery} placeholder={t("admin.activityRetention.userSearch")} onChange={(event) => setUserQuery(event.target.value)} /></label>{userResults.length ? <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-[var(--line)]">{userResults.map((item) => <button className="focus-ring flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-[var(--panel-subtle)]" key={item.id} type="button" onClick={() => { setSelectedUsers((current) => current.some((value) => value.id === item.id) ? current : [...current, item]); setUserQuery(""); setUserResults([]); }}><span>{item.username}</span><code>{item.id}</code></button>)}</div> : null}<div className="mt-2 flex flex-wrap gap-2">{selectedUsers.map((item) => <button className="rounded-full border border-[var(--line)] px-3 py-1 text-xs" key={item.id} type="button" onClick={() => setSelectedUsers((current) => current.filter((value) => value.id !== item.id))}>{item.username} · {item.id} ×</button>)}</div></div>
          <label className="text-sm font-semibold">{t("admin.activityRetention.objects")}<textarea className="field min-h-28 font-mono text-xs" value={objectsText} placeholder={t("admin.activityRetention.objectsPlaceholder")} onChange={(event) => setObjectsText(event.target.value)} /><span className="mt-1 block font-normal text-[var(--muted)]">{t("admin.activityRetention.objectsParsed", { count: parsedObjects.objects.length })}</span></label>
        </div>
        <fieldset className="mt-4"><legend className="text-sm font-semibold">{t("admin.activityRetention.objectTypes")}</legend><div className="mt-2 flex flex-wrap gap-2">{data.objectTypes.map((value) => <label className="rounded-full border border-[var(--line)] px-3 py-1.5 text-xs" key={value}><input className="mr-1.5" checked={selectedObjectTypes.includes(value)} type="checkbox" onChange={() => setSelectedObjectTypes((current) => toggleValue(current, value))} />{value}</label>)}</div></fieldset>
        <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2"><label className="text-sm font-semibold">{t("admin.activityRetention.from")}<input className="field" type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label className="text-sm font-semibold">{t("admin.activityRetention.to")}<input className="field" type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} /></label></div>
        <button className="button-secondary focus-ring mt-4" disabled={busy || !actions.length} type="button" onClick={() => void createPreview(Date.now())}>{t("admin.activityRetention.preview")}</button>
      </div>}

      {expired && preview && <button type="button" className="button-secondary" disabled={busy} onClick={() => void createPreview(Date.now())}>{t("admin.activityRetention.preview")} · {t("common.retry")}</button>}
      {canWrite && currentPreview && <p role="status">{new Date(currentPreview.snapshotBefore).toLocaleString()} → {new Date(expires).toLocaleString()} ({currentPreview.expiresInSeconds} s)</p>}
      {canWrite && currentPreview ? <div className={`rounded-lg border p-4 ${currentPreview.dangerous ? "border-[var(--danger)]" : "border-[var(--line)]"}`}><h3 className="font-semibold">{t("admin.activityRetention.previewResult")}</h3><p className="mt-2 text-3xl font-semibold">{currentPreview.matchedCount.toLocaleString()}</p><p className="text-sm text-[var(--muted)]">{t("admin.activityRetention.matched")}</p><div className="mt-4 grid gap-3 sm:grid-cols-3"><CountGroup title={t("admin.activityRetention.byAction")} values={currentPreview.byAction} /><CountGroup title={t("admin.activityRetention.byObjectType")} values={currentPreview.byObjectType} /><CountGroup title={t("admin.activityRetention.byUser")} values={currentPreview.byUser} /></div>{currentPreview.samples.length ? <pre className="mt-4 max-h-64 overflow-auto rounded-lg bg-[var(--panel-subtle)] p-3 text-xs">{JSON.stringify(currentPreview.samples, null, 2)}</pre> : null}<label className="mt-4 block text-sm font-semibold">{t("admin.activityRetention.confirm", { text: currentPreview.confirmationText })}<input className="field" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label><button className="button-primary focus-ring mt-3 border-red-600 bg-red-600" disabled={busy || confirmation !== currentPreview.confirmationText} type="button" onClick={() => void executeCleanup()}>{t("admin.activityRetention.execute")}</button></div> : null}
    </section>
  );
}

function CountGroup({ title, values }: { title: string; values: Record<string, number> }) {
  return <div className="rounded-lg bg-[var(--panel-subtle)] p-3"><strong className="text-sm">{title}</strong>{Object.entries(values).map(([key, value]) => <div className="mt-1 flex justify-between gap-2 text-xs" key={key}><code className="truncate">{key}</code><span>{value}</span></div>)}</div>;
}

function PolicyRow({ action, policy, onChange }: { action: string; policy: Policy; onChange: (patch: Partial<Policy>) => void }) {
  const { t } = useI18n();
  return <tr className="border-b border-[var(--line)] last:border-0 @max-2xl:grid @max-2xl:grid-cols-2 @max-2xl:gap-x-3 @max-2xl:py-3">
    <th scope="row" className="col-span-full font-mono @2xl:p-2">{action}</th>
    {(["enabled", "allowDelete"] as const).map(field => (
      <td key={field}>
          <label className="inline-flex min-h-11 min-w-11 items-center gap-2 @2xl:justify-center">
          <input aria-label={action + " · " + t(`admin.activityRetention.${field}`)} name={field}
            checked={policy[field]} type="checkbox" onChange={event => onChange({ [field]: event.target.checked })} />
            <span className="@2xl:hidden">{t(`admin.activityRetention.${field}`)}</span>
        </label>
      </td>
    ))}
    {(["retentionDays", "batchSize"] as const).map(field => {
      const days = field === "retentionDays";
      const label = t(days ? "admin.activityRetention.days" : "admin.activityRetention.batch");
      return <td key={field} className="min-w-0 @2xl:p-2">
        <label className="grid gap-1">
          <span className="@2xl:hidden">{label}</span>
          <input aria-label={action + " · " + label} name={field} className="field min-w-0 @2xl:w-28"
            min={days ? 1 : 100} max={days ? 3650 : 5000} type="number" value={policy[field]}
            onChange={event => onChange({ [field]: Number(event.target.value) })} />
        </label>
      </td>;
    })}
  </tr>;
}

function toggleValue(values: string[], value: string) { return values.includes(value) ? values.filter((item) => item !== value) : [...values, value]; }
function localDateTimeToRFC3339(value: string) { return value ? new Date(value).toISOString() : ""; }
