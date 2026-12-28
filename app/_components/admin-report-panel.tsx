"use client";

import { TicketAction } from "./ticket-action";
import { IconButton } from "./ui/icon-button";
import { resolveReport } from "../_lib/verified-intent";

import { FormEvent, useEffectEvent, useEffect, useRef, useState } from "react";
import { navigateAdmin, useAdminDirty, useAdminQuery } from "./admin-navigation";
import { ApiError, apiRequest } from "../_lib/api";
import { isCurrentReportDetailResponse } from "../_lib/governance-request-order";
import { useI18n } from "../_lib/i18n-provider";
import {
  AdminSplit,
  BanReasonSelect,
  Empty,
  type GovernancePage,
  errorMessage,
  useBanReasons,
} from "./admin-governance-shared";

type ReportRow = {
  id: string;
  targetType: string;
  targetId: string;
  reasonCode: string;
  status: string;
  reporterName: string;
  createdAt: string;
};
type ReportDetail = ReportRow & {
  lockVersion: number;
  history: Array<Record<string, unknown>>;
  historyNextCursor?: string;
  detail: string;
  customReason: string;
  reporterId: string;
  targetActorId?: string;
  targetActorName?: string;
  targetActorRole?: "submitter" | "author" | "owner" | "subject";
  claimedById?: string;
  claimedByName?: string;
  claimedByCurrentUser: boolean;
  canTakeover: boolean;
  snapshot?: Record<string, unknown>;
  evidence: Array<Record<string, unknown>>;
  reviews: Array<Record<string, unknown>>;
  actions: Array<Record<string, unknown>>;
  relatedNextCursor?: string;
  relatedHasMore?: boolean;
  relatedReports: Array<Record<string, unknown>>;
};

const states = ["pending", "in_review", "resolved_valid", "resolved_invalid"];
const blank = { conclusion: "valid", note: "", deleteTarget: false, banUserId: "", banReasonCode: "", banCustomReason: "", publicRecordMarkdown: "" };
type Draft = typeof blank;
function titleOf(detail: ReportDetail) {
  const value = detail.snapshot?.title ?? detail.snapshot?.username;
  return typeof value === "string" ? value : "";
}

