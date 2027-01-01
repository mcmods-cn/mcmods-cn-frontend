"use client";

import { mergeRecipeAlternatives, nextAlternativeOffset, type RecipeQuery, type RecipeSide } from "../_lib/export-recipe-page.mts";
import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { resourcePath } from "../_lib/navigation";
import { projectDefinition } from "../_lib/mod-definition.mts";

import { IconLink } from "./ui/icon-button";
import { SectionResourceIcon } from "./resource-icons";
import { ResourcePreview } from "./resource-preview";
import { localizedSectionName } from "../_lib/mod-content-catalog.mts";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../_lib/api";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { contentLanguageCandidates, normalizeContentLanguage } from "../_lib/content-language";
import { catalogRegistryForKind } from "../_lib/catalog-resource-identifiers";
import type { CatalogResourceVersion } from "../_lib/editor-types";
import {
  loadModContentResource,
  loadModContentSections,
  resolveResourceImport,
  loadModContentSimilarResources,
  modContentResourceAssetURL,
  type ModContentLocalization,
  type ModContentEntryType,
  type ModContentResource,
  type ModContentSimilarResource,
  type ModContentTemplateDefinition,
} from "../_lib/mod-content-api";
import {
  getModExportEntryDetail,
  minecraftLocale,
  modExportAssetURL,
  type ModExportEntryDetail,
} from "../_lib/mod-export-api";
import { useI18n } from "../_lib/i18n-provider";
import { MarkdownRenderer } from "./markdown-renderer";
import { CommentSection } from "./comment-section";
import { ModLootTableView, ModRecipeGallery, ModResourceProperties } from "./mod-resource-components";
import { ContentMetricsPanel } from "./content-metrics-panel";

type ModContentResourceDetailProps = { siteId: string; resourceId: string; versionId: string; sectionId: string };

export function ModContentResourceDetail(props: ModContentResourceDetailProps) {
  const { t } = useI18n();
  const { error, generation, ready, token, user } = useAuthSnapshot();
  if (!ready && !error)
    return (
      <main className="grid min-h-[65vh] place-items-center p-6" role="status">
        {t("common.loading")}
      </main>
    );
  // Pending details may only be visible to the previous session.
  const viewerKey = JSON.stringify([
    props.siteId,
    props.resourceId,
    props.versionId,
    user?.id,
    user ? generation : null,
    user?.permissionVersion,
    user?.rbacVersion,
    user?.projectAclVersion,
  ]);
  return <ModContentResourceDetailSession key={viewerKey} {...props} token={token} />;
}

