"use client";

import { IconButton } from "./ui/icon-button";
import { AdminPanelHeading } from "./admin-navigation";
import { createAITask } from "../_lib/verified-intent";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { ApiError, apiErrorMessage } from "../_lib/api-error.mts";
import { resolveAIDeliveryFailure, taskExecutionAction } from "../_lib/ai-delivery-retry.mts";
import { aiTaskStatuses, aiTaskStatusLabel, aiTranslationTaskTypes } from "../_lib/admin-ai-tasks";
import { useI18n } from "../_lib/i18n-provider";
import { EmptyState, InlineMessage, cleanError, displayCell, type LogRow } from "./admin-console-shared";

function costCNY(value: unknown, locale: string, unknown: string) {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat(locale, { style: "currency", currency: "CNY", minimumFractionDigits: 6, maximumFractionDigits: 6 }).format(value / 1_000_000)
    : unknown;
}

type AIRequestBudgetRow = {
  provider: string;
  model: string;
  state: "reserved" | "settled" | "usage_unknown" | "reconcile";
  requests: number;
  input_tokens: number;
  output_tokens: number;
  cost_micros: number;
  reserved_tokens: number;
  reserved_cost_micros: number;
};

export function AICostsPanel({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [stats, setStats] = useState<Record<string, unknown> | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiRequest<Record<string, unknown>>("/api/v1/admin/ai/stats", {}, token)
      .then((data) => {
        if (!cancelled) setStats(data);
      })
      .catch((error) => { if (!cancelled) setMessage(cleanError(error)); });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const byStatus = Array.isArray(stats?.byStatus) ? stats.byStatus as LogRow[] : [];
  const byProvider = Array.isArray(stats?.byProvider) ? stats.byProvider as LogRow[] : [];
  const requestBudget = Array.isArray(stats?.requestBudget) ? stats.requestBudget as AIRequestBudgetRow[] : undefined;
  const tokenFormat = new Intl.NumberFormat(locale);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <section className="surface rounded-lg p-4">
        <AdminPanelHeading>{t("admin.ai.costs")}</AdminPanelHeading>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.ai.costsDesc")}</p>
        {message ? <InlineMessage text={message} /> : null}
      </section>
      <AIStatsTable title={t("admin.ai.byStatus")} rows={byStatus} />
      <AIStatsTable title={t("admin.ai.byProvider")} rows={byProvider} />
      <section className="surface rounded-lg p-4">
        <h2 className="font-bold">{t("admin.ai.requestBudgetTitle")}</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("admin.ai.requestBudgetDesc")}</p>
        {stats && !requestBudget ? <InlineMessage text={t("admin.ai.budgetUnavailable")} /> : null}
        {requestBudget ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
          <thead><tr>{[t("admin.ai.provider"), t("admin.ai.model"), t("admin.status"), t("admin.ai.requestCount"), t("admin.ai.tokens"), t("admin.ai.cost") + " (CNY)", t("admin.ai.reservedTokens"), t("admin.ai.reservedCost")].map((heading) => <th scope="col" className="border-b border-[var(--line)] px-2 py-2" key={heading}>{heading}</th>)}</tr></thead>
          <tbody>{requestBudget.map((row) => <tr key={`${row.provider}/${row.model}/${row.state}`}>
            <td className="border-b border-[var(--line)] px-2 py-2">{row.provider}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{row.model}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{t(`admin.ai.requestStates.${row.state}`)}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{tokenFormat.format(row.requests)}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{row.state === "settled" ? `${tokenFormat.format(row.input_tokens)} / ${tokenFormat.format(row.output_tokens)}` : t("admin.ai.unknownUsage")}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{row.state === "settled" ? costCNY(row.cost_micros, locale, t("admin.ai.unknownUsage")) : t("admin.ai.unknownUsage")}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{tokenFormat.format(row.reserved_tokens)}</td>
            <td className="border-b border-[var(--line)] px-2 py-2">{costCNY(row.reserved_cost_micros, locale, t("admin.ai.unknownUsage"))}</td>
          </tr>)}</tbody>
        </table>{!requestBudget.length ? <EmptyState text={t("admin.logs.noRecords")} /> : null}</div> : null}
      </section>
    </div>
  );
}

