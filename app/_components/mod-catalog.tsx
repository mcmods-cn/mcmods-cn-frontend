"use client";

import { ActionDisclosure } from "./ui/action-disclosure";
import { IconButton } from "./ui/icon-button";
import Image from "next/image";
import Link from "next/link";
import { Badge } from "./ui/controls";
import { ProjectShare } from "./project-share";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { writeBrowserStorage } from "../_lib/browser-storage.mts";
import { useAuthSnapshot } from "../_lib/auth";
import { type CatalogSortField, normalizeCatalogSortDirection, normalizeCatalogSortField } from "../_lib/catalog-sort";
import {
  readCatalogList as readList,
  readStoredStringSet as readStringSet,
  type CatalogFilterChip as FilterChip,
  type CatalogPreferences,
  type CatalogTranslation as Translation,
  type CatalogView,
  useCatalogControls,
} from "../_lib/catalog-state";
import { BackendModList, backendModToCatalogEntry, type MinecraftVersionConfig } from "../_lib/mod-api";
import { BackendModpackList, backendModpackToCatalogEntry, modpackCategoryOptions } from "../_lib/modpack-api";
import {
  advancedOptions,
  environmentOptions,
  licenseOptions,
  maintenanceOptions,
  ModCatalogEntry,
  ModFeature,
  primaryCategoryOptions,
  projectDisplayNames,
  sourceOptions,
  tagOptions,
  updatedOptions,
} from "../_lib/mod-catalog-data";
import { useI18n } from "../_lib/i18n-provider";
import { FavoriteAction, useFavoriteStatus } from "./favorite-status";
import { FavoritePickerModal } from "./favorite-picker-modal";
import { ProjectSubmissionModal } from "./project-submission-modal";
import {
  CatalogChips,
  CatalogResultCount,
  CatalogSearch,
  CatalogViews,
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
import { CatalogContainedModFilter } from "./catalog-contained-mod-filter";
import { useMinecraftVersionConfig } from "./minecraft-version-picker";

type CatalogFilters = ReturnType<typeof parseFilters>;

const filterParams = ["q", "version", "versionMode", "loader", "primary", "tag", "mods", "environment", "status", "source", "license", "updated", "feature"];
const defaultExpandedGroups = ["versions", "containedMods", "loaders", "primary", "tags", "environment", "status", "source", "updated"];
const expandedStorageKey = "mcmods-mod-filter-groups";
const catalogReferenceTime = Date.now();
const modSortFields: CatalogSortField[] = ["published", "updated", "heat", "views", "relevance", "downloads", "favorites", "rating", "comments", "name"];

type CatalogProjectType = "mod" | "modpack";

export function ModCatalog({ projectType = "mod" }: { projectType?: CatalogProjectType }) {
  const { token, user, loginRevision, ready, error } = useAuthSnapshot();
  const { t } = useI18n();
  const resultsTopRef = useRef<HTMLElement | null>(null);
  const [submissionOpen, setSubmissionOpen] = useState(false);
  const isModpack = projectType === "modpack";
  const preferenceStorageKey = `mcmods-${projectType}-catalog-preferences`;
  const controls = useCatalogControls<CatalogSortField>({
    preferenceStorageKey,
    expandedStorageKey,
    filterParams,
    defaultExpandedGroups,
    sortOptions: modSortFields,
    defaultSort: "relevance",
    onPageChange: () => resultsTopRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" }),
  });

  // A resolved identity replaces session data without discarding a search or an open importer.
  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <CatalogHero
        actions={<>{!isModpack ? <><Link className="button-secondary focus-ring" href="/mods-tag">{t("globalCatalog.tags.short")}</Link><Link className="button-secondary focus-ring" href="/recipe-types">{t("globalCatalog.recipeTypes.short")}</Link></> : null}<button className="button-primary focus-ring" type="button" onClick={() => setSubmissionOpen(true)}>{t(isModpack ? "modpacks.submit" : "mods.submit")}</button></>}
        description={t(isModpack ? "modpacks.description" : "mods.description")}
        title={t(isModpack ? "modpacks.title" : "mods.title")}
      >
        <CatalogSearch example={isModpack ? "SkyFactory" : "Mekanism"} help={t(isModpack ? "modpacks.searchPlaceholder" : "mods.searchPlaceholder")}
          value={controls.queryDraft} onChange={controls.setQueryDraft} onSubmit={controls.submitSearch} />
      </CatalogHero>

      <ModCatalogSession
        key={`${user ? user.id + ":" + loginRevision : "guest"}:${projectType}`}
        projectType={projectType}
        controls={controls}
        resultsTopRef={resultsTopRef}
        sessionReady={ready || Boolean(error)}
        token={token}
      />
      <ProjectSubmissionModal open={submissionOpen} projectType={projectType} onClose={() => setSubmissionOpen(false)} />
    </main>
  );
}

