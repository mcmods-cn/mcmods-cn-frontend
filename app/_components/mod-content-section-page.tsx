"use client";

import { apiRecord as record } from "../_lib/api-normalizers.ts";
import Link from "next/link";
import { collectSectionCategories } from "../_lib/mod-content-category-tree.mts";
import { useSearchParams } from "next/navigation";
import { createContext, useContext } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { contentLanguageCandidates, normalizeContentLanguage } from "../_lib/content-language";
import { NO_MOD_CONTENT_CAPABILITIES, type ModContentCapabilities } from "../_lib/mod-content-capabilities.mts";
import {
  loadModContentAdvancementGraph,
  loadModContentSectionResources,
  loadModContentTemplates,
  modContentResourceAssetURL,
  type ModContentLayoutSummary,
  type ModContentSection,
  type ModContentSectionResource,
  type ModContentTemplate,
} from "../_lib/mod-content-api";
import { modExportAssetURL } from "../_lib/mod-export-api";
import { groupSectionResources } from "../_lib/mod-content-layout-groups.mts";
import { clusterSimilarResources } from "../_lib/similar-resource-groups";
import { useI18n } from "../_lib/i18n-provider";
import { ModContentSectionActions } from "./mod-content-section-actions";
import {
  AdvancementResourceIndex,
  CompactResourceIndex,
  type CompactResourceGroup,
  type ResourceIndexEntry,
} from "./mod-resource-indexes";
import { SectionResourceIcon } from "./resource-icons";
import { CustomContentTemplateSettings } from "./custom-content-template-settings";

function sectionSearch(text: string) {
  const value = text.trim();
  const count = Array.from(value).length;
  return count <= 100 && (count >= 3 || /\p{Script=Han}/u.test(value)) ? value : "";
}

const SourceQuery = createContext<(id: string) => string>(() => "");

export function ModContentSectionPage(props: { siteId: string; sectionId: string }) {
  const { generation, user } = useAuthSnapshot();
  const { locale } = useI18n();
  return (
    <ModContentSectionSession
      key={JSON.stringify([
        user?.id,
        generation,
        user?.permissionVersion,
        user?.rbacVersion,
        user?.projectAclVersion,
        locale,
        props.siteId,
        props.sectionId,
      ])}
      {...props}
    />
  );
}

