"use client";

import { durationLabel } from "../_lib/localized-units.mts";
import Link from "next/link";
import { useCursorCollection } from "./use-cursor-collection";
import { SectionStatus } from "./section-status";
import { useCallback, useRef, useState } from "react";
import { deleteUserDraft, draftResumeURL, loadUserDrafts, type UserDraftList, type UserDraftCategory, type UserDraftSummary } from "../_lib/draft-api";
import { draftProjectURL } from "../_lib/draft-project-link.mts";
import { useI18n } from "../_lib/i18n-provider";

type DraftProject = {
  key: string;
  title: string;
  kind: string;
  latestAt: number;
  drafts: UserDraftSummary[];
};

export function UserDraftsPanel({ token }: { token: string }) {
  const { t } = useI18n();
  return <section className="surface min-w-0 rounded-lg p-4">
    <h2 className="text-xl font-black">{t("drafts.title")}</h2>
    <p className="mt-1 text-sm text-[var(--muted)]">{t("drafts.description")}</p>
    <nav className="my-4 flex flex-wrap gap-3">
      {(["active", "completed"] as const).map(category => <a key={category} className="button-secondary focus-ring" href={"#drafts-" + category}>{t("social." + category)}</a>)}
    </nav>
    <DraftGroup token={token} category="active" />
    <DraftGroup token={token} category="completed" />
  </section>;
}

