"use client";

import { scheduleVisible } from "../_lib/job-polling.mts";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { withAdminWriteLock } from "../_lib/checked-admin-write.mts";
import { apiRequest } from "../_lib/api";
import { hasPermission, hasProjectEditPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { Dialog } from "./ui/dialog";
import { IconButton } from "./ui/icon-button";
import { useEditorWrite } from "./editor/use-editor-write";

type Source = {
  sourceType: string;
  externalProjectId: string;
  externalProjectUrl: string;
  verifiedAt: string;
  gameVersions?: string[];
};

type UpdateKind = "minecraft_versions" | "changelog" | "site_downloads";
type UpdateInterval = "week" | "month" | "quarter" | "half_year" | "year" | "never";

type Setting = {
  revision?: string;
  updateKind: UpdateKind;
  sourceType: string;
  interval: UpdateInterval;
  enabled: boolean;
  updatedAt?: string | null;
  nextRunAt?: string;
  lastRunAt?: string;
  lastStatus: string;
  lastErrorCode: string;
  lastError: string;
  licenseOverride: boolean;
  licenseOverrideReason: string;
  licenseOverrideSource: string;
};

type AutomationRun = {
  id: string;
  updateKind: UpdateKind;
  status: string;
  attempts: number;
  result: unknown;
  lastErrorCode: string;
  lastError: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
};

type AutomationData = {
  project: { id: string; type: string; url: string };
  sources: Source[];
  settings: Setting[];
};

const updateIntervals: UpdateInterval[] = ["week", "month", "quarter", "half_year", "year", "never"];

function runStatusLabel(value: string, t: (key: string) => string) {
  return ["never", "pending", "running", "completed", "dead_letter"].includes(value)
    ? t("projectAutomation.runStates." + value) : value;
}

type SettingsProps = { projectType: string; projectId: string; token: string };

export function ProjectAutoUpdateSettings(props: SettingsProps) {
  const { user } = useAuthSnapshot();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const scoped = hasProjectEditPermission(user, props.projectId) || hasPermission(user, "admin.*");
  const allowed = (permission: string) => scoped || hasPermission(user, permission);
  const canRead = allowed("project.auto_update.view");
  const canWrite = canRead && allowed("project.auto_update.configure");
  const canBind = allowed("project.external_source.bind");
  const canRun = allowed("project.auto_update.run");
  const canReadLogs = allowed("project.auto_update.view_logs");
  const canOverride = hasPermission(user, "project.auto_update.redistribution_override");
  if (!canRead && !canReadLogs && !canBind && !canRun) return null;
  const modal = props.projectType === "mod";
  if (modal && !scoped && !canWrite && !canBind && !canRun) return null;
  return (
    <>
    {modal && <IconButton icon="gear" label={t("projectAutomation.title")} aria-haspopup="dialog"
      expanded={open} onClick={() => setOpen(true)} />}
    {(!modal || open) && <ProjectAutoUpdateSettingsSession
      close={modal ? () => setOpen(false) : undefined}
      key={`${user?.id || "guest"}:${props.token}:${props.projectType}:${props.projectId}:${canRead}${canReadLogs}${canOverride}${canWrite}${canBind}${canRun}`}
      {...props}
      canRead={canRead}
      canWrite={canWrite}
      canBind={canBind}
      canRun={canRun}
      canReadLogs={canReadLogs}
      canOverride={canOverride}
    />}
    </>
  );
}

function ProjectAutoUpdateSettingsSession({
  close,
  projectType,
  projectId,
  token,
  canRead,
  canWrite,
  canBind,
  canRun,
  canReadLogs,
  canOverride,
}: SettingsProps & {
  close?: () => void;
  canRead: boolean;
  canWrite: boolean;
  canBind: boolean;
  canRun: boolean;
  canReadLogs: boolean;
  canOverride: boolean;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<AutomationData>();
  const [drafts, setDrafts] = useState<Partial<Record<UpdateKind, Partial<Setting>>>>({});
  const bindingForm = useRef<HTMLFormElement>(null);
  const [binding, setBinding] = useState("modrinth");
  const [queued, setQueued] = useState<{ id: string; kind: UpdateKind }>();
  const [conflicts, setConflicts] = useState<Setting[]>([]);
  const draftBase = useRef(new Map<UpdateKind, AutomationData>());
  const [historyVersion, setHistoryVersion] = useState(0);
  const mutation = useEditorWrite();
  const pendingRead = useRef<AbortController | null>(null);
  const [readError, setReadError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const base = `/api/v1/projects/${encodeURIComponent(projectType)}/${encodeURIComponent(projectId)}/automation`;

  const load = useCallback(async () => {
    if (!canRead) return true;
    pendingRead.current?.abort();
    const controller = new AbortController();
    pendingRead.current = controller;
    setLoading(true);
    try {
      const value = await apiRequest<AutomationData>(base, { signal: controller.signal }, token);
      if (controller.signal.aborted) return false;
      setData({ ...value, settings: normalizeSettings(value.settings, value.sources) });
      setReadError("");
      return true;
    } catch (error) {
      if (!controller.signal.aborted) setReadError(errorMessage(error));
      return false;
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [base, canRead, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      pendingRead.current?.abort();
    };
  }, [load]);

  async function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canBind) return;
    const request = mutation.beginWrite();
    if (!request) return;
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSaving(true);
    try {
      await apiRequest(
        base + "/sources",
        {
          method: "POST",
          signal: request.signal,
          body: JSON.stringify({
            sourceType: form.get("sourceType"),
            url: form.get("url"),
            gameVersions:
              binding === "github" && form.get("versions")
                ? String(form.get("versions"))
                    .split(/[,\s]+/)
                    .filter(Boolean)
                : undefined,
          }),
        },
        token,
      );
      if (request.signal.aborted) return;
      formElement.reset();
      await load();
    } catch (error) {
      if (!request.signal.aborted) setMessage(errorMessage(error));
    } finally {
      if (mutation.finishWrite(request)) setSaving(false);
    }
  }

  async function readCurrent(signal: AbortSignal) {
    const latest = await apiRequest<AutomationData>(base, { signal }, token);
    signal.throwIfAborted();
    return { ...latest, settings: normalizeSettings(latest.settings, latest.sources) };
  }

  async function persistSettings(kinds: UpdateKind[], signal: AbortSignal) {
    if (!data || !canWrite) throw new Error(t("common.loadFailed"));
    const current = await readCurrent(signal);
    const changed = current.settings.filter(
      (item) =>
        kinds.includes(item.updateKind) &&
        !sameConfiguration(
          draftBase.current.get(item.updateKind) ?? data,
          current,
          item.updateKind,
          drafts[item.updateKind]?.sourceType,
        ),
    );
    if (changed.length) {
      setData(current);
      setConflicts(changed);
      throw new Error(t("drafts.revisionConflict"));
    }
    const items = current.settings.filter(stored => kinds.includes(stored.updateKind)).map((stored) => {
      const setting = { ...stored, ...drafts[stored.updateKind] };
      if (invalidSetting(setting, current.sources, canOverride))
        throw new Error(t("editorFlow.invalidAutomation"));
      return {
        kind: setting.updateKind,
        revision: stored.revision,
        sourceType: setting.sourceType,
        interval: setting.interval,
        enabled: setting.enabled,
        ...(canOverride && setting.updateKind === "site_downloads"
          ? {
              licenseOverride: setting.licenseOverride,
              licenseOverrideReason: setting.licenseOverride ? setting.licenseOverrideReason.trim() : "",
              licenseOverrideSource: setting.licenseOverride ? setting.licenseOverrideSource.trim() : "",
            }
          : {}),
      };
    });
    if (!items.length) throw new Error(t("drafts.revisionConflict"));
    const saved = await apiRequest<AutomationData>(
      base,
      { method: "PUT", body: JSON.stringify({ items }), signal },
      token,
    );
    signal.throwIfAborted();
    const result =
      saved?.settings && saved.sources
        ? { ...saved, settings: normalizeSettings(saved.settings, saved.sources) }
        : await readCurrent(signal);
    setData(result);
    for (const kind of kinds) draftBase.current.delete(kind);
    setDrafts((current) => {
      const next = { ...current };
      for (const kind of kinds) if (current[kind] === drafts[kind]) delete next[kind];
      return next;
    });
    return result;
  }

  const changedKinds = data?.settings.filter(item => needsSave(item.updateKind)).map(item => item.updateKind) ?? [];
  async function save() {
    if (!data || !canWrite || !changedKinds.length) return;
    const request = mutation.beginWrite();
    if (!request) return;
    setMessage("");
    setSaving(true);
    try {
      await withAdminWriteLock(base, () =>
        persistSettings(changedKinds, request.signal),
      );
      if (request.signal.aborted) return;
      setMessage(t("projectAutomation.saved"));
    } catch (error) {
      if (!request.signal.aborted) setMessage(errorMessage(error));
    } finally {
      if (mutation.finishWrite(request)) setSaving(false);
    }
  }

  function needsSave(kind: UpdateKind) {
    const stored = data?.settings.find(setting => setting.updateKind === kind);
    return !!stored && (stored.updatedAt === null || JSON.stringify({ ...stored, ...drafts[kind] }) !== JSON.stringify(stored));
  }

  async function run(kind: UpdateKind) {
    if (!canRun || (needsSave(kind) && !canWrite)) return;
    const request = mutation.beginWrite();
    if (!request) return;
    setMessage("");
    setSaving(true);
    try {
      await withAdminWriteLock(base, async () => {
        const expected = needsSave(kind) ? await persistSettings([kind], request.signal) : data;
        if (expected && canRead) {
          const actual = await readCurrent(request.signal);
          if (!sameConfiguration(expected, actual, kind)) {
            setData(actual);
            throw new Error(t("drafts.revisionConflict"));
          }
        }
        request.signal.throwIfAborted();
        const receipt = await apiRequest<{ id: string }>(
          base + "/runs",
          { method: "POST", body: JSON.stringify({ kind, revision: expected?.settings.find(item => item.updateKind === kind)?.revision }), signal: request.signal },
          token,
        );
        if (request.signal.aborted) return;
        setQueued({ id: receipt.id, kind });
        setHistoryVersion((value) => value + 1);
      });
      if (!request.signal.aborted) await load();
    } catch (error) {
      if (!request.signal.aborted) setMessage(errorMessage(error));
    } finally {
      if (mutation.finishWrite(request)) setSaving(false);
    }
  }

  function update(kind: UpdateKind, values: Partial<Setting>) {
    if (!data || saving || !canWrite) return;
    if (!draftBase.current.has(kind)) draftBase.current.set(kind, data);
    if (values.interval === "never" || values.sourceType === "") values.enabled = false;
    setMessage("");
    setDrafts((current) => ({ ...current, [kind]: { ...current[kind], ...values } }));
  }

  function dismiss() {
    if (saving) return;
    const unbound = bindingForm.current && new FormData(bindingForm.current);
    if ((changedKinds.some(kind => drafts[kind]) || unbound?.get("url") || unbound?.get("versions")) &&
        !window.confirm(t("common.discardChangesConfirm"))) return;
    close?.();
  }
  const content = (
    <section className={close ? "min-w-0 [overflow-wrap:anywhere]" : "mt-6 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5"}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold" tabIndex={close ? -1 : undefined} data-initial-focus={close ? true : undefined}>
          {t("projectAutomation.title")}
        </h2>
        {close && <IconButton icon="close" label={t("common.close")} disabled={saving} onClick={dismiss} />}
      </div>
      <p className="mt-2 text-sm text-[var(--muted)]">{t("projectAutomation.description")}</p>
      {queued && (
        <p role="status" className="break-all">
          {t("projectAutomation.queued")} · {t("projectAutomation.kinds." + queued.kind)} · {queued.id}
        </p>
      )}
      {conflicts.map((item) => (
        <section className="min-w-0 rounded-lg border border-[var(--warning)] p-3" key={item.updateKind}>
          <h3>{t("projectAutomation.kinds." + item.updateKind)}</h3>
          <p>{t("editorFlow.published")}</p>
          <pre className="whitespace-pre-wrap break-all">{JSON.stringify(item, null, 2)}</pre>
          <p>{t("editorFlow.mine")}</p>
          <pre className="whitespace-pre-wrap break-all">{JSON.stringify(drafts[item.updateKind], null, 2)}</pre>
          {[true, false].map((keep) => (
            <button
              key={String(keep)}
              type="button"
              className="button-secondary focus-ring"
              onClick={() => {
                if (keep && data) draftBase.current.set(item.updateKind, data);
                else {
                  draftBase.current.delete(item.updateKind);
                  setDrafts({ ...drafts, [item.updateKind]: undefined });
                }
                setConflicts(conflicts.filter((c) => c !== item));
                setMessage("");
              }}
            >
              {t(keep ? "admin.ai.applyEdits" : "admin.ai.discardEdits")}
            </button>
          ))}
        </section>
      ))}
      {message ? (
        <p role="alert" className="mt-3 rounded-lg border border-[var(--line)] p-3 text-sm font-bold">
          {message}
        </p>
      ) : null}

      {canRead && !data && !readError && <p role="status">{t("common.loading")}</p>}
      {readError && (
        <div role="alert" className="mt-3 text-sm">
          <p>{readError}</p>
          <button
            className="button-secondary focus-ring mt-2"
            disabled={loading || saving}
            type="button"
            onClick={() => void load()}
          >
            {t("common.retry")}
          </button>
        </div>
      )}
      {canBind && (
        <form ref={bindingForm} className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap" onSubmit={bind}>
          <select
            aria-label={t("projectAutomation.source")}
            disabled={saving}
            className="field w-auto"
            name="sourceType"
            value={binding}
            onChange={(e) => setBinding(e.target.value)}
          >
            <option value="modrinth">Modrinth</option>
            <option value="curseforge">CurseForge</option>
            <option value="github">GitHub</option>
          </select>
          <input
            aria-label={t("projectAutomation.sourceUrl")}
            disabled={saving}
            className="field w-full sm:min-w-64 sm:flex-1"
            name="url"
            required
            type="url" inputMode="url" spellCheck={false} autoComplete="off"
            placeholder={t("projectAutomation.sourceUrl")}
          />
          {binding === "github" && (
            <input
              className="field"
              disabled={saving}
              name="versions"
              placeholder="Minecraft 1.21, 1.20.1"
              aria-label="Minecraft"
            />
          )}
          <button className="button-secondary focus-ring" disabled={saving} type="submit">
            {t("projectAutomation.verifySource")}
          </button>
        </form>
      )}

      {data && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {data.sources.map((source) => (
              <a
                className="rounded-full border border-[var(--line)] px-3 py-1 text-xs font-bold text-[var(--accent)]"
                href={source.externalProjectUrl}
                key={source.sourceType}
                rel="noreferrer"
                target="_blank"
              >
                {source.sourceType} · {source.externalProjectId} ↗
              </a>
            ))}
          </div>

          <div className="mt-5 grid gap-4">
            {data.settings
              .map((stored) => ({ ...stored, ...drafts[stored.updateKind] }))
              .map((item) => (
                <article className="rounded-xl border border-[var(--line)] p-4" key={item.updateKind}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-black">{t(`projectAutomation.kinds.${item.updateKind}`)}</h3>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        {runStatusLabel(item.lastStatus, t)}
                        {item.lastError ? ` · ${item.lastError}` : ""}
                      </p>
                    </div>
                    <button
                      className="button-secondary focus-ring"
                      disabled={
                        saving ||
                        loading ||
                        !!conflicts.length ||
                        invalidSetting(item, data.sources, canOverride) ||
                        !canRun ||
                        !item.sourceType ||
                        (needsSave(item.updateKind) && !canWrite)
                      }
                      type="button"
                      onClick={() => void run(item.updateKind)}
                    >
                      {t(needsSave(item.updateKind) ? "projectAutomation.saveAndRun" : "projectAutomation.runNow")}
                    </button>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-3">
                    <label className="grid gap-1 text-sm font-bold">
                      {t("projectAutomation.source")}
                      <select
                        disabled={saving || !canWrite || (item.licenseOverride && !canOverride)}
                        className="field"
                        value={item.sourceType}
                        onChange={(event) => update(item.updateKind, { sourceType: event.target.value })}
                      >
                        <option value="">—</option>
                        {data.sources
                          .filter(
                            (source) => item.updateKind !== "minecraft_versions" || source.sourceType !== "github",
                          )
                          .map((source) => (
                            <option key={source.sourceType} value={source.sourceType}>
                              {source.sourceType}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="grid gap-1 text-sm font-bold">
                      {t("projectAutomation.interval")}
                      <select
                        disabled={saving || !canWrite}
                        className="field"
                        value={item.interval}
                        onChange={(event) =>
                          update(item.updateKind, { interval: event.target.value as UpdateInterval })
                        }
                      >
                        {updateIntervals.map((value) => (
                          <option key={value} value={value}>
                            {t(`projectAutomation.intervals.${value}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="mt-7 flex gap-2 font-bold">
                      <input
                        disabled={saving || !canWrite || item.interval === "never" || !item.sourceType}
                        checked={item.enabled}
                        type="checkbox"
                        onChange={(event) => update(item.updateKind, { enabled: event.target.checked })}
                      />
                      {t("common.enabled")}
                    </label>
                  </div>
                  {(item.interval === "never" || !item.sourceType) && (
                    <p className="text-sm">{t("editorFlow.scheduleHelp")}</p>
                  )}
                  {invalidSetting(item, data.sources, canOverride) && (
                    <p role="alert">{t("editorFlow.invalidAutomation")}</p>
                  )}
                  {item.updateKind === "site_downloads" ? (
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      <label className="flex gap-2 font-bold">
                        <input
                          disabled={saving || !canWrite || !canOverride}
                          checked={item.licenseOverride}
                          type="checkbox"
                          onChange={(event) => update(item.updateKind, { licenseOverride: event.target.checked })}
                        />
                        {t("projectAutomation.licenseOverride")}
                      </label>
                      {item.licenseOverride && canOverride ? (
                        <>
                          <input
                            aria-label={t("projectAutomation.overrideReason")}
                            disabled={saving || !canWrite || !canOverride}
                            className="field"
                            value={item.licenseOverrideReason}
                            onChange={(event) => update(item.updateKind, { licenseOverrideReason: event.target.value })}
                            placeholder={t("projectAutomation.overrideReason")}
                          />
                          <input
                            aria-label={t("projectAutomation.overrideSource")}
                            disabled={saving || !canWrite || !canOverride}
                            className="field sm:col-span-2"
                            value={item.licenseOverrideSource}
                            onChange={(event) => update(item.updateKind, { licenseOverrideSource: event.target.value })}
                            placeholder={t("projectAutomation.overrideSource")}
                          />
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              ))}
          </div>

          <button
            className="button-primary focus-ring mt-5"
            disabled={
              saving ||
              loading ||
              !canWrite ||
              !changedKinds.length ||
              !!conflicts.length ||
              data.settings.some((item) =>
                invalidSetting({ ...item, ...drafts[item.updateKind] }, data.sources, canOverride),
              )
            }
            type="button"
            onClick={() => void save()}
          >
            {saving ? t("common.saving") : t("common.save")}
          </button>
          {!changedKinds.length && canWrite && <p role="status" className="mt-2 text-sm text-[var(--muted)]">{t("editorFlow.currentSettings")}</p>}
        </>
      )}
      {!canRead && canRun && (
        <div className="mt-4 grid gap-2">
          {(["minecraft_versions", "changelog", "site_downloads"] as const).map((kind) => (
            <button
              className="button-secondary focus-ring"
              key={kind}
              disabled={saving}
              type="button"
              onClick={() => void run(kind)}
            >
              {t("projectAutomation.runNow")} · {t(`projectAutomation.kinds.${kind}`)}
            </button>
          ))}
        </div>
      )}
      {canReadLogs && <AutomationHistory base={base} token={token} version={historyVersion} />}
    </section>
  );
  return close ? <Dialog aria-label={t("projectAutomation.title")} aria-busy={saving}
    onDismiss={dismiss} className="focus-scroll w-[min(48rem,100vw-2rem)] overflow-y-auto overscroll-contain">
    {content}
  </Dialog> : content;
}

function sameConfiguration(a: AutomationData, b: AutomationData, kind: UpdateKind, requestedSource?: string) {
  function version(data: AutomationData) {
    const item = data.settings.find((row) => row.updateKind === kind)!;
    const source = data.sources.find((row) => row.sourceType === (requestedSource ?? item.sourceType));
    return JSON.stringify([
      item.revision,
      item.updatedAt,
      item.enabled,
      item.interval,
      item.sourceType,
      item.licenseOverride,
      item.licenseOverrideReason,
      item.licenseOverrideSource,
      source?.externalProjectId,
      source?.verifiedAt,
      source?.gameVersions,
    ]);
  }
  return version(a) === version(b);
}

function invalidSetting(item: Setting, sources: Source[], canOverride: boolean) {
  const source = sources.find((row) => row.sourceType === item.sourceType);
  return (
    (item.enabled && item.interval === "never") ||
    ((item.enabled || item.licenseOverride) && !source) ||
    (item.licenseOverride &&
      canOverride &&
      (!item.licenseOverrideReason.trim() || !item.licenseOverrideSource.trim())) ||
    (item.enabled &&
      item.updateKind === "site_downloads" &&
      item.sourceType === "github" &&
      !source?.gameVersions?.length)
  );
}

function AutomationHistory({ base, token, version }: { base: string; token: string; version: number }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="focus-ring cursor-pointer">{t("projectAutomation.runHistory")}</summary>
      {open && <RunPages key={version} base={base} token={token} />}
    </details>
  );
}

function RunPages({ base, token }: { base: string; token: string }) {
  const { t } = useI18n();
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [cursor, setCursor] = useState("");
  const [next, setNext] = useState("");
  const [expanded, setExpanded] = useState(new Set<string>());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let remaining = 20;
    let cancel: () => void;
    async function read() {
      setBusy(true);
      try {
        const query = new URLSearchParams({ limit: "20" });
        if (cursor) query.set("cursor", cursor);
        const page = await apiRequest<{ items: AutomationRun[]; hasMore: boolean; nextCursor: string }>(
          base + "/runs?" + query,
          { signal: controller.signal },
          token,
        );
        if (controller.signal.aborted) return;
        setError("");
        setNext(page.hasMore ? page.nextCursor : "");
        setRuns((old) =>
          Array.from(new Map([...(cursor ? old : []), ...page.items].map((run) => [run.id, run])).values()),
        );
        if (page.items.some((run) => ["pending", "running"].includes(run.status)) && remaining-- > 0)
          cancel = scheduleVisible(read, 5000);
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e));
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    cancel = scheduleVisible(read, 0);
    return () => {
      controller.abort();
      cancel();
    };
  }, [base, token, attempt, cursor]);
  return (
    <div aria-busy={busy} className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
      <button
        type="button"
        className="button-secondary focus-ring"
        disabled={busy}
        onClick={() => {
          setCursor("");
          setAttempt(attempt + 1);
        }}
      >
        {t("common.refresh")}
      </button>
      {error && (
        <p role="alert">
          {error}{" "}
          <button type="button" onClick={() => setAttempt(attempt + 1)}>
            {t("common.retry")}
          </button>
        </p>
      )}
      {runs.map((run) => (
        <details
          key={run.id}
          className="min-w-0 [overflow-wrap:anywhere]"
          onToggle={(event) => {
            const open = event.currentTarget.open;
            setExpanded((ids) => {
              const next = new Set(ids);
              if (open) next.add(run.id);
              else next.delete(run.id);
              return next;
            });
          }}
        >
          <summary className="focus-ring cursor-pointer">
            {run.createdAt ? new Date(run.createdAt).toLocaleString() : t("mods.detail.notProvided")} ·{" "}
            {t("projectAutomation.kinds." + run.updateKind)} · {runStatusLabel(run.status, t)} · {run.id}
            {run.startedAt &&
              run.finishedAt &&
              " · " + Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000) + "s"}
            {run.lastErrorCode || run.lastError ? " · " + (run.lastErrorCode || run.lastError.slice(0, 120)) : ""}
          </summary>
          <button
            type="button"
            className="button-secondary focus-ring"
            onClick={() =>
              Promise.resolve()
                .then(() => navigator.clipboard.writeText(JSON.stringify(run, null, 2)))
                .catch(() => setError(t("common.copyFailed")))
            }
          >
            {t("editorFlow.copy")}
          </button>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">
            {expanded.has(run.id) && JSON.stringify(run, null, 2)}
          </pre>
        </details>
      ))}
      {next && !error && (
        <button type="button" disabled={busy} className="button-secondary focus-ring" onClick={() => setCursor(next)}>
          {t("editorFlow.more")}
        </button>
      )}
    </div>
  );
}

function normalizeSettings(settings: Setting[], sources: Source[]) {
  const defaults: Setting[] = [
    defaultSetting("minecraft_versions", "quarter"),
    defaultSetting("changelog", "never"),
    defaultSetting("site_downloads", "never"),
  ];
  return defaults.map((fallback) => {
    const current = settings.find((item) => item.updateKind === fallback.updateKind);
    return {
      ...fallback,
      ...current,
      sourceType:
        current?.sourceType ??
        sources.find((source) => fallback.updateKind !== "minecraft_versions" || source.sourceType !== "github")
          ?.sourceType ??
        "",
    };
  });
}

function defaultSetting(kind: UpdateKind, interval: UpdateInterval): Setting {
  return {
    updateKind: kind,
    sourceType: "",
    interval,
    enabled: false,
    lastStatus: "never",
    lastErrorCode: "",
    lastError: "",
    licenseOverride: false,
    licenseOverrideReason: "",
    licenseOverrideSource: "",
  };
}

function errorMessage(value: unknown) {
  return value instanceof Error ? value.message : String(value);
}
