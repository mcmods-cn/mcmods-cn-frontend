"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useEffect, useEffectEvent, useMemo, useState } from "react";
import { CatalogEmptyState, CatalogLoginLink, CatalogPagination } from "./catalog-list-ui";
import { updatedCatalogQuery } from "../_lib/catalog-state";
import { useAuthSnapshot } from "../_lib/auth";
import { loadCatalogTagForEditing } from "../_lib/catalog-editor-api";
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
import { CatalogFrame, ErrorBox, Loading, errorText } from "./global-catalog-frame";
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
  const scope = useMemo(() => ({ token, paramsKey, attempt, ready }), [token, paramsKey, attempt, ready]);
  const [response, setResponse] = useState<{ scope: typeof scope; result?: { items: T[]; total: number }; error?: string }>();
  const displayed = ready && response?.scope === scope ? response : undefined;

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ q: searchTerm, limit: String(pageSize), offset: String((page - 1) * pageSize) });
    load(params, token, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
      if (page > lastPage) {
        const next = updatedCatalogQuery(paramsKey, { page: lastPage === 1 ? null : lastPage });
        router.replace(next ? `${base}?${next}` : base, { scroll: false });
      } else {
        setResponse({ scope, result });
      }
    }).catch(reason => { if (!controller.signal.aborted) setResponse({ scope, error: errorText(reason) }); });
    return () => controller.abort();
  }, [base, load, page, paramsKey, ready, router, scope, searchTerm, token]);

  function search(event: FormEvent) {
    event.preventDefault();
    const next = updatedCatalogQuery("", { q: query.trim() });
    router.push(next ? `${base}?${next}` : base);
  }

  const result = displayed?.result;
  return <CatalogFrame active={kind} description={t(`${keys}.description`)} title={t(`${keys}.title`)}>
    <div className="mt-5 flex flex-wrap items-center gap-3"><div className="min-w-0 flex-1">
      <CatalogToolbar compact query={query} placeholder={t(`${keys}.search`)} onQuery={setQuery} onSubmit={search} />
    </div>
      {user
        ? <Link className="button-primary" href={`${base}?editor=create`}>{t(kind === "tags" ? "catalogEditor.tagCreate" : "catalogEditor.recipeTypeCreate")}</Link>
        : <CatalogLoginLink nextPath={`${base}?editor=create`} />}
    </div>
    {!displayed ? <Loading /> : displayed.error !== undefined ? <><ErrorBox text={displayed.error || t("common.loadFailed")} />
      <button className="button-secondary focus-ring mt-3" type="button" onClick={() => setAttempt(current => current + 1)}>{t("common.retry")}</button></> : null}
    {result && (result.items.length
      ? <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{result.items.map(item => card(item, locale))}</div>
      : <CatalogEmptyState title={t(`${keys}.empty`)} clearLabel={t("common.clear")} onClear={searchTerm ? () => router.push(base) : undefined} />)}
    {result && <GlobalCatalogPagination base={base} page={page} query={searchTerm} total={result.total} />}
  </CatalogFrame>;
}

