"use client";

import { IconButton } from "./ui/icon-button";
import { communityCategoryLabel } from "../_lib/community-category.mts";

import Image from "next/image";
import Link from "next/link";
import { useRotatingValue } from "./rotating-resource";
import { ReadError } from "./read-failure";
import { useCursorCollection } from "./use-cursor-collection";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { communityPostCollection, communityPostCoverURL, communityProjectTypes, loadCommunityPosts, type CommunityPostKind, type CommunityPostReference, type CommunityPostSummary, type CommunityProjectType } from "../_lib/community-post-api";
import { type CatalogPreferences, updatedCatalogQuery, useCatalogControls } from "../_lib/catalog-state";
import { type CatalogSortField, coreCatalogSortFields, normalizeCatalogSortDirection, normalizeCatalogSortField } from "../_lib/catalog-sort";
import { catalogResourceIconURL } from "../_lib/editor-api";
import type { CatalogResourceRef } from "../_lib/editor-types";
import { useI18n } from "../_lib/i18n-provider";
import { modExportAssetURL } from "../_lib/mod-export-api";
import {
  CatalogEmptyState,
  CatalogFilterGroup,
  CatalogFilterPanel,
  CatalogFilterSidebar,
  CatalogMobileFilterDrawer,
  CatalogPageFallback,
  CatalogRadioList,
  CatalogSortControl,
  CatalogHero,
  CatalogLoginLink,
  CatalogSearch,
} from "./catalog-list-ui";
import { CatalogMinecraftVersionFilter } from "./catalog-minecraft-version-filter";
import { ModResourceSelectionField } from "./editor/mod-resource-picker";

const communityCatalogSorts: CatalogSortField[] = [...coreCatalogSortFields];
const communityFilterParams = ["version", "versionMode", "project", "category"];

export function CommunityPostCatalog({ kind }: { kind: CommunityPostKind }) {
  return <Suspense fallback={<CatalogPageFallback />}><CommunityPostCatalogContent kind={kind} /></Suspense>;
}

