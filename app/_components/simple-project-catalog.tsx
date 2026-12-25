"use client";

import Image from "next/image";
import Link from "next/link";
import { ProjectShare } from "./project-share";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { type CatalogSortField, normalizeCatalogSortDirection, normalizeCatalogSortField } from "../_lib/catalog-sort";
import {
  readCatalogList as readList,
  type CatalogFilterChip as FilterChip,
  type CatalogParamValue as ParamValue,
  type CatalogPreferences,
  type CatalogTranslation as Translation,
  type CatalogView,
  useCatalogControls,
} from "../_lib/catalog-state";
import { useI18n } from "../_lib/i18n-provider";
import { licenseOptions } from "../_lib/mod-catalog-data";
import { mergeSimpleProjectParentFacets } from "../_lib/simple-project-facets.mts";
import {
  loadSimpleProjectParentFacetPage,
  localizedSimpleProject,
  simpleProjectConfig,
  simpleProjectIconURL,
  type SimpleProjectConfig,
  type SimpleProjectCard,
  type SimpleProjectList,
  type SimpleProjectParentFacet,
  type SimpleProjectType,
} from "../_lib/simple-project-api";
import {
  CatalogEmptyState,
  CatalogHero,
  CatalogFilterGroup,
  CatalogFilterPanel,
  CatalogFilterSidebar,
  CatalogMobileFilterDrawer,
  CatalogOptionList,
  CatalogPagination,
  CatalogRadioList,
  CatalogSortControl,
} from "./catalog-list-ui";
import { CatalogMinecraftVersionFilter } from "./catalog-minecraft-version-filter";
import { ProjectSubmissionModal } from "./project-submission-modal";

type CatalogFilters = ReturnType<typeof parseFilters>;
const sortFields: CatalogSortField[] = ["published", "updated", "heat", "views", "relevance", "name"];
const officialStatusOptions = ["active", "lowFrequency", "development", "discontinued", "archived"] as const;
const sourceStatusOptions = ["open", "partial", "closed", "unknown"] as const;
const updatedOptions = ["all", "week", "month", "quarter", "year", "stale"] as const;
const filterParams = [
  "q",
  "version",
  "versionMode",
  "loader",
  "category",
  "feature",
  "resolution",
  "performance",
  "mapSize",
  "parent",
  "status",
  "source",
  "license",
  "updated",
];
const defaultExpandedGroups = [
  "versions",
  "loaders",
  "categories",
  "selector",
  "features",
  "parentProjects",
  "status",
  "source",
  "updated",
];