function ModContentSectionSession({ siteId, sectionId }: { siteId: string; sectionId: string }) {
  const { locale, t } = useI18n();
  const { token } = useAuthSnapshot();
  const capabilityRequestKey = `${siteId}\u0000${sectionId}\u0000${token}`;
  const [section, setSection] = useState<ModContentSection>();
  const [categories, setCategories] = useState<ModContentSection[]>([]);
  const [versionLabel, setVersionLabel] = useState("");
  const [resources, setResources] = useState<ModContentSectionResource[]>([]);
  const [advancementResources, setAdvancementResources] = useState<ModContentLayoutSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState("");
  const [graphCursor, setGraphCursor] = useState("");
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const params = useSearchParams();
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const [resume, setResume] = useState(() => ({
    cursor: params.get("cursor") ?? "",
    focus: params.get("focus") ?? "",
  }));
  const template = useRef(params.get("graph") === "1" && params.get("cursor") ? "advancement" : "");
  const requests = useRef<AbortController | null>(null);
  const [itemPages, setItemPages] = useState(new Map<string, string>());
  const search = sectionSearch(query);
  const sourceQuery = useMemo(
    () => (id: string) => {
      const source = new URLSearchParams();
      if (query) source.set("q", query);
      const cursor = section?.templateCode === "advancement" ? graphCursor : itemPages.get(id);
      if (cursor) source.set("cursor", cursor);
      if (section?.templateCode === "advancement") source.set("graph", "1");
      return source.size ? "&" + source.toString() : "";
    },
    [graphCursor, itemPages, query, section],
  );
  const [error, setError] = useState("");
  const [capabilityState, setCapabilityState] = useState<{ key: string; value: ModContentCapabilities }>();
  const [templates, setTemplates] = useState<ModContentTemplate[]>([]);
  const [statusMessage, setStatusMessage] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const queryScope = JSON.stringify([search, refreshKey, resume.cursor]);
  const activeQueryScope = useRef(queryScope);
  const pagingInFlight = useRef(false);
  useLayoutEffect(() => {
    activeQueryScope.current = queryScope;
    pagingInFlight.current = false;
    return () => requests.current?.abort();
  }, [queryScope]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    loadModContentTemplates(siteId, token, controller.signal)
      .then((items) => {
        if (!cancelled) setTemplates(items);
      })
      .catch(() => {
        if (!cancelled) setTemplates([]);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [refreshKey, siteId, token]);

  useEffect(() => {
    const controller = new AbortController();
    requests.current = controller;
    const { signal } = controller;
    async function loadPage() {
      const options = { locale, query: search, cursor: resume.cursor, categoryLimit: 100 };
      if (template.current !== "advancement") {
        const first = await loadModContentSectionResources(siteId, sectionId, options, token, signal);
        signal.throwIfAborted();
        template.current = first.section.templateCode;
        if (template.current !== "advancement") {
          const categories = await collectSectionCategories(first, first, (categoryCursor) =>
            loadModContentSectionResources(
              siteId,
              sectionId,
              { ...options, cursor: "", categoryCursor, limit: 1 },
              token,
              signal,
            ),
          );
          return { kind: "cards" as const, page: { ...first, categories } };
        }
      }
      return {
        kind: "graph" as const,
        page: await loadModContentAdvancementGraph(siteId, sectionId, options, token, signal),
      };
    }
    const timer = window.setTimeout(
      () =>
        loadPage()
          .then(({ kind, page }) => {
            if (signal.aborted) return;
            setSection(page.section);
            setCategories(page.categories || []);
            setVersionLabel(page.versionLabel);
            if (kind === "graph") {
              setAdvancementResources(page.items);
              setResources([]);
            } else {
              setResources(page.items);
              setAdvancementResources([]);
            }
            setTotal(page.total);
            setNextCursor(page.nextCursor || "");
            setHasMore(page.hasMore);
            setItemPages(new Map(page.items.map((item) => [item.resourcePublicId, resume.cursor])));
            setGraphCursor(resume.cursor);
            setCursorHistory(resume.cursor ? [""] : []);
            setCapabilityState({ key: capabilityRequestKey, value: page.capabilities });
            setError("");
          })
          .catch((reason) => {
            if (!signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
          })
          .finally(() => {
            if (!signal.aborted) setLoadingMore(false);
          }),
      180,
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [capabilityRequestKey, locale, search, refreshKey, resume.cursor, sectionId, siteId, token]);

  useEffect(() => {
    if (!resume.focus || !section) return;
    const target = Array.from(document.querySelectorAll<HTMLAnchorElement>("main a[href]")).find(
      (a) => a.offsetWidth > 0 && a.pathname.endsWith("/resources/" + encodeURIComponent(resume.focus)),
    );
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    }
  }, [resume.focus, section]);

  function resetPages() {
    if (resume.cursor || resume.focus) {
      const url = new URL(window.location.href);
      for (const key of ["cursor", "focus", "graph"]) url.searchParams.delete(key);
      window.history.replaceState(window.history.state, "", url);
    }
    requests.current?.abort();
    setHasMore(false);
    setCursorHistory([]);
    setGraphCursor("");
    setNextCursor("");
    setResources([]);
    setAdvancementResources([]);
    setError("");
    setLoadingMore(true);
    setResume({ cursor: "", focus: "" });
  }

  const displayedResources = resources;
  const hasDisplayedResources =
    section?.templateCode === "advancement" ? advancementResources.length > 0 : displayedResources.length > 0;
  const indexedAdvancements = useMemo(
    () =>
      section?.templateCode === "advancement"
        ? advancementResources.map((resource) => layoutSummaryIndexEntry(siteId, section, resource, sourceQuery))
        : [],
    [advancementResources, section, siteId, sourceQuery],
  );
  const resourcesBySection = useMemo(() => groupSectionResources(displayedResources), [displayedResources]);
  const capabilities =
    capabilityState?.key === capabilityRequestKey ? capabilityState.value : NO_MOD_CONTENT_CAPABILITIES;
  if (!section)
    return (
      <main className="grid min-h-[65vh] place-items-center p-6">
        <div>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <button
                className="button-secondary focus-ring mt-3"
                type="button"
                onClick={() => {
                  resetPages();
                  setRefreshKey((value) => value + 1);
                }}
              >
                {t("common.retry")}
              </button>
            </>
          ) : (
            t("common.loading")
          )}
        </div>
      </main>
    );
  const title = localizedSectionName(section, locale, t);
  const customTemplate = section.templateBuiltin
    ? undefined
    : templates.find((item) => item.publicId === section.templatePublicId);
  const addHref = `/mods/${encodeURIComponent(siteId)}/resources/new?version=${encodeURIComponent(section.versionPublicId)}&section=${encodeURIComponent(section.publicId)}`;

  function navigateAdvancementPage(cursor: string, direction: "next" | "previous") {
    if (loadingMore || pagingInFlight.current || !requests.current) return;
    pagingInFlight.current = true;
    const requestScope = queryScope;
    setLoadingMore(true);
    const apiQuery = search;
    void loadModContentAdvancementGraph(
      siteId,
      sectionId,
      { locale, query: apiQuery, cursor },
      token,
      requests.current.signal,
    )
      .then((page) => {
        if (activeQueryScope.current !== requestScope || requests.current?.signal.aborted) return;
        setError("");
        setAdvancementResources(page.items);
        setNextCursor(page.nextCursor || "");
        setHasMore(page.hasMore);
        if (direction === "next") setCursorHistory((current) => [...current, graphCursor]);
        else setCursorHistory((current) => current.slice(0, -1));
        setGraphCursor(cursor);
        window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      })
      .catch((reason) => {
        if (activeQueryScope.current === requestScope && !requests.current?.signal.aborted)
          setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (activeQueryScope.current === requestScope && !requests.current?.signal.aborted) {
          pagingInFlight.current = false;
          setLoadingMore(false);
        }
      });
  }

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]">
      <div className="mx-auto max-w-[1500px]">
        <header className="flex flex-wrap items-end gap-4 border-b border-[var(--line)] pb-5">
          <div className="min-w-0 flex-1">
            <Link
              className="text-sm font-bold text-[var(--accent)] hover:underline"
              href={`/mods/${encodeURIComponent(siteId)}`}
            >
              ← {t("modContent.sectionPage.back")}
            </Link>
            <h1 className="mt-2 text-3xl font-black">{title}</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              {versionLabel || section.versionPublicId} · {t("modContent.sectionPage.entryCount", { count: total })}
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <input
              className="field min-w-0 flex-1 sm:w-80"
              type="search"
              aria-label={t("modContent.sectionPage.search")}
              value={query}
              placeholder={t("modContent.sectionPage.search")}
              onChange={(event) => {
                const text = event.target.value;
                if (sectionSearch(text) !== search || resume.cursor) resetPages();
                setQuery(text);
                const url = new URL(window.location.href);
                for (const key of ["focus", "cursor"]) url.searchParams.delete(key);
                if (text) url.searchParams.set("q", text);
                else url.searchParams.delete("q");
                window.history.replaceState(window.history.state, "", url);
              }}
            />
            {capabilities.manageLayout || capabilities.createResource ? (
              <ModContentSectionActions
                canArrange={capabilities.manageLayout}
                canCreateResource={capabilities.createResource}
                onChanged={() => {
                  resetPages();
                  setRefreshKey((value) => value + 1);
                }}
                section={section}
                siteId={siteId}
              />
            ) : null}
            {capabilities.manageLayout && customTemplate ? (
              <CustomContentTemplateSettings
                siteId={siteId}
                template={customTemplate}
                token={token}
                onSaved={(result) => {
                  setStatusMessage(
                    t(result.reviewStatus === "pending" ? "modContent.reviewPending" : "modContent.saved"),
                  );
                  if (result.reviewStatus === "approved") {
                    resetPages();
                    setRefreshKey((value) => value + 1);
                  }
                }}
              />
            ) : null}
            {capabilities.manageLayout ? (
              <Link
                className="button-secondary focus-ring"
                href={`/mods/${encodeURIComponent(siteId)}/data/edit?version=${encodeURIComponent(section.versionPublicId)}`}
              >
                {t("common.edit")}
              </Link>
            ) : null}
          </div>
        </header>
        {query.trim() && !search && <p role="status">{t("editorFlow.searchSize")}</p>}
        {statusMessage ? (
          <p
            className="mt-4 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-3 font-bold text-[var(--accent)]"
            role="status"
          >
            {statusMessage}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-4 rounded-lg border border-[var(--red)] p-3 font-bold text-[var(--red)]">
            {error}{" "}
            <button
              className="button-secondary"
              type="button"
              onClick={() => {
                resetPages();
                setRefreshKey((n) => n + 1);
              }}
            >
              {t("common.retry")}
            </button>
          </p>
        ) : null}
        {resume.cursor && section.templateCode !== "advancement" && (
          <button className="button-secondary mt-3" type="button" onClick={resetPages}>
            {t("common.previous")}
          </button>
        )}
        <SourceQuery.Provider value={sourceQuery}>
          {!hasDisplayedResources && loadingMore ? (
            <p role="status">{t("common.loading")}</p>
          ) : !hasDisplayedResources ? (
            <div className="mt-6 rounded-xl border border-dashed border-[var(--line)] bg-[var(--panel)] p-10 text-center text-[var(--muted)]">
              <p>{query ? t("modContent.sectionPage.noMatches") : t("modContent.sectionPage.empty")}</p>
              {!query && capabilities.createResource ? (
                <Link className="button-primary focus-ring mt-5 inline-flex" href={addHref}>
                  {t("modContent.sectionActions.add")}
                </Link>
              ) : null}
            </div>
          ) : section.templateCode === "advancement" ? (
            <AdvancementResourceIndex entries={indexedAdvancements} />
          ) : section.displayMode === "compact" ? (
            <CompactResourceIndex
              groups={compactResourceGroups(siteId, section, categories, resourcesBySection, locale, t, sourceQuery)}
            />
          ) : categories.length ? (
            <CategorizedSectionResources
              categories={categories}
              locale={locale}
              resourcesBySection={resourcesBySection}
              root={section}
              siteId={siteId}
            />
          ) : (
            <div className="mt-6 grid gap-px overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--line)] sm:grid-cols-2 xl:grid-cols-3">
              <SectionResourceCollection
                locale={locale}
                resources={displayedResources}
                section={section}
                siteId={siteId}
              />
            </div>
          )}
        </SourceQuery.Provider>
        {section.templateCode === "advancement" ? (
          <div className="mt-6 flex justify-center gap-2">
            <button
              className="button-secondary focus-ring"
              disabled={loadingMore || !cursorHistory.length}
              type="button"
              onClick={() => navigateAdvancementPage(cursorHistory.at(-1) || "", "previous")}
            >
              {t("common.previous")}
            </button>
            <button
              className="button-secondary focus-ring"
              disabled={loadingMore || !hasMore || !nextCursor}
              type="button"
              onClick={() => navigateAdvancementPage(nextCursor, "next")}
            >
              {t("common.next")}
            </button>
          </div>
        ) : hasMore && nextCursor ? (
          <div className="mt-6 text-center">
            <button
              className="button-secondary focus-ring"
              disabled={loadingMore}
              type="button"
              onClick={() => {
                if (loadingMore || pagingInFlight.current || !requests.current) return;
                pagingInFlight.current = true;
                const requestScope = queryScope;
                setLoadingMore(true);
                const apiQuery = search;
                void loadModContentSectionResources(
                  siteId,
                  sectionId,
                  { locale, query: apiQuery, cursor: nextCursor },
                  token,
                  requests.current.signal,
                )
                  .then((page) => {
                    if (activeQueryScope.current !== requestScope || requests.current?.signal.aborted) return;
                    setError("");
                    setItemPages(
                      (current) =>
                        new Map([
                          ...current,
                          ...page.items.map((item) => [item.resourcePublicId, nextCursor] as const),
                        ]),
                    );
                    setResources((current) => [...current, ...page.items]);
                    setNextCursor(page.nextCursor || "");
                    setHasMore(page.hasMore);
                  })
                  .catch((reason) => {
                    if (activeQueryScope.current === requestScope && !requests.current?.signal.aborted)
                      setError(reason instanceof Error ? reason.message : String(reason));
                  })
                  .finally(() => {
                    if (activeQueryScope.current === requestScope && !requests.current?.signal.aborted) {
                      pagingInFlight.current = false;
                      setLoadingMore(false);
                    }
                  });
              }}
            >
              {loadingMore ? t("common.loading") : t("common.next")}
            </button>
          </div>
        ) : null}
      </div>
    </main>
  );
}