export function AITaskLogsPanel({ token, canEnqueue }: { token: string; canEnqueue: boolean }) {
  const { t, locale } = useI18n();
  const [rows, setRows] = useState<LogRow[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [message, setMessage] = useState("");

  const [retryingUID, setRetryingUID] = useState("");
  const [deliveryQueuedUIDs, setDeliveryQueuedUIDs] = useState<Map<string, string>>(() => new Map());
  const [loading, setLoading] = useState(false);
  const [completedActions, setCompletedActions] = useState<Record<string, string>>({});
  const [pollFailures, setPollFailures] = useState(0);
  const acceptedUIDs = useRef(new Map<string, string>());
  const operationInFlight = useRef(false);
  const loadGeneration = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const active = useRef(true);
  const [receipt, setReceipt] = useState("");
  const [next, setNext] = useState("");
  const [extra, setExtra] = useState(() => ({ taskUid: "", taskType: "", from: new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10), to: "" }));
  const [applied, setApplied] = useState({ query, status, ...extra });
  const latestFilters = useRef(applied);
  const debounce = useRef(0);
  function submit() {
    window.clearTimeout(debounce.current);
    setRows([]); setNext(""); setMessage("");
    setApplied({ query, status, ...extra });
  }
  useEffect(() => {
    latestFilters.current = applied;
    if (query === applied.query && status === applied.status) return;
    debounce.current = window.setTimeout(() => {
      setRows([]); setNext(""); setApplied({ ...applied, query, status });
    }, 250);
    return () => window.clearTimeout(debounce.current);
  }, [applied, query, status]);
  const invalidateLoad = useCallback(() => { loadGeneration.current++; loadController.current?.abort(); }, []);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; invalidateLoad(); };
  }, [invalidateLoad]);

  const load = useCallback(async (cursor = "") => {
    const generation = ++loadGeneration.current;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const params = new URLSearchParams();
    if (latestFilters.current.query) params.set("q", latestFilters.current.query);
    if (latestFilters.current.status) params.set("status", latestFilters.current.status);
    for (const key of ["taskType", "taskUid", "from", "to"] as const) {
      const value = latestFilters.current[key];
      if (value) params.set(key, value);
    }
    if (cursor) params.set("cursor", cursor);
    params.set("limit", "100");
    let nextCursor = "";
    if (active.current) setLoading(true);
    try {
      const data = await apiRequest<LogRow[]>(`/api/v1/admin/ai/tasks?${params.toString()}`, { signal: controller.signal, cache: "no-store",
        onHeaders: headers => { if (headers.get("X-Has-More") === "true") nextCursor = headers.get("X-Next-Cursor") || ""; } }, token);
      if (active.current && !controller.signal.aborted && generation === loadGeneration.current) { setRows(previous => cursor ? [...previous, ...data.filter(row => !previous.some(x => x.task_uid === row.task_uid))] : data); setNext(nextCursor); setPollFailures(0); }
    } catch (error) {
      if (!active.current || controller.signal.aborted || generation !== loadGeneration.current) return;
      setPollFailures(count => count + 1);
      throw error;
    } finally {
      if (active.current && generation === loadGeneration.current) setLoading(false);
    }
  }, [token]);

  const reportLoadError = useEffectEvent((error: unknown) => {
    if (active.current) setMessage(apiErrorMessage(error, t, t("common.loadFailed")));
  });
  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch(reportLoadError); }, 0);
    return () => { window.clearTimeout(timer); invalidateLoad(); };
  }, [invalidateLoad, load, applied]);

  const hasActiveTasks = rows.some(row => ["queued", "running", "retrying"].includes(String(row.status)));
  useEffect(() => {
    if (!hasActiveTasks || loading || retryingUID || rows.length > 100) return;
    let timer: number;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => void load().catch(reportLoadError), Math.min(30000, 2500 * 2 ** Math.min(4, pollFailures)));
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", schedule); };
  }, [hasActiveTasks, load, loading, pollFailures, applied, retryingUID, rows.length]);

  async function refresh(cursor = "") {
    setMessage("");
    try { await load(cursor); } catch (error) { if (active.current) setMessage(apiErrorMessage(error, t, t("common.loadFailed"))); }
  }

  async function retryDelivery(row: LogRow) {
    const failure = resolveAIDeliveryFailure(row);
    if (!canEnqueue || !failure?.retryable || !failure.deadLetterId || operationInFlight.current || acceptedUIDs.current.get(failure.taskUID) === failure.deadLetterId) return;
    const deadLetterId = failure.deadLetterId;
    operationInFlight.current = true;
    setRetryingUID(failure.taskUID);
    setMessage("");
    try {
      const result = await apiRequest<{ id: string; status: string; deliveryQueued: boolean }>(
        `/api/v1/admin/ai/tasks/${encodeURIComponent(failure.taskUID)}/retry-delivery`, { method: "POST" }, token,
      );
      if (!active.current) return;
      if (result.id !== failure.taskUID || result.status !== "queued" || result.deliveryQueued !== true) throw new Error("Invalid AI delivery retry response");
      acceptedUIDs.current.set(failure.taskUID, deadLetterId);
      setDeliveryQueuedUIDs((current) => new Map(current).set(failure.taskUID, deadLetterId));
      setMessage(t("admin.ai.deliveryRetryQueued"));
      try { await load(); }
      catch { if (active.current) setMessage(t("admin.ai.deliveryRetryRefreshFailed")); }
    } catch (error) {
      if (active.current) setMessage(error instanceof ApiError && error.code === "AI_DELIVERY_RETRY_UNAVAILABLE"
        ? t("admin.ai.deliveryRetryUnavailable") : apiErrorMessage(error, t, t("admin.ai.deliveryRetryFailed")));
    } finally {
      operationInFlight.current = false;
      if (active.current) setRetryingUID("");
    }
  }

  async function changeExecution(row: LogRow) {
    const action = taskExecutionAction(row);
    const uid = String(row.task_uid);
    if (!canEnqueue || !action || operationInFlight.current || completedActions[uid] === action) return;
    const prompt = action === "retry" ? "admin.ai.confirmNewAttempt" : "admin.ai.confirmCancelTask";
    if (!window.confirm(t(prompt, { id: uid }))) return;
    operationInFlight.current = true;
    setRetryingUID(uid);
    try {
      const result = await apiRequest<{ taskId: string; retryOfTaskId?: string; status: string }>(
        `/api/v1/admin/ai/tasks/${encodeURIComponent(uid)}/${action}`, { method: "POST" }, token);
      if (!active.current) return;
      const valid = action === "retry" ? result.status === "queued" && result.retryOfTaskId === uid && result.taskId && result.taskId !== uid
        : result.status === "failed" && result.taskId === uid;
      if (!valid) throw new Error(t("common.loadFailed"));
      setCompletedActions(current => ({ ...current, [uid]: action }));
      setReceipt(t("admin.ai.actionReceipt", { id: result.taskId, status: aiTaskStatusLabel(result.status, t) }));
      await refresh();
    } catch (error) {
      if (active.current) setMessage(apiErrorMessage(error, t, t("common.loadFailed")));
    } finally {
      operationInFlight.current = false;
      if (active.current) setRetryingUID("");
    }
  }

  async function createTestTask() {
    if (!canEnqueue || operationInFlight.current) return;
    operationInFlight.current = true;
    setRetryingUID("test-task");
    setMessage("");
    try {
      const accepted = await createAITask(token, {
        taskType: aiTranslationTaskTypes.i18n,
        payload: { sourceLocale: "zh-CN", targetLocale: "en-US", items: [{ key: "test", text: "测试" }] },
      });
      if (!active.current) return;
      setReceipt(t("admin.ai.actionReceipt", { id: accepted.taskUid || accepted.id, status: aiTaskStatusLabel(accepted.status, t) }));
      await refresh();
    } catch (error) {
      if (active.current) setMessage(apiErrorMessage(error, t, t("admin.ai.deliveryRetryFailed")));
    } finally {
      operationInFlight.current = false;
      if (active.current) setRetryingUID("");
    }
  }

  return (
    <section className="surface rounded-lg p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <AdminPanelHeading>{t("admin.ai.taskLogs")}</AdminPanelHeading>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.ai.taskLogsDesc")}</p>
        </div>
        {canEnqueue ? <button className="button-primary focus-ring" disabled={Boolean(retryingUID)} type="button" onClick={createTestTask}>
          {t("admin.ai.createTestTask")}
        </button> : null}
      </div>
      <form onSubmit={e => { e.preventDefault(); submit(); }}>
      <fieldset disabled={Boolean(retryingUID)} className="mb-4 grid min-w-0 grid-cols-1 items-end gap-3 md:grid-cols-3">
        {(["taskUid", "taskType", "from", "to"] as const).map(key => <label key={key}>
          {key === "taskUid" ? "Task UID" : t(key === "taskType" ? "admin.ai.taskType" : "admin.community." + key)}
          <input className="field" type={key === "from" || key === "to" ? "date" : "text"}
            value={extra[key]} onChange={e => setExtra({ ...extra, [key]: e.target.value })} />
        </label>)}
        <label>{t("common.search")}<input name="q" autoComplete="off" className="field" value={query} placeholder={t("admin.logs.searchPlaceholder") + "…"} onChange={(event) => setQuery(event.target.value)} /></label>
        <label>{t("admin.status")}<select name="status" className="field" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{t("admin.ai.allStatuses")}</option>
          {aiTaskStatuses.map(value => <option key={value} value={value}>{aiTaskStatusLabel(value, t)}</option>)}
        </select></label>
        <button className="button-secondary focus-ring" type="submit" disabled={loading}>
          {t("admin.logs.query")}
        </button>
      </fieldset></form>
      {receipt && <p role="status" className="wrap-anywhere">{receipt}</p>}
      {message && <IconButton icon="refresh" label={t("common.retry")} disabled={loading} onClick={() => void refresh()} />}
      {message ? <p role="status" className="mb-3 text-sm font-semibold">{message}</p> : null}
      <p className="mb-3 text-sm text-[var(--muted)]">{t("admin.ai.deliveryRetryHint")}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead>
            <tr>
              {["ID", t("admin.ai.taskType"), t("admin.ai.provider"), t("admin.ai.model"), t("admin.status"), t("admin.ai.tokens"), t("admin.ai.cost") + " (CNY)", t("admin.createdAt"), t("admin.ai.delivery")].map((heading) => (
                <th scope="col" key={heading} className="border-b border-[var(--line)] py-2">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const failure = resolveAIDeliveryFailure(row);
              const action = canEnqueue && taskExecutionAction(row);
              const queued = failure && deliveryQueuedUIDs.get(failure.taskUID) === failure.deadLetterId;
              return (
              <tr key={String(row.id)} className="align-top">
                <td className="border-b border-[var(--line)] py-2 font-mono text-xs">{String(row.task_uid ?? row.id)}</td>
                <td className="border-b border-[var(--line)] py-2">{displayCell(row.task_type)}</td>
                <td className="border-b border-[var(--line)] py-2">{displayCell(row.provider)}</td>
                <td className="border-b border-[var(--line)] py-2">{displayCell(row.model)}</td>
                <td className="border-b border-[var(--line)] py-2">{aiTaskStatusLabel(displayCell(row.status), t)}</td>
                <td className="border-b border-[var(--line)] py-2">{displayCell(row.input_tokens)} / {displayCell(row.output_tokens)}</td>
                <td className="border-b border-[var(--line)] py-2">{row.status === "completed" ? costCNY(row.cost_micros, locale, t("admin.ai.unknownUsage")) : t("admin.ai.unknownUsage")}</td>
                <td className="border-b border-[var(--line)] py-2">{displayCell(row.created_at)}</td>
                <td className="border-b border-[var(--line)] py-2">
                  {failure ? <div className="grid gap-2"><span>{queued ? t("admin.ai.deliveryRetryQueued") : t("admin.ai.deliveryFailed")}</span>
                    {canEnqueue && failure.retryable && !queued ? <button className="button-secondary focus-ring" type="button" disabled={Boolean(retryingUID)} onClick={() => void retryDelivery(row)}>{retryingUID === failure.taskUID ? t("common.loading") : t("admin.ai.retryDelivery")}</button> : null}
                  </div> : null}
                  {action ? <button className="button-secondary focus-ring" type="button" disabled={Boolean(retryingUID) || completedActions[String(row.task_uid)] === action} onClick={() => void changeExecution(row)}>{t(action === "retry" ? "admin.ai.newAttempt" : "admin.ai.cancelTask")}</button> : null}
                  {!action && !failure ? "—" : null}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {next && <button type="button" className="button-secondary focus-ring" disabled={loading} onClick={() => void refresh(next)}>{t("admin.automation.loadMore")}</button>}
      {rows.length === 0 ? <EmptyState text={t("admin.logs.noRecords")} /> : null}
    </section>
  );
}

function AIStatsTable({ title, rows }: { title: string; rows: LogRow[] }) {
  const { t, locale } = useI18n();
  const columns = rows[0] ? Object.keys(rows[0]) : [];
  return (
    <section className="surface rounded-lg p-4">
      <h2 className="mb-3 font-bold">{title}</h2>
      {rows.length === 0 ? <EmptyState text={t("admin.logs.noRecords")} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>{columns.map((column) => <th scope="col" key={column} className="border-b border-[var(--line)] py-2">{column === "cost_micros" ? t("admin.ai.cost") + " (CNY)" : column}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => <td key={column} className="border-b border-[var(--line)] py-2">{column === "status" ? aiTaskStatusLabel(displayCell(row[column]), t) : column === "cost_micros" ? costCNY(row[column], locale, t("admin.ai.unknownUsage")) : displayCell(row[column], locale)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
