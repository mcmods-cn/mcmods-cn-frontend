"use client";

import { markLibraryCard, useLibraryLocation, useLibraryPosition } from "./use-library-location";
import Link from "next/link";
import { FormEvent, useCallback, useState } from "react";
import { useHistoryPage } from "./use-history-page";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { type CatalogSortDirection, type CatalogSortField } from "../_lib/catalog-sort";
import { useI18n } from "../_lib/i18n-provider";
import { loadSkins, SkinKind, SkinModel, skinTextureURL, SkinTexture } from "../_lib/skin-api";
import { SkinPreview2D } from "./skin-preview";
import { CatalogHero, CatalogSortControl } from "./catalog-list-ui";

const pageSize = 36;
const skinSortFields: CatalogSortField[] = ["published", "updated", "heat", "views", "downloads", "name"];

export function SkinLibrary() {
  const { token, user } = useAuthSnapshot();
  const location = useLibraryLocation(skinSortFields, "published");
  return <SkinLibraryContent key={`${user?.id || "guest"}:${token}:${location.key}`} location={location} />;
}

function SkinLibraryContent({ location }: { location: ReturnType<typeof useLibraryLocation> }) {
  const { t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const { q: submittedQuery, sort, order: sortDirection, change } = location;
  const [query, setQuery] = useState(submittedQuery);
  const [searchRevision, setSearchRevision] = useState(0);
  const kind = location.kind === "skin" || location.kind === "cape" ? location.kind : "";
  const model = location.model === "default" || location.model === "slim" ? location.model : "";
  function search(event: FormEvent) {
    event.preventDefault();
    change({ q: query.trim() });
    setSearchRevision(value => value + 1);
  }

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <CatalogHero
        actions={<>{token ? <Link className="button-secondary focus-ring" href="/user?section=players">{t("skins.manageProfiles")}</Link> : null}{(!user || hasPermission(user, "skin.library.upload")) && <Link className="button-primary focus-ring" href={token ? "/skins/upload" : "/login?next=/skins/upload"}>{t("skins.upload")}</Link>}</>}
        description={t("skins.subtitle")}
        kicker={t("skins.kicker")}
        title={t("skins.title")}
      >
          <form onSubmit={search}>
            <fieldset className="grid min-w-0 gap-2 lg:grid-cols-[minmax(240px,1fr)_150px_150px_minmax(280px,auto)_auto]" disabled={!ready}>
            <input aria-label={t("skins.searchPlaceholder")} className="field h-12" type="search" value={query} placeholder={t("skins.searchPlaceholder")} onChange={(event) => setQuery(event.target.value)} />
            <select aria-label={t("skins.kind")} className="field h-12" value={kind} onChange={(event) => change({ kind: event.target.value })}>
              <option value="">{t("skins.allKinds")}</option>
              <option value="skin">{t("skins.kindSkin")}</option>
              <option value="cape">{t("skins.kindCape")}</option>
            </select>
            <select aria-label={t("skins.model")} className="field h-12" disabled={kind === "cape"} value={kind === "cape" ? "" : model} onChange={(event) => change({ model: event.target.value })}>
              <option value="">{t(kind === "cape" ? "interaction.notApplicable" : "skins.allModels")}</option>
              <option value="default">{t("skins.modelDefault")}</option>
              <option value="slim">{t("skins.modelSlim")}</option>
            </select>
            <CatalogSortControl className="min-h-12 lg:flex-nowrap" direction={sortDirection} field={sort} fields={skinSortFields} labels={{ downloads: t("interaction.adopters") }} onDirectionChange={order => change({ order })} onFieldChange={sort => change({ sort })} />
            <button className="button-primary focus-ring h-12 px-6" type="submit">{t("home.searchAction")}</button>
            </fieldset>
          </form>
      </CatalogHero>

      <SkinResults actor={user?.id} key={JSON.stringify([submittedQuery, kind, model, sort, sortDirection, searchRevision])}
        target={location.target} query={submittedQuery} kind={kind} model={model} sort={sort} order={sortDirection} ready={ready} token={token}
        resetFilters={() => { change({ q: "", kind: "", model: "", sort: "", order: "" }); setQuery(""); setSearchRevision(value => value + 1); }}
      />
    </main>
  );
}