export function UnifiedReportAdminPanel({ token, canBan, canDeleteTarget, canViewSnapshot }: {
  token: string; canBan: boolean; canDeleteTarget: boolean; canViewSnapshot: boolean;
}) {
  const { locale, t } = useI18n();
  const params = useAdminQuery("reports");
  const mine = params.get("mine") === "true";
  const status = states.find(state => state === params.get("status")) ?? (mine ? "in_review" : "pending");
  const report = params.get("report") ?? "";
  const scope = status + ":" + mine;
  const banReasons = useBanReasons(token, locale, canBan);
  const [page, setPage] = useState<GovernancePage<ReportRow>>({ items: [], limit: 50, hasMore: false, nextCursor: "" });
  const [cursor, setCursor] = useState("");
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [lastScope, setLastScope] = useState(scope);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<ReportDetail>();
  const [detailError, setDetailError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [readingTitles, setReadingTitles] = useState(false);
  const [reload, setReload] = useState(0);
  const listGeneration = useRef(0);
  const detailLoadController = useRef<AbortController | null>(null);
  const detailLoadGeneration = useRef(0);
  const selectedReportId = useRef("");
  const heading = useRef<HTMLHeadingElement>(null);
  const locked = useRef(false);
  const draft = Object.hasOwn(drafts, report) ? drafts[report] : blank;
  useAdminDirty(Object.values(drafts).some(value => JSON.stringify(value) !== JSON.stringify(blank)));
  if (scope !== lastScope) {
    setLastScope(scope);
    setCursor("");
    setCursorHistory([]);
    setLoading(true);
  }

  function label(group: string, code: string) {
    const key = group + "." + code;
    const value = t(key);
    return value === key ? code : value;
  }
  function show(id = "", next = status, assigned = mine) {
    navigateAdmin("reports", { status: next, mine: assigned ? "true" : "", report: id });
  }

  async function load(targetCursor = cursor, signal?: AbortSignal) {
    const generation = ++listGeneration.current;
    const query = new URLSearchParams({ status, limit: "50" });
    if (mine) query.set("mine", "true");
    if (targetCursor) query.set("cursor", targetCursor);
    setLoading(true);
    setReadingTitles(false);
    setListError("");
    try {
      const value = await apiRequest<GovernancePage<ReportRow>>("/api/v1/admin/reports?" + query, { signal }, token);
      if (!signal?.aborted && generation === listGeneration.current) setPage(value);
    } catch (error) {
      if (!signal?.aborted && generation === listGeneration.current) setListError(errorMessage(error));
    } finally {
      if (!signal?.aborted && generation === listGeneration.current) setLoading(false);
    }
  }
  const fetchList = useEffectEvent(load);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void fetchList(cursor, controller.signal); });
    return () => { controller.abort(); };
  }, [cursor, status, mine, token, reload]);

  async function readTitles() {
    const generation = listGeneration.current;
    const pending = page.items.filter(row => !titles[row.id]);
    setReadingTitles(true);
    async function worker() {
      while (generation === listGeneration.current && pending.length) {
        const row = pending.shift()!;
        try {
          const value = await apiRequest<ReportDetail>("/api/v1/admin/reports/" + encodeURIComponent(row.id) + "?historyLimit=1", { cache: "no-store" }, token);
          if (generation === listGeneration.current && row.id === value.id && row.targetId === value.targetId) {
            setTitles(current => ({ ...current, [row.id]: titleOf(value) || "—" }));
          }
        } catch (error) {
          if (generation === listGeneration.current) setMessage(errorMessage(error));
          return;
        }
      }
    }
    await Promise.all([worker(), worker()]);
    if (generation === listGeneration.current) setReadingTitles(false);
  }

  function clearReportSelection() {
    selectedReportId.current = "";
    detailLoadGeneration.current += 1;
    detailLoadController.current?.abort();
    detailLoadController.current = null;
    setDetail(undefined);
    setDetailError("");
  }

  async function select(id: string, historyCursor = "", relatedCursor = "") {
    selectedReportId.current = id;
    detailLoadController.current?.abort();
    const controller = new AbortController();
    const requestGeneration = ++detailLoadGeneration.current;
    detailLoadController.current = controller;
    if (!historyCursor && !relatedCursor) setDetail(undefined);
    setDetailError("");
    try {
      const query = relatedCursor ? "?relatedCursor=" + encodeURIComponent(relatedCursor) : historyCursor ? "?historyCursor=" + encodeURIComponent(historyCursor) : "";
      const value = await apiRequest<ReportDetail>("/api/v1/admin/reports/" + encodeURIComponent(id) + query,
        { signal: controller.signal, cache: "no-store" }, token);
      if (!isCurrentReportDetailResponse({
        aborted: controller.signal.aborted, currentGeneration: detailLoadGeneration.current,
        desiredReportId: selectedReportId.current, requestGeneration, requestedReportId: id, responseReportId: value.id,
      })) return;
      if (!Number.isSafeInteger(value.lockVersion) || value.lockVersion < 1) throw new Error("Invalid report version");
      if (historyCursor || relatedCursor) {
        if (value.lockVersion !== detail?.lockVersion) return void select(id);
        setDetail(current => {
          if (!current || current.id !== id || current.lockVersion !== value.lockVersion) return current;
          return relatedCursor ? { ...current, relatedNextCursor: value.relatedNextCursor, relatedHasMore: value.relatedHasMore,
            relatedReports: [...(current.relatedReports ?? []), ...(value.relatedReports ?? [])] }
            : { ...current, historyNextCursor: value.historyNextCursor, history: [...(current.history ?? []), ...(value.history ?? [])] };
        });
      } else setDetail(value);
      if (titleOf(value)) setTitles(current => ({ ...current, [id]: titleOf(value) }));
      if (!historyCursor && !relatedCursor) requestAnimationFrame(() => { if (!controller.signal.aborted) heading.current?.focus(); });
    } catch (error) {
      if (!controller.signal.aborted && requestGeneration === detailLoadGeneration.current && selectedReportId.current === id) {
        setDetailError(errorMessage(error));
      }
    }
  }
  const fetchSelection = useEffectEvent(select);
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      clearReportSelection();
      if (report) void fetchSelection(report);
    });
    return () => {
      controller.abort();
      detailLoadController.current?.abort();
      selectedReportId.current = "";
    };
  }, [report, token]);

  function update(patch: Partial<Draft>) {
    setDrafts(current => ({ ...current, [report]: { ...(Object.hasOwn(current, report) ? current[report] : blank), ...patch } }));
  }
  const reason = banReasons.items.find(item => item.code === draft.banReasonCode);
  const ready = !draft.banUserId || (draft.conclusion === "valid" && canBan && draft.banUserId === detail?.targetActorId &&
    !banReasons.loading && !banReasons.error && !!reason && (reason.code !== "other" || !!draft.banCustomReason.trim()));
  const actor = [detail?.targetActorName, detail?.targetActorId].filter(Boolean).join(" · ");
  const summary = [
    t("admin.flow.verify"), detail?.targetType + " · " + detail?.targetId,
    t("admin.governance." + draft.conclusion), draft.note,
    draft.deleteTarget && t("admin.governance.deleteTarget"),
    draft.banUserId && [t("admin.flow.permanent"), actor, reason?.label, draft.banCustomReason, draft.publicRecordMarkdown].join(" · "),
  ].filter(Boolean).join("\n");

  async function act(action: "claim" | "takeover" | "resolve") {
    if (!detail || report !== detail.id || locked.current) return;
    const reportId = detail.id;
    const expectedVersion = detail.lockVersion;
    const takeoverReason = action === "takeover" ? window.prompt(t("admin.governance.takeoverReason"))?.trim() : "";
    if (action === "takeover" && (!takeoverReason || !detail.canTakeover || detail.claimedByCurrentUser || detail.status !== "in_review")) return;
    if (action === "claim" && detail.status !== "pending") return;
    if (action === "resolve" && (!ready || detail.status !== "in_review" || !detail.claimedByCurrentUser ||
      (draft.deleteTarget && (!canDeleteTarget || draft.conclusion !== "valid")) || !window.confirm(summary))) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (action === "resolve") {
        await resolveReport(token, reportId, { expectedVersion, ...draft });
      } else {
        await apiRequest(action === "takeover" ? `/api/v1/admin/reports/${reportId}/takeover` : `/api/v1/admin/reports/${reportId}/claim`,
          { method: "POST", body: JSON.stringify({ expectedVersion, reason: takeoverReason || undefined }) }, token);
      }
      setDrafts(current => { const next = { ...current }; delete next[reportId]; return next; });
      setReload(value => value + 1);
      if (selectedReportId.current !== reportId) return;
      setMessage(t("admin.flow.accepted", { id: reportId }));
      await select(reportId);
    } catch (error) {
      if (selectedReportId.current !== reportId) return;
      const details = error instanceof ApiError ? error.details as { alreadyProcessed?: boolean; committed?: boolean } : undefined;
      if (error instanceof ApiError && (error.status === 409 || details?.committed)) {
        if (error.code === "BAN_REASON_INACTIVE") banReasons.reload();
        if (details?.alreadyProcessed || details?.committed) update(blank);
        setMessage((details?.alreadyProcessed || details?.committed ? t("admin.flow.accepted", { id: reportId }) : t("admin.flow.conflict")) + " · " + errorMessage(error));
        setReload(value => value + 1);
        await select(reportId);
      } else setMessage(errorMessage(error));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act("resolve");
  }

  function historyRows(rows: Record<string, unknown>[]) {
    return <ol className="grid gap-2">{rows.map((row, index) => {
      const line = [row.kind, row.action, row.action_type, row.conclusion && label("admin.governance", String(row.conclusion)),
        row.status && label("admin.flow", String(row.status)), row.reason_code && label("reports.reasons", String(row.reason_code)),
        row.public_id, row.reporter_name, row.previous_name, row.previous_id, row.assignee_name, row.assignee_id,
        row.reviewer_name, row.reviewer_id, row.actor_name, row.actor_id, row.target_public_id, row.reason, row.note].filter(Boolean).join(" · ");
      return <li key={index} className="border-l-2 border-[var(--line)] pl-2 text-sm">
        {row.created_at ? new Date(String(row.created_at)).toLocaleString(locale) + " · " : ""}{line}
        {row.reporter_name && row.public_id ? <IconButton icon="eye" label={t("admin.reviews.viewDetails")}
          onClick={() => show(String(row.public_id), String(row.status))} /> : null}
      </li>;
    })}</ol>;
  }

  return <AdminSplit title={t("admin.governance.reports")} message={message} left={<div className="grid min-w-0 gap-2">
    <select className="field" aria-label={t("admin.governance.reports")} value={status}
      onChange={event => show("", event.target.value, false)}>
      {states.map(value => <option key={value} value={value}>{t("admin.flow." + value)}</option>)}
    </select>
    <label className="flex min-h-10 items-center gap-2"><input className="size-5" type="checkbox" checked={mine}
      onChange={event => show("", event.target.checked ? "in_review" : "pending", event.target.checked)} />{t("admin.flow.mine")}</label>
    {loading ? <p role="status">{t("common.loading")}</p> : listError ? <div role="alert">{listError}
      <IconButton icon="refresh" label={t("common.retry")} onClick={() => void load()} />
    </div> : !page.items.length ? <Empty text={t("admin.flow.empty")} /> : <>
      {canViewSnapshot && <button className="button-secondary focus-ring" type="button" disabled={readingTitles}
        onClick={() => void readTitles()}>{readingTitles ? t("common.loading") : t("admin.flow.titles")}</button>}
      {page.items.map(item => <button key={item.id}
        className="focus-ring grid gap-1 rounded-lg border border-[var(--line)] p-3 text-left aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--panel-subtle)]"
        type="button" aria-pressed={report === item.id} onClick={() => { if (report !== item.id) { setMessage(""); show(item.id); } }}>
        <strong>{report === item.id ? "✓ " : ""}{titles[item.id] || label("reports.targets", item.targetType)} · {item.targetId}</strong>
        <span>{label("reports.reasons", item.reasonCode)}</span>
        <span className="text-sm text-[var(--muted)]">{item.reporterName} · {new Date(item.createdAt).toLocaleString(locale)}</span>
      </button>)}
    </>}
    <div className="flex flex-wrap justify-between gap-2">
      <button className="button-secondary focus-ring" disabled={loading || !cursorHistory.length} type="button" onClick={() => {
        setCursor(cursorHistory.at(-1) ?? ""); setCursorHistory(cursorHistory.slice(0, -1)); setLoading(true); show();
      }}>{t("common.previous")}</button>
      <button className="button-secondary focus-ring" disabled={loading || !!listError || !page.hasMore || !page.nextCursor} type="button" onClick={() => {
        setCursorHistory([...cursorHistory, cursor]); setCursor(page.nextCursor); setLoading(true); show();
      }}>{t("common.next")}</button>
    </div>
  </div>} right={!report ? <Empty text={t("admin.governance.selectReport")} /> : detailError ? <div role="alert">{detailError}
    <IconButton icon="refresh" label={t("common.retry")} onClick={() => void select(report)} />
  </div> : !detail || detail.id !== report ? <p role="status">{t("common.loading")}</p> :
  <fieldset disabled={busy} className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
    <h3 tabIndex={-1} ref={heading} className="focus-ring text-xl font-bold">{titleOf(detail)} · {label("reports.targets", detail.targetType)} · {detail.targetId}</h3>
    <p>{label("admin.flow", detail.status)} · {label("reports.reasons", detail.reasonCode)} {detail.customReason}</p>
    {detail.targetActorRole && <p>{t("admin.governance.targetActor")} ·
      {t("admin.governance.targetActorRoles." + detail.targetActorRole)} · {detail.targetActorName} · {detail.targetActorId}</p>}
    {detail.claimedByName && <p>{t("admin.governance.claimedBy")} · {detail.claimedByName} · {detail.claimedById}</p>}
    <p>{t("admin.governance.evidence")} ({detail.evidence?.length ?? 0}) · {detail.reporterName} · {detail.reporterId}</p>
    {detail.status === "pending" && <button type="button" className="button-primary focus-ring" onClick={() => void act("claim")}>{t("admin.governance.claim")}</button>}
    {detail.status === "in_review" && !detail.claimedByCurrentUser && detail.canTakeover &&
      <button type="button" className="button-primary focus-ring" onClick={() => void act("takeover")}>{t("admin.governance.takeover")}</button>}
    <p className="whitespace-pre-wrap">{detail.detail}</p>
    {detail.evidence?.map(item => <TicketAction key={String(item.public_id)} disabled={item.status === "deleted"} token={token} evidence
          path={`/api/v1/reports/evidence/${encodeURIComponent(String(item.public_id))}/access`}>{String(item.original_name)} · {String(item.scan_status)}</TicketAction>)}
    {detail.snapshot ? <details><summary className="cursor-pointer py-2">{t("admin.governance.reportSnapshot")}</summary>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap">{JSON.stringify(detail.snapshot, null, 2)}</pre>
    </details> : <p>{t("admin.governance.snapshotRestricted")}</p>}
    <h4 className="font-bold">{t("admin.flow.history")}</h4>
    {historyRows(detail.history ?? detail.reviews ?? [])}
    {detail.historyNextCursor && <button type="button" className="button-secondary focus-ring"
        onClick={() => void select(report, detail.historyNextCursor)}>{t("admin.flow.moreHistory")}</button>}
    <h4 className="font-bold">{t("admin.flow.actions")}</h4>
    {historyRows(detail.actions ?? [])}
    <h4 className="font-bold">{t("admin.flow.related")}</h4>
    {historyRows(detail.relatedReports ?? [])}
        {detail.relatedHasMore && detail.relatedNextCursor && <button type="button" className="button-secondary"
          onClick={() => void select(report, "", detail.relatedNextCursor)}>{t("admin.automation.loadMore")} · {t("admin.flow.related")}</button>}
    {detail.status === "in_review" && detail.claimedByCurrentUser && <form className="grid min-w-0 gap-3" onSubmit={resolve}>
      <select className="field" name="conclusion" aria-label={t("admin.governance.resolve")} value={draft.conclusion}
        onChange={event => {
          const conclusion = event.target.value;
          if (conclusion === "invalid") {
            if ((draft.deleteTarget || draft.banUserId) && !window.confirm(t("admin.flow.revoked"))) return;
            update({ ...blank, note: draft.note, conclusion });
          } else update({ conclusion });
        }}>
        <option value="valid">{t("admin.governance.valid")}</option>
        <option value="invalid">{t("admin.governance.invalid")}</option>
      </select>
      <textarea className="field" aria-label={t("admin.governance.reviewNote")}
        name="note" placeholder={t("admin.governance.reviewNote")} value={draft.note} onChange={event => update({ note: event.target.value })} />
      {draft.conclusion === "valid" && <>
        {canDeleteTarget && <label className="flex min-h-10 items-center gap-2"><input className="size-5 shrink-0" name="deleteTarget" type="checkbox"
          checked={draft.deleteTarget} onChange={event => update({ deleteTarget: event.target.checked })} />{t("admin.governance.deleteTarget")}</label>}
        {canBan && (detail.targetActorId || draft.banUserId) && <label className="flex min-h-10 items-center gap-2">
          <input className="size-5 shrink-0" type="checkbox" name="banUserId" checked={!!draft.banUserId} onChange={event => {
            if (event.target.checked && detail.targetActorId) {
              if (window.confirm(t("admin.flow.permanent") + " · " + actor + "？")) update({ banUserId: detail.targetActorId });
            } else update({ banUserId: "", banReasonCode: "", banCustomReason: "", publicRecordMarkdown: "" });
          }} />{t("admin.flow.ban")} · {actor}
        </label>}
        {draft.banUserId && <>
          <strong>{t("admin.flow.permanent")} · {draft.banUserId}</strong>
          <BanReasonSelect name="banReasonCode" label={t("admin.flow.reason")} required items={banReasons.items} loading={banReasons.loading}
            error={banReasons.error} errorText={t("admin.governance.banReasonsLoadFailed")} loadingText={t("admin.governance.banReasonsLoading")}
            retryText={t("common.retry")} onRetry={banReasons.reload} value={draft.banReasonCode} onChange={banReasonCode => update({ banReasonCode, banCustomReason: "" })} />
          {draft.banReasonCode === "other" && <input className="field" name="banCustomReason" required
            aria-label={t("admin.governance.customReason")} placeholder={t("admin.governance.customReason")}
            value={draft.banCustomReason} onChange={event => update({ banCustomReason: event.target.value })} />}
          <textarea aria-label={t("admin.governance.publicRecord")} className="field" name="publicRecordMarkdown" placeholder={t("admin.governance.publicRecord")}
            value={draft.publicRecordMarkdown} onChange={event => update({ publicRecordMarkdown: event.target.value })} />
        </>}
      </>}
      <p className="whitespace-pre-wrap rounded-lg bg-[var(--panel-subtle)] p-3">{summary}</p>
      <button className="button-primary focus-ring" type="submit" disabled={!ready || busy}>{t("admin.governance.resolve")}</button>
    </form>}
  </fieldset>} />;
}
