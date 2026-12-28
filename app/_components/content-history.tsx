"use client";

import { simpleProjectConfig, type SimpleProjectType } from "../_lib/simple-project-api";
import Link from "next/link";
import { useCallback } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { loadContentHistory, type ContentHistoryItem } from "../_lib/content-history-api";
import { useHistoryPage } from "./use-history-page";
import { useI18n } from "../_lib/i18n-provider";

export function SimpleProjectHistory({ kind, siteId }: { kind: SimpleProjectType; siteId: string }) {
  const id = historySiteSegment(siteId);
  return (
    <ContentHistory
      endpoint={`/api/v1/content-projects/${kind}/${id}/history`}
      backHref={`${simpleProjectConfig(kind).path}/${id}`}
      titleKey={`largeProjects.types.${kind}`}
    />
  );
}

// App Router can pass a percent-encoded segment. Keep one path segment for
// both the API and the return link, including for a malformed incoming escape.
function historySiteSegment(segment: string) {
  try {
    return encodeURIComponent(decodeURIComponent(segment));
  } catch {
    return encodeURIComponent(segment);
  }
}

export function ContentHistory({
  endpoint,
  backHref,
  titleKey,
}: {
  endpoint: string;
  backHref: string;
  titleKey: string;
}) {
  const { token, user } = useAuthSnapshot();
  return (
    <ContentHistoryPanel
      key={`${user?.id || "guest"}:${token}:${endpoint}`}
      endpoint={endpoint}
      backHref={backHref}
      titleKey={titleKey}
    />
  );
}

function ContentHistoryPanel({
  endpoint,
  backHref,
  titleKey,
}: {
  endpoint: string;
  backHref: string;
  titleKey: string;
}) {
  const { locale, t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const read = useCallback(
    (cursor: string, signal: AbortSignal) => loadContentHistory(endpoint, token, cursor, signal),
    [endpoint, token],
  );
  const { headingRef, page, message, loading, retry, pageNumber, hasPagination, canGoNext, canGoBack, next, previous } =
    useHistoryPage(ready, read, t("contentHistory.loadFailed"));
  const items = page?.items ?? [];

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]">
      <div className="mx-auto max-w-5xl">
        <header className="border-b border-[var(--line)] pb-5">
          <Link className="font-bold text-[var(--accent)] hover:underline" href={backHref}>
            ← {t("contentHistory.back")}
          </Link>
          <h1 ref={headingRef} tabIndex={-1} className="mt-3 text-3xl font-black">
            {t(titleKey)} · {t("contentHistory.title")}
          </h1>
          <p className="mt-2 text-[var(--muted)]">{t("contentHistory.description")}</p>
        </header>
        {message ? (
          <p role="alert" className="mt-5 rounded-lg border border-[var(--danger)] p-3 font-semibold text-[var(--danger)]">
            {message}
            <button className="button-secondary focus-ring ml-3" disabled={loading} onClick={retry} type="button">
              {t("common.retry")}
            </button>
          </p>
        ) : null}
        <div aria-busy={loading} className="mt-6 grid gap-3">
          {items.map((item) => (
            <HistoryRow item={item} locale={locale} key={`${item.origin}:${item.id}`} />
          ))}
          {!message && !items.length ? (
            <div className="grid min-h-48 place-items-center rounded-xl border border-dashed border-[var(--line)] font-bold text-[var(--muted)]">
              {t(page ? "contentHistory.empty" : "common.loading")}
            </div>
          ) : null}
        </div>
        {hasPagination ? (
          <div className="mt-6 flex items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
            <button className="button-secondary focus-ring" disabled={!canGoBack} type="button" onClick={previous}>
              {t("common.previous")}
            </button>
            <span className="text-sm font-bold text-[var(--muted)]">
              {t("contentHistory.page", { page: pageNumber })}
            </span>
            <button className="button-secondary focus-ring" disabled={!canGoNext} type="button" onClick={next}>
              {t("common.next")}
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

function HistoryRow({ item, locale }: { item: ContentHistoryItem; locale: string }) {
  const { t } = useI18n();
  const source =
    item.origin === "import"
      ? t("contentHistory.importSource", { source: item.source || "importer" })
      : t("contentHistory.manualSource");
  return (
    <article className="min-w-0 [overflow-wrap:anywhere] rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-lg">#{item.version}</strong>
          <span
            className={`rounded px-2 py-1 text-xs font-black ${item.current ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--panel-subtle)] text-[var(--muted)]"}`}
          >
            {item.current ? t("contentHistory.current") : t(`contentHistory.statuses.${item.status}`)}
          </span>
          <span className="rounded bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold text-[var(--muted)]">
            {source}
          </span>
          {item.sourceNamespace ? <code className="text-xs text-[var(--muted)]">{item.sourceNamespace}</code> : null}
        </div>
        <time className="text-sm text-[var(--muted)]">
          {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
            new Date(item.createdAt),
          )}
        </time>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="text-[var(--muted)]">{t("contentHistory.submittedBy")}</span>
        {item.submittedById ? (
          <Link className="font-bold text-[var(--accent)] hover:underline" href={`/user/${item.submittedById}`}>
            {item.submittedByName || item.submittedById}
          </Link>
        ) : (
          <strong>{item.submittedByName || t("contentHistory.system")}</strong>
        )}
      </div>
      {item.reason ? <p className="mt-2 whitespace-pre-wrap text-sm text-[var(--muted)]">{item.reason}</p> : null}
      <details className="mt-3 break-all text-sm">
        <summary className="focus-ring cursor-pointer">
          {t("editorFlow.revisionId")} · {item.id.slice(0, 12)}
          {item.id.length > 12 ? "…" : ""}
        </summary>
        <code>{item.id}</code>
      </details>
    </article>
  );
}