function TagCard({ tag, locale }: { tag: GlobalTag; locale: string }) {
  const { t } = useI18n();
  const { value: preview, ref } = useRotatingValue(tag.previews);
  return <Link ref={ref} className="focus-ring flex min-h-28 items-center gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 hover:border-[var(--accent)]" href={`/mods-tag?publicId=${encodeURIComponent(tag.publicId)}`}>
    <ResourceIcon resource={preview} size={56} />
    <span className="min-w-0 flex-1"><span className="block text-xs font-bold text-[var(--muted)]">{tag.registry}</span><strong className="mt-1 block break-all text-lg">{tag.name || `#${tag.canonicalId}`}</strong>{tag.name ? <code className="mt-1 block break-all text-xs text-[var(--muted)]">#{tag.canonicalId}</code> : null}<span className="mt-2 block text-sm text-[var(--muted)]">{t("globalCatalog.memberCount", { count: tag.memberCount })}{preview ? ` / ${localizedCatalogName(preview.names, locale, preview.id)}` : ""}</span></span>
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
  const { ready, token } = useAuthSnapshot();
  const { locale, t } = useI18n();
  const [recipe, setRecipe] = useState<GlobalRecipe>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadGlobalRecipe(recipePublicId, locale, token, controller.signal)
      .then((value) => { if (!controller.signal.aborted) { setRecipe(value); setError(""); } })
      .catch((reason) => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [attempt, locale, ready, recipePublicId, token]);
  return <CatalogFrame active="recipes" title={recipe?.recipeId || recipePublicId} description={recipePublicId}>
    {error ? <><ErrorBox text={error} /><button className="button-secondary focus-ring mt-3" type="button" onClick={() => setAttempt((value) => value + 1)}>{t("common.retry")}</button></> : recipe ? <div className="mt-5" id={`recipe-${recipePublicId}`}><GlobalRecipeCard recipe={recipe} editHref={`/recipe-types?editor=recipe-edit&recipePublicId=${encodeURIComponent(recipePublicId)}`} /></div> : <Loading />}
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
  const [error, setError] = useState("");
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
    }).catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [attempt, canonicalId, kind, query, ready, registry, router, token]);
  return <CatalogFrame active={kind === "tag" ? "tags" : "recipes"} description={canonicalId} title={t(kind === "tag" ? "globalCatalog.tags.title" : "globalCatalog.recipeTypes.title")}>
    {error ? <><ErrorBox text={error} /><button className="button-secondary focus-ring mt-3" type="button" onClick={() => { setError(""); setAttempt(value => value + 1); }}>{t("common.retry")}</button></> : <Loading />}
  </CatalogFrame>;
}

function CanonicalTagDetail({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { token, user } = useAuthSnapshot();
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof loadCatalogTagForEditing>>>();
  const [resolvedLocalization, setResolvedLocalization] = useState<LocalizationVersion<LocalizedContentFields>>();
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    loadCatalogTagForEditing(publicId, token, locale).then((value) => {
      if (!cancelled) { setDetail(value); setError(""); }
    }).catch((reason: unknown) => {
      if (!cancelled) setError(errorText(reason));
    });
    return () => { cancelled = true; };
  }, [locale, publicId, token]);
  if (!detail) return <CatalogFrame active="tags" description={publicId} title={publicId}>{error ? <ErrorBox text={error} /> : <Loading />}</CatalogFrame>;
  const localization = resolvedLocalization ?? resolveAvailableLocalization(detail.localizations, locale, "", detail.defaultLocale) ?? emptyCatalogLocalization(detail.defaultLocale);
  const title = localization?.fields.name || `#${detail.canonicalId}`;
  return <CatalogFrame active="tags" description={`${detail.registry} / ${t("globalCatalog.memberCount", { count: detail.members.length })}`} title={title}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
      <Link className="font-bold text-[var(--accent)] hover:underline" href="/mods-tag">{t("globalCatalog.backToTags")}</Link>
      {user ? <Link className="button-secondary focus-ring" href={`/mods-tag?editor=edit&publicId=${encodeURIComponent(publicId)}`}>{t("common.edit")}</Link> : null}
    </div>
    <section className="mt-5"><div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-black">{t("globalCatalog.introduction")}</h2><LocalizationStatusBadge version={localization} /></div><ContentTranslationControl publicId={publicId} onResolved={setResolvedLocalization} />{localization?.fields.summary ? <p className="mt-3 text-base leading-7 text-[var(--muted)]">{localization.fields.summary}</p> : null}{localization?.fields.contentMarkdown ? <div className="markdown-preview mt-3"><MarkdownRenderer emptyText="" markdown={localization.fields.contentMarkdown} /></div> : !localization?.fields.summary ? <p className="mt-3 text-[var(--muted)]">{t("globalCatalog.noIntroduction")}</p> : null}</section>
    <section className="mt-8"><h2 className="text-xl font-black">{t("globalCatalog.tags.items")}</h2><div className="mt-4 grid gap-px overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--line)] sm:grid-cols-2 xl:grid-cols-4">{detail.members.map((member) => <GlobalResourceLink key={member.publicId} locale={locale} resource={catalogRefToGlobalResource(member)} />)}</div></section>
    <CommentSection targetKey={publicId} targetType="tag" />
  </CatalogFrame>;
}