function ModContentResourceDetailSession({
  siteId,
  resourceId,
  versionId,
  sectionId,
  token,
}: ModContentResourceDetailProps & { token: string }) {
  const { locale, t } = useI18n();
  const params = useSearchParams();
  const capabilityRequestKey = `${siteId}\u0000${resourceId}\u0000${token}`;
  const [detail, setDetail] = useState<ModContentResource>();
  const [detailCapabilityKey, setDetailCapabilityKey] = useState("");
  const [similar, setSimilar] = useState<{ versionId: string; locale: string; items: ModContentSimilarResource[] }>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    loadModContentResource(siteId, resourceId, token, controller.signal, versionId)
      .then((value) => {
        if (controller.signal.aborted) return;
        setDetail(value);
        setDetailCapabilityKey(capabilityRequestKey);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => controller.abort();
  }, [attempt, capabilityRequestKey, resourceId, siteId, token, versionId]);

  const versions = detail?.versions ?? [];
  const targetId = versionId || detail?.details[0]?.versionPublicId;
  const selectedIndex = targetId ? versions.findIndex(item => item.publicId === targetId)
    : Math.max(0, versions.findIndex(item => item.hasDetail));
  const current = versions[selectedIndex];
  const currentVersionId = current?.publicId;
  const versionDetail = detail?.details.find(item => item.versionPublicId === currentVersionId);
  // Imported block-item aliases have a detail but no placement. Older responses
  // omit this field, so only an explicit empty ID rules out a similarity group.
  const unplaced = versionDetail?.sectionPublicId === "";
  const similarResources =
    !unplaced && similar && similar.versionId === currentVersionId && similar.locale === locale ? similar.items : [];

  useEffect(() => {
    if (!currentVersionId || unplaced) return;
    const controller = new AbortController();
    loadModContentSimilarResources(siteId, resourceId, currentVersionId, locale, token, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSimilar({ versionId: currentVersionId, locale, items: result.items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSimilar(undefined);
      });
    return () => controller.abort();
  }, [currentVersionId, locale, resourceId, siteId, token, unplaced]);

  if (!detail)
    return (
      <main className="grid min-h-[65vh] place-items-center p-6">
        <div role="status">
          <h1>{error ? t("common.loadFailed") : t("common.loading")}</h1>
          {error ? (
            <button
              className="button-secondary focus-ring ml-3"
              type="button"
              onClick={() => {
                setError("");
                setAttempt((value) => value + 1);
              }}
            >
              {t("common.retry")}
            </button>
          ) : null}
        </div>
      </main>
    );
  const origin = sectionId || versionDetail?.sectionPublicId;
  const back = new URLSearchParams({ focus: resourceId });
  for (const key of ["q", "cursor", "graph"]) if (params.get(key)) back.set(key, params.get(key)!);
  const canEditResource = detailCapabilityKey === capabilityRequestKey && detail.capabilities.editResource;
  const localization = resolveVersionLocalization(
    versionDetail?.localizations || [],
    locale,
    versionDetail?.defaultLocale || "en-US",
  );

  const metrics = <ContentMetricsPanel sidebar pageKey={current ? `version:${current.publicId}` : "detail"} publicId={resourceId} />;
  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)] [overflow-wrap:anywhere]">
      <article className="mx-auto max-w-6xl">
        <header className="border-b border-[var(--line)] pb-5">
          <Link className="font-bold text-[var(--accent)] hover:underline" href={`/mods/${encodeURIComponent(siteId)}`}>
            ← {t("mods.detail.back")}
          </Link>
          {origin && (
            <Link
              className="focus-ring ml-4 inline-block font-bold text-[var(--accent)] hover:underline"
              href={`/mods/${encodeURIComponent(siteId)}/data/sections/${encodeURIComponent(origin)}?${back}`}
            >
              ← {t("editorFlow.backSection")} <SectionLabel siteId={siteId} sectionId={origin} token={token} />
            </Link>
          )}
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <h1 className="min-w-0 wrap-anywhere">{localization?.name || detail.canonicalId}</h1>
            {current ? (
              <div className="flex flex-wrap gap-2">
                <IconLink icon="history" label={t("contentHistory.title")}
                  href={`/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}/history?version=${encodeURIComponent(current.publicId)}${sectionId ? "&section=" + encodeURIComponent(sectionId) : ""}`}
                />
                {canEditResource && versionDetail ? (
                  <IconLink icon="edit" label={t("common.edit")}
                    href={`/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}/edit?version=${encodeURIComponent(current.publicId)}${sectionId ? "&section=" + encodeURIComponent(sectionId) : ""}`}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="focus-scroll mt-4 flex gap-1 overflow-x-auto">
            {detail.versions.map((version, index) => {
              const target =
                index === selectedIndex
                  ? origin
                  : detail.details.find((item) => item.versionPublicId === version.publicId)?.sectionPublicId;
              const href = new URL(
                resourcePath(version.detailUrl) || `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}`,
                "https://local.invalid",
              );
              href.searchParams.set("version", version.publicId);
              if (target) href.searchParams.set("section", target);
              if (params.get("q")) href.searchParams.set("q", params.get("q")!);
              if (index === selectedIndex)
                for (const key of ["cursor", "graph"])
                  if (params.get(key)) href.searchParams.set(key, params.get(key)!);
              return (
                <Link
                  prefetch={false}
                  className={`focus-ring shrink-0 rounded px-2 py-1 text-xs font-black ${index === selectedIndex ? "bg-[var(--accent)] text-[var(--on-accent)]" : version.hasDetail ? "bg-[var(--panel-subtle)]" : "border border-[var(--red)] text-[var(--red)]"}`}
                  href={href.pathname + href.search}
                  aria-current={index === selectedIndex ? "page" : undefined}
                  key={version.publicId}
                >
                  {version.modVersion
                    ? `${version.modVersion} · ${version.label}`
                    : `${version.label} · ${version.publicId}`}
                </Link>
              );
            })}
          </div>
        </header>
        {current && similarResources.length > 1 ? (
          <SimilarResourceStrip
            currentResourceId={resourceId}
            locale={locale}
            resources={similarResources}
            sectionId={sectionId}
            siteId={siteId}
            versionId={current.publicId}
          />
        ) : null}
        {!current || !versionDetail ? (
          <div className="mt-6 grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className="min-w-0 rounded-lg border border-dashed border-[var(--red)] bg-[var(--panel)] p-8 text-center">
              <h2 className="text-xl font-black">{current?.label}</h2>
              <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
                {t(!current && versionId ? "modContent.versionNotListed" : "modContent.versionContentMissing")}
              </p>
            </section>
            <aside className="min-w-0">{metrics}</aside>
          </div>
        ) : (
          <ResourcePresentation
            metrics={metrics}
            canonicalId={detail.canonicalId}
            siteId={siteId}
            current={current}
            definition={versionDetail.definition}
            entryTypeCode={versionDetail.entryTypeCode}
            key={JSON.stringify([current.publicId, current.revisionId, locale])}
            kindCode={detail.kindCode}
            name={localization?.name || detail.canonicalId}
            resourceId={resourceId}
            schemaDefinition={versionDetail.schemaDefinition}
            token={token}
          >
            {localization?.contentMarkdown ? (
              <div className="markdown-preview mt-5">
                <MarkdownRenderer emptyText="" markdown={localization.contentMarkdown} />
              </div>
            ) : (
              <p className="mt-5 text-[var(--muted)]">{t("mods.exportImport.entry.noIntroduction")}</p>
            )}
          </ResourcePresentation>
        )}
        {current && versionDetail ? (
          <CommentSection targetKey={`${resourceId}~${current.publicId}`} targetType="mod_resource" />
        ) : null}
      </article>
    </main>
  );
}

function SectionLabel({ siteId, sectionId, token }: { siteId: string; sectionId: string; token: string }) {
  const { locale, t } = useI18n();
  const [label, setLabel] = useState<{ sectionId: string; locale: string; name: string }>();

  useEffect(() => {
    const controller = new AbortController();
    loadModContentSections(siteId, token, controller.signal, locale).then(rows => {
      const section = rows.find(row => row.publicId === sectionId);
      if (section && !controller.signal.aborted) setLabel({ sectionId, locale, name: localizedSectionName(section, locale, t) });
    }).catch(() => { /* The localized back link works without the optional title. */ });
    return () => controller.abort();
  }, [siteId, sectionId, locale, t, token]);
  return label?.sectionId === sectionId && label.locale === locale ? <span>· {label.name}</span> : null;
}

function SimilarResourceStrip({
  siteId,
  sectionId,
  versionId,
  currentResourceId,
  resources,
  locale,
}: {
  siteId: string;
  sectionId: string;
  versionId: string;
  currentResourceId: string;
  resources: ModContentSimilarResource[];
  locale: string;
}) {
  const { t } = useI18n();
  return (
    <section className="mt-5 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3">
      <h2 className="text-sm font-black text-[var(--accent)]">{t("modContent.similarResources")}</h2>
      <div className="focus-scroll mt-2 flex gap-2 overflow-x-auto pb-1">
        {resources.map((resource) => {
          const active = resource.resourcePublicId === currentResourceId;
          const name = similarResourceName(resource, locale) || resource.canonicalId || resource.resourcePublicId;
          const href = `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resource.resourcePublicId)}?version=${encodeURIComponent(versionId)}${sectionId ? "&section=" + encodeURIComponent(sectionId) : ""}`;
          const iconURL = similarResourceIconURL(resource);
          return (
            <Link
              prefetch={false}
              aria-current={active ? "page" : undefined}
              className={`focus-ring flex min-w-40 shrink-0 items-center gap-2 rounded-lg border px-2 py-1.5 ${active ? "border-[var(--accent)] bg-[var(--panel)]" : "border-[var(--line)] bg-[var(--panel)] hover:border-[var(--accent)]"}`}
              href={href}
              key={resource.resourcePublicId}
              title={`${name}\n${resource.canonicalId || ""}`}
            >
              <SectionResourceIcon compact sources={iconURL ? [iconURL] : []} />
              <span className="min-w-0">
                <strong className="block truncate text-sm">{name}</strong>
                <code className="block truncate text-[10px] text-[var(--muted)]">{resource.canonicalId}</code>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function similarResourceIconURL(resource: ModContentSimilarResource) {
  if (resource.iconFileId)
    return modContentResourceAssetURL(resource.resourcePublicId, resource.versionPublicId, "icon-small");
  return resource.revisionId && resource.iconPath ? modExportAssetURL(resource.revisionId, resource.iconPath) : "";
}

function similarResourceName(resource: ModContentSimilarResource, locale: string) {
  const names = resource.names || {};
  for (const candidate of contentLanguageCandidates(locale, "en-US")) {
    const normalized = normalizeContentLanguage(candidate).toLowerCase();
    const match = Object.entries(names).find(([key]) => normalizeContentLanguage(key).toLowerCase() === normalized);
    if (match?.[1]) return match[1];
  }
  return Object.values(names).find(Boolean) || "";
}

function ResourcePresentation({
  metrics,
  canonicalId,
  children,
  current: selected,
  siteId,
  definition: storedDefinition,
  entryTypeCode,
  kindCode,
  name,
  resourceId,
  schemaDefinition,
  token,
}: {
  canonicalId: string;
  children: ReactNode;
  metrics: ReactNode;
  current: CatalogResourceVersion;
  siteId: string;
  definition: Record<string, unknown>;
  entryTypeCode: string;
  kindCode: string;
  name: string;
  resourceId: string;
  schemaDefinition?: ModContentTemplateDefinition;
  token: string;
}) {
  const { locale, t } = useI18n();
  const { user } = useAuthSnapshot();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number; version: CatalogResourceVersion; entry?: ModExportEntryDetail; failed?: boolean;
  }>();
  const loaded = result?.attempt === attempt ? result : undefined;
  const current = loaded?.version ?? selected;
  const registry = current.registry || catalogRegistryForKind(kindCode) || "";
  const revisionId = current.revisionId;
  const objectId = current.objectId || canonicalId;
  const entryDetail = loaded?.entry;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      let version = selected;
      try {
        version = await resolveResourceImport(selected, siteId, resourceId, locale, token, signal);
        signal.throwIfAborted();
        const family = version.registry || catalogRegistryForKind(kindCode);
        const entry = version.revisionId && family ? await getModExportEntryDetail(
          version.revisionId, family, resourceId, version.objectId || canonicalId, minecraftLocale(locale), token, signal,
        ) : undefined;
        if (!signal.aborted) setResult({ attempt, version, entry });
      } catch (error) {
        if (!signal.aborted) setResult({ attempt, version, failed: !!version.revisionId || !(error instanceof ApiError && error.status === 404) });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, canonicalId, kindCode, locale, resourceId, selected, siteId, token]);

  const schemaEntryType = schemaDefinition?.entryTypes?.find((entryType) => entryType.code === entryTypeCode);
  const definition = useMemo(() => projectDefinition(storedDefinition, schemaEntryType, "display"), [storedDefinition, schemaEntryType]);
  const defaultBlockState = useMemo(() => objectValue(definition.defaultState), [definition]);
  const detailError = loaded?.failed;

  return (
    <div className="mt-6 grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0">
        {children}
        {registry === "loot_tables" ? <ModLootTableView data={definition} /> : null}
        {(!loaded || detailError) && (
          <div className="mt-5 rounded-lg border border-[var(--line)] p-4" role={detailError ? "alert" : "status"}>
            {detailError ? (
              <>
                <p>
                  {t("editorFlow.previewError")} · {current.label}
                </p>
                <button
                  type="button"
                  className="button-secondary focus-ring mt-3"
                  onClick={() => setAttempt((value) => value + 1)}
                >
                  {t("common.retry")}
                </button>
              </>
            ) : (
              <>
                {t("editorFlow.previewLoading")} · {current.label}
                <div aria-hidden className="mt-2 h-20 rounded bg-[var(--panel-subtle)] motion-safe:animate-pulse" />
              </>
            )}
          </div>
        )}
        {entryDetail && (["recipes", "uses"] as const).map(side => entryDetail[side].length > 0 &&
          <RecipePages key={side} side={side} initial={entryDetail} revisionId={revisionId}
            read={(query, signal) => getModExportEntryDetail(
              revisionId, registry, resourceId, objectId, minecraftLocale(locale), token, signal, query,
            )} />)}
      </div>
      <aside className="min-w-0 space-y-4 lg:self-start">
        <ResourcePreview key={revisionId || current.publicId} current={current} entry={entryDetail} name={name}
          objectId={objectId} resourceId={resourceId} blockState={defaultBlockState} token={token} />
        <dl className="mt-4 grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 text-sm">
          <dt className="font-bold text-[var(--muted)]">{t("resourceEditor.kind")}</dt>
          <dd>{kindCode}</dd>
          <dt className="font-bold text-[var(--muted)]">ID</dt>
          <dd className="break-all font-mono">{canonicalId}</dd>
          {hasPermission(user, "global_resource.view") ? (
            <>
              <dt className="font-bold text-[var(--muted)]">{t("resourceEditor.globalResource")}</dt>
              <dd>
                <Link
                  className="font-bold text-[var(--accent)] hover:underline"
                  href={`/admin/global-resources?publicId=${encodeURIComponent(resourceId)}`}
                >
                  {t("resourceEditor.catalogTitle")}
                </Link>
              </dd>
            </>
          ) : null}
        </dl>
        <CollapsibleResourceProperties data={definition} entryType={schemaEntryType} registry={registry} />
        {metrics}
      </aside>
    </div>
  );
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function CollapsibleResourceProperties({
  data,
  entryType,
  registry,
}: {
  data: Record<string, unknown>;
  entryType?: ModContentEntryType;
  registry: string;
}) {
  const { t } = useI18n();
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [canCollapse, setCanCollapse] = useState(false);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const measure = () => setCanCollapse(content.scrollHeight > 448);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [data, registry]);

  return (
    <div className="relative">
      <div
        ref={contentRef}
        className={!expanded && canCollapse ? "max-h-[28rem] overflow-hidden lg:max-h-none lg:overflow-visible" : ""}
      >
        <ModResourceProperties data={data} entryType={entryType} registry={registry} />
      </div>
      {!expanded && canCollapse ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-12 h-20 bg-gradient-to-t from-[var(--background)] to-transparent lg:hidden"
        />
      ) : null}
      {canCollapse ? (
        <button
          className="button-secondary focus-ring mt-3 w-full lg:hidden"
          type="button"
          onClick={() => setExpanded((value) => !value)}
        >
          {t(expanded ? "common.collapse" : "common.expand")}
        </button>
      ) : null}
    </div>
  );
}

function resolveVersionLocalization(values: ModContentLocalization[], locale: string, defaultLocale: string) {
  for (const candidate of contentLanguageCandidates(locale, "", defaultLocale)) {
    const normalized = normalizeContentLanguage(candidate).toLowerCase();
    const match = values.find((item) => normalizeContentLanguage(item.locale).toLowerCase() === normalized);
    if (match) return match;
  }
  return values[0];
}

type RecipeRequest = { cursors: string[]; offset: number };

function RecipePages({ initial, side, read, revisionId }: {
  initial: ModExportEntryDetail;
  side: RecipeSide;
  read: (query: RecipeQuery, signal: AbortSignal) => Promise<ModExportEntryDetail>;
  revisionId: string;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState({ data: initial, cursors: [""] });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ request: RecipeRequest; error: ReadFailure }>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!active.current) queueMicrotask(() => { if (!active.current) setBusy(false); });
    return () => { active.current?.abort(); active.current = null; };
  }, []);
  const { data, cursors } = page;
  const rows = data[side];
  const next = side === "recipes" ? data.recipesNextCursor : data.usesNextCursor;
  const alternatives = nextAlternativeOffset(rows, data.recipeQuery.alternativeOffset);
  const title = t(side === "recipes" ? "mods.exportImport.entry.recipes" : "mods.exportImport.entry.uses");

  async function load(request: RecipeRequest) {
    if (active.current) return;
    const controller = active.current = new AbortController();
    setBusy(true);
    setFailure(undefined);
    try {
      const cursor = request.cursors.at(-1) ?? "";
      const result = await read({
        ...data.recipeQuery,
        [side === "recipes" ? "recipesCursor" : "usesCursor"]: cursor,
        alternativeOffset: request.offset,
      }, controller.signal);
      if (controller.signal.aborted) return;
      const continuation = side === "recipes" ? result.recipesNextCursor : result.usesNextCursor;
      if (!result[side].length || (continuation && request.cursors.includes(continuation))) throw new Error("Invalid recipe continuation");
      const items = request.offset ? mergeRecipeAlternatives(rows, result[side], request.offset) : result[side];
      setPage({ data: { ...result, [side]: items }, cursors: request.cursors });
    } catch (cause) {
      if (!controller.signal.aborted) setFailure({ request, error: readFailure(cause) });
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  return <div aria-busy={busy}>
    <ModRecipeGallery title={title} recipes={rows} revisionId={revisionId} />
    {failure ? <ReadError error={failure.error} retry={() => void load(failure.request)} /> :
      (alternatives || next || cursors.length > 1) && <nav aria-label={title} className="mt-4 flex flex-wrap items-center gap-3">
        {alternatives && <button type="button" className="button-secondary" disabled={busy}
          onClick={() => void load({ cursors, offset: alternatives })}>{t("common.loadAlternatives")}</button>}
        {cursors.length > 1 && <button type="button" className="button-secondary" disabled={busy}
          onClick={() => void load({ cursors: cursors.slice(0, -1), offset: 0 })}>{t("common.previous")}</button>}
        {(next || cursors.length > 1) && <span className="tabular-nums" aria-current="page">{cursors.length}</span>}
        {next && <button type="button" className="button-secondary" disabled={busy}
          onClick={() => void load({ cursors: [...cursors, next], offset: 0 })}>{t("common.next")}</button>}
        {busy && <span role="status">{t("common.loading")}</span>}
      </nav>}
  </div>;
}
