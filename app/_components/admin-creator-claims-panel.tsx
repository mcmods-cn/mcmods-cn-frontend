"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAdminDirty } from "./admin-navigation";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type CreatorClaim, type CreatorClaimPage } from "../_lib/community-api";
import { creatorClaimPagePath } from "../_lib/creator-claim-pagination.mts";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import { AdminPanel, PanelState, formatDateTime, notifyAdmin } from "./admin-community-fields";

export function CreatorClaimsPanel({ token }: { token: string }) {
  const { t } = useI18n();
  const [items, setItems] = useState<CreatorClaim[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  useAdminDirty(Object.values(notes).some(Boolean));
  const [receipt, setReceipt] = useState("");
  const [readError, setReadError] = useState("");
  const processed = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const submitting = useRef(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
	const [cursor, setCursor] = useState("");
	const [cursorHistory, setCursorHistory] = useState<string[]>([]);
	const [nextCursor, setNextCursor] = useState("");
	const [hasMore, setHasMore] = useState(false);
	const requestController = useRef<AbortController | null>(null);
	const requestGeneration = useRef(0);

	const load = useCallback(async (targetCursor = "", targetHistory?: string[]) => {
		requestController.current?.abort();
		const controller = new AbortController();
		requestController.current = controller;
		const generation = ++requestGeneration.current;
    setLoading(true);
    setReadError("");
    try {
			const response = await apiRequest<CreatorClaimPage>(
				creatorClaimPagePath(targetCursor),
				{ signal: controller.signal },
				token,
			);
			if (generation !== requestGeneration.current) return null;
      response.items = response.items.filter(item => !processed.current.has(item.id));
      setItems(response.items);
			setCursor(targetCursor);
			setNextCursor(response.nextCursor);
			setHasMore(response.hasMore);
			if (targetHistory) setCursorHistory(targetHistory);
			return response;
    } catch (error) {
			if (generation !== requestGeneration.current || controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return null;
      setReadError(apiErrorMessage(error, t, t("admin.community.loadFailed")));
			return null;
    } finally {
			if (generation === requestGeneration.current) setLoading(false);
    }
  }, [t, token]);

	useEffect(() => {
		const timer = window.setTimeout(() => void load("", []), 0);
		return () => {
			window.clearTimeout(timer);
			requestGeneration.current += 1;
			requestController.current?.abort();
		};
	}, [load]);

	function previousPage() {
		if (loading || submitting.current || cursorHistory.length === 0) return;
		const targetHistory = cursorHistory.slice(0, -1);
		void load(cursorHistory.at(-1) ?? "", targetHistory);
	}

	function nextPage() {
		if (loading || submitting.current || !hasMore || !nextCursor) return;
		void load(nextCursor, [...cursorHistory, cursor]);
	}

  async function review(item: CreatorClaim, status: "approved" | "rejected") {
    if (loading || readError || submitting.current || processed.current.has(item.id)) return;
    submitting.current = true;
    const generation = requestGeneration.current;
    setReviewing(item.id);
    try {
      await apiRequest(
        `/api/v1/admin/creator-claims/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status, note: notes[item.id] ?? "" }),
        },
        token,
      );
      processed.current.add(item.id);
      setItems(current => current.filter(row => row.id !== item.id));
      setNotes(current => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      setReceipt(t("admin.flow.accepted", { id: item.id }));
      if (generation !== requestGeneration.current) return;
      const refreshed = await load(cursor, cursorHistory);
			if (refreshed?.items.length === 0 && cursorHistory.length > 0) {
				const targetHistory = cursorHistory.slice(0, -1);
				await load(cursorHistory.at(-1) ?? "", targetHistory);
			}
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      submitting.current = false;
      setReviewing(null);
    }
  }

  return (
    <AdminPanel
      title={t("admin.community.creatorClaims")}
      description={t("admin.community.creatorClaimsDescription")}
      action={
				<button className="button-secondary focus-ring" disabled={loading || reviewing !== null} type="button" onClick={() => void load(cursor, cursorHistory)}>
          {t("common.refresh")}
        </button>
      }
    >
      {receipt && <p role="status" className="p-2 font-bold">{receipt}</p>}
      {readError && <div role="alert" className="p-2">{readError}
        <button type="button" className="button-secondary focus-ring" onClick={() => void load(cursor, cursorHistory)}>{t("common.retry")}</button>
      </div>}
      {loading ? <PanelState>{t("common.loading")}</PanelState> : null}
      {!loading && !readError && items.length === 0 ? <PanelState>{t("admin.community.noCreatorClaims")}</PanelState> : null}
      <div className="grid gap-4">
        {!readError && items.map((item) => (
          <article className="rounded-lg border border-[var(--line)] p-4" key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase text-[var(--accent)]">
                  {t("creators.kinds.author")}
                </p>
                <h3 className="mt-1 text-lg font-black">{item.name}</h3>
                <p className="mt-1 text-sm text-[var(--muted)]">
{item.username} / UID {item.userId}
                </p>
              </div>
              <time className="text-sm text-[var(--muted)]">{formatDateTime(item.createdAt)}</time>
            </div>
            <div className="mt-4 rounded-lg bg-[var(--panel-subtle)] p-4 text-sm whitespace-pre-wrap">
              {item.proofMarkdown || t("admin.community.noClaimProof")}
            </div>
            {item.attachments?.length ? (
              <section className="mt-4">
                <h4 className="text-sm font-black">{t("admin.community.claimAttachments")}</h4>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {item.attachments.map(attachment => <ClaimAttachment key={attachment.id} token={token} claimId={item.id} fileId={attachment.id}
                  label={attachment.name + " · " + formatBytes(attachment.sizeBytes)} />)}
                </div>
              </section>
            ) : null}
            <label className="mt-4 grid gap-2">
              <span className="text-sm font-bold">{t("admin.community.reviewNote")}</span>
              <textarea
                className="field min-h-24"
                value={notes[item.id] ?? ""}
                onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                className="button-secondary focus-ring"
                disabled={loading || reviewing !== null}
                type="button"
                onClick={() => void review(item, "rejected")}
              >
                {t("admin.reviews.reject")}
              </button>
              <button
                className="button-primary focus-ring"
                disabled={loading || reviewing !== null}
                type="button"
                onClick={() => void review(item, "approved")}
              >
                {t("admin.reviews.approve")}
              </button>
            </div>
          </article>
        ))}
      </div>
			{cursorHistory.length > 0 || hasMore ? (
				<nav className="mt-5 flex items-center justify-between gap-3" aria-label={t("admin.reviews.paginationLabel")}>
					<button className="button-secondary focus-ring" disabled={loading || reviewing !== null || cursorHistory.length === 0} type="button" onClick={previousPage}>
						{t("common.previous")}
					</button>
					<button className="button-secondary focus-ring" disabled={loading || reviewing !== null || !hasMore || !nextCursor} type="button" onClick={nextPage}>
						{t("common.next")}
					</button>
				</nav>
			) : null}
    </AdminPanel>
  );
}

function ClaimAttachment({ token, claimId, fileId, label }: { token: string; claimId: string; fileId: string; label: string }) {
  const { t } = useI18n();
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(() => setLink(undefined), Math.max(0, Date.parse(link.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [link]);
  async function sign() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<{ url: string; expiresAt: string }>(`/api/v1/admin/creator-claims/${claimId}/attachments/${fileId}/presign`,
        { method: "POST", signal: controller.signal }, token);
      if (!/^https?:$/.test(new URL(result.url, location.origin).protocol) || !(Date.parse(result.expiresAt) > Date.now())) throw new Error(t("common.loadFailed"));
      if (!controller.signal.aborted) setLink(result);
    } catch (error) {
      if (!controller.signal.aborted) setError(apiErrorMessage(error, t, t("admin.community.loadFailed")));
    } finally { pending.current = null; setLoading(false); }
  }
  return <div className="grid min-w-0 gap-2">
    {link ? <a className="button-primary focus-ring" href={link.url} target="_blank" rel="noopener noreferrer">{t("admin.community.downloadAttachment")} · {label}</a> : null}
    <button className="button-secondary focus-ring" disabled={loading} type="button" onClick={() => void sign()}>{link ? t("common.refresh") : label}</button>
    {error && <p role="alert">{error}</p>}
  </div>;
}
