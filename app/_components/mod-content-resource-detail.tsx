"use client";

import { mergeRecipeAlternatives, nextAlternativeOffset, type RecipeQuery, type RecipeSide } from "../_lib/export-recipe-page.mts";
import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { resourcePath } from "../_lib/navigation";
import { projectDefinition } from "../_lib/mod-definition.mts";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { API_BASE_URL, backendFetch, isBearerAccessToken } from "../_lib/api";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { contentLanguageCandidates, normalizeContentLanguage } from "../_lib/content-language";
import { catalogRegistryForKind } from "../_lib/catalog-resource-identifiers";
import type { CatalogResourceVersion } from "../_lib/editor-types";
import {
  loadModContentResource,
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
import { IndexedHttpAssetSource } from "@/lib/mcmods-exporter/renderer";
import { MarkdownRenderer } from "./markdown-renderer";
import { CommentSection } from "./comment-section";
import { ModLootTableView, ModRecipeGallery, ModResourceProperties } from "./mod-resource-components";
import { ContentMetricsPanel } from "./content-metrics-panel";

const BlockModelCanvas = dynamic(
  () => import("@/components/mcmods-exporter/BlockModelCanvas").then((module) => module.BlockModelCanvas),
  { ssr: false },
);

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
  const currentIndex = versionId
    ? versions.findIndex((item) => item.publicId === versionId)
    : Math.max(
        0,
        versions.findIndex((item) => item.hasDetail),
      );
  const current = versions[currentIndex];
  const currentVersionId = current?.publicId;
  const similarResources =
    similar && similar.versionId === currentVersionId && similar.locale === locale ? similar.items : [];

  useEffect(() => {
    if (!currentVersionId) return;
    const controller = new AbortController();
    loadModContentSimilarResources(siteId, resourceId, currentVersionId, locale, token, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSimilar({ versionId: currentVersionId, locale, items: result.items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSimilar(undefined);
      });
    return () => controller.abort();
  }, [currentVersionId, locale, resourceId, siteId, token]);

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
  const versionDetail = detail.details.find((item) => item.versionPublicId === current?.publicId);
  const origin = sectionId || versionDetail?.sectionPublicId;
  const back = new URLSearchParams({ focus: resourceId });
  for (const key of ["q", "cursor", "graph"]) if (params.get(key)) back.set(key, params.get(key)!);
  const canEditResource = detailCapabilityKey === capabilityRequestKey && detail.capabilities.editResource;
  const localization = resolveVersionLocalization(
    versionDetail?.localizations || [],
    locale,
    versionDetail?.defaultLocale || "en-US",
  );

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]">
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
              ← {t("editorFlow.backSection")}
            </Link>
          )}
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <h1 className="text-3xl font-black">{localization?.name || detail.canonicalId}</h1>
            {current ? (
              <div className="flex flex-wrap gap-2">
                <Link
                  className="button-secondary focus-ring"
                  href={`/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}/history?version=${encodeURIComponent(current.publicId)}${sectionId ? "&section=" + encodeURIComponent(sectionId) : ""}`}
                >
                  {t("contentHistory.title")}
                </Link>
                {canEditResource && versionDetail ? (
                  <Link
                    className="button-secondary focus-ring"
                    href={`/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}/edit?version=${encodeURIComponent(current.publicId)}${sectionId ? "&section=" + encodeURIComponent(sectionId) : ""}`}
                  >
                    {t("common.edit")}
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="mt-4 flex gap-1 overflow-x-auto">
            {detail.versions.map((version, index) => {
              const target =
                index === currentIndex
                  ? origin
                  : detail.details.find((item) => item.versionPublicId === version.publicId)?.sectionPublicId;
              const href = new URL(
                resourcePath(version.detailUrl) || `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}`,
                "https://local.invalid",
              );
              href.searchParams.set("version", version.publicId);
              if (target) href.searchParams.set("section", target);
              if (params.get("q")) href.searchParams.set("q", params.get("q")!);
              if (index === currentIndex)
                for (const key of ["cursor", "graph"])
                  if (params.get(key)) href.searchParams.set(key, params.get(key)!);
              return (
                <Link
                  className={`focus-ring shrink-0 rounded px-2 py-1 text-xs font-black ${index === currentIndex ? "bg-[var(--accent)] text-[var(--on-accent)]" : version.hasDetail ? "bg-[var(--panel-subtle)]" : "border border-[var(--red)] text-[var(--red)]"}`}
                  href={href.pathname + href.search}
                  aria-current={index === currentIndex ? "page" : undefined}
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
          <section className="mt-8 rounded-lg border border-dashed border-[var(--red)] bg-[var(--panel)] p-8 text-center">
            <h2 className="text-xl font-black">{current?.label}</h2>
            <p className="mt-3 text-sm leading-6 text-[var(--muted)]">
              {t(!current && versionId ? "modContent.versionNotListed" : "modContent.versionContentMissing")}
            </p>
          </section>
        ) : (
          <ResourcePresentation
            canonicalId={detail.canonicalId}
            current={current}
            definition={versionDetail.definition}
            entryTypeCode={versionDetail.entryTypeCode}
            key={current.publicId}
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
        <ContentMetricsPanel pageKey={current ? `version:${current.publicId}` : "detail"} publicId={resourceId} />
        {current && versionDetail ? (
          <CommentSection targetKey={`${resourceId}~${current.publicId}`} targetType="mod_resource" />
        ) : null}
      </article>
    </main>
  );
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
    <section className="mt-5 rounded-xl border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-3">
      <h2 className="text-sm font-black text-[var(--accent)]">{t("modContent.similarResources")}</h2>
      <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
        {resources.map((resource) => {
          const active = resource.resourcePublicId === currentResourceId;
          const name = similarResourceName(resource, locale) || resource.canonicalId || resource.resourcePublicId;
          const href = `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resource.resourcePublicId)}?version=${encodeURIComponent(versionId)}${sectionId ? "&section=" + encodeURIComponent(sectionId) : ""}`;
          const iconURL = similarResourceIconURL(resource);
          return (
            <Link
              aria-current={active ? "page" : undefined}
              className={`focus-ring flex min-w-40 shrink-0 items-center gap-2 rounded-lg border px-2 py-1.5 ${active ? "border-[var(--accent)] bg-[var(--panel)]" : "border-[var(--line)] bg-[var(--panel)] hover:border-[var(--accent)]"}`}
              href={href}
              key={resource.resourcePublicId}
              title={`${name}\n${resource.canonicalId || ""}`}
            >
              {iconURL ? (
                <Image
                  unoptimized
                  alt=""
                  className="h-8 w-8 shrink-0 object-contain [image-rendering:pixelated]"
                  height={32}
                  src={iconURL}
                  width={32}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded bg-[var(--panel-subtle)] text-xs font-black text-[var(--muted)]"
                >
                  ?
                </span>
              )}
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
  canonicalId,
  children,
  current,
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
  current: CatalogResourceVersion;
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
  const [loadedDetail, setLoadedDetail] = useState<{ key: string; detail?: ModExportEntryDetail; error?: string }>();
  const [display3D, setDisplay3D] = useState(false);
  const registry = current.registry || catalogRegistryForKind(kindCode) || "";
  const revisionId = current.revisionId;
  const requestKey = `${attempt}:${revisionId}\u0000${registry}\u0000${resourceId}\u0000${canonicalId}\u0000${minecraftLocale(locale)}`;
  const entryDetail = loadedDetail?.key === requestKey ? loadedDetail.detail : undefined;
  const detailError = loadedDetail?.key === requestKey ? loadedDetail.error || "" : "";
  const previewPath = current.previewPath || current.iconPath;
  const manualAssetURL = current.renderFileId
    ? modContentResourceAssetURL(resourceId, current.publicId, "render")
    : current.iconFileId
      ? modContentResourceAssetURL(resourceId, current.publicId, "icon")
      : "";
  const imageURL =
    manualAssetURL || (revisionId && previewPath ? modExportAssetURL(revisionId, previewPath) : current.iconUrl || "");

  useEffect(() => {
    if (!revisionId || !registry) return;
    const controller = new AbortController();
    getModExportEntryDetail(
      revisionId,
      registry,
      resourceId,
      canonicalId,
      minecraftLocale(locale),
      token,
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setLoadedDetail({ key: requestKey, detail: value });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setLoadedDetail({ key: requestKey, error: reason instanceof Error ? reason.message : String(reason) });
      });
    return () => controller.abort();
  }, [canonicalId, locale, registry, requestKey, resourceId, revisionId, token]);

  const modelAssetPaths = entryDetail?.modelAssetPaths;
  const modelSource = useMemo(() => {
    if (!revisionId || !modelAssetPaths?.length) return null;
    return new IndexedHttpAssetSource(
      modelAssetPaths,
      (path) => modExportAssetURL(revisionId, path, true),
      async (input, init = {}) => {
        const headers = new Headers(init.headers);
        if (isBearerAccessToken(token)) headers.set("Authorization", `Bearer ${token}`);
        return backendFetch(input, { ...init, credentials: init.credentials ?? "include", headers });
      },
      (digest) => `${API_BASE_URL}/api/v1/export-revisions/${encodeURIComponent(revisionId)}/meshes/${digest}`,
    );
  }, [modelAssetPaths, revisionId, token]);
  const schemaEntryType = schemaDefinition?.entryTypes?.find((entryType) => entryType.code === entryTypeCode);
  const definition = useMemo(() => projectDefinition(storedDefinition, schemaEntryType, "display"), [storedDefinition, schemaEntryType]);
  const defaultBlockState = useMemo(() => objectValue(definition.defaultState), [definition]);
  const canShow3D = Boolean(entryDetail?.modelAvailable && modelSource);

  return (
    <div className="mt-6 grid gap-7 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="order-2 min-w-0 lg:order-1">
        {children}
        {registry === "loot_tables" ? <ModLootTableView data={definition} /> : null}
        {revisionId && registry && !entryDetail && (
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
          <RecipePages key={requestKey + side} side={side} initial={entryDetail} revisionId={revisionId}
            read={(query, signal) => getModExportEntryDetail(revisionId, registry, resourceId, canonicalId, minecraftLocale(locale), token, signal, query)} />)}
      </div>
      <aside className="order-1 lg:sticky lg:top-5 lg:order-2 lg:self-start">
        {imageURL || canShow3D ? (
          <div className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)]">
            <div className="grid aspect-square place-items-center p-5">
              {display3D && modelSource ? (
                <BlockModelCanvas
                  onFallback={imageURL ? () => setDisplay3D(false) : undefined}
                  assetSource={modelSource}
                  blockEntityModel={entryDetail?.blockEntityModel}
                  blockId={canonicalId}
                  blockState={defaultBlockState}
                  className="h-full w-full"
                />
              ) : imageURL ? (
                <Image
                  unoptimized
                  alt={name}
                  className="h-full w-full object-contain [image-rendering:pixelated]"
                  height={256}
                  src={imageURL}
                  width={256}
                />
              ) : (
                <strong className="text-[var(--muted)]">{registry}</strong>
              )}
            </div>
            {canShow3D ? (
              <div className="grid grid-cols-2 border-t border-[var(--line)]">
                <button
                  className={`focus-ring p-3 font-bold ${!display3D ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""}`}
                  type="button"
                  onClick={() => setDisplay3D(false)}
                >
                  2D
                </button>
                <button
                  className={`focus-ring p-3 font-bold ${display3D ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""}`}
                  type="button"
                  onClick={() => setDisplay3D(true)}
                >
                  3D
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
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