function layoutSummaryIndexEntry(
  siteId: string,
  section: ModContentSection,
  resource: ModContentLayoutSummary,
  sourceQuery: (id: string) => string,
): ResourceIndexEntry {
  return {
    key: resource.resourcePublicId,
    id: resource.resourcePublicId,
    name: resource.label || resource.resourcePublicId,
    iconURL: "",
    href:
      `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resource.resourcePublicId)}?version=${encodeURIComponent(section.versionPublicId)}&section=${encodeURIComponent(section.publicId)}` +
      sourceQuery(resource.resourcePublicId),
    groupId: resource.advancement?.groupId,
    parentId: resource.advancement?.parentResourcePublicId,
    x: resource.advancement?.x,
    y: resource.advancement?.y,
    frame: resource.advancement?.frame,
    similarGroupId: resource.similarGroupId,
  };
}

function compactResourceGroups(
  siteId: string,
  root: ModContentSection,
  categories: ModContentSection[],
  resourcesBySection: ReadonlyMap<string, ModContentSectionResource[]>,
  locale: string,
  t: (key: string) => string,
  sourceQuery: (id: string) => string,
): CompactResourceGroup[] {
  const orderedSections = [root, ...categories];
  const sectionsByPublicId = new Map(orderedSections.map((section) => [section.publicId, section]));
  return orderedSections.flatMap((section) => {
    const sectionEntries = resourcesBySection.get(section.publicId);
    if (!sectionEntries?.length) return [];
    return [
      {
        key: section.publicId,
        label: localizedSectionName(section, locale, t),
        entries: sectionEntries.map((resource) =>
          sectionResourceIndexEntry(siteId, root, resource, locale, sourceQuery),
        ),
        depth: sectionDepth(section, root.publicId, sectionsByPublicId),
      },
    ];
  });
}

