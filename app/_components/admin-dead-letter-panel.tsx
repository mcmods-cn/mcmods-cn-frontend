"use client";

import { IconButton } from "./ui/icon-button";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";

type DeadLetterStatus = "unresolved" | "replayed" | "all";

type DeadLetterItem = {
  id: number;
  eventId: string;
  eventType: string;
  subject: string;
  failureStage: string;
  aggregateType: string;
  aggregateId: string;
  attempts: number;
  lastError: string;
  failedAt: string;
  replayedAt: string | null;
  status: "unresolved" | "replayed";
};

type DeadLetterPage = {
  items: DeadLetterItem[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

type DeadLetterFilters = {
  status: DeadLetterStatus;
  aggregateType: string;
  aggregateId: string;
};

const initialFilters: DeadLetterFilters = { status: "unresolved", aggregateType: "", aggregateId: "" };

export function AdminDeadLetterPanel({ token, canReplay }: { token: string; canReplay: boolean }) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState(initialFilters);
  const [request, setRequest] = useState({ filters: initialFilters, history: [""] });
  const { filters } = request;
  const lock = useRef(false);
  const [receipt, setReceipt] = useState("");
  const [failed, setFailed] = useState(false);
  const [cursorHistory, setCursorHistory] = useState<string[]>([""]);
  const [page, setPage] = useState<DeadLetterPage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [replayingID, setReplayingID] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const cursor = request.history.at(-1) ?? "";

  const path = useMemo(() => {
    const parameters = new URLSearchParams();
    parameters.set("status", filters.status);
    parameters.set("limit", "50");
    if (filters.aggregateType) parameters.set("aggregateType", filters.aggregateType);
    if (filters.aggregateId) parameters.set("aggregateId", filters.aggregateId);
    if (cursor) parameters.set("cursor", cursor);
    return `/api/v1/admin/infrastructure/dead-letters?${parameters.toString()}`;
  }, [cursor, filters]);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<DeadLetterPage>(path, { signal: controller.signal }, token)
      .then((value) => { if (!controller.signal.aborted) { setPage(value); setCursorHistory(request.history); setFailed(false); setError(""); } })
      .catch((cause) => {
        if (!controller.signal.aborted) { setFailed(true); setError(deadLetterError(cause)); }
      })
      .finally(() => {
        if (!controller.signal.aborted) { lock.current = false; setReplayingID(null); setLoading(false); }
      });
    return () => controller.abort();
  }, [path, request, reloadKey, token]);

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    const aggregateType = draft.aggregateType.trim();
    const aggregateId = draft.aggregateId.trim();
    if (aggregateId && !aggregateType) {
      setError(t("admin.nats.deadLettersAggregateTypeRequired"));
      return;
    }
    setLoading(true);
    setError("");
    setRequest({ filters: { status: draft.status, aggregateType, aggregateId }, history: [""] });
    setReloadKey(value => value + 1);
  }

  async function replay(item: DeadLetterItem) {
    if (lock.current || loading || failed || item.failureStage === "quarantine" || !canReplay || !window.confirm(t("admin.nats.deadLettersReplayConfirm", { eventId: item.eventId }))) return;
    lock.current = true; setReceipt(""); setReplayingID(item.id);
    setError("");
    try {
      const result = await apiRequest<{ eventId: string; deliveryId: string }>(`/api/v1/admin/infrastructure/dead-letters/${item.id}/replay`, { method: "POST" }, token);
      setReceipt([result.eventId || item.eventId, result.deliveryId].filter(Boolean).join(" · "));
      setLoading(true);
      setReloadKey((value) => value + 1);
    } catch (cause) {
      setError(item.eventId + " · " + deadLetterError(cause));
      lock.current = false;
      setReplayingID(null);
    }
  }

  return (
    <section className="surface rounded-lg p-4">
      <div>
        <h3 className="font-bold">{t("admin.nats.deadLetters")}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.nats.deadLettersDescription")}</p>
      </div>
      <form className="mt-4 grid grid-cols-1 items-end gap-3 md:grid-cols-2 xl:grid-cols-[180px_minmax(0,1fr)_minmax(0,1fr)_auto]" onSubmit={applyFilters}>
        <label className="text-sm font-semibold">
          {t("admin.nats.deadLettersStatus")}
          <select className="field" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as DeadLetterStatus })}>
            <option value="unresolved">{t("admin.nats.deadLettersUnresolved")}</option>
            <option value="replayed">{t("admin.nats.deadLettersReplayed")}</option>
            <option value="all">{t("admin.nats.deadLettersAll")}</option>
          </select>
        </label>
        <label className="text-sm font-semibold">
          {t("admin.nats.deadLettersAggregateType")}
          <input className="field" maxLength={100} value={draft.aggregateType} onChange={(event) => setDraft({ ...draft, aggregateType: event.target.value })} />
        </label>
        <label className="text-sm font-semibold">
          {t("admin.nats.deadLettersAggregateId")}
          <input className="field" maxLength={200} value={draft.aggregateId} onChange={(event) => setDraft({ ...draft, aggregateId: event.target.value })} />
        </label>
        <button className="button-secondary focus-ring self-end" disabled={loading || replayingID !== null} type="submit">{t("common.search")}</button>
      </form>
      {receipt && <p role="status" className="wrap-anywhere">{receipt}</p>}
      {failed && <IconButton icon="refresh" label={t("common.retry")} disabled={loading} onClick={() => { setLoading(true); setReloadKey(v => v + 1); }} />}
      {error ? <p role="alert" className="mt-3 rounded-lg border border-[var(--danger)] p-3 text-sm text-[var(--danger)]">{error}</p> : null}
      <div className="mt-4 grid grid-cols-1 gap-3 wrap-anywhere">
        {page?.items.map((item) => (
          <article className="rounded-lg border border-[var(--line)] p-3" key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-all font-semibold">{item.eventType} / {item.eventId}</p>
                <p className="mt-1 break-all text-xs text-[var(--muted)]">
                  {item.failureStage} · {item.subject} · {item.aggregateType || "—"}/{item.aggregateId || "—"} · {new Date(item.failedAt).toLocaleString(locale)}
                </p>
              </div>
              {item.status === "unresolved" && canReplay ? (
                <button className="button-secondary focus-ring" disabled={loading || failed || replayingID !== null || item.failureStage === "quarantine"} type="button" onClick={() => void replay(item)}>
                  {replayingID === item.id ? t("admin.nats.deadLettersReplaying") : t("admin.nats.deadLettersReplay")}
                </button>
              ) : <span className="text-xs text-[var(--muted)]">{t(item.status === "replayed" ? "admin.nats.deadLettersReplayed" : "admin.nats.deadLettersUnresolved")}</span>}
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-[var(--danger)]">{item.lastError}</p>
            <p className="mt-1 text-xs text-[var(--muted)]">{t("admin.nats.deadLettersAttempts", { count: item.attempts })}</p>
          </article>
        ))}
        {!loading && page?.items.length === 0 ? <p className="text-sm text-[var(--muted)]">{t("admin.nats.deadLettersEmpty")}</p> : null}
        {loading ? <p className="text-sm text-[var(--muted)]">{t("common.loading")}</p> : null}
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <button className="button-secondary focus-ring" disabled={loading || failed || replayingID !== null || cursorHistory.length === 1} type="button" onClick={() => { setLoading(true); setRequest({ filters, history: cursorHistory.slice(0, -1) }); }}>
          {t("common.previous")}
        </button>
        <span className="text-xs text-[var(--muted)]">{t("admin.nats.deadLettersPage", { page: cursorHistory.length })}</span>
        <button className="button-secondary focus-ring" disabled={loading || failed || replayingID !== null || !page?.hasMore || !page.nextCursor} type="button" onClick={() => { if (page?.nextCursor) { setLoading(true); setRequest({ filters, history: [...cursorHistory, page.nextCursor] }); } }}>
          {t("common.next")}
        </button>
      </div>
    </section>
  );
}

function deadLetterError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