function CommunityPostCatalogContent({ kind }: { kind: CommunityPostKind }) {
  const { t } = useI18n();
  const { ready, token, user, generation } = useAuthSnapshot();
  const resultsTopRef = useRef<HTMLElement | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [cursorPage, setCursorPage] = useState<{ scope: string; history: string[] }>({ scope: "", history: [] });
  const [reload, setReload] = useState(0);
  const {
    paramsKey, preferences, preferencesReady, mobileFiltersOpen, setMobileFiltersOpen, queryDraft, setQueryDraft,
    replaceParams, clearFilters, submitSearch, changePreference,
  } = useCatalogControls<CatalogSortField>({
    preferenceStorageKey: `mcmods-community-${kind}-catalog-preferences`,
    expandedStorageKey: `mcmods-community-${kind}-catalog-groups`,
    filterParams: communityFilterParams,
    defaultExpandedGroups: ["version", "project", "category"],
    sortOptions: communityCatalogSorts,
    defaultSort: "published",
    onPageChange: () => resultsTopRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" }),
  });
  // The cursor drives pagination. Mirroring its position in the URL must not
  // rebuild the project and version arrays and start the same request again.
  const filterKey = updatedCatalogQuery(paramsKey, { page: null });
  const filters = useMemo(() => parseCommunityFilters(new URLSearchParams(filterKey), preferences), [filterKey, preferences]);
  const filterScope = JSON.stringify([kind, user?.id, generation, filters]);
  const communityPostCursorHistory = cursorPage.scope === filterScope ? cursorPage.history : [];
  const currentCursor = communityPostCursorHistory.at(-1) ?? "";
  // A response can revoke the session before its body resolves. Only the
  // current request may finish loading or publish rows, an empty page or an error.
  const request = useMemo(() => ready && preferencesReady
    ? { kind, filters, cursor: currentCursor, token, generation, userId: user?.id, reload }
    : null, [ready, preferencesReady, kind, filters, currentCursor, token, generation, user?.id, reload]);
  const [response, setResponse] = useState<{
    request: NonNullable<typeof request>;
    page?: Awaited<ReturnType<typeof loadCommunityPosts>>;
    failure?: ReadFailure;
  }>();
  const current = response?.request === request ? response : undefined;
  const loading = !current;
  const page = current?.page;
  const items = page?.items ?? [];
  const failure = current?.failure;
  const focusRequest = useRef<string | null>(null);
  function navigate(history: string[]) {
    const next = { scope: filterScope, history };
    focusRequest.current = history.at(-1) ?? "";
    const url = new URL(window.location.href);
    if (history.length) url.searchParams.set("page", String(history.length + 1));
    else url.searchParams.delete("page");
    window.history.pushState({ communityPage: next }, "", url);
    setCursorPage(next);
  }
  useEffect(() => {
    function restore() {
      const saved = window.history.state?.communityPage;
      const history = saved?.scope === filterScope && Array.isArray(saved.history) ? saved.history : [];
      focusRequest.current = history.at(-1) ?? "";
      setCursorPage({ scope: filterScope, history });
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [filterScope]);

  useEffect(() => {
    if (!page || focusRequest.current !== currentCursor) return;
    focusRequest.current = null;
    const heading = resultsTopRef.current?.querySelector("h2");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }, [page, currentCursor]);

  useEffect(() => {
    if (!request) return;
    const { kind, filters, cursor, token } = request;
    const controller = new AbortController();
    loadCommunityPosts(kind, {
      query: filters.query,
      category: filters.category,
      versions: filters.versions,
      versionMode: filters.versionMode,
      projects: filters.projects,
      sort: filters.sort,
      order: filters.sortDirection,
      limit: filters.pageSize,
      cursor,
    }, token, controller.signal)
      .then(page => {
        if (controller.signal.aborted) return;
        setResponse({ request, page });
        setCategories(page.categories ?? []);
      })
      .catch(error => {
        if (!controller.signal.aborted) setResponse({ request, failure: readFailure(error) });
      });
    return () => controller.abort();
  }, [request]);

  const canCreate = hasPermission(user, `community.${kind}.create`);
  const filterPanel = (onClose?: () => void) => <CatalogFilterPanel
    clearLabel={t("communityPosts.catalog.clear")}
    closeLabel={t("common.close")}
    showResultsLabel={onClose ? t("communityPosts.catalog.pageItems", { count: items.length }) : undefined}
    title={t("communityPosts.catalog.filters")}
    onClear={clearFilters}
    onClose={onClose}
    onShowResults={onClose}
  >
    {kind !== "news" ? <CatalogFilterGroup label={t("communityPosts.fields.minecraftVersions")}>
      <CatalogMinecraftVersionFilter
        values={filters.versions}
        versionMode={filters.versionMode}
        onChange={(versions) => replaceParams({ version: versions })}
        onVersionModeChange={(mode) => replaceParams({ versionMode: mode === "any" ? null : mode })}
      />
    </CatalogFilterGroup> : null}
    <CatalogFilterGroup label={t("communityPosts.fields.projects")}>
      <CommunityProjectCatalogFilter
        projectRefs={filters.projects}
        token={token}
        onChange={(projects) => replaceParams({ project: projects })}
      />
    </CatalogFilterGroup>
    <CatalogFilterGroup label={t("communityPosts.fields.category")}>
      <CatalogRadioList options={["", ...categories]} selected={filters.category} label={(category) => category ? communityCategoryLabel(t, kind, category) : t("common.all")} onChange={(category) => replaceParams({ category: category || null })} />
    </CatalogFilterGroup>
  </CatalogFilterPanel>;

  return <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
    <CatalogHero kicker={t("communityPosts.eyebrow")} title={t(`communityPosts.${kind}.title`)}
      description={t(`communityPosts.${kind}.description`)}
      actions={canCreate ? <Link className="button-primary" href={`/${communityPostCollection(kind)}/new`}>{t(`communityPosts.${kind}.create`)}</Link>
        : !user && <CatalogLoginLink nextPath={`/${communityPostCollection(kind)}/new`} />}>
      <CatalogSearch help={t("communityPosts.search")} value={queryDraft} onChange={setQueryDraft} onSubmit={submitSearch} />
    </CatalogHero>
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="grid gap-6 lg:grid-cols-[272px_minmax(0,1fr)]">
        <CatalogFilterSidebar>{filterPanel()}</CatalogFilterSidebar>
        <section className="min-w-0" ref={resultsTopRef}>
          <div className="catalog-controls border-b border-[var(--line)] pb-4">
            <button className="button-secondary lg:hidden" type="button" aria-haspopup="dialog" onClick={() => setMobileFiltersOpen(true)}>{t("communityPosts.catalog.filters")}</button>
            <h2 tabIndex={-1} aria-busy={loading} aria-live="polite" className="scroll-mt-24">{t("communityPosts.catalog.pageItems", { count: items.length })}</h2>
            <CatalogSortControl direction={filters.sortDirection} field={filters.sort} fields={communityCatalogSorts} onDirectionChange={(sortDirection) => changePreference({ sortDirection })} onFieldChange={(sort) => changePreference({ sort })} /></div>
          {!loading && failure ? <ReadError error={failure} retry={() => setReload(value => value + 1)} /> : null}
          {loading ? <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label={t("common.loading")}>{Array.from({ length: 6 }, (_, index) => <div className="ui-skeleton h-72" key={index} />)}</div> : null}
          {!loading && !failure && items.length ? <div className="mt-4 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{items.map((item) => <CommunityPostCard item={item} key={item.id} />)}</div> : null}
          {!loading && !failure && !items.length ? <CatalogEmptyState clearLabel={t("communityPosts.catalog.clear")} description={t("communityPosts.catalog.emptyHint")} title={t("communityPosts.empty")} onClear={clearFilters} /> : null}
          {!loading && !failure && page && (communityPostCursorHistory.length > 0 || page.hasMore) ? <div className="mt-6 flex items-center justify-between gap-3"><IconButton icon="left" label={t("common.previous")} disabled={communityPostCursorHistory.length === 0} onClick={() => navigate(communityPostCursorHistory.slice(0, -1))} /><span className="text-sm font-bold text-[var(--muted)]">{t("communityPosts.catalog.cursorPage", { page: communityPostCursorHistory.length + 1 })}</span><IconButton icon="right" label={t("common.next")} disabled={!page.hasMore || !page.nextCursor} onClick={() => navigate([...communityPostCursorHistory, page.nextCursor])} /></div> : null}
        </section>
      </div>
    </div>
    <CatalogMobileFilterDrawer open={mobileFiltersOpen} title={t("communityPosts.catalog.filters")} onClose={() => setMobileFiltersOpen(false)}>{filterPanel(() => setMobileFiltersOpen(false))}</CatalogMobileFilterDrawer>
  </main>;
}

function parseCommunityFilters(params: URLSearchParams, preferences: CatalogPreferences<CatalogSortField>) {
  const rawSort = params.get("sort");
  const normalizedSort = normalizeCatalogSortField(rawSort, preferences.sort);
  const sort = communityCatalogSorts.includes(normalizedSort) ? normalizedSort : preferences.sort;
  return {
    query: params.get("q")?.trim() ?? "",
    category: params.get("category") ?? "",
    versions: (params.get("version") ?? "").split(",").map((value) => value.trim()).filter(Boolean),
    versionMode: params.get("versionMode") === "all" ? "all" as const : "any" as const,
    projects: parseCommunityProjectFilters(params.get("project")),
    sort,
    sortDirection: normalizeCatalogSortDirection(params.get("order"), preferences.sortDirection, normalizedSort),
    pageSize: [20, 40, 60].includes(Number(params.get("size"))) ? Number(params.get("size")) : preferences.pageSize,
  };
}

function parseCommunityProjectFilters(value: string | null) {
  return [...new Set((value ?? "").split(",").map((item) => item.trim().toLowerCase()).filter((item) => {
    const separator = item.indexOf(":");
    if (separator <= 0 || separator === item.length - 1 || item.length > 80) return false;
    return communityProjectTypes.includes(item.slice(0, separator) as CommunityProjectType);
  }))].slice(0, 20);
}

function CommunityProjectCatalogFilter({ projectRefs, token, onChange }: { projectRefs: string[]; token: string; onChange: (values: string[]) => void }) {
  const { t } = useI18n();
  const projectRefsKey = projectRefs.join(",");
  const [selectedProjects, setSelectedProjects] = useState<CatalogResourceRef[]>(() => projectRefs.map(projectFilterToResource));

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const synchronizedRefs = projectRefsKey ? projectRefsKey.split(",") : [];
      setSelectedProjects((current) => synchronizedRefs.map((projectRef) =>
        current.find((resource) => resourceToProjectFilter(resource) === projectRef) ?? projectFilterToResource(projectRef)));
    });
    return () => { cancelled = true; };
  }, [projectRefsKey]);

  return <ModResourceSelectionField
    buttonLabel={t("communityPosts.fields.selectProjects")}
    emptyLabel={t("browse.noProjectFilter")}
    projectTypes={communityProjectTypes}
    token={token}
    value={selectedProjects}
    onChange={(resources) => {
      setSelectedProjects(resources);
      onChange(resources.map(resourceToProjectFilter).filter(Boolean));
    }}
  />;
}