function DraftGroup({ token, category }: { token: string; category: UserDraftCategory }) {
  const { locale, t } = useI18n();
  const pending = useRef(new Set<string>());
  const [busy, setBusy] = useState(new Set<string>());
  const [failed, setFailed] = useState(new Set<string>());
  const [removed, setRemoved] = useState(new Set<string>());
  const { page, refresh, loading, error, loadingMore, loadMore } = useCursorCollection<UserDraftSummary, UserDraftList>({
    scope: JSON.stringify([token, category]),
    retainOnResume: true,
    loadPage: useCallback((cursor, signal) => loadUserDrafts(token, category, cursor, signal), [category, token]),
    mergeItems: useCallback((existing, incoming) => [...new Map([...existing, ...incoming].map(item => [item.id, item])).values()], []),
  });
  const items = page?.items.filter(item => !removed.has(item.id)) ?? [];
  const projects = groupDraftsByProject(items);
  const retentionSeconds = page?.retentionSeconds ?? 0;

  async function removeDraft(draft: UserDraftSummary) {
    if (pending.current.has(draft.id) || !window.confirm(t("drafts.deleteConfirm", { title: draft.title || t("drafts.untitled") }))) return;
    pending.current.add(draft.id);
    setBusy(new Set(pending.current));
    setFailed(previous => { const next = new Set(previous); next.delete(draft.id); return next; });
    try {
      await deleteUserDraft(draft.id, token);
      setRemoved(current => new Set(current).add(draft.id));
    } catch {
      setFailed(previous => new Set(previous).add(draft.id));
    } finally {
      pending.current.delete(draft.id);
      setBusy(new Set(pending.current));
    }
  }

  return <section id={"drafts-" + category} className="mt-5 scroll-mt-24 border-t border-[var(--line)] py-4">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h3 className="text-lg font-black">{t("social." + category)} {page && t("social.loaded", { count: items.length })}</h3>
        {retentionSeconds > 0 ? <p className="mt-1 text-xs font-bold text-[var(--muted)]">{t("drafts.retentionSeconds", { count: durationLabel(locale, retentionSeconds) })}</p> : null}
      </div>
      <button className="button-secondary focus-ring" disabled={loading} type="button" onClick={() => void refresh()}>{t("user.refresh")}</button>
    </div>
    <SectionStatus loading={loading} error={error} retry={page ? loadMore : refresh} />
    {page && (projects.length ? (
      <div className="mt-5 space-y-4">
        {projects.map((project) => <article className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)]" key={project.key}>
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--panel-subtle)] px-4 py-3">
            <div className="min-w-0">
              <span className="text-xs font-black text-[var(--accent)]">{t(`drafts.kinds.${project.kind}`)}</span>
              <h3 className="truncate text-lg font-black">{project.title}</h3>
            </div>
            <span className="rounded-full border border-[var(--line)] px-3 py-1 text-xs font-bold text-[var(--muted)]">
              {t("drafts.draftCount", { count: project.drafts.length })}
            </span>
          </header>
          <ol className="divide-y divide-[var(--line)]">
            {project.drafts.map((draft) => <li className="relative grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" key={draft.id}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <DraftStatusBadge status={draft.status} />
                  <h4 className="truncate font-black">{draft.title || t("drafts.untitled")}</h4>
                </div>
                <p className="mt-2 text-xs text-[var(--muted)]">
                  {t("drafts.statusTime", { time: new Date(draft.statusAt).toLocaleString(locale) })}
                  <span aria-hidden="true"> · </span>
                  {t("drafts.expiresAt")} {new Date(draft.expiresAt).toLocaleString(locale)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                {draft.status === "draft" && draftResumeURL(draft) ? (
                  <Link className="button-primary focus-ring" href={draftResumeURL(draft)}>{t("drafts.continueEditing")}</Link>
                ) : draftProjectURL(draft) ? (
                  <Link className="button-secondary focus-ring" href={draftProjectURL(draft)}>{t("drafts.viewProject")}</Link>
                ) : null}
                {failed.has(draft.id) && <p role="alert" className="text-sm text-[var(--danger)]">{t("drafts.deleteFailed")}</p>}
                <button disabled={busy.has(draft.id)} aria-busy={busy.has(draft.id)} className="focus-ring rounded-md px-3 py-2 text-sm font-bold text-[var(--red)]" type="button" onClick={() => void removeDraft(draft)}>{t("common.delete")}</button>
              </div>
            </li>)}
          </ol>
        </article>)}
      </div>
    ) : !error && !page.nextCursor ? <p className="py-6 text-center text-sm">{t("drafts.empty")}</p> : null)}
    {page?.nextCursor && !error && <button type="button" className="button-secondary focus-ring mt-3" disabled={loadingMore} onClick={loadMore}>{t(loadingMore ? "common.loading" : "drafts.loadMore")}</button>}
  </section>;

  function DraftStatusBadge({ status }: { status: UserDraftSummary["status"] }) {
    const className = status === "approved"
      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
      : status === "reviewing"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : status === "rejected"
          ? "border-[var(--red)] bg-[var(--red-soft)] text-[var(--red)]"
        : "border-[var(--line)] bg-[var(--background)] text-[var(--muted)]";
    return <span className={`rounded-full border px-2.5 py-1 text-xs font-black ${className}`}>{t(`drafts.states.${status}`)}</span>;
  }
}

function groupDraftsByProject(items: UserDraftSummary[]): DraftProject[] {
  const projects = new Map<string, DraftProject>();
  for (const draft of items) {
    const statusTime = Date.parse(draft.statusAt || draft.updatedAt) || 0;
    const existing = projects.get(draft.projectKey);
    if (existing) {
      existing.drafts.push(draft);
      if (statusTime > existing.latestAt) {
        existing.latestAt = statusTime;
        existing.title = draft.projectTitle || draft.title || existing.title;
        existing.kind = draft.kind;
      }
      continue;
    }
    projects.set(draft.projectKey, {
      key: draft.projectKey,
      title: draft.projectTitle || draft.title,
      kind: draft.kind,
      latestAt: statusTime,
      drafts: [draft],
    });
  }
  return [...projects.values()]
    .map((project) => ({ ...project, drafts: project.drafts.sort((left, right) => Date.parse(right.statusAt) - Date.parse(left.statusAt)) }))
    .sort((left, right) => right.latestAt - left.latestAt);
}