function ModCatalogSession({ projectType, controls, resultsTopRef, sessionReady, token }: {
  projectType: CatalogProjectType;
  controls: ReturnType<typeof useCatalogControls<CatalogSortField>>;
  resultsTopRef: RefObject<HTMLElement | null>;
  sessionReady: boolean;
  token: string;
}) {
  const { locale, t } = useI18n();
  const [favoriteSlugs, setFavoriteSlugs] = useState(() => new Set<string>());
  const [expandedCards, setExpandedCards] = useState(() => new Set<string>());
  const [backendMods, setBackendMods] = useState<ModCatalogEntry[]>([]);
  const [backendTotal, setBackendTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [favoriteTarget, setFavoriteTarget] = useState<ModCatalogEntry | null>(null);
  const { config: minecraftVersionConfig } = useMinecraftVersionConfig();
  const isModpack = projectType === "modpack";
  const basePath = isModpack ? "/modpacks" : "/mods";
  const favoriteStorageKey = `mcmods-favorite-${projectType}s`;
  const {
    paramsKey, preferences, preferencesReady, expandedGroups, mobileFiltersOpen, setMobileFiltersOpen,
    notice, setNotice, replaceParams, toggleListParam, clearFilters, changePreference, toggleGroup, changePage,
  } = controls;

  const filters = useMemo(() => parseFilters(new URLSearchParams(paramsKey), preferences, isModpack), [isModpack, paramsKey, preferences]);
  const totalPages = Math.max(1, Math.ceil(backendTotal / filters.pageSize));
  const currentPage = Math.min(filters.page, totalPages);
  const pageStart = (currentPage - 1) * filters.pageSize;
  const visibleMods = backendMods;
  const favorites = useFavoriteStatus(projectType, backendMods.map(item => item.uniqueId));
  const selectedFilterCount = countSelectedFilters(filters);

  useEffect(() => {
    if (token) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setFavoriteSlugs(readStringSet(favoriteStorageKey));
    });
    return () => { cancelled = true; };
  }, [favoriteStorageKey, token]);

  const requestQuery = new URLSearchParams(paramsKey);
  requestQuery.delete("view");
  const dataKey = requestQuery.toString();
  const anchor = useRef<{ item: HTMLElement; top: number } | null>(null);
  function changeView(view: CatalogView) {
    if (view === filters.view) return;
    const item = [...document.querySelectorAll<HTMLElement>("[data-catalog-item]")].find(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.bottom > 0 && bounds.top < window.innerHeight;
    });
    if (item) anchor.current = { item, top: item.getBoundingClientRect().top };
    changePreference({ view });
  }
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (saved?.item.isConnected) window.scrollBy(0, saved.item.getBoundingClientRect().top - saved.top);
    anchor.current = null;
  }, [filters.view]);

  useEffect(() => {
    if (!sessionReady || !preferencesReady) return;
    const controller = new AbortController();
    let cancelled = false;
    let correctedPage = false;
    queueMicrotask(() => { if (!cancelled) setLoading(true); });
    const requestParams = new URLSearchParams(dataKey);
    requestParams.delete("page");
    requestParams.delete("size");
    requestParams.set("sort", filters.sort);
    requestParams.set("order", filters.sortDirection);
    requestParams.set("limit", String(filters.pageSize));
    requestParams.set("offset", String((filters.page - 1) * filters.pageSize));
    apiRequest<BackendModList | BackendModpackList>(`${isModpack ? "/api/v1/modpacks" : "/api/v1/mods"}?${requestParams}`, { signal: controller.signal }, token)
      .then((result) => {
        if (!cancelled) {
          const lastPage = Math.max(1, Math.ceil(result.total / filters.pageSize));
          if (filters.page > lastPage) {
            correctedPage = true;
            replaceParams({ page: lastPage }, false, true);
            return;
          }
          setBackendMods(isModpack
            ? (result as BackendModpackList).items.map(backendModpackToCatalogEntry)
            : (result as BackendModList).items.map(backendModToCatalogEntry));
          setBackendTotal(result.total);
          setMessage("");
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setBackendMods([]);
          setBackendTotal(0);
          setMessage(error instanceof Error ? error.message : t("mods.empty.description"));
        }
      })
      .finally(() => { if (!cancelled && !correctedPage) setLoading(false); });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [sessionReady, preferencesReady, filters.page, filters.pageSize, filters.sort, filters.sortDirection, isModpack, dataKey, reload, replaceParams, t, token]);

  function toggleFavorite(mod: ModCatalogEntry) {
    if (token) {
      setFavoriteTarget(mod);
      return;
    }
    const next = toggleSet(favoriteSlugs, mod.uniqueId);
    setFavoriteSlugs(next);
    writeBrowserStorage(favoriteStorageKey, JSON.stringify([...next]));
    setNotice(t(next.has(mod.uniqueId) ? "mods.notices.favorited" : "mods.notices.unfavorited"));
  }


  const chips = buildFilterChips(filters, t, isModpack, (key, values) => replaceParams({ [key]: values }));

  function renderFilters(onClose: (() => void) | null = null) {
    return <FilterPanel
      expandedGroups={expandedGroups}
      filters={filters}
      minecraftVersionConfig={minecraftVersionConfig}
      isModpack={isModpack}
      token={token}
      resultCount={backendTotal}
      t={t}
      onClear={clearFilters}
      onClose={onClose}
      onGroupToggle={toggleGroup}
      onParamChange={replaceParams}
      onToggleList={toggleListParam}
    />;
  }

  return (
    <>
      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[272px_minmax(0,1fr)]">
          <CatalogFilterSidebar>
            {renderFilters()}
          </CatalogFilterSidebar>

          <section className="min-w-0" ref={resultsTopRef}>
            <div className="border-b border-[var(--line)] pb-4">
              <div className="catalog-controls">
                <button type="button" className="button-secondary lg:hidden" aria-haspopup="dialog" onClick={() => setMobileFiltersOpen(true)}>
                  {t("mods.filterButton", { count: selectedFilterCount })}
                </button>
                <CatalogResultCount namespace={isModpack ? "modpacks" : "mods"} query={filters.query} count={backendTotal} />
                <CatalogSortControl
                  disabled={!preferencesReady}
                  direction={filters.sortDirection}
                  fixedDirection={!!filters.query && filters.sort === "relevance"}
                  field={filters.sort}
                  fields={modSortFields}
                  onDirectionChange={(sortDirection) => changePreference({ sortDirection })}
                  onFieldChange={(sort) => changePreference({ sort })}
                />
                <CatalogViews namespace="mods" value={filters.view} onChange={changeView} />
              </div>
              {(chips.length > 0 || filters.query) && <CatalogChips chips={chips} reset={clearFilters} />}
            </div>

            {loading ? <div role="status" className="surface mt-4 p-8 text-center text-sm text-[var(--muted)]">{t("common.loading")}</div> : null}
            {message && <div className="surface mt-4 flex items-center justify-between gap-3 p-4 text-[var(--danger)]" role="alert">
              <p>{message}</p><IconButton icon="refresh" label={t("common.refresh")} onClick={() => setReload(value => value + 1)} />
            </div>}
            {favorites.notice}
            {!loading && !message && visibleMods.length > 0 ? (
              <div className={filters.view === "grid" ? "mt-4 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2" : "mt-4 grid min-w-0 grid-cols-1 gap-4"}>
                {visibleMods.map((mod) => (
                  <ModCard
                    key={mod.siteId}
                    expanded={expandedCards.has(mod.siteId)}
                    favorite={token ? favorites.value(mod.uniqueId) : favoriteSlugs.has(mod.uniqueId)}
                    locale={locale}
                    mod={mod}
                    t={t}
                    view={filters.view}
                    basePath={basePath}
                    onToggleExpanded={() => setExpandedCards((current) => toggleSet(current, mod.siteId))}
                    onToggleFavorite={() => toggleFavorite(mod)}
                  />
                ))}
              </div>
            ) : !loading && !message ? (
              <CatalogEmptyState
                clearLabel={t("interaction.resetSearch")}
                description={filters.versionMode === "all" && filters.versions.length > 1
                  ? t("mods.empty.versionSuggestion", { versions: filters.versions.join("、") })
                  : t("mods.empty.description")}
                title={t(isModpack ? "modpacks.emptyTitle" : "mods.empty.title")}
                onClear={clearFilters}
              />
            ) : null}

            <CatalogPagination
              currentPage={currentPage}
              pageSize={filters.pageSize}
              totalPages={totalPages}
              labels={{
                previous: t("mods.pagination.previous"),
                next: t("mods.pagination.next"),
                pageSize: t("mods.pagination.pageSize"),
                pageSummary: t("mods.pagination.pageSummary", { page: currentPage, pages: totalPages }),
                itemSummary: visibleMods.length ? t("interaction.itemRange", {
                  start: pageStart + 1, end: pageStart + visibleMods.length,
                }) : "",
              }}
              onPageChange={changePage}
              onPageSizeChange={(pageSize) => changePreference({ pageSize })}
            />
          </section>
        </div>
      </div>

      <CatalogMobileFilterDrawer open={mobileFiltersOpen} title={t(isModpack ? "modpacks.filtersTitle" : "mods.filtersTitle")} onClose={() => setMobileFiltersOpen(false)}>
        {renderFilters(() => setMobileFiltersOpen(false))}
      </CatalogMobileFilterDrawer>
      {favoriteTarget && token ? <FavoritePickerModal entityType={projectType} entityPublicId={favoriteTarget.uniqueId} title={favoriteTarget.name} token={token} onClose={() => setFavoriteTarget(null)} onSaved={(selected) => {
        favorites.commit(favoriteTarget.uniqueId, selected);
        setNotice(t(selected ? "mods.notices.favorited" : "mods.notices.unfavorited"));
        setFavoriteTarget(null);
      }} /> : null}

      {notice ? <div className="fixed bottom-5 left-1/2 z-[80] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-lg bg-[var(--foreground)] px-4 py-3 text-center text-sm font-bold text-[var(--background)] shadow-xl" role="status">{notice}</div> : null}
    </>
  );
}

