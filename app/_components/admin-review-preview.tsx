"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { useI18n } from "../_lib/i18n-provider";
import { parseCatalogPreview, parseRevisionPreview, reviewChanges, type RevisionPreview } from "../_lib/admin-review-preview.mts";
import { modRevisionHistoryPagePath } from "../_lib/mod-history-pagination.mts";
import { loadProjectChangelog, loadProjectChangelogs, type ChangelogTargetType } from "../_lib/project-changelog-api";

type Target = { modSiteId: string; projectType?: string; projectId?: string; operation: string };
type Snapshot = RevisionPreview["snapshot"];
type Comparison = { proposal: RevisionPreview; baseline?: Snapshot; first: boolean };

async function publishedBaseline(proposal: RevisionPreview, site: string, type: string, token: string, signal: AbortSignal): Promise<Snapshot> {
  const options = { cache: "no-store", signal } as const;
  if (proposal.entityType === "mod") {
    let cursor = "";
    const visited = new Set<string>();
    while (!visited.has(cursor)) {
      visited.add(cursor);
      const page = await apiRequest<{ items: { id: string; status: string }[]; hasMore: boolean; nextCursor: string }>(
        modRevisionHistoryPagePath(site, cursor), options, token);
      const current = page.items.find(row => row.status === "approved");
      if (current) {
        const query = new URLSearchParams({ before: current.id, after: proposal.id });
        const comparison = await apiRequest<{ before: { id: string; status: string; snapshot: Snapshot }; after: { id: string } }>(
          "/api/v1/mods/" + encodeURIComponent(site) + "/revisions/compare?" + query, options, token);
        if (comparison.after.id !== proposal.id || comparison.before.id !== current.id || comparison.before.status !== "approved") break;
        return parseRevisionPreview({ ...proposal, snapshot: comparison.before.snapshot }, proposal.id).snapshot;
      }
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } else if (proposal.entityType === "project_changelog") {
    const base = proposal.snapshot.baseRevisionId;
    if (!base) throw new Error("Missing changelog base");
    // Queue rows carry the parent project ID. Match the published revision,
    // never a display title, before using a changelog as the baseline.
    let cursor = "";
    const visited = new Set<string>();
    while (!visited.has(cursor)) {
      visited.add(cursor);
      const page = await loadProjectChangelogs(type as ChangelogTargetType, proposal.projectId,
        String(proposal.snapshot.defaultLocale), token, signal, cursor, 50);
      for (const candidate of page.items.filter(item => item.pendingChange)) {
        const { target, item } = await loadProjectChangelog(candidate.id, token, signal);
        if (target.id !== proposal.projectId || item.publishedRevisionId !== base) continue;
        const { eventAt, minecraftVersions, projectVersion, defaultLocale, localizations, category } = item;
        return { eventAt, minecraftVersions, projectVersion, defaultLocale, localizations, categoryId: category?.id };
      }
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } else {
    const route = proposal.entityType === "modpack" ? "modpacks" : "content-projects/" + proposal.entityType;
    const item = await apiRequest<Snapshot>("/api/v1/" + route + "/" + encodeURIComponent(site), options, token);
    if (item.id === proposal.projectId && item.reviewStatus === "approved") {
      return Object.fromEntries(Object.keys(proposal.snapshot).map(key => [key, item[key]]));
    }
  }
  throw new Error("Published revision unavailable");
}

export function AdminReviewPreview({ revisionId, token, target, open, toggle }: {
  revisionId: string; token: string; target: Target; open: boolean; toggle: () => void;
}) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const { projectId, modSiteId, operation, projectType } = target;
  const identity = [token, revisionId, projectId, attempt].join(":");
  const [result, setResult] = useState<{ identity: string; preview?: Comparison; error?: unknown }>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const data = await apiRequest<unknown>("/api/v1/content-revisions/" + encodeURIComponent(revisionId), { signal, cache: "no-store" }, token);
      const proposal = parseRevisionPreview(data, revisionId);
      if ((projectId && proposal.projectId !== projectId) || (proposal.entityType !== "project_changelog" && projectType && proposal.entityType !== projectType)) {
        throw new Error("Review target changed");
      }
      const first = operation === "create";
      const baseline = first ? {} : await publishedBaseline(proposal, modSiteId, projectType ?? "", token, signal).catch(() => undefined);
      if (!signal.aborted) setResult({ identity, preview: { proposal, baseline, first } });
    }
    void load().catch(error => { if (!signal.aborted) setResult({ identity, error }); });
    return () => controller.abort();
  }, [identity, open, revisionId, token, projectId, modSiteId, projectType, operation]);
  const current = result?.identity === identity ? result : undefined;
  return <section className="min-w-0 rounded-lg border border-[var(--line)] p-3">
    <button className="button-secondary focus-ring" type="button" aria-expanded={open} onClick={() => {
      if (open) setResult(undefined);
      toggle();
    }}>{t(open ? "admin.reviews.hideProposal" : "admin.reviews.viewProposal")}</button>
    {open && <div className="mt-3 space-y-2 text-sm">
      {!current && <p role="status">{t("common.loading")}</p>}
      {current && !current.preview?.baseline && <div role="alert">
        <p>{current.error ? apiErrorMessage(current.error, t, t("admin.reviews.proposalFailed")) : t("admin.flow.missingBase")}</p>
        <button className="button-secondary focus-ring" type="button" onClick={() => setAttempt(value => value + 1)}>{t("common.retry")}</button>
      </div>}
      {current?.preview && <ProposalDiff key={identity} {...current.preview} />}
    </div>}
  </section>;
}

