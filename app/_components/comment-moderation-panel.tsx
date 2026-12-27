"use client";

import { AdminPanelHeading, useAdminDirty } from "./admin-navigation";
import { IconButton } from "./ui/icon-button";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

type Decision = "approved" | "rejected" | "restore";
type PendingComment = { canApprove: boolean; canReject: boolean; canRestore: boolean; targetUnavailable: boolean; restoreReason?: string; id: string; body: string; authorId: string; status: string; createdAt: string; target: { type: string; key: string; title: string; url: string } };

export function CommentModerationPanel() {
  const { ready, token, user } = useAuthSnapshot();
  const { t } = useI18n();
  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!user) return <LoginRequiredState nextPath="/comments/moderation" />;
  if (!hasPermission(user, "comment.moderate")) return <PageFeedback title={t("commentModeration.denied")} tone="danger" />;
  return <ModerationQueue key={`${user.id}:${token}`} token={token} />;
}

function ModerationQueue({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<"pending" | "hidden">("pending");
  const [items, setItems] = useState<PendingComment[]>([]);
  const [nextCursor, setNextCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const generation = useRef(0);
  const moreRequest = useRef<AbortController | null>(null);
  const reviewedIds = useRef(new Set<string>());
  const abortMore = useCallback(() => moreRequest.current?.abort(), []);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [failures, setFailures] = useState<Record<string, { decision: Decision; message: string }>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  useAdminDirty(Object.values(notes).some(Boolean));
  const mutation = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    generation.current++;
    abortMore();
    reviewedIds.current.clear();
    queueMicrotask(() => { if (!controller.signal.aborted) { setLoading(true); setLoadingMore(false); setItems([]); setNextCursor(""); setHasMore(false); setMoreError(""); } });
    apiRequest<{ items: PendingComment[]; hasMore?: boolean; nextCursor?: string }>(`/api/v1/admin/comments/pending?status=${status}`, { signal: controller.signal }, token)
      .then((result) => { if (!controller.signal.aborted) { if (result.hasMore && !result.nextCursor) throw new Error(t("common.loadFailed")); setItems(result.items); setNextCursor(result.nextCursor || ""); setHasMore(result.hasMore === true); setError(""); } })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t("common.loadFailed")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); abortMore(); };
  }, [abortMore, attempt, status, t, token]);
  async function loadMore() {
    if (moreRequest.current || loading || !hasMore || !nextCursor || mutation.current) return;
    const controller = new AbortController();
    const currentGeneration = generation.current;
    const cursor = nextCursor;
    moreRequest.current = controller;
    setLoadingMore(true);
    setMoreError("");
    try {
      const result = await apiRequest<{ items: PendingComment[]; hasMore: boolean; nextCursor: string }>(`/api/v1/admin/comments/pending?status=${status}&cursor=${encodeURIComponent(cursor)}`, { signal: controller.signal }, token);
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      if (result.hasMore && (!result.nextCursor || result.nextCursor === cursor)) throw new Error(t("common.loadFailed"));
      setItems((current) => {
        const existing = new Set(current.map((item) => item.id));
        return [...current, ...result.items.filter((item) => !existing.has(item.id) && !reviewedIds.current.has(item.id))];
      });
      setNextCursor(result.nextCursor || "");
      setHasMore(result.hasMore);
    } catch (reason) {
      if (!controller.signal.aborted && currentGeneration === generation.current) setMoreError(reason instanceof Error ? reason.message : t("common.loadFailed"));
    } finally {
      if (moreRequest.current === controller) { moreRequest.current = null; setLoadingMore(false); }
    }
  }
  async function review(id: string, decision: Decision) {
    const item = items.find(row => row.id === id);
    if (mutation.current || !item || !(decision === "approved" ? item.canApprove : decision === "restore" ? item.canRestore : item.canReject)) return;
    if (Array.from(notes[id] || "").length > 2000) {
      setFailures(current => ({ ...current, [id]: { decision, message: t("interaction.noteLimit") } }));
      return;
    }
    mutation.current = true;
    setBusy(id);
    try {
      await apiRequest(`/api/v1/comments/${encodeURIComponent(id)}/review`, { method: "PATCH", body: JSON.stringify({ status: decision, note: notes[id] || "" }) }, token);
      reviewedIds.current.add(id);
      setItems((current) => current.filter((item) => item.id !== id));
      setNotes(current => ({ ...current, [id]: "" }));
      setFailures(current => { const next = { ...current }; delete next[id]; return next; });
    } catch (reason) {
      setFailures(current => ({ ...current, [id]: { decision, message: reason instanceof Error ? reason.message : t("common.loadFailed") } }));
      return;
    } finally { mutation.current = false; setBusy(""); }
    if (items.length === 1 && hasMore) await loadMore();
  }
  return <section className="surface rounded-xl p-5"><header className="flex flex-wrap items-center gap-3"><AdminPanelHeading className="mr-auto text-xl">{t("commentModeration.title")}</AdminPanelHeading><select aria-label={t("commentModeration.status")} className="field w-auto" disabled={Boolean(busy)} value={status} onChange={(event) => { abortMore(); generation.current++; setItems([]); setFailures({}); setNextCursor(""); setHasMore(false); setStatus(event.target.value as "pending" | "hidden"); }}><option value="pending">{t("commentModeration.pending")}</option><option value="hidden">{t("commentModeration.rejected")}</option></select><IconButton icon="refresh" label={t("common.refresh")} disabled={loadingMore || Boolean(busy)} busy={loading} onClick={() => setAttempt(value => value + 1)} /></header><p className="mt-3 text-sm text-[var(--muted)]">{t("commentModeration.description")}</p>
    {error ? <div className="mt-3" role="alert">{error}<button className="button-secondary focus-ring ml-2" disabled={loading} type="button" onClick={() => setAttempt((value) => value + 1)}>{t("common.retry")}</button></div> : null}
    <div className="mt-5 grid gap-3">{items.map((item) => <article className="rounded border border-[var(--line)] p-4" key={item.id}>{failures[item.id] && <p role="alert">{failures[item.id].message} <button className="button-secondary focus-ring" type="button" disabled={!!busy} onClick={() => void review(item.id, failures[item.id].decision)}>{t("common.retry")} · {t(failures[item.id].decision === "approved" ? "admin.reviews.approve" : failures[item.id].decision === "restore" ? "commentModeration.restore" : "admin.reviews.reject")}</button></p>}{item.targetUnavailable ? t("interaction.unavailable") : <Link className="font-bold text-[var(--accent)]" href={item.target.url}>{item.target.title || item.target.key}</Link>}<p className="mt-2 whitespace-pre-wrap break-words">{item.body}</p><p className="mt-2 text-sm text-[var(--muted)]">{item.authorId} · {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</p><label className="mt-3 block text-sm">{t("commentModeration.note")}<textarea className="field mt-1" disabled={Boolean(busy)} value={notes[item.id] || ""} onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))} /></label><div className="mt-3 flex flex-wrap gap-3">{status === "pending" ? <><button className="button-primary focus-ring" disabled={Boolean(busy) || !item.canApprove} type="button" onClick={() => void review(item.id, "approved")}>{t("admin.reviews.approve")}</button><button className="button-secondary focus-ring" disabled={Boolean(busy) || !item.canReject} type="button" onClick={() => void review(item.id, "rejected")}>{t("admin.reviews.reject")}</button></> : <button className="button-secondary focus-ring" disabled={Boolean(busy) || !item.canRestore} type="button" onClick={() => void review(item.id, "restore")}>{t("commentModeration.restore")}</button>}</div></article>)}</div>
    {moreError ? <p className="mt-4" role="alert">{moreError}</p> : null}
    {hasMore && nextCursor ? <button className="button-secondary focus-ring mt-4" disabled={loadingMore || Boolean(busy)} type="button" onClick={() => void loadMore()}>{t(loadingMore ? "common.loading" : moreError ? "common.retry" : "commentModeration.loadMore")}</button> : null}
    {!error && !hasMore && !items.length ? <p className="mt-5">{t(loading ? "common.loading" : "commentModeration.empty")}</p> : null}
  </section>;
}