function FilterPanel({
  expandedGroups,
  filters,
  minecraftVersionConfig,
  isModpack,
  token,
  resultCount,
  t,
  onClear,
  onClose,
  onGroupToggle,
  onParamChange,
  onToggleList,
}: {
  expandedGroups: Set<string>;
  filters: CatalogFilters;
  minecraftVersionConfig?: MinecraftVersionConfig;
  isModpack: boolean;
  token: string;
  resultCount: number;
  t: Translation;
  onClear: () => void;
  onClose: (() => void) | null;
  onGroupToggle: (group: string, open: boolean) => void;
  onParamChange: (updates: Record<string, string | string[] | number | null>) => void;
  onToggleList: (key: string, value: string) => void;
}) {
  return (
    <CatalogFilterPanel
      clearLabel={t("interaction.resetSearch")}
      closeLabel={t("common.close")}
      showResultsLabel={onClose ? t("mods.showResults", { count: resultCount }) : undefined}
      title={t(isModpack ? "modpacks.filtersTitle" : "mods.filtersTitle")}
      onClear={filters.query || countSelectedFilters(filters) ? onClear : undefined}
      onClose={onClose ?? undefined}
      onShowResults={onClose ?? undefined}
    >

      <CatalogFilterGroup group="versions" label={t("mods.groups.versions")} expanded={expandedGroups.has("versions")} onToggle={onGroupToggle}>
        <CatalogMinecraftVersionFilter
          config={minecraftVersionConfig}
          values={filters.versions}
          versionMode={filters.versionMode}
          onChange={(versions) => onParamChange({ version: versions })}
          onVersionModeChange={(mode) => onParamChange({ versionMode: mode === "any" ? null : mode })}
        />
      </CatalogFilterGroup>

      {isModpack ? <CatalogFilterGroup group="containedMods" label={t("modpacks.filters.containedMods")} expanded={expandedGroups.has("containedMods")} onToggle={onGroupToggle}>
        <CatalogContainedModFilter
          buttonLabel={t("modpacks.filters.selectMods")}
          emptyLabel={t("modpacks.filters.noMods")}
          token={token}
          values={filters.mods}
          onChange={(mods) => onParamChange({ mods })}
        />
      </CatalogFilterGroup> : null}

      <CatalogFilterGroup group="loaders" label={t("mods.groups.loaders")} expanded={expandedGroups.has("loaders")} onToggle={onGroupToggle}>
        <CatalogOptionList
          options={minecraftVersionConfig?.loaders.map((loader) => loader.code) ?? []}
          selected={filters.loaders}
          label={(item) => item}
          onToggle={(item) => onToggleList("loader", item)}
        />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="primary" label={t("mods.groups.primary")} expanded={expandedGroups.has("primary")} onToggle={onGroupToggle}>
        <CatalogRadioList<string>
          options={isModpack ? modpackCategoryOptions : primaryCategoryOptions}
          selected={filters.primaryCategories[0] ?? ""}
          label={(item) => catalogLabel(t, isModpack ? "modpacks.categories" : "mods.categories", item)}
          onChange={(item) => onParamChange({ primary: item })}
        />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="tags" label={t(isModpack ? "modpacks.editor.categories" : "mods.groups.tags")} expanded={expandedGroups.has("tags")} onToggle={onGroupToggle}>
        <CatalogOptionList options={isModpack ? modpackCategoryOptions : tagOptions} selected={filters.tags} label={(item) => catalogLabel(t, isModpack ? "modpacks.categories" : "mods.tags", item)} onToggle={(item) => onToggleList("tag", item)} />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="environment" label={t("mods.groups.environment")} expanded={expandedGroups.has("environment")} onToggle={onGroupToggle}>
        <CatalogOptionList options={environmentOptions} selected={filters.environments} label={(item) => t(`mods.environments.${item}`)} onToggle={(item) => onToggleList("environment", item)} />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="status" label={t("mods.groups.status")} expanded={expandedGroups.has("status")} onToggle={onGroupToggle}>
        <CatalogOptionList options={maintenanceOptions} selected={filters.statuses} label={(item) => t(`mods.statuses.${item}`)} onToggle={(item) => onToggleList("status", item)} />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="source" label={t("mods.groups.source")} expanded={expandedGroups.has("source")} onToggle={onGroupToggle}>
        <CatalogOptionList options={sourceOptions} selected={filters.sources} label={(item) => t(`mods.sources.${item}`)} onToggle={(item) => onToggleList("source", item)} />
        <div className="my-3 border-t border-[var(--line)]" />
        <p className="mb-2 text-xs font-bold text-[var(--muted)]">{t("mods.licenseLabel")}</p>
        <CatalogOptionList options={licenseOptions} selected={filters.licenses} label={(item) => item} onToggle={(item) => onToggleList("license", item)} />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="updated" label={t("mods.groups.updated")} expanded={expandedGroups.has("updated")} onToggle={onGroupToggle}>
        <CatalogRadioList options={updatedOptions} selected={filters.updated || "all"} label={(item) => t(`mods.updated.${item}`)} onChange={(item) => onParamChange({ updated: item === "all" ? null : item })} />
      </CatalogFilterGroup>

      <CatalogFilterGroup group="advanced" label={t("mods.groups.advanced")} expanded={expandedGroups.has("advanced")} onToggle={onGroupToggle}>
        <CatalogOptionList options={advancedOptions} selected={filters.features} label={(item) => t(`mods.features.${item}`)} onToggle={(item) => onToggleList("feature", item)} />
      </CatalogFilterGroup>
    </CatalogFilterPanel>
  );
}