function sectionDepth(section: ModContentSection, rootPublicId: string, sections: Map<string, ModContentSection>) {
  let result = 0;
  let parentPublicId = section.parentPublicId;
  const visited = new Set<string>();
  while (parentPublicId && parentPublicId !== rootPublicId && !visited.has(parentPublicId)) {
    visited.add(parentPublicId);
    result += 1;
    parentPublicId = sections.get(parentPublicId)?.parentPublicId || "";
  }
  return result;
}

function CategorizedSectionResources({
  siteId,
  root,
  categories,
  resourcesBySection,
  locale,
}: {
  siteId: string;
  root: ModContentSection;
  categories: ModContentSection[];
  resourcesBySection: ReadonlyMap<string, ModContentSectionResource[]>;
  locale: string;
}) {
  const { t } = useI18n();
  const ordered = [root, ...categories];
  const categoryMap = new Map(ordered.map((category) => [category.publicId, category]));
  return (
    <div className="mt-6 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)]">
      {ordered.map((category) => {
        const entries = resourcesBySection.get(category.publicId);
        if (!entries?.length) return null;
        const categoryName = category.publicId === root.publicId ? "" : localizedSectionName(category, locale, t);
        return (
          <section
            className="grid border-b border-[var(--line)] last:border-b-0 md:grid-cols-[180px_minmax(0,1fr)]"
            key={category.publicId}
          >
            <h2
              className="self-start px-4 py-5 text-sm font-black text-[var(--muted)]"
              style={{ paddingInlineStart: `${16 + sectionDepth(category, root.publicId, categoryMap) * 18}px` }}
            >
              {categoryName || "—"}
            </h2>
            <div className="flex flex-wrap content-start gap-2 p-3 md:border-l md:border-[var(--line)]">
              <SectionResourceCollection compact locale={locale} resources={entries} section={root} siteId={siteId} />
            </div>
          </section>
        );
      })}
    </div>
  );
}

