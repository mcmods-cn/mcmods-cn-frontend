"use client";

import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../_lib/api";
import { ReviewAwareEditAction } from "./review-edit-lock";
import { ProjectEditorApplicationButton } from "./project-editor-application";
import { canEditProjectTarget, useAuthSnapshot } from "../_lib/auth";
import {
  BackendModRevision,
  BackendModRevisionComparison,
  BackendModRevisionList,
  CreateModPayload,
} from "../_lib/mod-api";
import { modRevisionHistoryPagePath, toggleModRevisionSelection } from "../_lib/mod-history-pagination.mts";
import { useHistoryPage } from "./use-history-page";
import { useI18n } from "../_lib/i18n-provider";

export function ModHistory({ siteId }: { siteId: string }) {
  const { token, user } = useAuthSnapshot();
  return <ModHistoryPage key={`${user?.id || "guest"}:${token}:${siteId}`} siteId={siteId} />;
}

function ModHistoryPage({ siteId }: { siteId: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [selected, setSelected] = useState<BackendModRevision[]>([]);
  const read = useCallback(
    (cursor: string, signal: AbortSignal) =>
      apiRequest<BackendModRevisionList>(modRevisionHistoryPagePath(siteId, cursor), { signal }, token),
    [siteId, token],
  );
  const { headingRef,page, message, loading, retry, pageNumber, hasPagination, canGoNext, canGoBack, next, previous } =
    useHistoryPage(ready, read, t("mods.history.loadFailed"));
  const items = page?.items ?? [];
  // The revision aggregate key (modId) is the project's public unique ID.
  const projectId = items[0]?.modId;
  const canEdit = Boolean(projectId && user && canEditProjectTarget(user, "mod", projectId));

  function toggle(item: BackendModRevision) {
    setSelected((current) => toggleModRevisionSelection(current, item));
  }

  const sortedSelection = [...selected].sort((left, right) => left.version - right.version);
  return (
    <main aria-busy={loading} className="min-h-screen bg-[var(--background)] px-4 py-6 text-[var(--foreground)]">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link className="text-sm font-bold text-[var(--accent)]" href={`/mods/${siteId}`}>
              {t("mods.history.back")}
            </Link>
            <h1 ref={headingRef} tabIndex={-1} className="mt-2 text-3xl font-black">{t("mods.history.title")}</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">{t("mods.history.description")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {projectId && (
              <>
                <ProjectEditorApplicationButton
                  canEdit={canEdit}
                  projectId={projectId}
                  projectName={siteId}
                  projectType="mod"
                  returnPath={`/mods/${siteId}/history`}
                />
                <ReviewAwareEditAction
                  canEdit={canEdit}
                  editHref={`/mods/${siteId}/edit`}
                  entityType="mod"
                  publicId={projectId}
                />
              </>
            )}
            {sortedSelection.length === 2 ? (
              <Link
                className="button-primary focus-ring"
                href={`/mods/${siteId}/compare?before=${sortedSelection[0].id}&after=${sortedSelection[1].id}`}
              >
                {t("mods.history.compare")}
              </Link>
            ) : (
              <button className="button-primary" disabled type="button">
                {t("mods.history.selectTwo")}
              </button>
            )}
          </div>
        </header>
        {message ? (
          <p role="alert" className="mt-5 rounded-lg border border-[var(--red)] p-3 text-[var(--red)]">
            {message}
          </p>
        ) : null}
        {message ? (
          <button className="button-secondary focus-ring mt-3" type="button" disabled={loading} onClick={retry}>
            {t("common.retry")}
          </button>
        ) : null}
        {!page && !message ? <p className="mt-5 text-sm text-[var(--muted)]">{t("common.loading")}</p> : null}
        <div className="mt-6 rounded-lg border border-[var(--line)] bg-[var(--panel)]">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <div className="hidden lg:grid lg:grid-cols-[48px_80px_120px_150px_1fr_180px] gap-3 border-b border-[var(--line)] bg-[var(--panel-subtle)] px-4 py-3 text-sm font-black">
              <span />
              <span>{t("mods.history.version")}</span>
              <span>{t("mods.history.status")}</span>
              <span>{t("mods.history.submitter")}</span>
              <span>{t("mods.history.reason")}</span>
              <span>{t("mods.history.time")}</span>
            </div>
            {items.map((item) => (
              <label
                key={item.id}
                className="grid cursor-pointer grid-cols-[auto_auto_1fr] lg:grid-cols-[48px_80px_120px_150px_1fr_180px] [&>*:nth-child(n+4)]:max-lg:col-span-full items-center gap-3 border-b border-[var(--line)] px-4 py-4 last:border-b-0 hover:bg-[var(--panel-subtle)]"
              >
                <input
                  aria-label={t("mods.history.version") + " " + item.version}
                  type="checkbox"
                  checked={selected.some((value) => value.id === item.id)}
                  onChange={() => toggle(item)}
                />
                <strong>v{item.version}</strong>
                <Status status={item.status} />
                {item.submittedBy ? (
                  <Link
                    className="truncate text-sm font-bold text-[var(--accent)] hover:underline"
                    href={`/user/${item.submittedBy}`}
                  >
                    {item.submittedByName || item.submittedBy}
                  </Link>
                ) : (
                  <span className="truncate text-sm text-[var(--muted)]">{item.submittedByName || "system"}</span>
                )}
                <span className="min-w-0 text-sm text-[var(--muted)]">
                  {item.changeReason || t("mods.history.initialSubmission")}
                  {item.reviewNote && (
                    <strong className="mt-2 block whitespace-pre-wrap text-[var(--foreground)]">
                      {t("editorFlow.reviewNote")} · {item.reviewNote}
                    </strong>
                  )}
                </span>
                <time className="text-sm">
                  {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
                    new Date(item.createdAt),
                  )}
                </time>
              </label>
            ))}
          </div>
        </div>
        {hasPagination ? (
          <div className="mt-5 flex items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
            <button className="button-secondary focus-ring" disabled={!canGoBack} type="button" onClick={previous}>
              {t("common.previous")}
            </button>
            <span className="text-sm font-bold text-[var(--muted)]">{pageNumber}</span>
            <button className="button-secondary focus-ring" disabled={!canGoNext} type="button" onClick={next}>
              {t("common.next")}
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export function ModRevisionCompare(props: { siteId: string; before: string; after: string }) {
  const { token, user } = useAuthSnapshot();
  const { locale } = useI18n();
  return (
    <ModRevisionCompareSession
      key={`${user?.id || "guest"}:${token || "guest"}:${locale}:${props.siteId}:${props.before}:${props.after}`}
      {...props}
    />
  );
}

function ModRevisionCompareSession({ siteId, before, after }: { siteId: string; before: string; after: string }) {
  const { t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [changedOnly, setChangedOnly] = useState(true);
  const [comparison, setComparison] = useState<BackendModRevisionComparison | null>(null);
  const [failure, setFailure] = useState<ReadFailure>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ before, after });
    apiRequest<BackendModRevisionComparison>("/api/v1/mods/" + encodeURIComponent(siteId) + "/revisions/compare?" + query, { signal: controller.signal }, token)
      .then(result => { if (!controller.signal.aborted) setComparison(result); })
      .catch(error => { if (!controller.signal.aborted) setFailure(readFailure(error)); });
    return () => controller.abort();
  }, [after, before, ready, siteId, attempt, token]);
  if (!comparison) return <main className="mx-auto min-h-[60vh] max-w-5xl space-y-4 px-4 py-8">
    <h1>{t("mods.history.compareTitle", { before, after })}</h1>
    <Link className="target-link" href={"/mods/" + encodeURIComponent(siteId) + "/history"}>{t("common.back")}</Link>
    {failure ? <ReadError error={failure} retry={() => { setFailure(undefined); setAttempt(n => n + 1); }} /> : <p role="status">{t("common.loading")}</p>}
  </main>;
  const fields = [
    ...new Set([...Object.keys(comparison.before.snapshot), ...Object.keys(comparison.after.snapshot)]),
  ] as (keyof CreateModPayload)[];
  const rows =
    changedOnly && comparison.changes?.length
      ? comparison.changes
      : fields
          .filter((field) => !changedOnly || comparison.changedFields.includes(field))
          .map((field) => ({
            path: t("mods.history.fields." + field),
            operation: "",
            before: comparison.before.snapshot[field],
            after: comparison.after.snapshot[field],
          }));
  return (
    <main className="min-h-screen px-4 py-6">
      <div className="mx-auto max-w-6xl">
        <Link className="text-sm font-bold text-[var(--accent)]" href={`/mods/${siteId}/history`}>
          {t("mods.history.backToHistory")}
        </Link>
        <h1 className="mt-2 text-3xl font-black">
          {t("mods.history.compareTitle", { before: comparison.before.version, after: comparison.after.version })}
        </h1>
        <label className="my-4 flex gap-2">
          <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} />
          {t("editorFlow.changedOnly")} · {rows.length}
        </label>
        {rows.map((row, index) => (
          <section
            className="mb-4 min-w-0 rounded-lg border border-[var(--line)] bg-[var(--panel)] [overflow-wrap:anywhere]"
            key={index}
          >
            <h2 className="bg-[var(--panel-subtle)] p-3 font-bold">
              {row.operation} {row.path}
            </h2>
            <div className="grid sm:grid-cols-2">
              <div className="min-w-0">
                <strong className="block px-4 pt-3">
                  {t("editorFlow.before")} · v{comparison.before.version}
                </strong>
                <DiffValue value={row.before} />
              </div>
              <div className="min-w-0">
                <strong className="block px-4 pt-3">
                  {t("editorFlow.after")} · v{comparison.after.version}
                </strong>
                <DiffValue value={row.after} />
              </div>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

function DiffValue({ value }: { value: unknown }) {
  return (
    <pre className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] border-l border-[var(--line)] p-4 text-xs leading-5">
      {value === undefined ? "—" : typeof value === "string" ? value || '""' : JSON.stringify(value, null, 2)}
    </pre>
  );
}

function Status({ status }: { status: BackendModRevision["status"] }) {
  const { t } = useI18n();
  return (
    <span
      className={`w-fit rounded-md border px-2 py-1 text-xs font-bold ${status === "approved" ? "border-[var(--accent)] text-[var(--accent)]" : status === "rejected" ? "border-[var(--red)] text-[var(--red)]" : "border-[var(--warning)] text-[var(--warning)]"}`}
    >
      {t(`mods.history.statuses.${status}`)}
    </span>
  );
}