function ModCard({ mod, view, locale, t, favorite, expanded, basePath, onToggleFavorite, onToggleExpanded }: {
  mod: ModCatalogEntry;
  view: CatalogView;
  locale: string;
  t: Translation;
  favorite: boolean | undefined;
  expanded: boolean;
  basePath: string;
  onToggleFavorite: () => void;
  onToggleExpanded: () => void;
}) {
  const href = `${basePath}/${encodeURIComponent(mod.siteId)}`;
  const [versionsOpen, setVersionsOpen] = useState(false);
  const { displayName, secondaryName } = projectDisplayNames(mod, locale);
  const categoryNamespace = basePath === "/modpacks" ? "modpacks.categories" : "mods.categories";
  const tagNamespace = basePath === "/modpacks" ? "modpacks.categories" : "mods.tags";
  const visibleTags = mod.tags.slice(0, 4);
  const visibleVersions = mod.versions.slice(0, 4);
  const stale = catalogReferenceTime - Date.parse(mod.updatedAt) > 730 * 86_400_000;
  const cardClass = view === "list"
    ? "grid min-w-0 grid-cols-1 gap-4 p-4 lg:grid-cols-[80px_minmax(0,1fr)_208px]"
    : "flex h-full min-w-0 flex-col p-4";

  return (
    <article data-catalog-item={mod.siteId} className={`surface relative isolate group [overflow-wrap:anywhere] interactive-card hover:border-[var(--accent)] ${cardClass}`}>
      <div className={view === "grid" ? "flex min-w-0 items-start gap-3" : "flex min-w-0 items-start gap-3 lg:block"}>
        <div className="catalog-icon h-16 w-16 sm:h-20 sm:w-20">
          {mod.icon ? <Image unoptimized className="card-media h-full w-full object-cover" src={mod.icon}
            alt={t("mods.card.iconAlt", { name: displayName })} width={80} height={80} /> :
            <span aria-hidden="true" className="text-2xl font-bold text-[var(--accent)]">{[...displayName.trim()][0]?.toUpperCase() || "M"}</span>}
        </div>
        {view === "grid" ? <CardTitle href={href} mod={mod} displayName={displayName} secondaryName={secondaryName} t={t} /> : null}
        {view === "list" ? <div className="min-w-0 lg:hidden"><CardTitle href={href} mod={mod} displayName={displayName} secondaryName={secondaryName} t={t} /></div> : null}
      </div>

      <div className={`min-w-0 ${view === "grid" ? "mt-4 flex-1" : ""}`}>
        {view === "list" ? <div className="hidden lg:block"><CardTitle href={href} mod={mod} displayName={displayName} secondaryName={secondaryName} t={t} /></div> : null}
        <p className="mt-3 line-clamp-2 text-sm leading-6 text-[var(--muted)]">{modDescription(mod, t)}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Tag>{catalogLabel(t, categoryNamespace, mod.primaryCategory)}</Tag>
          {visibleTags.map((tag) => <Tag key={tag}>{catalogLabel(t, tagNamespace, tag)}</Tag>)}
          {mod.tags.length > visibleTags.length ? <Tag>+{mod.tags.length - visibleTags.length}</Tag> : null}
        </div>

        <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
          {visibleVersions.length > 0 ? <div>
            <span className="font-bold text-[var(--muted)]">{t("mods.card.versions")}: </span>
            {versionsOpen ? mod.versions.join("、") : visibleVersions.join("、")}
            {mod.versions.length > visibleVersions.length && <IconButton className="ml-1" icon={versionsOpen ? "up" : "down"}
              expanded={versionsOpen} onClick={() => setVersionsOpen(open => !open)}
              label={t(versionsOpen ? "mods.card.hideVersions" : "mods.card.allVersions", { count: mod.versions.length - visibleVersions.length })} />}
          </div> : null}
          {mod.loaders.length > 0 ? <div className="flex flex-wrap items-center gap-1"><span className="font-bold text-[var(--muted)]">{t("mods.card.loaders")}:</span>{mod.loaders.map((loader) => <Tag key={loader}>{loader}</Tag>)}</div> : null}
          <div><span className="font-bold text-[var(--muted)]">{t("mods.card.environment")}: </span>{catalogLabel(t, "mods.environments", mod.environment)}</div>
          <div><span className="font-bold text-[var(--muted)]">{t("mods.card.updated")}: </span>{formatDate(mod.updatedAt, locale)}</div>
        </div>
        {stale ? <p className="mt-2 text-xs font-bold text-[var(--warning)]">{t("mods.card.staleWarning")}</p> : null}

        <div className={`mt-3 border-t border-[var(--line)] pt-3 text-xs ${expanded ? "block" : "hidden sm:block"}`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {mod.team || mod.authors.length ? <span><span className="font-bold text-[var(--muted)]">{mod.team ? t("mods.card.team") : t("mods.card.author")}:</span> {mod.team || mod.authors.join("、")}</span> : null}
            {mod.members ? <span className="flex items-center -space-x-1">{mod.members.slice(0, 3).map((member) => <span key={member.name} className="grid h-7 w-7 place-items-center rounded-full border-2 border-[var(--panel)] bg-[var(--panel-subtle)] text-xs font-black" title={`${member.name} · ${t(`mods.roles.${member.roleKey}`)}`}>{member.initials}</span>)}</span> : null}
            <span className="font-semibold text-[var(--muted)]">{mod.license}</span>
          </div>
        </div>

      </div>

      <div className={`${view === "grid" ? "mt-4 border-t border-[var(--line)] pt-4" : "border-t border-[var(--line)] pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0"}`}>
        {mod.stats ? <dl className="mb-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
          <Stat label={t("mods.card.siteDownloads")} value={formatCompact(mod.stats.downloads, locale)} />
          <Stat label={t("mods.card.favorites")} value={formatCompact(mod.stats.favorites, locale)} />
          <div className={expanded ? "contents" : "hidden sm:contents"}>
            {mod.stats.ratingCount > 0 && mod.stats.rating != null ? <Stat label={t("mods.card.rating")} value={mod.stats.rating.toFixed(1)} /> : null}
            <Stat label={t("mods.card.comments")} value={formatCompact(mod.stats.comments, locale)} />
          </div>
        </dl> : null}
        <div className="relative flex flex-wrap items-center gap-2">
          <Link className="button-primary grow" href={href}>{t("mods.card.details")}</Link>
          <IconButton className="sm:hidden" icon={expanded ? "up" : "down"} expanded={expanded}
            label={t(expanded ? "mods.card.lessDetails" : "mods.card.moreDetails")} onClick={onToggleExpanded} />
          <Link className="button-secondary grow" href={href + "?tab=downloads"}>{t("mods.card.viewDownloads")}</Link>
          <FavoriteAction value={favorite} title={displayName} onClick={onToggleFavorite} />
          <ProjectShare title={displayName} href={href} label={t("mods.card.share")} />
          {mod.links?.length ? <ActionDisclosure label={t("interaction.more")}>
            {mod.links.map((link, index) => <a key={index} className="button-secondary text-sm"
              href={link.url} rel="noreferrer" target="_blank">
              {catalogLabel(t, "mods.submission.linkTypes", link.type)}
              {link.note ? <span className="text-[var(--muted)]">{link.note}</span> : null}
            </a>)}
          </ActionDisclosure> : null}
        </div>
      </div>
    </article>
  );
}

function CardTitle({ href, mod, displayName, secondaryName, t }: { href: string; mod: ModCatalogEntry; displayName: string; secondaryName: string; t: Translation }) {
  return <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="min-w-0 font-bold [overflow-wrap:anywhere] group-hover:text-[var(--accent)]"><Link className="focus-ring target-link" href={href}>{mod.abbreviation && ![displayName, secondaryName].some(name => name?.trim().toLowerCase() === mod.abbreviation.toLowerCase()) ? `[${mod.abbreviation}] ` : ""}{displayName}</Link></h3>{mod.certified ? <Tag accent>{t("mods.card.verified")}</Tag> : null}<Tag>{catalogLabel(t, "mods.statuses", mod.status)}</Tag>{mod.claimed ? <Tag>{t("mods.card.claimed")}</Tag> : null}</div>{secondaryName !== displayName ? <p title={secondaryName} className="mt-1 line-clamp-2 [overflow-wrap:anywhere] text-sm font-semibold text-[var(--muted)]">{secondaryName}</p> : null}</div>;
}

function Tag({ children, accent = false }: { children: React.ReactNode; accent?: boolean }) {
  return <Badge tone={accent ? "accent" : undefined}>{children}</Badge>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs font-bold text-[var(--muted)]">{label}</dt><dd className="text-sm font-semibold tabular-nums">{value}</dd></div>;
}


function parseFilters(params: URLSearchParams, preferences: CatalogPreferences<CatalogSortField>, isModpack: boolean) {
  const requestedPage = Number(params.get("page"));
  const pageSize = [20, 40, 60].includes(Number(params.get("size"))) ? Number(params.get("size")) : preferences.pageSize;
  const view = params.get("view") === "grid" || params.get("view") === "list" ? params.get("view") as CatalogView : preferences.view;
  const rawSort = params.get("sort");
  const normalizedSort = normalizeCatalogSortField(rawSort, preferences.sort);
  const sort = modSortFields.includes(normalizedSort) ? normalizedSort : preferences.sort;
  const sortDirection = sort === "relevance" && params.get("q")?.trim() ? "desc" : normalizeCatalogSortDirection(params.get("order"), preferences.sortDirection, sort);
  return {
    query: params.get("q")?.trim() ?? "",
    versions: readList(params, "version"),
    versionMode: params.get("versionMode") === "all" ? "all" as const : "any" as const,
    loaders: readList(params, "loader"),
    mods: isModpack ? readList(params, "mods") : [],
    primaryCategories: readList(params, "primary").slice(0, 1),
    tags: readList(params, "tag"),
    environments: readList(params, "environment"),
    statuses: readList(params, "status"),
    sources: readList(params, "source"),
    licenses: readList(params, "license"),
    updated: params.get("updated") ?? "",
    features: readList(params, "feature") as ModFeature[],
    sort,
    sortDirection,
    view,
    page: Number.isSafeInteger(requestedPage) && requestedPage > 0 && Number.isSafeInteger((requestedPage - 1) * pageSize) ? requestedPage : 1,
    pageSize,
  };
}

// Tags and deep-linked filter values may arrive before a local translation.
function catalogLabel(t: Translation, namespace: string, value: string) {
  const key = `${namespace}.${value}`;
  const label = t(key);
  return label === key ? value : label;
}

function buildFilterChips(filters: CatalogFilters, t: Translation, isModpack: boolean, update: (key: string, values: string[]) => void): FilterChip[] {
  const groups: Array<[string, string[], (value: string) => string]> = [
    ["version", filters.versions, (value) => value],
    ["loader", filters.loaders, (value) => value],
    ["primary", filters.primaryCategories, (value) => catalogLabel(t, isModpack ? "modpacks.categories" : "mods.categories", value)],
    ["tag", filters.tags, (value) => catalogLabel(t, isModpack ? "modpacks.categories" : "mods.tags", value)],
    ...(isModpack ? [["mods", filters.mods, (value: string) => t("modpacks.filters.containedModChip", { mod: value })] as [string, string[], (value: string) => string]] : []),
    ["environment", filters.environments, (value) => catalogLabel(t, "mods.environments", value)],
    ["status", filters.statuses, (value) => catalogLabel(t, "mods.statuses", value)],
    ["source", filters.sources, (value) => catalogLabel(t, "mods.sources", value)],
    ["license", filters.licenses, (value) => value],
    ["feature", filters.features, (value) => catalogLabel(t, "mods.features", value)],
  ];
  const chips = groups.flatMap(([key, values, label]) => values.map((value) => ({ id: `${key}-${value}`, label: label(value), remove: () => update(key, values.filter((item) => item !== value)) })));
  if (filters.updated) chips.push({ id: `updated-${filters.updated}`, label: catalogLabel(t, "mods.updated", filters.updated), remove: () => update("updated", []) });
  return chips;
}

function countSelectedFilters(filters: CatalogFilters) {
  return filters.versions.length + filters.loaders.length + filters.primaryCategories.length + filters.tags.length + filters.mods.length + filters.environments.length + filters.statuses.length + filters.sources.length + filters.licenses.length + filters.features.length + (filters.updated ? 1 : 0);
}

function toggleSet(current: Set<string>, value: string) {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}


function formatCompact(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function formatDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" }).format(new Date(value));
}

function modDescription(mod: ModCatalogEntry, t: Translation) {
  if (mod.summary) return mod.summary;
  return mod.descriptionKey ? t(mod.descriptionKey) : "";
}