function SectionResourceCollection({
  siteId,
  section,
  resources,
  locale,
  compact = false,
}: {
  siteId: string;
  section: ModContentSection;
  resources: ModContentSectionResource[];
  locale: string;
  compact?: boolean;
}) {
  return (
    <>
      {clusterSimilarResources(resources, (resource) => resource.similarGroupId).map((entries) =>
        entries.length > 1 ? (
          <div
            className={
              compact
                ? "flex flex-wrap gap-1 rounded-lg border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-1"
                : "grid gap-px rounded-lg border-2 border-[var(--accent)] bg-[var(--line)] p-px"
            }
            key={`similar-${entries[0].similarGroupId}`}
            role="group"
          >
            {entries.map((resource) => (
              <SectionResourceLink
                compact={compact}
                key={resource.resourcePublicId}
                locale={locale}
                resource={resource}
                section={section}
                siteId={siteId}
              />
            ))}
          </div>
        ) : (
          <SectionResourceLink
            compact={compact}
            key={entries[0].resourcePublicId}
            locale={locale}
            resource={entries[0]}
            section={section}
            siteId={siteId}
          />
        ),
      )}
    </>
  );
}

function SectionResourceLink({
  siteId,
  section,
  resource,
  locale,
  compact = false,
}: {
  siteId: string;
  section: ModContentSection;
  resource: ModContentSectionResource;
  locale: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const sourceQuery = useContext(SourceQuery);
  const name =
    localizedResourceName(resource, locale, section.defaultLocale) || resource.canonicalId || resource.resourcePublicId;
  const href =
    `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resource.resourcePublicId)}?version=${encodeURIComponent(section.versionPublicId)}&section=${encodeURIComponent(section.publicId)}` +
    sourceQuery(resource.resourcePublicId);
  const iconURLs = sectionResourceIconURLs(resource);
  const detailState = resource.hasDetailDescription ? undefined : t("modContent.sectionPage.missingDetailDescription");
  return (
    <Link
      aria-label={detailState ? `${name}，${detailState}` : name}
      className={`focus-ring flex min-w-0 items-center bg-[var(--panel)] hover:bg-[var(--panel-subtle)] ${compact ? "max-w-80 gap-2 rounded-lg border border-[var(--line)] px-2 py-1.5" : "min-h-24 gap-4 p-4"}`}
      href={href}
      title={detailState}
    >
      <SectionResourceIcon compact={compact} sources={iconURLs} />
      <span className="min-w-0">
        <strong
          className={`block truncate ${resource.hasDetailDescription ? "text-[var(--accent)]" : "text-[var(--red)]"}`}
        >
          {name}
        </strong>
        {detailState ? (
          <span className="mt-0.5 block text-[10px] font-bold text-[var(--red)]">
            {t("modContent.sectionPage.missingDetailBadge")}
          </span>
        ) : null}
        <code className="mt-1 block truncate text-xs text-[var(--muted)]">{resource.canonicalId}</code>
      </span>
    </Link>
  );
}

function sectionResourceIndexEntry(
  siteId: string,
  section: ModContentSection,
  resource: ModContentSectionResource,
  locale: string,
  sourceQuery: (id: string) => string,
): ResourceIndexEntry {
  const definition = record(resource.definition);
  const display = record(definition.display);
  return {
    key: resource.resourcePublicId,
    id: resource.canonicalId || resource.resourcePublicId,
    name:
      localizedResourceName(resource, locale, section.defaultLocale) ||
      resource.canonicalId ||
      resource.resourcePublicId,
    iconURL: sectionResourceIconURL(resource),
    iconURLs: sectionResourceIconURLs(resource),
    href:
      `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resource.resourcePublicId)}?version=${encodeURIComponent(section.versionPublicId)}&section=${encodeURIComponent(section.publicId)}` +
      sourceQuery(resource.resourcePublicId),
    parentId:
      typeof definition.parentId === "string"
        ? definition.parentId
        : typeof definition.parent === "string"
          ? definition.parent
          : undefined,
    x: finiteNumber(display.x),
    y: finiteNumber(display.y),
    frame: typeof display.frame === "string" ? display.frame : undefined,
    similarGroupId: resource.similarGroupId,
  };
}

function sectionResourceIconURL(resource: ModContentSectionResource) {
  if (resource.iconFileId)
    return modContentResourceAssetURL(resource.resourcePublicId, resource.versionPublicId, "icon-small");
  return resource.revisionId && resource.iconPath ? modExportAssetURL(resource.revisionId, resource.iconPath) : "";
}

function sectionResourceIconURLs(resource: ModContentSectionResource) {
  const previews = Array.isArray(resource.definition?.previewResources) ? resource.definition.previewResources : [];
  const previewURLs = previews.flatMap((value) => {
    const preview = record(value);
    const revisionId = typeof preview.sourceRevisionId === "string" ? preview.sourceRevisionId : "";
    const iconPath = typeof preview.iconPath === "string" ? preview.iconPath : "";
    return revisionId && iconPath ? [modExportAssetURL(revisionId, iconPath)] : [];
  });
  const uniquePreviewURLs = [...new Set(previewURLs)];
  if (uniquePreviewURLs.length) return uniquePreviewURLs;
  const fallback = sectionResourceIconURL(resource);
  return fallback ? [fallback] : [];
}

function localizedResourceName(resource: ModContentSectionResource, locale: string, defaultLocale: string) {
  const names = resource.names || {};
  for (const candidate of contentLanguageCandidates(locale, defaultLocale, "en-US")) {
    const normalized = normalizeContentLanguage(candidate).toLowerCase();
    const match = Object.entries(names).find(([key]) => normalizeContentLanguage(key).toLowerCase() === normalized);
    if (match?.[1]) return match[1];
  }
  return Object.values(names).find(Boolean) || "";
}

function localizedSectionName(section: ModContentSection, locale: string, t: (key: string) => string) {
  const values = section.localizations;
  const exact = values.find((item) => normalizeContentLanguage(item.locale) === normalizeContentLanguage(locale))?.name;
  if (exact) return exact;
  if (section.systemKey === "items" || section.systemKey === "blocks") {
    return t(`mods.detail.dataCategories.${section.systemKey}`);
  }
  return (
    values.find((item) => normalizeContentLanguage(item.locale) === normalizeContentLanguage(section.defaultLocale))
      ?.name ||
    values.find((item) => normalizeContentLanguage(item.locale) === "en-US")?.name ||
    values[0]?.name ||
    t(`modContent.templates.${section.templateCode}`)
  );
}

function finiteNumber(value: unknown) {
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
}