export function SimpleProjectCatalog({ projectType }: { projectType: SimpleProjectType }) {
  const { locale, t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const config = simpleProjectConfig(projectType);
  const resultsTopRef = useRef<HTMLElement | null>(null);
  const preferenceStorageKey = `mcmods-${projectType}-catalog-preferences`;
  const expandedStorageKey = `mcmods-${projectType}-filter-groups`;
  const [items, setItems] = useState<SimpleProjectCard[]>([]);
  const [backendTotal, setBackendTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [submissionOpen, setSubmissionOpen] = useState(false);
  const [parentFacetItems, setParentFacetItems] = useState<SimpleProjectParentFacet[]>([]);
  const [parentFacetsCursor, setParentFacetsCursor] = useState("");
  const [parentFacetsHasMore, setParentFacetsHasMore] = useState(false);
  const [parentFacetsLoading, setParentFacetsLoading] = useState(false);
  const [parentFacetsError, setParentFacetsError] = useState("");
  const parentFacetGenerationRef = useRef(0);
  const listControllerRef = useRef<AbortController | null>(null);
  const {
    paramsKey,
    preferences,
    expandedGroups,
    mobileFiltersOpen,
    setMobileFiltersOpen,
    queryDraft,
    setQueryDraft,
    notice,
    replaceParams,
    toggleListParam,
    clearFilters,
    submitSearch,
    changePreference,
    toggleGroup,
    changePage,
  } = useCatalogControls<CatalogSortField>({
    preferenceStorageKey,
    expandedStorageKey,
    filterParams,
    defaultExpandedGroups,
    sortOptions: sortFields,
    defaultSort: "relevance",
    onPageChange: () => resultsTopRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" }),
  });

  const filters = useMemo(
    () => parseFilters(new URLSearchParams(paramsKey), preferences, config),
    [config, paramsKey, preferences],
  );
  const totalPages = Math.max(1, Math.ceil(backendTotal / filters.pageSize));
  const currentPage = Math.min(filters.page, totalPages);
  const pageStart = (currentPage - 1) * filters.pageSize;
  const visibleItems = items;
  const selectedFilterCount = countSelectedFilters(filters);

  const parentKey = JSON.stringify([...new Set(filters.parents)].sort());
  const loadParentFacets = useCallback(
    async (cursor: string, append: boolean, signal?: AbortSignal) => {
      if (!ready || projectType !== "addon") return;
      const generation = ++parentFacetGenerationRef.current;
      setParentFacetsLoading(true);
      setParentFacetsError("");
      try {
        const page = await loadSimpleProjectParentFacetPage(projectType, cursor, JSON.parse(parentKey), token, signal);
        if (signal?.aborted || generation !== parentFacetGenerationRef.current) return;
        const incoming = mergeSimpleProjectParentFacets(page.selectedItems, page.items);
        setParentFacetItems((current) => (append ? mergeSimpleProjectParentFacets(current, incoming) : incoming));
        setParentFacetsCursor(page.nextCursor);
        setParentFacetsHasMore(page.hasMore);
      } catch (error) {
        if (signal?.aborted || generation !== parentFacetGenerationRef.current) return;
        setParentFacetsError(error instanceof Error ? error.message : t("largeProjects.catalog.parentFacetsFailed"));
      } finally {
        if (generation === parentFacetGenerationRef.current) setParentFacetsLoading(false);
      }
    },
    [parentKey, projectType, ready, t, token],
  );

  useEffect(() => {
    if (!ready || projectType !== "addon") return;
    const controller = new AbortController();
    const task = window.setTimeout(() => void loadParentFacets("", false, controller.signal), 0);
    return () => {
      window.clearTimeout(task);
      controller.abort();
      parentFacetGenerationRef.current += 1;
    };
  }, [loadParentFacets, projectType, ready]);

  const options = useMemo(() => catalogFilterOptions(config, parentFacetItems), [config, parentFacetItems]);

  const load = useCallback(async () => {
    if (!ready) return;
    listControllerRef.current?.abort();
    const controller = new AbortController();
    listControllerRef.current = controller;
    setLoading(true);
    let correctedPage = false;
    try {
      const requestParams = new URLSearchParams(paramsKey);
      requestParams.delete("page");
      requestParams.delete("size");
      requestParams.delete("view");
      requestParams.set("sort", filters.sort);
      requestParams.set("order", filters.sortDirection);
      requestParams.set("limit", String(filters.pageSize));
      requestParams.set("offset", String((filters.page - 1) * filters.pageSize));
      requestParams.set("locale", locale);
      const result = await apiRequest<SimpleProjectList>(
        `/api/v1/content-projects/${projectType}?${requestParams}`,
        { signal: controller.signal },
        token,
      );
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(result.total / filters.pageSize));
      if (filters.page > lastPage) {
        correctedPage = true;
        replaceParams({ page: lastPage }, false);
        return;
      }
      setItems(result.items);
      setBackendTotal(result.total);
      setMessage("");
    } catch (error) {
      if (controller.signal.aborted) return;
      setItems([]);
      setBackendTotal(0);
      setMessage(error instanceof Error ? error.message : t("largeProjects.catalog.loadFailed"));
    } finally {
      if (!controller.signal.aborted && !correctedPage) setLoading(false);
    }
  }, [
    filters.page,
    filters.pageSize,
    filters.sort,
    filters.sortDirection,
    locale,
    paramsKey,
    projectType,
    ready,
    replaceParams,
    t,
    token,
  ]);

  useEffect(() => {
    const task = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(task);
      listControllerRef.current?.abort();
    };
  }, [load]);

  const chips = buildFilterChips(filters, config, options, t, (key, values) =>
    replaceParams({ [key]: values, ...(key === "version" && values.length < 2 ? { versionMode: null } : {}) }),
  );

  function renderFilters(onClose: (() => void) | null = null) {
    return (
      <ProjectFilterPanel
        config={config}
        expandedGroups={expandedGroups}
        filters={filters}
        options={options}
        parentFacetsError={parentFacetsError}
        parentFacetsHasMore={parentFacetsHasMore}
        parentFacetsLoading={parentFacetsLoading}
        resultCount={backendTotal}
        t={t}
        onClear={clearFilters}
        onClose={onClose}
        onGroupToggle={toggleGroup}
        onLoadMoreParentFacets={() => void loadParentFacets(parentFacetsCursor, true)}
        onParamChange={replaceParams}
        onToggleList={toggleListParam}
      />
    );
  }

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <CatalogHero
        actions={
          <button className="button-primary focus-ring" type="button" onClick={() => setSubmissionOpen(true)}>
            + {t("largeProjects.catalog.create")}
          </button>
        }
        description={t(`largeProjects.descriptions.${projectType}`)}
        kicker={t("largeProjects.kicker")}
        title={t(`largeProjects.types.${projectType}`)}
      >
        <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={submitSearch}>
          <input
            aria-label={t("largeProjects.catalog.searchPlaceholder")}
            className="field"
            type="search"
            value={queryDraft}
            placeholder={t("largeProjects.catalog.searchPlaceholder")}
            onChange={(event) => setQueryDraft(event.target.value)}
          />
          <button className="button-primary focus-ring px-6" type="submit">
            {t("common.search")}
          </button>
        </form>
      </CatalogHero>

      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[272px_minmax(0,1fr)]">
          <CatalogFilterSidebar>{renderFilters()}</CatalogFilterSidebar>

          <section className="min-w-0" ref={resultsTopRef}>
            <div className="border-b border-[var(--line)] pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  className="button-secondary focus-ring lg:hidden"
                  type="button"
                  onClick={() => setMobileFiltersOpen(true)}
                >
                  {t("largeProjects.catalog.filterButton", { count: selectedFilterCount })}
                </button>
                <h2 className="min-w-0 [overflow-wrap:anywhere] text-xl font-black">
                  {filters.query
                    ? t("largeProjects.catalog.queryResults", { query: filters.query, count: backendTotal })
                    : t("largeProjects.catalog.results", { count: backendTotal })}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <CatalogSortControl
                    direction={filters.sortDirection}
                    fixedDirection={!!filters.query && filters.sort === "relevance"}
                    field={filters.sort}
                    fields={sortFields}
                    onDirectionChange={(sortDirection) => changePreference({ sortDirection })}
                    onFieldChange={(sort) => changePreference({ sort })}
                  />
                  <div
                    className="grid grid-cols-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1"
                    role="group"
                    aria-label={t("largeProjects.catalog.viewLabel")}
                  >
                    {(["list", "grid"] as const).map((view) => (
                      <button
                        key={view}
                        className={`focus-ring min-w-16 rounded-md px-3 py-1.5 text-sm font-bold ${filters.view === view ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)]"}`}
                        type="button"
                        aria-pressed={view === filters.view}
                        onClick={() => changePreference({ view })}
                      >
                        {t(`largeProjects.catalog.view.${view}`)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {(chips.length > 0 || filters.query) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {chips.map((chip) => (
                    <button
                      key={chip.id}
                      className="focus-ring rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-1 text-xs font-bold hover:border-[var(--accent)]"
                      type="button"
                      onClick={chip.remove}
                    >
                      {chip.label} <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  <button
                    className="focus-ring min-h-10 px-2 text-sm font-bold text-[var(--accent)] hover:underline"
                    type="button"
                    onClick={clearFilters}
                  >
                    {t("interaction.resetSearch")}
                  </button>
                </div>
              )}
            </div>

            {loading ? (
              <div className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-8 text-center text-sm font-bold text-[var(--muted)]">
                {t("common.loading")}
              </div>
            ) : null}
            {message ? (
              <div className="mt-4 rounded-lg border border-[var(--red)] bg-[var(--panel)] p-4">
                <p className="font-bold text-[var(--red)]">{message}</p>
                <button className="button-secondary focus-ring mt-3" type="button" onClick={() => void load()}>
                  {t("common.refresh")}
                </button>
              </div>
            ) : null}
            {!loading && !message && visibleItems.length > 0 ? (
              <div
                className={
                  filters.view === "grid"
                    ? "mt-4 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2"
                    : "mt-4 grid min-w-0 grid-cols-1 gap-4"
                }
              >
                {visibleItems.map((item) => (
                  <ProjectCard key={item.id} config={config} item={item} locale={locale} t={t} view={filters.view} />
                ))}
              </div>
            ) : null}
            {!loading && !message && visibleItems.length === 0 ? (
              <CatalogEmptyState
                clearLabel={t("interaction.resetSearch")}
                description={t("largeProjects.catalog.emptyHint")}
                title={t("largeProjects.catalog.empty")}
                onClear={clearFilters}
              />
            ) : null}

            {!loading && !message ? (
              <CatalogPagination
                currentPage={currentPage}
                pageSize={filters.pageSize}
                totalPages={totalPages}
                labels={{
                  previous: t("largeProjects.catalog.pagination.previous"),
                  next: t("largeProjects.catalog.pagination.next"),
                  pageSize: t("largeProjects.catalog.pagination.pageSize"),
                  pageSummary: t("largeProjects.catalog.pagination.pageSummary", {
                    page: currentPage,
                    pages: totalPages,
                  }),
                  itemSummary: visibleItems.length
                    ? t("interaction.itemRange", {
                        start: pageStart + 1,
                        end: pageStart + visibleItems.length,
                      })
                    : "",
                }}
                onPageChange={changePage}
                onPageSizeChange={(pageSize) => changePreference({ pageSize })}
              />
            ) : null}
          </section>
        </div>
      </div>

      <CatalogMobileFilterDrawer
        open={mobileFiltersOpen}
        title={t("largeProjects.catalog.filtersTitle")}
        onClose={() => setMobileFiltersOpen(false)}
      >
        {renderFilters(() => setMobileFiltersOpen(false))}
      </CatalogMobileFilterDrawer>
      {notice ? (
        <div
          className="fixed bottom-5 left-1/2 z-[80] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-lg bg-[var(--foreground)] px-4 py-3 text-center text-sm font-bold text-[var(--background)] shadow-xl"
          role="status"
        >
          {notice}
        </div>
      ) : null}
      <ProjectSubmissionModal
        open={submissionOpen}
        projectType={projectType}
        onClose={() => setSubmissionOpen(false)}
      />
    </main>
  );
}

function ProjectFilterPanel({
  config,
  expandedGroups,
  filters,
  options,
  parentFacetsError,
  parentFacetsHasMore,
  parentFacetsLoading,
  resultCount,
  t,
  onClear,
  onClose,
  onGroupToggle,
  onLoadMoreParentFacets,
  onParamChange,
  onToggleList,
}: {
  config: SimpleProjectConfig;
  expandedGroups: Set<string>;
  filters: CatalogFilters;
  options: ReturnType<typeof catalogFilterOptions>;
  parentFacetsError: string;
  parentFacetsHasMore: boolean;
  parentFacetsLoading: boolean;
  resultCount: number;
  t: Translation;
  onClear: () => void;
  onClose: (() => void) | null;
  onGroupToggle: (group: string, open: boolean) => void;
  onLoadMoreParentFacets: () => void;
  onParamChange: (updates: Record<string, ParamValue>) => void;
  onToggleList: (key: string, value: string) => void;
}) {
  const selectorKey = config.selector;
  return (
    <CatalogFilterPanel
      clearLabel={t("interaction.resetSearch")}
      closeLabel={t("common.close")}
      showResultsLabel={onClose ? t("largeProjects.catalog.showResults", { count: resultCount }) : undefined}
      title={t("largeProjects.catalog.filtersTitle")}
      onClear={filters.query || countSelectedFilters(filters) ? onClear : undefined}
      onClose={onClose ?? undefined}
      onShowResults={onClose ?? undefined}
    >
      <FilterGroup
        group="versions"
        label={t("largeProjects.fields.minecraftVersions")}
        expandedGroups={expandedGroups}
        onGroupToggle={onGroupToggle}
      >
        <CatalogMinecraftVersionFilter
          values={filters.versions}
          versionMode={filters.versionMode}
          onChange={(versions) =>
            onParamChange({ version: versions, ...(versions.length < 2 ? { versionMode: null } : {}) })
          }
          onVersionModeChange={(mode) => onParamChange({ versionMode: mode === "any" ? null : mode })}
        />
      </FilterGroup>
      {options.loaders.length ? (
        <FilterGroup
          group="loaders"
          label={t("largeProjects.fields.loaders")}
          expandedGroups={expandedGroups}
          onGroupToggle={onGroupToggle}
        >
          <CatalogOptionList
            options={options.loaders}
            selected={filters.loaders}
            label={(value) => optionLabel(value, t)}
            onToggle={(value) => onToggleList("loader", value)}
          />
        </FilterGroup>
      ) : null}
      {options.categories.length ? (
        <FilterGroup
          group="categories"
          label={t("largeProjects.fields.categories")}
          expandedGroups={expandedGroups}
          onGroupToggle={onGroupToggle}
        >
          <CatalogOptionList
            options={options.categories}
            selected={filters.categories}
            label={(value) => optionLabel(value, t)}
            onToggle={(value) => onToggleList("category", value)}
          />
        </FilterGroup>
      ) : null}
      {selectorKey && options.selectorValues.length ? (
        <FilterGroup
          group="selector"
          label={t(`largeProjects.fields.${selectorKey}`)}
          expandedGroups={expandedGroups}
          onGroupToggle={onGroupToggle}
        >
          <CatalogOptionList
            options={options.selectorValues}
            selected={filters.selectorValues}
            label={(value) => optionLabel(value, t)}
            onToggle={(value) => onToggleList(selectorKey, value)}
          />
        </FilterGroup>
      ) : null}
      {options.features.length ? (
        <FilterGroup
          group="features"
          label={t("largeProjects.fields.features")}
          expandedGroups={expandedGroups}
          onGroupToggle={onGroupToggle}
        >
          <CatalogOptionList
            options={options.features}
            selected={filters.features}
            label={(value) => optionLabel(value, t)}
            onToggle={(value) => onToggleList("feature", value)}
          />
        </FilterGroup>
      ) : null}
      {config.type === "addon" ? (
        <FilterGroup
          group="parentProjects"
          label={t("largeProjects.fields.parentProjects")}
          expandedGroups={expandedGroups}
          onGroupToggle={onGroupToggle}
        >
          {options.parentProjects.length ? (
            <CatalogOptionList
              options={options.parentProjects.map((option) => option.key)}
              selected={filters.parents}
              label={(value) => options.parentLabels.get(value) || value}
              onToggle={(value) => onToggleList("parent", value)}
            />
          ) : null}
          {!parentFacetsLoading && !parentFacetsError && !options.parentProjects.length ? (
            <p className="text-sm text-[var(--muted)]">{t("largeProjects.catalog.parentFacetsEmpty")}</p>
          ) : null}
          {parentFacetsError ? <p className="mt-2 text-sm font-bold text-[var(--red)]">{parentFacetsError}</p> : null}
          {parentFacetsHasMore || parentFacetsError ? (
            <button
              className="button-secondary mt-3 w-full"
              disabled={parentFacetsLoading}
              type="button"
              onClick={onLoadMoreParentFacets}
            >
              {parentFacetsLoading
                ? t("common.loading")
                : t(parentFacetsError ? "common.retry" : "largeProjects.catalog.loadMoreParents")}
            </button>
          ) : null}
          {parentFacetsLoading && !parentFacetsHasMore && !parentFacetsError ? (
            <p className="text-sm text-[var(--muted)]">{t("common.loading")}</p>
          ) : null}
        </FilterGroup>
      ) : null}
      <FilterGroup
        group="status"
        label={t("largeProjects.catalog.groups.status")}
        expandedGroups={expandedGroups}
        onGroupToggle={onGroupToggle}
      >
        <CatalogOptionList
          options={officialStatusOptions}
          selected={filters.statuses}
          label={(value) => optionLabel(value, t)}
          onToggle={(value) => onToggleList("status", value)}
        />
      </FilterGroup>
      <FilterGroup
        group="source"
        label={t("largeProjects.catalog.groups.source")}
        expandedGroups={expandedGroups}
        onGroupToggle={onGroupToggle}
      >
        <CatalogOptionList
          options={sourceStatusOptions}
          selected={filters.sources}
          label={(value) => optionLabel(value, t)}
          onToggle={(value) => onToggleList("source", value)}
        />
        {options.licenses.length ? (
          <>
            <div className="my-3 border-t border-[var(--line)]" />
            <p className="mb-2 text-xs font-bold text-[var(--muted)]">{t("largeProjects.catalog.groups.license")}</p>
            <CatalogOptionList
              options={options.licenses}
              selected={filters.licenses}
              label={(value) => value}
              onToggle={(value) => onToggleList("license", value)}
            />
          </>
        ) : null}
      </FilterGroup>
      <FilterGroup
        group="updated"
        label={t("largeProjects.catalog.groups.updated")}
        expandedGroups={expandedGroups}
        onGroupToggle={onGroupToggle}
      >
        <CatalogRadioList
          options={updatedOptions}
          selected={filters.updated || "all"}
          label={(value) => t(`largeProjects.catalog.updated.${value}`)}
          onChange={(value) => onParamChange({ updated: value === "all" ? null : value })}
        />
      </FilterGroup>
    </CatalogFilterPanel>
  );
}

function FilterGroup({
  group,
  label,
  expandedGroups,
  onGroupToggle,
  children,
}: {
  group: string;
  label: string;
  expandedGroups: Set<string>;
  onGroupToggle: (group: string, open: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <CatalogFilterGroup group={group} label={label} expanded={expandedGroups.has(group)} onToggle={onGroupToggle}>
      {children}
    </CatalogFilterGroup>
  );
}

function ProjectCard({
  item,
  config,
  locale,
  t,
  view,
}: {
  item: SimpleProjectCard;
  config: SimpleProjectConfig;
  locale: string;
  t: Translation;
  view: CatalogView;
}) {
  const href = `${config.path}/${encodeURIComponent(item.siteId)}`;
  const localization = localizedSimpleProject(item, locale);
  const defaultLocalization = localizedSimpleProject(item, item.defaultLocale);
  const displayName = localization.name || defaultLocalization.name || item.siteId;
  const secondaryName =
    defaultLocalization.name && defaultLocalization.name !== displayName ? defaultLocalization.name : "";
  const specialValue = config.selector ? selectorValue(item, config.selector) : "";
  const [expanded, setExpanded] = useState(false);
  const hiddenTags = Math.max(0, item.categories.length - 4) + Math.max(0, item.features.length - 2);
  const cardClass =
    view === "list"
      ? "grid min-w-0 grid-cols-1 gap-4 p-4 lg:grid-cols-[96px_minmax(0,1fr)_190px]"
      : "flex h-full min-w-0 flex-col p-4";

  return (
    <article
      data-catalog-item={item.siteId}
      className={`surface relative isolate group [overflow-wrap:anywhere] [&_button]:relative rounded-lg interactive-card hover:border-[var(--accent)] ${cardClass}`}
    >
      <div className={view === "grid" ? "flex min-w-0 items-start gap-3" : "flex min-w-0 items-start gap-3 lg:block"}>
        <ProjectIcon icon={simpleProjectIconURL(item)} name={displayName} t={t} />
        {view === "grid" ? (
          <ProjectTitle href={href} item={item} displayName={displayName} secondaryName={secondaryName} t={t} />
        ) : null}
        {view === "list" ? (
          <div className="min-w-0 lg:hidden">
            <ProjectTitle href={href} item={item} displayName={displayName} secondaryName={secondaryName} t={t} />
          </div>
        ) : null}
      </div>
      <div className={`min-w-0 ${view === "grid" ? "mt-4 flex-1" : ""}`}>
        {view === "list" ? (
          <div className="hidden lg:block">
            <ProjectTitle href={href} item={item} displayName={displayName} secondaryName={secondaryName} t={t} />
          </div>
        ) : null}
        <p className="mt-3 line-clamp-2 min-h-10 text-sm leading-6 text-[var(--muted)]">
          {localization.summary || defaultLocalization.summary || t("largeProjects.catalog.noSummary")}
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {specialValue ? <Tag accent>{optionLabel(specialValue, t)}</Tag> : null}
          {item.categories.slice(0, expanded ? undefined : 4).map((value) => (
            <Tag key={value}>{optionLabel(value, t)}</Tag>
          ))}
          {item.features.slice(0, expanded ? undefined : 2).map((value) => (
            <Tag key={value}>{optionLabel(value, t)}</Tag>
          ))}
          {hiddenTags > 0 && (
            <button
              className="focus-ring underline"
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? t("common.collapse") : "+" + hiddenTags}
            </button>
          )}
        </div>
        {item.parentProjects.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {item.parentProjects.slice(0, 3).map((parent, index) => (
              <Tag key={`${parent.type}-${parent.siteId || parent.identifier || index}`}>
                {parent.name || parent.identifier || t(`largeProjects.types.${parent.type}`)}
              </Tag>
            ))}
          </div>
        ) : null}
        <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
          <div>
            <span className="font-bold text-[var(--muted)]">{t("largeProjects.fields.minecraftVersions")}: </span>
            {item.minecraftVersions.slice(0, 5).join("、") || "—"}
            {item.minecraftVersions.length > 5 && (
              <details className="relative">
                <summary className="focus-ring cursor-pointer">+{item.minecraftVersions.length - 5}</summary>
                {item.minecraftVersions.slice(5).join("、")}
              </details>
            )}
          </div>
          {item.loaders.length ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-bold text-[var(--muted)]">{t("largeProjects.fields.loaders")}:</span>
              {item.loaders.map((loader) => (
                <Tag key={loader}>{optionLabel(loader, t)}</Tag>
              ))}
            </div>
          ) : null}
          <div>
            <span className="font-bold text-[var(--muted)]">{t("largeProjects.catalog.card.updated")}: </span>
            {formatDate(item.updatedAt, locale)}
          </div>
          <div>
            <span className="font-bold text-[var(--muted)]">{t("largeProjects.catalog.card.authors")}: </span>
            {item.authors.map((author) => author.name).join("、") || "—"}
          </div>
        </div>
      </div>
      <div
        className={`${view === "grid" ? "mt-4 border-t border-[var(--line)] pt-4" : "border-t border-[var(--line)] pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0"}`}
      >
        <dl className="grid gap-2 text-xs">
          <CardMeta label={t("largeProjects.catalog.groups.status")} value={optionLabel(item.officialStatus, t)} />
          <CardMeta label={t("largeProjects.catalog.groups.source")} value={optionLabel(item.sourceStatus, t)} />
          <CardMeta label={t("largeProjects.catalog.groups.license")} value={item.license || "—"} />
        </dl>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Link className="relative button-primary focus-ring col-span-2 px-3 py-2 text-sm" href={href}>
            {t("largeProjects.catalog.card.details")}
          </Link>
          <ProjectShare title={displayName} href={href} label={t("largeProjects.catalog.card.share")} />
        </div>
      </div>
    </article>
  );
}

function ProjectTitle({
  href,
  item,
  displayName,
  secondaryName,
  t,
}: {
  href: string;
  item: SimpleProjectCard;
  displayName: string;
  secondaryName: string;
  t: Translation;
}) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 text-lg font-black group-hover:text-[var(--accent)]">
          <Link className="focus-ring after:absolute after:inset-0" href={href}>
            {item.abbreviation ? `[${item.abbreviation}] ` : ""}
            {displayName}
          </Link>
        </h3>
        <Tag>{optionLabel(item.officialStatus, t)}</Tag>
      </div>
      {secondaryName ? (
        <p
          title={secondaryName}
          className="mt-1 line-clamp-2 [overflow-wrap:anywhere] text-sm font-semibold text-[var(--muted)]"
        >
          {secondaryName}
        </p>
      ) : null}
      <code className="mt-1 block truncate text-xs text-[var(--muted)]">{item.siteId}</code>
    </div>
  );
}

function ProjectIcon({ icon, name, t }: { icon: string; name: string; t: Translation }) {
  return icon ? (
    <Image
      unoptimized
      alt={t("largeProjects.catalog.card.iconAlt", { name })}
      className="h-20 w-20 shrink-0 rounded-lg object-contain lg:h-24 lg:w-24"
      height={96}
      src={icon}
      width={96}
    />
  ) : (
    <span
      className="grid h-20 w-20 shrink-0 place-items-center rounded-lg border border-[var(--line)] bg-[var(--accent-soft)] text-xl font-black text-[var(--accent)] lg:h-24 lg:w-24"
      aria-label={t("largeProjects.catalog.card.iconAlt", { name })}
    >
      {[...name.trim()].slice(0, 2).join("").toUpperCase() || "?"}
    </span>
  );
}

function Tag({ children, accent = false }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span
      className={`rounded-md border px-2 py-0.5 text-xs font-bold ${accent ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)]"}`}
    >
      {children}
    </span>
  );
}