function SkinResults({ actor, target, query, kind, model, sort, order, ready, token, resetFilters }: {
  actor?: string; target: number; query: string; kind: "" | SkinKind; model: "" | SkinModel; sort: CatalogSortField; order: CatalogSortDirection;
  ready: boolean; token: string; resetFilters: () => void;
}) {
  const { t, locale } = useI18n();
  const read = useCallback((cursor: string, signal: AbortSignal) => loadSkins({
    q: query, kind, model: kind === "cape" ? "" : model, sort, order, limit: pageSize, cursor,
  }, token || undefined, signal), [query, kind, model, sort, order, token]);
  const {headingRef,...pages} = useHistoryPage(ready, read, t("skins.loadFailed"));
  const { page: records, loading, message: error } = pages;
  useLibraryPosition(target, pages.pageNumber, !!records && !loading && !error, pages.canGoNext, pages.next);
  const start = records?.items.length ? (pages.pageNumber - 1) * pageSize + 1 : 0;
  const end = start ? start + (records?.items.length ?? 0) - 1 : 0;
  return <section className="mx-auto max-w-7xl px-4 py-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--muted)]">
          <h2 ref={headingRef} tabIndex={-1} className="focus-ring">{t("skins.cursorResults", { start, end })}</h2>
          <button className="font-bold text-[var(--accent)] hover:underline" type="button" onClick={resetFilters}>{t("skins.resetFilters")}</button>
        </div>
        {error ? <div className="surface rounded-lg border border-[var(--red)]/40 bg-[var(--red)]/10 p-4 text-sm font-bold text-[var(--red)]"><p role="alert">{error}</p><button className="button-secondary focus-ring mt-2" type="button" onClick={pages.retry}>{t("common.retry")}</button></div> : null}
        {loading && !records ? <p className="py-20 text-center font-bold text-[var(--muted)]">{t("common.loading")}</p> : null}
        {!loading && !error && records?.items.length === 0 ? <p className="surface rounded-lg p-12 text-center text-[var(--muted)]">{t("skins.empty")}</p> : null}
        <div aria-busy={loading} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {records?.items.map((texture) => <SkinCard actor={actor} key={texture.publicId} locale={locale} texture={texture} />)}
        </div>
        {pages.hasPagination ? (
          <nav className="mt-7 flex items-center justify-center gap-3" aria-label={t("skins.pagination")}>
            <button className="button-secondary focus-ring" disabled={!pages.canGoBack} type="button" onClick={pages.previous}>{t("skins.previous")}</button>
            <span className="text-sm font-bold text-[var(--muted)]">{t("skins.cursorPage", { page: pages.pageNumber })}</span>
            <button className="button-secondary focus-ring" disabled={!pages.canGoNext} type="button" onClick={pages.next}>{t("skins.next")}</button>
          </nav>
        ) : null}
      </section>;
}

function SkinCard({ texture, locale, actor }: { texture: SkinTexture; locale: string; actor?: string }) {
  const { t } = useI18n();
  const owner = texture.owner?.username || t("skins.anonymous");
  return (
    <article id={"card-" + texture.publicId} className="surface group flex min-h-80 flex-col overflow-hidden rounded-lg transition hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-xl">
      <Link className="focus-ring relative block h-52 bg-[var(--panel-subtle)]" onClick={() => markLibraryCard("/skins", texture.publicId, actor)} href={`/skins/${texture.publicId}`}>
        <SkinPreview2D publicHash={texture.visibility === "public" && texture.reviewStatus === "approved" ? texture.textureHash : undefined} className="h-full w-full p-4 transition group-hover:scale-[1.03]" kind={texture.kind} label={texture.name} model={texture.model} src={skinTextureURL(texture)} />
        <span className="absolute left-3 top-3 rounded-md bg-black/70 px-2 py-1 text-xs font-black text-white backdrop-blur">
          {texture.kind === "cape" ? t("skins.kindCape") : texture.model === "slim" ? t("skins.modelSlim") : t("skins.modelDefault")}
        </span>
        {texture.inWardrobe ? <span className="absolute right-3 top-3 rounded-md bg-[var(--accent)] px-2 py-1 text-xs font-black text-[var(--on-accent)]">{t("skins.inWardrobe")}</span> : null}
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <h2 className="truncate text-lg font-black"><Link className="hover:text-[var(--accent)]" onClick={() => markLibraryCard("/skins", texture.publicId, actor)} href={`/skins/${texture.publicId}`}>{texture.name}</Link></h2>
        <code className="mt-1 text-xs text-[var(--muted)]">{texture.publicId}</code>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {texture.tags.slice(0, 4).map((tag) => <span className="rounded-md bg-[var(--panel-subtle)] px-2 py-1 text-[11px] font-bold text-[var(--muted)]" key={tag}>#{tag}</span>)}
        </div>
        <div className="mt-auto flex items-end justify-between gap-3 border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)]">
          <span className="min-w-0 truncate">{owner}<span className="mt-1 block">{formatDate(texture.createdAt, locale)}</span></span>
          <span className="max-w-[60%] text-right font-bold">{t("interaction.adopters")} {Math.max(0, texture.downloads || 0).toLocaleString(locale)}</span>
        </div>
      </div>
    </article>
  );
}

function formatDate(value: string, locale: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
}