function resourceToProjectFilter(resource: CatalogResourceRef) {
  const type = communityProjectTypes.find((projectType) => projectType === resource.kind || projectType === resource.registry) ?? "mod";
  const identity = (resource.unresolved ? resource.rawIdentifier || resource.id : resource.publicId || resource.id).trim().toLowerCase();
  return identity ? `${type}:${identity}` : "";
}

function projectFilterToResource(projectRef: string): CatalogResourceRef {
  const separator = projectRef.indexOf(":");
  const type = projectRef.slice(0, separator) as CommunityProjectType;
  const identity = projectRef.slice(separator + 1);
  return {
    publicId: identity,
    id: identity,
    registry: type,
    kind: type,
    names: {},
    resolvedName: identity,
    source: { publicId: identity, siteId: identity, name: identity },
  };
}

function CommunityPostCard({ item }: { item: CommunityPostSummary }) {
  const { locale, t } = useI18n();
  const href = `/${communityPostCollection(item.kind)}/${item.id}`;
  return <Link className="focus-ring group overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)] interactive-card hover:border-[var(--accent)]" href={href}>
    <div className="relative aspect-[121/75] overflow-hidden bg-[var(--panel-subtle)]">{item.coverUrl ? <Image unoptimized fill alt="" className="object-cover card-media" src={communityPostCoverURL(item.coverUrl)} /> : <RotatingResourceIcon resources={item.resources} />}</div>
    <div className="p-5"><div className="flex flex-wrap gap-2">{item.minecraftVersions.slice(0, 3).map((version) => <span className="rounded bg-[var(--accent-soft)] px-2 py-1 text-xs font-bold text-[var(--accent)]" key={version}>{version}</span>)}{item.kind === "issue" && item.severity ? <span className="rounded bg-[var(--warning-soft)] px-2 py-1 text-xs font-bold text-[var(--warning)]">{t(`communityPosts.severity.${item.severity}`)}</span> : null}{item.kind === "discussion" ? <span className="rounded bg-[var(--accent-soft)] px-2 py-1 text-xs font-bold text-[var(--accent)]">{t(`communityPosts.bounty.status.${item.resolutionStatus || "open"}`)}</span> : null}</div><h3 className="mt-3 line-clamp-2 font-bold group-hover:text-[var(--accent)]">{item.title}</h3><p className="mt-3 text-sm text-[var(--muted)]">{item.authorName} · {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(item.createdAt))}</p></div>
  </Link>;
}