export function CatalogReviewPreview({ id, aggregate, token, open, toggle, children }: {
  id: string; aggregate: string; token: string; open: boolean; toggle: () => void; children: React.ReactNode;
}) {
  const { t } = useI18n();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<ReturnType<typeof parseCatalogPreview> | null>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void apiRequest<unknown>("/api/v1/content-revisions/" + encodeURIComponent(id) + "?view=catalog",
      { signal: controller.signal, cache: "no-store" }, token)
      .then(data => parseCatalogPreview(data, id, aggregate))
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setResult(null); });
    return () => controller.abort();
  }, [id, aggregate, token, open, attempt]);
  return <section className="min-w-0 space-y-3">
    <button type="button" className="button-secondary focus-ring" aria-expanded={open}
      onClick={() => { setResult(undefined); toggle(); }}>{t(open ? "admin.reviews.hideProposal" : "admin.reviews.viewProposal")}</button>
    {open && (result === undefined ? <p role="status">{t("common.loading")}</p> : result === null ?
      <div role="alert">{t("admin.reviews.proposalFailed")} <button type="button" className="button-secondary focus-ring"
        onClick={() => { setResult(undefined); retry(n => n + 1); }}>{t("common.retry")}</button></div> : <>
        <ProposalDiff proposal={{ id, projectId: result.target, entityType: aggregate, snapshot: result.after }}
          baseline={result.before ?? {}} first={result.before === null} />
        {children}
      </>)}
  </section>;
}

function ProposalDiff({ proposal, baseline, first }: {
  proposal: {id: string; projectId: string; entityType: string; snapshot: Snapshot}; baseline?: Snapshot; first: boolean;
}) {
  const { t } = useI18n();
  const [limit, setLimit] = useState(8);
  const [raw, setRaw] = useState(false);
  const changes = reviewChanges(baseline ?? {}, proposal.snapshot);
  return <>
    <p>{t("admin.reviews.proposalIdentity", { id: proposal.id, type: proposal.entityType, project: proposal.projectId })}</p>
    <strong>{first ? t("admin.flow.first") : baseline ? t("admin.flow.diff", { count: changes.length }) : t("admin.flow.after")}</strong>
    {changes.slice(0, limit).map(({ field, path, before, after }, index) => {
      const key = "admin.reviews.proposalFields." + field;
      const label = t(key);
      return <div key={index} className="rounded-md bg-[var(--panel-subtle)] p-2">
        <h4 className="font-bold">{label === key ? field : label}{path}</h4>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          {!first && baseline && <div className="min-w-0"><span>{t("admin.flow.before")}</span><pre className="max-h-48 overflow-auto whitespace-pre-wrap">{String(before ?? "—")}</pre></div>}
          <div className="min-w-0"><span>{t("admin.flow.after")}</span><pre className="max-h-48 overflow-auto whitespace-pre-wrap">{String(after ?? "—")}</pre></div>
        </div>
      </div>;
    })}
    {changes.length > limit && <button className="button-secondary focus-ring" type="button" onClick={() => setLimit(limit + 25)}>{t("admin.flow.more")}</button>}
    <details onToggle={event => setRaw(event.currentTarget.open)}>
      <summary className="cursor-pointer p-2 font-bold">{t("admin.flow.snapshot")}</summary>
      {raw && <pre className="max-h-80 overflow-auto whitespace-pre-wrap">{JSON.stringify(proposal.snapshot, null, 2)}</pre>}
    </details>
  </>;
}
