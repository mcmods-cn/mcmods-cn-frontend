"use client";

import { SecretField } from "./ui/password-input";

import { IconButton } from "./ui/icon-button";

import { useAdminDirty } from "./admin-navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { mergeNATSTasks, buildNATSUpdatePayload, bytesPerMiB, hasNATSSettings, streamCapacityBytes, supportsLimits, validJetSettings, type StreamUsage, type NATSConfig, type NATSTaskConfig } from "../_lib/nats-config.mts";
import { EmptyState, cleanError, notifyAdminNotice } from "./admin-console-shared";

const validNATSRevision = (value?: string) => typeof value === "string" && value.trim().length > 0;
const natsConfigPath = "/api/v1/admin/config/nats";
const clearNATSSecretDraft = { password: "", token: "", clearPassword: false, clearToken: false };

function readNATSSnapshot(value: NATSConfig, failure: string) {
  if (!hasNATSSettings(value)) throw new Error(failure);
  return { ...value, ...clearNATSSecretDraft };
}

function changedNATSFields<T extends object>(base: T, draft: T, keys: readonly (keyof T)[]): Partial<T> {
  return Object.fromEntries(keys.filter(key => JSON.stringify(base[key]) !== JSON.stringify(draft[key])).map(key => [key, draft[key]])) as Partial<T>;
}

