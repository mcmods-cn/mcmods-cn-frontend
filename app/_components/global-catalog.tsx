"use client";

import { resourcePath } from "../_lib/navigation";
import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { IconButton } from "./ui/icon-button";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useEffect, useEffectEvent, useMemo, useState } from "react";
import { CatalogEmptyState, CatalogLoginLink, CatalogPagination } from "./catalog-list-ui";
import { updatedCatalogQuery } from "../_lib/catalog-state";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { loadPublicTag } from "../_lib/catalog-editor-api";
import { resolveAvailableLocalization } from "../_lib/content-language";
import { loadRecipeTemplates } from "../_lib/recipe-editor-api";
import type { CatalogResourceRef, CatalogResourceVersion, LocalizedContentFields, LocalizationVersion } from "../_lib/editor-types";
import {
  catalogAssetURL,
  catalogDirectAssetURL,
  catalogQueryLocales,
  GlobalRecipeType,
  GlobalRecipeTypeCatalog,
  GlobalResource,
  GlobalTag,
  loadGlobalRecipeTypeCatalog,
  loadGlobalRecipeTypes,
  loadGlobalRecipe,
  type GlobalRecipe,
  loadGlobalTags,
  loadResourceVersions,
  localizedCatalogName,
  RecipeCatalyst,
} from "../_lib/global-catalog-api";
import { useI18n } from "../_lib/i18n-provider";
import { MarkdownRenderer } from "./markdown-renderer";
import { CatalogRecipeTypeEditor, CatalogTagEditor } from "./catalog-manual-editors";
import { LocalizationStatusBadge } from "./editor/localization-status-badge";
import { ContentTranslationControl } from "./editor/content-translation-control";
import { CommentSection } from "./comment-section";
import { GlobalRecipeCard } from "./global-recipe-card";
import { useRotatingValue } from "./rotating-resource";
import { CatalogFrame, Loading } from "./global-catalog-frame";
import { CatalogRecipeEditorRoute, CatalogRecipeTemplateEditorRoute } from "./global-catalog-editors";
import { parseCatalogRoute } from "../_lib/global-catalog-route.mts";

const pageSize = 24;

export function ModTagCatalog() {
  const { token, user } = useAuthSnapshot();
  const { locale } = useI18n();
  const scope = `${user?.id || "guest"}:${token || "guest"}`;
  const searchParams = useSearchParams();
  const { editor, publicId } = parseCatalogRoute(searchParams);
  if (editor === "create") return <CatalogTagEditor mode="create" />;
  if (editor === "edit" && publicId) return <CatalogTagEditor mode="edit" publicId={publicId} />;
  if (publicId) return <CanonicalTagDetail key={`${scope}:${publicId}:${locale}`} publicId={publicId} />;
  const canonicalId = searchParams.get("tagId") || "";
  if (canonicalId) return <ResolveCanonicalCatalogRoute key={`${scope}:tag:${canonicalId}:${searchParams.get("registry") || "minecraft:item"}`} kind="tag" canonicalId={canonicalId} registry={searchParams.get("registry") || "minecraft:item"} />;
  return <ModTagList key={`${scope}:${searchParams.get("q") || ""}`} />;
}

function ModTagList() {
  return <GlobalCatalogList kind="tags" load={loadGlobalTags} card={(tag, locale) => <TagCard key={tag.publicId} locale={locale} tag={tag} />} />;
}