function RecipeTypeList() {
  return <GlobalCatalogList kind="recipes" load={loadGlobalRecipeTypes} card={(item, locale) => <RecipeTypeCard key={item.publicId} locale={locale} item={item} />} />;
}

function RecipeTypeCard({ item, locale }: { item: GlobalRecipeType; locale: string }) {
  const { t } = useI18n();
  const { value: catalyst, ref } = useRotatingValue(item.catalysts);
  return <Link ref={ref} className="focus-ring flex min-h-28 items-center gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 hover:border-[var(--accent)]" href={`/recipe-types?publicId=${encodeURIComponent(item.publicId)}`}><CatalystIcon catalyst={catalyst} size={56} /><span className="min-w-0"><strong className="block text-lg">{localizedCatalogName(item.names, locale, item.canonicalId)}</strong><code className="mt-1 block break-all text-xs text-[var(--muted)]">{item.canonicalId}</code><span className="mt-2 block text-sm text-[var(--muted)]">{t("globalCatalog.recipeCount", { count: item.recipeCount })}{typeof item.templateCount === "number" ? ` · ${t("catalogEditor.templateCount", { count: item.templateCount })}` : ""}</span></span></Link>;
}

function RecipeTypeDetail({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const searchParams = useSearchParams();
  const router = useRouter();
  const page = positivePage(searchParams.get("page"));
  const [attempt, setAttempt] = useState(0);
  const [templateAttempt, setTemplateAttempt] = useState(0);
  const query = searchParams.toString();
  const scope = useMemo(() => ({ page, attempt, locale, token, publicId, ready }), [page, attempt, locale, token, publicId, ready]);
  const [result, setResult] = useState<{ scope: typeof scope; data?: GlobalRecipeTypeCatalog; error?: string }>();
  const detail = result?.scope === scope ? result.data : undefined;
  const error = result?.scope === scope ? result.error : undefined;
  const [templates, setTemplates] = useState<Awaited<ReturnType<typeof loadRecipeTemplates>>>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [templateError, setTemplateError] = useState("");
  const tFailure = useEffectEvent(() => t("common.loadFailed"));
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
      if (!controller.signal.aborted) setResult({ scope, error: errorText(reason) });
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
      if (!controller.signal.aborted) setTemplateError(errorText(reason) || tFailure());
    }).finally(() => {
      if (!controller.signal.aborted) setTemplatesLoading(false);
    });
    return () => controller.abort();
  }, [publicId, ready, templateAttempt, token]);
  if (!detail) return <CatalogFrame active="recipes" description={publicId} title={publicId}>
    {error !== undefined ? <><ErrorBox text={error || t("common.loadFailed")} />
      <button type="button" className="button-secondary focus-ring mt-3" onClick={() => setAttempt(n => n + 1)}>{t("common.retry")}</button>
    </> : <Loading />}
  </CatalogFrame>;
  const templateCount = templatesLoading || templateError ? detail.templateCount : templates.length;
  return <CatalogFrame active="recipes" description={detail.canonicalId} title={localizedCatalogName(detail.names, locale, detail.canonicalId)}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3"><Link className="font-bold text-[var(--accent)] hover:underline" href="/recipe-types">{t("globalCatalog.backToRecipeTypes")}</Link>{user && detail.publicId ? <Link className="button-secondary focus-ring" href={`/recipe-types?editor=edit&publicId=${encodeURIComponent(detail.publicId)}`}>{t("common.edit")}</Link> : null}</div>
    <section className="mt-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-black">{t("globalCatalog.introduction")}</h2>{templateCount !== undefined && <span className="rounded-md bg-[var(--panel-subtle)] px-3 py-1.5 text-sm font-bold">{t("catalogEditor.templateCount", { count: templateCount })}</span>}</div>{detail.contentMarkdown ? <div className="markdown-preview mt-3"><MarkdownRenderer emptyText="" markdown={detail.contentMarkdown} /></div> : <p className="mt-3 text-[var(--muted)]">{t("globalCatalog.noIntroduction")}</p>}</section>
    <section className="mt-7"><h2 className="text-xl font-black">{t("globalCatalog.recipeTypes.catalysts")}</h2><div className="mt-3 flex flex-wrap gap-2">{detail.catalysts.map((item) => <CatalystChip catalyst={item} key={catalystID(item)} locale={locale} />)}</div></section>
    <section className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-black">{t("catalogEditor.templates")}</h2>{user ? <Link className="button-primary focus-ring" href={`/recipe-types?editor=template-create&publicId=${encodeURIComponent(detail.publicId)}`}>{t("catalogEditor.templateCreate")}</Link> : null}</div>
      {templateError ? <><ErrorBox text={templateError} />
        <button type="button" className="button-secondary focus-ring mt-3" onClick={() => {
          setTemplateError("");
          setTemplatesLoading(true);
          setTemplateAttempt(n => n + 1);
        }}>{t("common.retry")}</button></> : templatesLoading ? <Loading /> : templates.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{templates.map((template) => <article className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4" key={template.publicId || template.templateKey}><div className="flex min-w-0 items-start justify-between gap-3"><div className="min-w-0"><strong className="block truncate font-mono">{template.templateKey}</strong><span className="mt-2 block text-sm text-[var(--muted)]">{template.canvas.width} × {template.canvas.height} / {t("catalogEditor.slotCount", { count: template.slotCount ?? 0 })}</span></div>{user && template.publicId ? <Link className="button-secondary focus-ring shrink-0 px-3 py-1.5 text-sm" href={`/recipe-types?editor=template-edit&publicId=${encodeURIComponent(detail.publicId)}&templatePublicId=${encodeURIComponent(template.publicId)}`}>{t("common.edit")}</Link> : null}</div></article>)}</div> : <Empty text={t("catalogEditor.noTemplates")} />}
    </section>
    <section className="mt-8"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-black">{t("globalCatalog.recipeTypes.recipes")}</h2>{user && templateCount ? <Link className="button-primary focus-ring" href={`/recipe-types?editor=recipe-create&publicId=${encodeURIComponent(detail.publicId)}`}>{t("catalogEditor.recipeCreate")}</Link> : null}</div><div className="mt-4 grid items-start gap-5 xl:grid-cols-2">{detail.recipes.map((recipe) => <div id={`recipe-${recipe.publicId}`} key={recipe.publicId}><GlobalRecipeCard editHref={user && detail.publicId && recipe.publicId ? `/recipe-types?editor=recipe-edit&publicId=${encodeURIComponent(detail.publicId)}&recipePublicId=${encodeURIComponent(recipe.publicId)}` : undefined} recipe={recipe} /></div>)}</div></section>
    <GlobalCatalogPagination base={`/recipe-types?publicId=${encodeURIComponent(detail.publicId)}`} page={page} query="" total={detail.total} />
    <CommentSection targetKey={detail.publicId} targetType="recipe_type" />
  </CatalogFrame>;
}

function CatalogToolbar({ query, placeholder, onQuery, onSubmit, compact = false }: { query: string; placeholder: string; onQuery: (value: string) => void; onSubmit: (event: FormEvent) => void; compact?: boolean }) { const { t } = useI18n(); return <form className={`${compact ? "" : "mt-5"} flex gap-2`} onSubmit={onSubmit}><input data-density="touch" className="field min-w-0 flex-1" type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={(event) => onQuery(event.target.value)} /><button className="button-primary focus-ring" type="submit">{t("globalCatalog.searchAction")}</button></form>; }
function GlobalResourceLink({ resource, locale }: { resource: GlobalResource; locale: string }) {
  const { t } = useI18n();
  const versions = Array.isArray(resource.versions) ? resource.versions : [];
  const matchingVersionIndex = versions.findIndex((version) => version.revisionId === resource.revisionId);
  const initialIndex = Math.max(0, matchingVersionIndex >= 0
    ? matchingVersionIndex
    : versions.findIndex((version) => version.hasDetail));
  const [versionIndex, setVersionIndex] = useState(initialIndex);
  const activeVersionIndex = versions.length ? Math.min(versionIndex, versions.length - 1) : 0;
  const version = versions[activeVersionIndex];
  const displayed = version ? resourceAtVersion(resource, version) : resource;
  const content = <><ResourceIcon resource={displayed} size={48} /><span className="min-w-0 flex-1"><strong className="block truncate">{localizedCatalogName(displayed.names, locale, displayed.id)}</strong><code className="mt-1 block truncate text-xs text-[var(--muted)]">{displayed.id}</code>{version ? <span className={`mt-1 block truncate text-xs font-bold ${version.hasDetail ? "text-[var(--muted)]" : "text-[var(--red)]"}`}>{version.label}</span> : null}</span></>;
  const linked = displayed.publicId && displayed.detailUrl
    ? <Link className="focus-ring flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 hover:bg-[var(--panel-subtle)]" href={displayed.detailUrl} target="_blank" rel="noopener noreferrer">{content}</Link>
    : <div className="flex min-w-0 flex-1 items-center gap-3 p-2" title={version && !version.hasDetail ? t("globalCatalog.versionNoDetail") : undefined}>{content}</div>;
  return <article className="min-h-28 bg-[var(--panel)] p-2">
    <div className="flex items-center gap-1">
      {versions.length > 1 ? <button aria-label={t("globalCatalog.previousVersion")} className="focus-ring grid h-8 w-7 shrink-0 place-items-center rounded hover:bg-[var(--panel-subtle)]" type="button" onClick={() => setVersionIndex((value) => (value - 1 + versions.length) % versions.length)}>‹</button> : null}
      {linked}
      {versions.length > 1 ? <button aria-label={t("globalCatalog.nextVersion")} className="focus-ring grid h-8 w-7 shrink-0 place-items-center rounded hover:bg-[var(--panel-subtle)]" type="button" onClick={() => setVersionIndex((value) => (value + 1) % versions.length)}>›</button> : null}
    </div>
    {versions.length ? <div className="mt-1 flex gap-1 overflow-x-auto px-2 pb-1">{versions.map((item, index) => <button className={`focus-ring shrink-0 rounded px-1.5 py-0.5 text-[10px] font-black ${index === activeVersionIndex ? "bg-[var(--accent)] text-[var(--on-accent)]" : item.hasDetail ? "bg-[var(--panel-subtle)] text-[var(--foreground)]" : "bg-[color-mix(in_srgb,var(--red)_10%,transparent)] text-[var(--red)]"}`} key={item.publicId} type="button" onClick={() => setVersionIndex(index)}>{item.label}</button>)}</div> : null}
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
function catalogRefToGlobalResource(resource: CatalogResourceRef): GlobalResource { return { publicId: resource.publicId, id: resource.id, registry: resource.registry, names: resource.names, revisionId: "", modSiteId: resource.source?.siteId || "", iconPath: "", iconUrl: resource.iconUrl, versions: resource.versions ?? [] }; }
function catalystID(value: RecipeCatalyst) { return value.id; }
function positivePage(value: string | null) { const parsed = Number(value || "1"); return Number.isSafeInteger(parsed) && parsed > 0 && Number.isSafeInteger((parsed - 1) * pageSize) ? parsed : 1; }
function emptyCatalogLocalization(locale: string) { return { locale, fields: { name: "", summary: "", contentMarkdown: "" }, provenance: "human" as const, reviewStatus: "approved" as const, editable: true }; }
function Empty({ text }: { text: string }) { return <div className="mt-5 rounded-lg border border-dashed border-[var(--line)] p-12 text-center text-[var(--muted)]">{text}</div>; }