export function RelatedCommunityPosts({ modId, kind }: { modId: string; kind: CommunityPostKind }) {
  const { ready, token, user, generation } = useAuthSnapshot();
  const { t } = useI18n();
  if (!ready) return <p role="status">{t("common.loading")}</p>;
  return <RelatedPostList key={JSON.stringify([modId, kind, user?.id, generation])} modId={modId} kind={kind} token={token} />;
}

function RelatedPostList({ modId, kind, token }: { modId: string; kind: CommunityPostKind; token: string }) {
  const { t } = useI18n();
  const pages = useCursorCollection<CommunityPostSummary, Awaited<ReturnType<typeof loadCommunityPosts>>>({
    scope: JSON.stringify([kind, modId, token]),
    loadPage: useCallback((cursor, signal) => loadCommunityPosts(kind, { modId, cursor, limit: 12 }, token, signal), [kind, modId, token]),
    mergeItems: useCallback((current, extra) => [...new Map([...current, ...extra].map(item => [item.id, item])).values()], []),
  });
  const items = pages.page?.items;
  if (!items && pages.error) return <div role="alert">
    {pages.error instanceof Error ? pages.error.message : t("common.loadFailed")}
    <button className="button-secondary focus-ring" type="button" onClick={pages.refresh}>{t("common.retry")}</button>
  </div>;
  if (!items) return <p role="status">{t("common.loading")}</p>;
  const hasNext = pages.page?.hasMore && pages.page.nextCursor;
  if (!items.length && !hasNext) return <p className="rounded-lg border border-dashed border-[var(--line)] p-8 text-center font-bold text-[var(--muted)]">{t("communityPosts.empty")}</p>;
  return <section><h2 className="mb-4 text-xl font-black">{t(relatedTitleKey(kind))}</h2>
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{items.map(item => <CommunityPostCard item={item} key={item.id} />)}</div>
    {Boolean(pages.error) && <p className="mt-4" role="alert">{pages.error instanceof Error ? pages.error.message : t("common.loadFailed")}</p>}
    {hasNext && <button className="button-secondary focus-ring mt-4" type="button" disabled={pages.loadingMore} onClick={pages.loadMore}>{t(pages.error ? "common.retry" : "social.more")}</button>}
  </section>;
}