function GlobalCatalogList<T>({ kind, load, card }: {
  kind: "tags" | "recipes";
  load: (params: URLSearchParams, token: string, signal: AbortSignal) => Promise<{ items: T[]; total: number }>;
  card: (item: T, locale: string) => React.ReactNode;
}) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const base = kind === "tags" ? "/mods-tag" : "/recipe-types";
  const keys = kind === "tags" ? "globalCatalog.tags" : "globalCatalog.recipeTypes";
  const router = useRouter();
  const searchParams = useSearchParams();
  const page = positivePage(searchParams.get("page"));
  const paramsKey = searchParams.toString();
  const searchTerm = searchParams.get("q") || "";
  const [query, setQuery] = useState(searchTerm);
  const [attempt, setAttempt] = useState(0);
  const scope = useMemo(() => ({ token, paramsKey, attempt, ready, locale }), [token, paramsKey, attempt, ready, locale]);
  const [response, setResponse] = useState<{ scope: typeof scope; result?: { items: T[]; total: number }; error?: ReadFailure }>();
  const displayed = ready && response?.scope === scope ? response : undefined;

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ ...catalogQueryLocales(locale), q: searchTerm, limit: String(pageSize), offset: String((page - 1) * pageSize) });
    load(params, token, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
      if (page > lastPage) {
        const next = updatedCatalogQuery(paramsKey, { page: lastPage === 1 ? null : lastPage });
        router.replace(next ? `${base}?${next}` : base, { scroll: false });
      } else {
        setResponse({ scope, result });
      }
    }).catch(reason => { if (!controller.signal.aborted) setResponse({ scope, error: readFailure(reason) }); });
    return () => controller.abort();
  }, [locale, base, load, page, paramsKey, ready, router, scope, searchTerm, token]);

  function search(event: FormEvent) {
    event.preventDefault();
    const next = updatedCatalogQuery("", { q: query.trim() });
    router.push(next ? `${base}?${next}` : base);
  }

  const result = displayed?.result;
  useEffect(() => {
    if (result && location.hash.startsWith("#catalog-")) document.getElementById(location.hash.slice(1))?.focus();
  }, [result]);
  return <CatalogFrame active={kind} description={t(`${keys}.description`)} title={t(`${keys}.title`)}>
    <div className="mt-5 flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1">
      <CatalogToolbar compact query={query} placeholder={t(`${keys}.search`)} onQuery={setQuery} onSubmit={search} />
    </div>
      {hasPermission(user, "content.write")
        ? <Link className="button-primary" href={`${base}?editor=create`}>{t(kind === "tags" ? "catalogEditor.tagCreate" : "catalogEditor.recipeTypeCreate")}</Link>
        : ready && !user && <CatalogLoginLink nextPath={`${base}?editor=create`} />}
    </div>
    {!displayed ? <Loading /> : displayed.error ? <ReadError error={displayed.error} retry={() => setAttempt(current => current + 1)} /> : null}
    {result && (result.items.length
      ? <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{result.items.map(item => card(item, locale))}</div>
      : <CatalogEmptyState title={t(`${keys}.empty`)} clearLabel={t("common.clear")} onClear={searchTerm ? () => router.push(base) : undefined} />)}
    {result && <GlobalCatalogPagination base={base} page={page} query={searchTerm} total={result.total} />}
  </CatalogFrame>;
}

function useListLocation(base: string, id: string) {
  const query = useSearchParams();
  const detail = query.has("publicId");
  const one = (key: string) => query.getAll(key).length === 1 ? query.get(key) : "";
  const q = one(detail ? "fromQ" : "q")?.slice(0, 256);
  const page = positivePage(one(detail ? "fromPage" : "page"));
  const list = new URLSearchParams();
  const target = new URLSearchParams({ publicId: id });
  if (q) { list.set("q", q); target.set("fromQ", q); }
  if (page > 1) { list.set("page", String(page)); target.set("fromPage", String(page)); }
  const anchor = "catalog-" + encodeURIComponent(id);
  return { anchor, href: base + "?" + target, back: base + (list.size ? "?" + list : "") + "#" + anchor };
}

