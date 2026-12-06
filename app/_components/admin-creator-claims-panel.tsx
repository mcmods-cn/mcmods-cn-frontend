"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
    try {
			const response = await apiRequest<CreatorClaimPage>(
				creatorClaimPagePath(targetCursor),
				{ signal: controller.signal },
				token,
			);
			if (generation !== requestGeneration.current) return null;
      setItems(response.items);
			setCursor(targetCursor);
			setNextCursor(response.nextCursor);
			setHasMore(response.hasMore);
			if (targetHistory) setCursorHistory(targetHistory);
			return response;
    } catch (error) {
			if (generation !== requestGeneration.current || controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return null;
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.loadFailed")), t("admin.noticeTitle"), "danger");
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
    if (loading || submitting.current) return;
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
      if (generation !== requestGeneration.current) return;
			const refreshed = await load(cursor, cursorHistory);
			if (refreshed?.items.length === 0 && cursorHistory.length > 0) {
				const targetHistory = cursorHistory.slice(0, -1);
				await load(cursorHistory.at(-1) ?? "", targetHistory);
			}
      notifyAdmin(
        status === "approved" ? t("admin.community.claimApproved") : t("admin.community.claimRejected"),
        t("admin.noticeTitle"),
      );
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      submitting.current = false;
      setReviewing(null);
    }
  }

  async function downloadAttachment(claimId: string, fileId: string) {
    try {
      const result = await apiRequest<{ url: string }>(`/api/v1/admin/creator-claims/${claimId}/attachments/${fileId}/presign`, { method: "POST" }, token);
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.loadFailed")), t("admin.noticeTitle"), "danger");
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
      {loading ? <PanelState>{t("common.loading")}</PanelState> : null}
      {!loading && items.length === 0 ? <PanelState>{t("admin.community.noCreatorClaims")}</PanelState> : null}
      <div className="grid gap-4">
        {items.map((item) => (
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
                  {item.attachments.map((attachment) => (
                    <button className="focus-ring flex items-center justify-between gap-3 rounded-md border border-[var(--line)] p-3 text-left hover:border-[var(--accent)]" key={attachment.id} title={t("admin.community.downloadAttachment")} type="button" onClick={() => void downloadAttachment(item.id, attachment.id)}>
                      <span className="min-w-0 truncate text-sm font-bold">{attachment.name}</span>
                      <span className="shrink-0 text-xs text-[var(--muted)]">{formatBytes(attachment.sizeBytes)}</span>
                    </button>
                  ))}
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