function relatedTitleKey(kind: CommunityPostKind) {
  switch (kind) {
    case "tutorial": return "communityPosts.relatedTutorials";
    case "issue": return "communityPosts.relatedIssues";
    case "news": return "communityPosts.relatedNews";
    case "discussion": return "communityPosts.relatedDiscussions";
  }
}

export function RotatingResourceIcon({ resources, compact = false }: { resources?: CommunityPostReference[] | null; compact?: boolean }) {
  const { value: resource, ref } = useRotatingValue(resources ?? undefined, 1000);
  const icon = resourceIcon(resource);
  const fallback = resource?.unresolved ? "?" : (resource?.name || resource?.identifier || "R").trim().slice(0, 2);
  return <div ref={ref} className="grid h-full w-full place-items-center">{icon ? <Image unoptimized alt="" className={compact ? "h-8 w-8 object-contain [image-rendering:pixelated]" : "h-24 w-24 object-contain [image-rendering:pixelated]"} height={compact ? 32 : 96} src={icon} width={compact ? 32 : 96} /> : <strong className={compact ? "text-sm text-[var(--muted)]" : "text-3xl text-[var(--muted)]"}>{fallback}</strong>}</div>;
}

function resourceIcon(resource?: CommunityPostReference) {
  if (!resource) return "";
  if (resource.iconUrl) return catalogResourceIconURL(resource.iconUrl);
  if (resource.revisionId && resource.iconPath) return modExportAssetURL(resource.revisionId, resource.iconPath);
  return "";
}