function TagCard({ tag, locale }: { tag: GlobalTag; locale: string }) {
  const { t } = useI18n();
  const { anchor, href } = useListLocation("/mods-tag", tag.publicId);
  const { value: preview, ref } = useRotatingValue(tag.previews);
  return <Link ref={ref} className="interactive-card focus-ring flex min-h-28 items-center gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 hover:border-[var(--accent)]" id={anchor} href={href}>
    <ResourceIcon resource={preview} size={56} />
    <span className="min-w-0 flex-1"><span className="block text-xs font-bold text-[var(--muted)]">{tag.registry}</span><strong className="mt-1 block break-all text-lg">{localizedCatalogName(tag.names, locale, tag.name || tag.names[tag.defaultLocale ?? ""] || "") || `#${tag.canonicalId}`}</strong>{tag.name ? <code className="mt-1 block break-all text-xs text-[var(--muted)]">#{tag.canonicalId}</code> : null}<span className="mt-2 block text-sm text-[var(--muted)]">{t("globalCatalog.memberCount", { count: tag.memberCount })}{preview ? ` / ${localizedCatalogName(preview.names, locale, preview.id)}` : ""}</span></span>
  </Link>;
}

export function RecipeTypeCatalog() {
  const { token, user } = useAuthSnapshot();
  const { locale } = useI18n();
  const scope = `${user?.id || "guest"}:${token || "guest"}`;
  const searchParams = useSearchParams();
  const { editor, publicId, recipePublicId, templatePublicId } = parseCatalogRoute(searchParams);
  if (editor === "template-create" && publicId) return <CatalogRecipeTemplateEditorRoute key={`${scope}:${publicId}:create`} recipeTypePublicId={publicId} />;
  if (editor === "template-edit" && publicId && templatePublicId) return <CatalogRecipeTemplateEditorRoute key={`${scope}:${publicId}:${templatePublicId}`} recipeTypePublicId={publicId} templatePublicId={templatePublicId} />;
  if (editor === "recipe-create" && publicId) return <CatalogRecipeEditorRoute key={`${scope}:${publicId}:create`} recipeTypePublicId={publicId} />;
  if (editor === "recipe-edit" && recipePublicId) return <CatalogRecipeEditorRoute key={`${scope}:${publicId}:${recipePublicId}`} recipePublicId={recipePublicId} recipeTypePublicId={publicId} />;
  if (editor === "create") return <CatalogRecipeTypeEditor mode="create" />;
  if (editor === "edit" && publicId) return <CatalogRecipeTypeEditor mode="edit" publicId={publicId} />;
  if (recipePublicId) return <PublicRecipeDetail key={`${scope}:${recipePublicId}:${locale}`} recipePublicId={recipePublicId} />;
  if (publicId) return <RecipeTypeDetail publicId={publicId} key={`${scope}:${publicId}:${locale}`} />;
  const canonicalId = searchParams.get("id") || "";
  if (canonicalId) return <ResolveCanonicalCatalogRoute key={`${scope}:recipe-type:${canonicalId}`} kind="recipe-type" canonicalId={canonicalId} />;
  return <RecipeTypeList key={`${scope}:${searchParams.get("q") || ""}`} />;
}

function PublicRecipeDetail({ recipePublicId }: { recipePublicId: string }) {
  const { ready, token, user } = useAuthSnapshot();
  const { locale } = useI18n();
  const [recipe, setRecipe] = useState<GlobalRecipe>();
  const [error, setError] = useState<ReadFailure>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadGlobalRecipe(recipePublicId, locale, token, controller.signal)
      .then((value) => { if (!controller.signal.aborted) { setRecipe(value); setError(undefined); } })
      .catch((reason) => { if (!controller.signal.aborted) setError(readFailure(reason)); });
    return () => controller.abort();
  }, [attempt, locale, ready, recipePublicId, token]);
  return <CatalogFrame active="recipes" title={recipe?.recipeId || recipePublicId} description={recipePublicId}>
    {error ? <ReadError error={error} retry={() => { setError(undefined); setAttempt(n => n + 1); }} /> : recipe ? <div className="mt-5" id={`recipe-${recipePublicId}`}><GlobalRecipeCard recipe={recipe} editHref={hasPermission(user, "content.write") ? "/recipe-types?editor=recipe-edit&recipePublicId=" + encodeURIComponent(recipePublicId) : undefined} /></div> : <Loading />}
  </CatalogFrame>;
}