export function NATSConfigPanel({ initialConfig, token, canWrite }: { initialConfig: NATSConfig; token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [base, setBase] = useState(initialConfig);
  const [draft, setDraft] = useState<NATSConfig>({ ...initialConfig, ...clearNATSSecretDraft });
  const [latest, setLatest] = useState<NATSConfig>();
  const [choices, setChoices] = useState<Record<string, "local" | "remote">>({});
  const merge = mergeNATSTasks(base.tasks, draft.tasks, latest?.tasks ?? base.tasks, choices);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [capacityEdit, setCapacityEdit] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, [token]);
  const [observed, setObserved] = useState<NATSConfig | null>(initialConfig);
  const [usage, setUsage] = useState<StreamUsage | null>(null);
  const extended = supportsLimits(base.jetStream);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!extended || saving) return;
    let controller: AbortController | undefined;
    let timer = 0, failures = 0, nextSnapshot = 0;
    async function poll() {
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      const request = { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) };
      // Fleet heartbeat and revision are only available on the full settings route.
      const readFleet = Date.now() >= nextSnapshot;
      const [config, metrics] = await Promise.allSettled([
        readFleet ? apiRequest<NATSConfig>(natsConfigPath, request, token) : null,
        apiRequest<{ queue?: { stream?: StreamUsage | null } }>("/api/v1/admin/infrastructure/metrics", request, token),
      ]);
      if (signal.aborted) return;
      if (readFleet) {
        const snapshot = config.status === "fulfilled" && config.value && hasNATSSettings(config.value) ? config.value : null;
        setObserved(snapshot);
        if (snapshot && (snapshot.revision !== base.revision || !supportsLimits(snapshot.jetStream))) setConflict(true);
        nextSnapshot = Date.now() + (snapshot?.fleet && !snapshot.fleet.pending && !snapshot.fleet.failed && !snapshot.fleet.missing ? 60000 : 5000);
      }
      setUsage(metrics.status === "fulfilled" ? metrics.value.queue?.stream ?? null : null);
      const retries = [config, metrics].map(result => result.status === "rejected" && result.reason instanceof ApiError ? result.reason.retryAfter : 0);
      failures = [config, metrics].some(result => result.status === "rejected") ? Math.min(5, failures + 1) : 0;
      timer = window.setTimeout(poll, Math.min(2_147_000_000, Math.max(5 * 2 ** failures, ...retries) * 1000));
    }
    function stop() { controller?.abort(); window.clearTimeout(timer); }
    function visibility() { stop(); nextSnapshot = 0; if (!document.hidden) void poll(); }
    document.addEventListener("visibilitychange", visibility);
    timer = window.setTimeout(poll, refresh ? 0 : 5000);
    return () => { stop(); document.removeEventListener("visibilitychange", visibility); };
  }, [token, base.revision, extended, saving, refresh]);

  const writable = canWrite && !conflict && validNATSRevision(base.revision);
  const configuredBytes = extended ? draft.jetStream.maxBytes : draft.jetStream.newStreamMaxBytes;
  const editableCapacity = typeof configuredBytes === "number" && Number.isSafeInteger(configuredBytes) && configuredBytes > 0;
  const newStreamMaxBytes = capacityEdit === null ? undefined : streamCapacityBytes(capacityEdit);
  useAdminDirty((capacityEdit !== null && (newStreamMaxBytes === undefined || newStreamMaxBytes !== configuredBytes)) ||
    JSON.stringify({ ...base, ...clearNATSSecretDraft }) !== JSON.stringify(draft));
  const invalidCapacity = (capacityEdit !== null && newStreamMaxBytes === undefined) || !validJetSettings(draft.jetStream);

  async function compare() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller; setSaving(true); setChoices({}); setLatest(undefined); setMessage("");
    try {
      const current = readNATSSnapshot(await apiRequest<NATSConfig>(natsConfigPath, { cache: "no-store", signal: controller.signal }, token), t("common.loadFailed"));
      if (controller.signal.aborted) return;
      if (validNATSRevision(current.revision)) setLatest(current);
      else setMessage(t("admin.ai.noRevision"));
    } catch (error) {
      if (!controller.signal.aborted) setMessage(cleanError(error) || t("common.loadFailed"));
    } finally { active.current = null; if (!controller.signal.aborted) setSaving(false); }
  }

  function acceptLatest(keep: boolean) {
    if (!latest) return;
    const next = { ...latest, ...clearNATSSecretDraft };
    if (keep) {
      Object.assign(next, changedNATSFields(base, draft, ["enabled", "url", "username", "subjectPrefix", "realtime"]));
      if (!merge.ready) return;
      next.tasks = merge.tasks;
      next.jetStream = { ...latest.jetStream, ...changedNATSFields(base.jetStream, draft.jetStream, ["enabled", "stream", "maxDeliver", "ackWaitSeconds", "publishTimeoutSeconds"]) };
      if (supportsLimits(latest.jetStream) && extended) {
        Object.assign(next.jetStream, changedNATSFields(base.jetStream, draft.jetStream, ["replicas", "maxAgeSeconds", "deadLetterMaxAgeSeconds", "deadLetterMaxBytes"]));
      }
    }
    setObserved(latest);
    if (!keep || extended !== supportsLimits(latest.jetStream) || !Number.isSafeInteger(latest.jetStream.maxBytes ?? latest.jetStream.newStreamMaxBytes)) setCapacityEdit(null);
    setBase(latest); setDraft(next); setLatest(undefined); setConflict(false);
    setMessage(keep && (draft.password || draft.token || draft.clearPassword || draft.clearToken) ? t("admin.nats.reviewSecrets") : "");
  }

  async function save() {
    if (active.current || !writable || invalidCapacity) return;
    const controller = new AbortController();
    active.current = controller; setSaving(true); setMessage("");
    function consumeWrite() {
      const consumed = { ...draft, ...clearNATSSecretDraft, revision: undefined };
      setBase(consumed); setDraft(consumed); setLatest(undefined); setCapacityEdit(null);
    }
    try {
      const saved = await apiRequest<NATSConfig>(natsConfigPath, {
        method: "PUT", signal: controller.signal, body: JSON.stringify(buildNATSUpdatePayload(draft, newStreamMaxBytes)),
      }, token);
      if (controller.signal.aborted) return;
      consumeWrite();
      const snapshot = readNATSSnapshot(saved, t("common.loadFailed"));
      setObserved(snapshot); setUsage(null); setRefresh(value => value + 1);
      setBase(snapshot); setDraft(snapshot); notifyAdminNotice(t("admin.nats.saved"));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && ((error.status === 409 && error.code === "NATS_CONFIG_CONFLICT") || (error.status === 428 && error.code === "NATS_CONFIG_REVISION_REQUIRED"))) {
        setConflict(true); setLatest(undefined);
      } else if (error instanceof ApiError && ["NATS_MIGRATION_REQUIRED", "NATS_STREAM_DRIFT"].includes(error.code)) {
        setRefresh(value => value + 1);
        setMessage(t(error.code === "NATS_MIGRATION_REQUIRED" ? "admin.nats.migration" : "admin.nats.drift"));
      } else if (error instanceof ApiError && error.code === "NATS_CREDENTIAL_DECISION_REQUIRED") {
        setMessage(t("admin.nats.credentialDecision"));
      } else if (error instanceof ApiError && error.status >= 200 && error.status < 300 && error.code === "API_RESPONSE_EMPTY") {
        consumeWrite(); setMessage(t("admin.ai.noRevision"));
      } else { setMessage(cleanError(error) || t("admin.ai.configSaveFailed")); }
    } finally { active.current = null; if (!controller.signal.aborted) setSaving(false); }
  }

  function updateTask(index: number, patch: Partial<NATSTaskConfig>) {
    setDraft({ ...draft, tasks: draft.tasks.map((task, taskIndex) => taskIndex === index ? { ...task, ...patch } : task) });
  }

  const fleet = observed?.fleet;
  const connected = observed?.status.connected;
  const statusText = !observed ? t("admin.nats.unknown") : !observed.status.enabled
    ? t("admin.nats.disabledStatus")
    : connected
      ? t("admin.nats.connectedStatus")
      : t("admin.nats.disconnectedStatus");

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 wrap-anywhere">
      {message && <p className="surface p-4" role="status">{message}</p>}
      {canWrite && (conflict || !validNATSRevision(base.revision)) && <section className="surface grid gap-3 p-4" role="alert">
        <strong>{t(conflict ? "admin.ai.configConflict" : "admin.ai.noRevision")}</strong>
        <button className="button-secondary focus-ring w-fit" disabled={saving} type="button" onClick={() => void compare()}>{t("admin.ai.compareLatest")}</button>
        {latest && <><h3 className="font-bold">{t("admin.ai.serverVersion")}</h3>
          <dl><dt>{t("admin.nats.url")}</dt><dd>{latest.url}</dd><dt>{t("admin.nats.username")}</dt><dd>{latest.username}</dd></dl>
          <pre className="max-h-64 overflow-auto text-xs">{JSON.stringify({ enabled: latest.enabled, subjectPrefix: latest.subjectPrefix, realtime: latest.realtime, jetStream: latest.jetStream, tasks: latest.tasks }, null, 2)}</pre>
          {merge.conflicts.map(item => <fieldset className="grid min-w-0 gap-2 border p-2" key={item.key}>
            <legend>{item.key}</legend>
            {(["local", "remote"] as const).map(side => <label className="wrap-anywhere" key={side}>
              <input type="radio" name={"task-" + item.key} checked={choices[item.key] === side}
                onChange={() => setChoices({ ...choices, [item.key]: side })} />
              {t(side === "local" ? "admin.ai.applyEdits" : "admin.ai.serverVersion")} · {JSON.stringify(item[side]) ?? t("common.delete")}
            </label>)}
          </fieldset>)}
          <p>{t("admin.nats.reviewSecrets")}</p>
          <p className="text-sm text-[var(--muted)]">{t("admin.ai.discardHelp")}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap"><button className="button-secondary focus-ring" type="button" disabled={!merge.ready} onClick={() => acceptLatest(true)}>{t("admin.ai.applyEdits")}</button>
            <button className="button-secondary focus-ring text-[var(--red)]" type="button" onClick={() => acceptLatest(false)}>{t("admin.ai.discardEdits")}</button></div>
        </>}
      </section>}
      <section className="surface grid min-w-0 grid-cols-1 gap-3 p-4 text-sm wrap-anywhere" aria-label={t("admin.nats.fleet")}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-semibold">{t("admin.nats.target")}</h3>
          <code className="min-w-0 rounded-md bg-[var(--panel-subtle)] px-2 py-1 text-xs leading-5" translate="no">
            {observed?.revision || t("admin.nats.unknown")}
          </code>
        </div>
        {observed?.fleetErrorCode && <p role="alert">{observed.fleetErrorCode}</p>}
        {fleet ? <>
          <p>{t("admin.nats.counts", { expected: fleet.expected, applied: fleet.applied, pending: fleet.pending, failed: fleet.failed, missing: fleet.missing })}</p>
          {fleet.instances?.map(instance => <div key={instance.instanceId} className="grid min-w-0 grid-cols-1 gap-2 border-t border-[var(--line)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <strong className="font-semibold" translate="no">{instance.instanceId} · {instance.role}</strong>
              <span className="text-[var(--muted)]">
                {instance.failureCode || t("admin.nats." + (instance.state === "applied" && instance.appliedRevision !== observed?.revision ? "pending" : instance.state))}
                {" · "}{t(instance.connected ? "admin.nats.connectedStatus" : "admin.nats.disconnectedStatus")}
              </span>
            </div>
            <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 text-xs leading-5 text-[var(--muted)] md:grid-cols-[auto_minmax(0,1fr)]">
              <dt>{t("admin.nats.desired")}</dt><dd className="font-mono" translate="no">{instance.desiredRevision}</dd>
              <dt>{t("admin.nats.applied")}</dt><dd className="font-mono" translate="no">{instance.appliedRevision || "—"}</dd>
            </dl>
          </div>)}
        </> : <p>{t("admin.nats.fleet")} · {t("admin.nats.unknown")}</p>}
        {extended && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--line)] pt-3"><h4 className="font-semibold">{t("admin.nats.usage")}</h4>
          {usage ? [usage, usage.deadLetter].map(stream => stream && <p key={stream.name}>
            {stream.name} · {stream.capacityState} · {t("admin.nats.replicas")} {stream.replicas} · {stream.bytes} / {stream.maxBytes} B · {stream.maxAgeSeconds} s
          </p>) : t("admin.nats.unknown")}
        </div>}
      </section>
      <fieldset disabled={!canWrite || !validNATSRevision(base.revision) || saving} className="grid min-w-0 grid-cols-1 gap-4 [&>section]:min-w-0 [&_label]:min-w-0">
      <section className="surface rounded-lg p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{t("admin.nats.title")}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.nats.description")}</p>
            <p className={`mt-2 text-sm font-bold ${connected ? "text-[var(--accent)]" : "text-[var(--warning)]"}`}>
              {t("admin.nats.local")} · {statusText}
              {observed?.status.expectedTasks !== undefined && <span className="block font-mono text-xs tabular-nums">
                {observed.status.boundTasks} / {observed.status.expectedTasks} · localReady {String(observed.status.localReady)} · deliveryReady {String(observed.status.deliveryReady)}
                {" · "}pendingACKs {observed.status.pendingACKs} · broadcastRejected {observed.status.broadcastRejected} · broadcastLate {observed.status.broadcastLate}
              </span>} {observed?.status.dispatchPaused && t("admin.nats.paused")}
            </p>
          </div>
          <button className="button-primary focus-ring" disabled={!writable || saving || invalidCapacity || merge.invalid} type="button" onClick={() => void save()}>
            {saving ? t("admin.saving") : t("admin.nats.save")}
          </button>
        </div>
      </section>

      <section className="surface rounded-lg p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
          <h3 className="font-semibold">{t("admin.nats.connection")}</h3>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input
              checked={draft.enabled}
              type="checkbox"
              onChange={(event) => setDraft({ ...draft, enabled: event.target.checked, jetStream: event.target.checked ? draft.jetStream : { ...draft.jetStream, enabled: false } })}
            />
            {t("admin.nats.enabled")}
          </label>
        </div>
        <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-2">
          <label className="text-sm font-semibold">
            {t("admin.nats.url")}
            <input className="field" name="url" spellCheck={false} value={draft.url} placeholder="nats://127.0.0.1:4222" onChange={(event) => setDraft({ ...draft, url: event.target.value })} />
          </label>
          <label className="text-sm font-semibold">
            {t("admin.nats.subjectPrefix")}
            <input className="field" name="subjectPrefix" spellCheck={false} value={draft.subjectPrefix} placeholder="mcmods" onChange={(event) => setDraft({ ...draft, subjectPrefix: event.target.value })} />
          </label>
          <label className="text-sm font-semibold">
            {t("admin.nats.username")}
            <input className="field" name="username" spellCheck={false} value={draft.username} autoComplete="off" onChange={(event) => setDraft({ ...draft, username: event.target.value })} />
          </label>
          <SecretField label={t("admin.nats.password")} name="password" value={draft.password ?? ""}
            disabled={draft.clearPassword} placeholder={draft.clearPassword ? t("admin.nats.secretWillClear") : draft.hasPassword ? t("admin.nats.secretSaved") : ""}
            onChange={event => setDraft({ ...draft, password: event.target.value, clearPassword: false })} />
          <div className="col-span-full">
            <SecretField label={t("admin.nats.token")} name="token" value={draft.token ?? ""} autoComplete="off"
              disabled={draft.clearToken} placeholder={draft.clearToken ? t("admin.nats.secretWillClear") : draft.hasToken ? t("admin.nats.secretSaved") : t("admin.nats.tokenHint")}
              onChange={event => setDraft({ ...draft, token: event.target.value, clearToken: false })} />
          </div>
          <div className="col-span-full flex flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex items-center gap-2 text-sm text-[var(--muted)]">
              <input checked={draft.clearPassword ?? false} type="checkbox" onChange={(event) => setDraft({ ...draft, password: "", clearPassword: event.target.checked })} />
              {t("admin.nats.clearPassword")}
            </label>
            <label className="flex items-center gap-2 text-sm text-[var(--muted)]">
              <input checked={draft.clearToken ?? false} type="checkbox" onChange={(event) => setDraft({ ...draft, token: "", clearToken: event.target.checked })} />
              {t("admin.nats.clearToken")}
            </label>
          </div>
        </div>
      </section>

      <section className="surface rounded-lg p-4">
        <h3 className="font-bold">{t("admin.nats.reliability")}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.nats.reliabilityDescription")}</p>
        <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
          <label className="flex items-center gap-2 rounded-lg border border-[var(--line)] p-3 text-sm font-semibold">
            <input checked={draft.realtime} type="checkbox" onChange={(event) => setDraft({ ...draft, realtime: event.target.checked })} />
            {t("admin.nats.realtime")}
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-[var(--line)] p-3 text-sm font-semibold">
            <input
              checked={draft.jetStream.enabled}
              type="checkbox"
              onChange={(event) => setDraft({ ...draft, enabled: event.target.checked ? true : draft.enabled, jetStream: { ...draft.jetStream, enabled: event.target.checked } })}
            />
            {t("admin.nats.jetStreamEnabled")}
          </label>
          <label className="text-sm font-semibold">
            {t("admin.nats.jetStreamName")}
            <input className="field" name="jetStream.stream" spellCheck={false} value={draft.jetStream.stream} onChange={(event) => setDraft({ ...draft, jetStream: { ...draft.jetStream, stream: event.target.value } })} />
          </label>
          {extended && <>
            <label className="text-sm font-semibold">{t("admin.nats.replicas")}
              <select className="field" name="jetStream.replicas" spellCheck={false} value={draft.jetStream.replicas} onChange={event => setDraft({ ...draft, jetStream: { ...draft.jetStream, replicas: Number(event.target.value) as 1 | 3 } })}>
                <option value={1}>1</option><option value={3}>3</option>
              </select>
            </label>
            {(["maxAgeSeconds", "deadLetterMaxAgeSeconds", "deadLetterMaxBytes"] as const).map(key => (
              <label key={key} className="text-sm font-semibold">{t("admin.nats." + key)}
                <input className="field" type="number" min={key === "deadLetterMaxBytes" ? 1 : 600}
                  max={key === "deadLetterMaxBytes" ? Number.MAX_SAFE_INTEGER : 31536000} step={1} required
                  value={draft.jetStream[key] ?? ""} onChange={event => setDraft({ ...draft, jetStream: { ...draft.jetStream, [key]: Number(event.target.value) } })} />
              </label>
            ))}
          </>}
          {editableCapacity ? <label className="text-sm font-semibold">
            {t(extended ? "admin.nats.capacity" : "admin.nats.newStreamCapacity")}
            <input className="field" type="number" min={1 / bytesPerMiB} step="any" required aria-invalid={invalidCapacity}
              value={capacityEdit ?? configuredBytes / bytesPerMiB} onChange={event => setCapacityEdit(event.target.value)} />
          </label> : null}
          <label className="text-sm font-semibold">
            {t("admin.nats.maxDeliver")}
            <input className="field" min={2} max={100} type="number" name="jetStream.maxDeliver" spellCheck={false} value={draft.jetStream.maxDeliver} onChange={(event) => setDraft({ ...draft, jetStream: { ...draft.jetStream, maxDeliver: Number(event.target.value) } })} />
          </label>
          <label className="text-sm font-semibold">
            {t("admin.nats.ackWait")}
            <input className="field" min={1} max={86400} type="number" name="jetStream.ackWaitSeconds" spellCheck={false} value={draft.jetStream.ackWaitSeconds} onChange={(event) => setDraft({ ...draft, jetStream: { ...draft.jetStream, ackWaitSeconds: Number(event.target.value) } })} />
          </label>
          <label className="text-sm font-semibold">
            {t("admin.nats.publishTimeout")}
            <input className="field" min={1} max={300} type="number" name="jetStream.publishTimeoutSeconds" spellCheck={false} value={draft.jetStream.publishTimeoutSeconds} onChange={(event) => setDraft({ ...draft, jetStream: { ...draft.jetStream, publishTimeoutSeconds: Number(event.target.value) } })} />
          </label>
        </div>
      </section>

      <section className="surface rounded-lg p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold">{t("admin.nats.tasks")}</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.nats.tasksDescription")}</p>
          </div>
          <IconButton icon="plus" label={t("admin.nats.addTask")} onClick={() => {
            setDraft({ ...draft, tasks: [...draft.tasks, { code: "", enabled: true, subject: "", queueGroup: "", maxConcurrent: 1, timeoutSeconds: 300 }] });
            requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[name="taskCode-' + draft.tasks.length + '"]')?.focus());
          }} />
        </div>
        {merge.invalid && <p role="alert">{t("admin.nats.taskCode")} · {t("admin.nats.tasksDescription")}</p>}
        <div className="grid min-w-0 grid-cols-1 gap-3">
          {draft.tasks.map((task, index) => (
            <details key={index} open={index === 0 || index >= initialConfig.tasks.length} className="min-w-0 rounded-lg border border-[var(--line)] p-3 text-sm">
              <summary className="font-semibold wrap-anywhere">{task.code || t("admin.nats.addTask")} · {task.enabled ? t("common.enabled") : t("common.disabled")}</summary>
              <fieldset className="mt-3 grid min-w-0 grid-cols-1 items-end gap-4 md:grid-cols-2" aria-label={task.code || t("admin.nats.addTask")}>
                <div className="col-span-full flex items-center justify-between gap-2 border-b border-[var(--line)] pb-2">
                  <label><input checked={task.enabled} type="checkbox" onChange={e => updateTask(index, { enabled: e.target.checked })} /> {t("common.enabled")}</label>
                  <IconButton icon="trash" label={t("common.delete") + " · " + task.code} onClick={() => {
                    if (window.confirm(t("editorFlow.confirmDelete") + " " + task.code)) setDraft({ ...draft, tasks: draft.tasks.filter((_, taskIndex) => taskIndex !== index) });
                  }} />
                </div>
              <label className="col-span-full">{t("admin.nats.taskCode")}<input required className="field" name={"taskCode-" + index} spellCheck={false} value={task.code} placeholder="ai" onChange={e => updateTask(index, { code: e.target.value })} /></label>
              <label>Subject<input className="field" name={"taskSubject-" + index} spellCheck={false} value={task.subject} placeholder="ai.tasks" onChange={e => updateTask(index, { subject: e.target.value })} /></label>
              <label>{t("admin.nats.queueGroup")}<input className="field" name={"taskQueueGroup-" + index} spellCheck={false} value={task.queueGroup} placeholder="mcmods-ai-workers" onChange={e => updateTask(index, { queueGroup: e.target.value })} /></label>
              <label>{t("admin.nats.maxConcurrent")}<input className="field" min={1} max={1000} type="number" name={"taskMaxConcurrent-" + index} spellCheck={false} value={task.maxConcurrent} onChange={e => updateTask(index, { maxConcurrent: Number(e.target.value) })} /></label>
              <label>{t("admin.nats.timeout")}<input className="field" min={1} max={86400} type="number" name={"taskTimeoutSeconds-" + index} spellCheck={false} value={task.timeoutSeconds} onChange={e => updateTask(index, { timeoutSeconds: Number(e.target.value) })} /></label>
              </fieldset>
            </details>
          ))}
          {!draft.tasks.length && <EmptyState text={t("admin.nats.noTasks")} />}
        </div>
      </section>
      </fieldset>
    </div>
  );
}