function CardMeta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-bold text-[var(--muted)]">{label}</dt>
      <dd className="font-black">{value}</dd>
    </div>
  );
}

function parseFilters(
  params: URLSearchParams,
  preferences: CatalogPreferences<CatalogSortField>,
  config: SimpleProjectConfig,
) {
  const requestedPage = Number(params.get("page"));
  const pageSize = [20, 40, 60].includes(Number(params.get("size")))
    ? Number(params.get("size"))
    : preferences.pageSize;
  const view =
    params.get("view") === "grid" || params.get("view") === "list"
      ? (params.get("view") as CatalogView)
      : preferences.view;
  const rawSort = params.get("sort");
  const normalizedSort = normalizeCatalogSortField(rawSort, preferences.sort);
  const sort = sortFields.includes(normalizedSort) ? normalizedSort : preferences.sort;
  const sortDirection =
    sort === "relevance" && params.get("q")?.trim()
      ? "desc"
      : normalizeCatalogSortDirection(params.get("order"), preferences.sortDirection, sort);
  return {
    query: params.get("q")?.trim() ?? "",
    versions: readList(params, "version"),
    versionMode: params.get("versionMode") === "all" ? ("all" as const) : ("any" as const),
    loaders: readList(params, "loader"),
    categories: readList(params, "category"),
    features: readList(params, "feature"),
    selectorValues: config.selector ? readList(params, config.selector) : [],
    parents: readList(params, "parent"),
    statuses: readList(params, "status"),
    sources: readList(params, "source"),
    licenses: readList(params, "license"),
    updated: params.get("updated") ?? "",
    sort,
    sortDirection,
    view,
    page:
      Number.isSafeInteger(requestedPage) && requestedPage > 0 && Number.isSafeInteger((requestedPage - 1) * pageSize)
        ? requestedPage
        : 1,
    pageSize,
  };
}