// Exported data retains canonical Minecraft identifiers. Resolve them through
// exact, visibility-filtered server queries before navigating to public IDs.
function ResolveCanonicalCatalogRoute({ kind, canonicalId, registry = "" }: { kind: "tag" | "recipe-type"; canonicalId: string; registry?: string }) {
  const { ready, token } = useAuthSnapshot();
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const [error, setError] = useState<ReadFailure>();
  const [attempt, setAttempt] = useState(0);
  const failedMessage = useEffectEvent(() => t("catalogEditor.loadFailed"));
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const exact = new URLSearchParams({ canonicalId, limit: "2", offset: "0" });
    if (kind === "tag") exact.set("registry", registry);
    const request = kind === "tag"
      ? loadGlobalTags(exact, token, controller.signal)
      : loadGlobalRecipeTypes(exact, token, controller.signal);
    request.then(page => {
      if (controller.signal.aborted) return;
      const matches = page.items.filter(item => item.canonicalId === canonicalId && (kind !== "tag" || "registry" in item && item.registry === registry));
      if (page.total !== 1 || matches.length !== 1 || !matches[0].publicId) throw new Error(failedMessage());
      const next = new URLSearchParams(query);
      next.set("publicId", matches[0].publicId);
      next.delete(kind === "tag" ? "tagId" : "id");
      if (kind === "tag") next.delete("registry");
      next.delete("page");
      router.replace(`${kind === "tag" ? "/mods-tag" : "/recipe-types"}?${next}`, { scroll: false });
    }).catch(reason => { if (!controller.signal.aborted) setError(readFailure(reason)); });
    return () => controller.abort();
  }, [attempt, canonicalId, kind, query, ready, registry, router, token]);
  return <CatalogFrame active={kind === "tag" ? "tags" : "recipes"} description={canonicalId} title={t(kind === "tag" ? "globalCatalog.tags.title" : "globalCatalog.recipeTypes.title")}>
    {error ? <ReadError error={error} retry={() => { setError(undefined); setAttempt(n => n + 1); }} /> : <Loading />}
  </CatalogFrame>;
}

function CanonicalTagDetail({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const { back } = useListLocation("/mods-tag", publicId);
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof loadPublicTag>>>();
  const [resolvedLocalization, setResolvedLocalization] = useState<LocalizationVersion<LocalizedContentFields>>();
  const [error, setError] = useState<ReadFailure>();
  const [request, setRequest] = useState({ cursor: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadPublicTag(publicId, token, locale, controller.signal, request.cursor).then(page => {
      if (controller.signal.aborted) return;
      setDetail(previous => previous && request.cursor ? { ...page, members: [...previous.members, ...page.members] } : page);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(readFailure(reason));
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [locale, publicId, token, ready, request]);
  const load = (cursor: string) => { setError(undefined); setBusy(true); setRequest({ cursor }); };
  const failure = error && <ReadError error={error} retry={() => load(request.cursor)} />;
  if (!detail) return <CatalogFrame active="tags" description={publicId} title={t("globalCatalog.tags.title")}>
    <Link className="target-link" href={back}>{t("globalCatalog.backToTags")}</Link>{failure || <Loading />}
  </CatalogFrame>;
  const localization = resolvedLocalization ?? resolveAvailableLocalization(detail.localizations, locale, "", detail.defaultLocale) ?? emptyCatalogLocalization(detail.defaultLocale);
  const title = localization?.fields.name || `#${detail.canonicalId}`;
  return <CatalogFrame active="tags" description={`${detail.registry} / ${t("globalCatalog.memberCount", { count: detail.memberCount })}`} title={title}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
      <Link className="font-bold text-[var(--accent)] hover:underline" href={back}>{t("globalCatalog.backToTags")}</Link>
      {hasPermission(user, "content.write") ? <Link className="button-secondary focus-ring" href={`/mods-tag?editor=edit&publicId=${encodeURIComponent(publicId)}`}>{t("common.edit")}</Link> : null}
    </div>
    <section className="mt-5"><div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-black">{t("globalCatalog.introduction")}</h2><LocalizationStatusBadge version={localization} /></div><ContentTranslationControl publicId={publicId} onResolved={setResolvedLocalization} />{localization?.fields.summary ? <p className="mt-3 text-base leading-7 text-[var(--muted)]">{localization.fields.summary}</p> : null}{localization?.fields.contentMarkdown ? <div className="markdown-preview mt-3"><MarkdownRenderer emptyText="" markdown={localization.fields.contentMarkdown} /></div> : !localization?.fields.summary ? <p className="mt-3 text-[var(--muted)]">{t("globalCatalog.noIntroduction")}</p> : null}</section>
    <section className="mt-8"><h2 className="text-xl font-black">{t("globalCatalog.tags.items")}</h2><div className="mt-4 grid gap-px overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--line)] sm:grid-cols-2 xl:grid-cols-4">{detail.members.map((member) => <GlobalResourceLink key={member.publicId} locale={locale} resource={catalogRefToGlobalResource(member)} />)}</div></section>
    {failure || (detail.hasMore && <button type="button" className="button-secondary mt-4" disabled={busy} onClick={() => load(detail.nextCursor)}>{t(busy ? "common.loading" : "common.moreResults")}</button>)}
    <CommentSection targetKey={publicId} targetType="tag" />
  </CatalogFrame>;
}

function RecipeTypeList() {
  return <GlobalCatalogList kind="recipes" load={loadGlobalRecipeTypes} card={(item, locale) => <RecipeTypeCard key={item.publicId} locale={locale} item={item} />} />;
}

function RecipeTypeCard({ item, locale }: { item: GlobalRecipeType; locale: string }) {
  const { t } = useI18n();
  const { anchor, href } = useListLocation("/recipe-types", item.publicId);
  const { value: catalyst, ref } = useRotatingValue(item.catalysts);
  return <Link ref={ref} className="interactive-card focus-ring flex min-h-28 items-center gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 hover:border-[var(--accent)]" id={anchor} href={href}><CatalystIcon catalyst={catalyst} size={56} /><span className="min-w-0"><strong className="block text-lg">{localizedCatalogName(item.names, locale, item.canonicalId)}</strong><code className="mt-1 block break-all text-xs text-[var(--muted)]">{item.canonicalId}</code><span className="mt-2 block text-sm text-[var(--muted)]">{t("globalCatalog.recipeCount", { count: item.recipeCount })}{typeof item.templateCount === "number" ? ` · ${t("catalogEditor.templateCount", { count: item.templateCount })}` : ""}</span></span></Link>;
}

function RecipeTypeDetail({ publicId }: { publicId: string }) {
  const { back } = useListLocation("/recipe-types", publicId);
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const searchParams = useSearchParams();
  const router = useRouter();
  const page = positivePage(searchParams.get("page"));
  const [attempt, setAttempt] = useState(0);
  const [templateAttempt, setTemplateAttempt] = useState(0);
  const query = searchParams.toString();
  const scope = useMemo(() => ({ page, attempt, locale, token, publicId, ready }), [page, attempt, locale, token, publicId, ready]);
  const [result, setResult] = useState<{ scope: typeof scope; data?: GlobalRecipeTypeCatalog; error?: ReadFailure }>();
  const detail = result?.scope === scope ? result.data : undefined;
  const error = result?.scope === scope ? result.error : undefined;
  const [templates, setTemplates] = useState<Awaited<ReturnType<typeof loadRecipeTemplates>>>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [templateError, setTemplateError] = useState<ReadFailure>();
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ ...catalogQueryLocales(locale), limit: String(pageSize), offset: String((page - 1) * pageSize) });
    loadGlobalRecipeTypeCatalog(publicId, params, token, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(value.total / pageSize));
      if (page > lastPage) {
        router.replace(`/recipe-types?${updatedCatalogQuery(query, { page: lastPage === 1 ? null : lastPage })}`, { scroll: false });
      } else {
        setResult({ scope, data: value });
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setResult({ scope, error: readFailure(reason) });
    });
    return () => controller.abort();
  }, [locale, page, publicId, query, ready, router, scope, token]);

  // Templates belong to the type, independent of the current recipe page.
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadRecipeTemplates(publicId, token, controller.signal).then(items => {
      if (!controller.signal.aborted) setTemplates(items);
    }).catch(reason => {
      if (!controller.signal.aborted) setTemplateError(readFailure(reason));
    }).finally(() => {
      if (!controller.signal.aborted) setTemplatesLoading(false);
    });
    return () => controller.abort();
  }, [publicId, ready, templateAttempt, token]);
  if (!detail) return <CatalogFrame active="recipes" description={publicId} title={publicId}>
    {error ? <ReadError error={error} retry={() => setAttempt(n => n + 1)} /> : <Loading />}
  </CatalogFrame>;
  const templateCount = templatesLoading || templateError ? detail.templateCount : templates.length;
  return <CatalogFrame active="recipes" description={detail.canonicalId} title={localizedCatalogName(detail.names, locale, detail.canonicalId)}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3"><Link className="font-bold text-[var(--accent)] hover:underline" href={back}>{t("globalCatalog.backToRecipeTypes")}</Link>{hasPermission(user, "content.write") && detail.publicId ? <Link className="button-secondary focus-ring" href={`/recipe-types?editor=edit&publicId=${encodeURIComponent(detail.publicId)}`}>{t("common.edit")}</Link> : null}</div>
    <section className="mt-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-black">{t("globalCatalog.introduction")}</h2>{templateCount !== undefined && <span className="rounded-md bg-[var(--panel-subtle)] px-3 py-1.5 text-sm font-bold">{t("catalogEditor.templateCount", { count: templateCount })}</span>}</div>{detail.contentMarkdown ? <div className="markdown-preview mt-3"><MarkdownRenderer emptyText="" markdown={detail.contentMarkdown} /></div> : <p className="mt-3 text-[var(--muted)]">{t("globalCatalog.noIntroduction")}</p>}</section>
    <section className="mt-7"><h2 className="text-xl font-black">{t("globalCatalog.recipeTypes.catalysts")}</h2><div className="mt-3 flex flex-wrap gap-2">{detail.catalysts.map((item) => <CatalystChip catalyst={item} key={catalystID(item)} locale={locale} />)}</div></section>
    <section className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-black">{t("catalogEditor.templates")}</h2>{hasPermission(user, "content.write") ? <Link className="button-primary focus-ring" href={`/recipe-types?editor=template-create&publicId=${encodeURIComponent(detail.publicId)}`}>{t("catalogEditor.templateCreate")}</Link> : null}</div>
      {templateError ? <ReadError error={templateError} retry={() => {
        setTemplatesLoading(true);
        setTemplateError(undefined);
        setTemplateAttempt(n => n + 1);
      }} /> : templatesLoading ? <Loading /> : templates.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{templates.map((template) => <article className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4" key={template.publicId || template.templateKey}><div className="flex min-w-0 items-start justify-between gap-3"><div className="min-w-0"><strong className="block truncate font-mono">{template.templateKey}</strong><span className="mt-2 block text-sm text-[var(--muted)]">{template.canvas.width} × {template.canvas.height} / {t("catalogEditor.slotCount", { count: template.slotCount ?? 0 })}</span></div>{hasPermission(user, "content.write") && template.publicId ? <Link className="button-secondary focus-ring shrink-0 px-3 py-1.5 text-sm" href={`/recipe-types?editor=template-edit&publicId=${encodeURIComponent(detail.publicId)}&templatePublicId=${encodeURIComponent(template.publicId)}`}>{t("common.edit")}</Link> : null}</div></article>)}</div> : <Empty text={t("catalogEditor.noTemplates")} />}
    </section>
    <section className="mt-8"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-black">{t("globalCatalog.recipeTypes.recipes")}</h2>{hasPermission(user, "content.write") && templateCount ? <Link className="button-primary focus-ring" href={`/recipe-types?editor=recipe-create&publicId=${encodeURIComponent(detail.publicId)}`}>{t("catalogEditor.recipeCreate")}</Link> : null}</div><div className="mt-4 grid items-start gap-5 xl:grid-cols-2">{detail.recipes.map((recipe) => <div id={`recipe-${recipe.publicId}`} key={recipe.publicId}><GlobalRecipeCard editHref={hasPermission(user, "content.write") && detail.publicId && recipe.publicId ? `/recipe-types?editor=recipe-edit&publicId=${encodeURIComponent(detail.publicId)}&recipePublicId=${encodeURIComponent(recipe.publicId)}` : undefined} recipe={recipe} /></div>)}</div></section>
    <GlobalCatalogPagination base={`/recipe-types?publicId=${encodeURIComponent(detail.publicId)}`} page={page} query="" total={detail.total} />
    <CommentSection targetKey={detail.publicId} targetType="recipe_type" />
  </CatalogFrame>;
}

function CatalogToolbar({ query, placeholder, onQuery, onSubmit, compact = false }: { query: string; placeholder: string; onQuery: (value: string) => void; onSubmit: (event: FormEvent) => void; compact?: boolean }) { const { t } = useI18n(); return <form className={`${compact ? "" : "mt-5"} flex gap-2`} onSubmit={onSubmit}><input data-density="touch" className="field min-w-0 flex-1" type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={(event) => onQuery(event.target.value)} /><button className="button-primary focus-ring" type="submit">{t("globalCatalog.searchAction")}</button></form>; }
function GlobalResourceLink({ resource, locale }: { resource: GlobalResource; locale: string }) {
  const { t } = useI18n();
  const { token } = useAuthSnapshot();
  const [expanded, setExpanded] = useState<CatalogResourceVersion[]>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<ReadFailure>();
  const [selected, setSelected] = useState("");
  const versions = expanded ?? resource.versions;
  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    loadResourceVersions(resource.publicId, locale, token, controller.signal).then(items => {
      if (!controller.signal.aborted) setExpanded(items);
    }).catch(reason => { if (!controller.signal.aborted) setError(readFailure(reason)); });
    return () => controller.abort();
  }, [attempt, locale, resource.publicId, token]);
  const initial = resource.versions.find(v => resource.revisionId && v.revisionId === resource.revisionId)
    ?? resource.versions.find(v => v.hasDetail) ?? resource.versions[0];
  const activeVersionIndex = Math.max(0, versions.findIndex(v => v.publicId === (selected || initial?.publicId)));
  const version = versions[activeVersionIndex];
  const setVersionIndex = (index: number) => setSelected(versions[(index + versions.length) % versions.length].publicId);
  const expand = () => { setError(undefined); setAttempt(n => n + 1); };
  const displayed = version ? resourceAtVersion(resource, version) : resource;
  const content = <><ResourceIcon resource={displayed} size={48} /><span className="min-w-0 flex-1"><strong className="block truncate">{localizedCatalogName(displayed.names, locale, displayed.id)}</strong><code className="mt-1 block truncate text-xs text-[var(--muted)]">{displayed.id}</code>{version ? <span className={`mt-1 block truncate text-xs font-bold ${version.hasDetail ? "text-[var(--muted)]" : "text-[var(--red)]"}`}>{version.label}</span> : null}</span></>;
  const href = resourcePath(displayed.detailUrl);
  const linked = displayed.publicId && href
    ? <Link className="focus-ring flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 hover:bg-[var(--panel-subtle)]" href={href} target="_blank" rel="noopener noreferrer">{content}</Link>
    : <div className="flex min-w-0 flex-1 items-center gap-3 p-2" title={version && !version.hasDetail ? t("globalCatalog.versionNoDetail") : undefined}>{content}</div>;
  return <article className="min-h-28 bg-[var(--panel)] p-2">
    <div className="flex items-center gap-1">
      {versions.length > 1 && <IconButton icon="left" label={t("globalCatalog.previousVersion")} onClick={() => setVersionIndex(activeVersionIndex - 1)} />}
      {linked}
      {versions.length > 1 && <IconButton icon="right" label={t("globalCatalog.nextVersion")} onClick={() => setVersionIndex(activeVersionIndex + 1)} />}
    </div>
    {error ? <ReadError error={error} retry={expand} /> : !expanded && (resource.versionCount ?? 0) > versions.length &&
      <button type="button" className="button-secondary" disabled={!!attempt} onClick={expand}>{t(attempt ? "common.loading" : "common.expand")} ({resource.versionCount})</button>}
    {versions.length > 1 && <div className="focus-scroll mt-1 flex gap-2 overflow-x-auto p-1">
      {versions.map((item, index) => <button className={index === activeVersionIndex ? "button-primary shrink-0 text-xs" : "button-secondary shrink-0 text-xs"}
        key={item.publicId} type="button" aria-pressed={index === activeVersionIndex} onClick={() => setVersionIndex(index)}>
        {index === activeVersionIndex && <span aria-hidden="true">✓ </span>}{item.label}
      </button>)}
    </div>}
  </article>;
}
function ResourceIcon({ resource, size }: { resource?: GlobalResource; size: number }) { const src = resource ? catalogDirectAssetURL(resource.iconUrl) || catalogAssetURL(resource.revisionId, resource.iconPath) : ""; return src ? <Image unoptimized alt="" className="shrink-0 object-contain [image-rendering:pixelated]" height={size} width={size} src={src} /> : <span className="grid shrink-0 place-items-center rounded-md bg-[var(--panel-subtle)] text-xs font-black text-[var(--muted)]" style={{ width: size, height: size }}>TAG</span>; }
function CatalystIcon({ catalyst, size }: { catalyst?: RecipeCatalyst; size: number }) { const src = catalyst ? catalogDirectAssetURL(catalyst.iconUrl) || catalogAssetURL(catalyst.revisionId, catalyst.iconPath) : ""; return src ? <Image unoptimized alt="" className="shrink-0 object-contain [image-rendering:pixelated]" height={size} width={size} src={src} /> : <span className="grid shrink-0 place-items-center rounded-md bg-[var(--panel-subtle)] text-xs font-black" style={{ width: size, height: size }}>GUI</span>; }
function CatalystChip({ catalyst, locale }: { catalyst: RecipeCatalyst; locale: string }) { return <span className="flex items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2"><CatalystIcon catalyst={catalyst} size={32} /><span className="font-bold">{localizedCatalogName(catalyst.names, locale, catalystID(catalyst))}</span></span>; }
function GlobalCatalogPagination({ base, page, total, query }: { base: string; page: number; total: number; query: string }) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const [path, params = ""] = base.split("?");
  return <CatalogPagination currentPage={page} totalPages={pages} pageSize={pageSize}
    pageHref={next => `${path}?${updatedCatalogQuery(params, { q: query, page: next })}`}
    labels={{
      previous: t("globalCatalog.previous"), next: t("globalCatalog.next"), pageSize: t("mods.pagination.pageSize"),
      pageSummary: t("mods.pagination.pageSummary", { page, pages }),
      itemSummary: t("mods.pagination.itemSummary", { start: (page - 1) * pageSize + 1, end: Math.min(page * pageSize, total), total }),
    }} />;
}
function resourceAtVersion(resource: GlobalResource, version: CatalogResourceVersion): GlobalResource { return { ...resource, registry: version.registry || resource.registry, names: Object.keys(version.names).length ? version.names : resource.names, revisionId: version.revisionId, modSiteId: version.modSiteId || resource.modSiteId, iconPath: version.iconPath, iconUrl: version.iconUrl, detailUrl: version.detailUrl, versions: resource.versions }; }
function catalogRefToGlobalResource(resource: CatalogResourceRef): GlobalResource { return { publicId: resource.publicId, id: resource.id, registry: resource.registry, names: resource.names, revisionId: "", modSiteId: resource.source?.siteId || "", iconPath: "", iconUrl: resource.iconUrl, detailUrl: resource.detailUrl, versionCount: resource.versionCount, versions: resource.versions ?? [] }; }
function catalystID(value: RecipeCatalyst) { return value.id; }
function positivePage(value: string | null) { const parsed = Number(value); return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(parsed) && (parsed - 1) * pageSize <= 2147483647 ? parsed : 1; }
function emptyCatalogLocalization(locale: string) { return { locale, fields: { name: "", summary: "", contentMarkdown: "" }, provenance: "human" as const, reviewStatus: "approved" as const, editable: true }; }
function Empty({ text }: { text: string }) { return <div className="mt-5 rounded-lg border border-dashed border-[var(--line)] p-12 text-center text-[var(--muted)]">{text}</div>; }