function catalogFilterOptions(config: SimpleProjectConfig, parentProjects: SimpleProjectParentFacet[]) {
  return {
    loaders: [...config.loaders],
    categories: [...config.categories],
    features: [...config.features],
    selectorValues: [...(config.selectorOptions ?? [])],
    parentProjects,
    parentLabels: new Map(parentProjects.map((option) => [option.key, option.label])),
    licenses: [...licenseOptions],
  };
}

function buildFilterChips(
  filters: CatalogFilters,
  config: SimpleProjectConfig,
  options: ReturnType<typeof catalogFilterOptions>,
  t: Translation,
  update: (key: string, values: string[]) => void,
): FilterChip[] {
  const groups: Array<[string, string[], (value: string) => string]> = [
    ["version", filters.versions, (value) => value],
    ["loader", filters.loaders, (value) => optionLabel(value, t)],
    ["category", filters.categories, (value) => optionLabel(value, t)],
    ["feature", filters.features, (value) => optionLabel(value, t)],
    [config.selector ?? "", filters.selectorValues, (value) => optionLabel(value, t)],
    ["parent", filters.parents, (value) => options.parentLabels.get(value) || value],
    ["status", filters.statuses, (value) => optionLabel(value, t)],
    ["source", filters.sources, (value) => optionLabel(value, t)],
    ["license", filters.licenses, (value) => value],
  ];
  const chips = groups
    .filter(([key]) => key)
    .flatMap(([key, values, label]) =>
      values.map((value) => ({
        id: `${key}-${value}`,
        label: label(value),
        remove: () =>
          update(
            key,
            values.filter((item) => item !== value),
          ),
      })),
    );
  if (filters.versions.length > 1)
    chips.push({
      id: "versionMode",
      label: t("mods.versionMode." + filters.versionMode),
      remove: () => update("versionMode", []),
    });
  if (filters.updated)
    chips.push({
      id: `updated-${filters.updated}`,
      label: t(`largeProjects.catalog.updated.${filters.updated}`),
      remove: () => update("updated", []),
    });
  return chips;
}

function countSelectedFilters(filters: CatalogFilters) {
  return (
    (filters.versions.length > 1 ? 1 : 0) +
    filters.versions.length +
    filters.loaders.length +
    filters.categories.length +
    filters.features.length +
    filters.selectorValues.length +
    filters.parents.length +
    filters.statuses.length +
    filters.sources.length +
    filters.licenses.length +
    (filters.updated ? 1 : 0)
  );
}

function selectorValue(item: SimpleProjectCard, selector: NonNullable<SimpleProjectConfig["selector"]>) {
  if (selector === "resolution") return item.resolution;
  if (selector === "performance") return item.performance;
  return item.mapSize;
}

function optionLabel(value: string, t: Translation) {
  return t(`largeProjects.options.${value}`);
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" }).format(date);
}
