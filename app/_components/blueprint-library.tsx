"use client";

import { IconButton } from "./ui/icon-button";
import { markLibraryCard, useLibraryLocation, useLibraryPosition } from "./use-library-location";
import { useNearViewport } from "./use-near-viewport";
import Link from "next/link";
import Image from "next/image";
import { FormEvent, useCallback, useEffect, useEffectEvent, useState } from "react";
import { API_BASE_URL, apiRequest, backendFetch, isBearerAccessToken } from "../_lib/api";
import { type BlueprintRequiredMod, type BlueprintSummary } from "../_lib/blueprint-api";
import { useAuthSnapshot } from "../_lib/auth";
import { useCursorCollection } from "./use-cursor-collection";
import { loadBlueprintPage, mergeBlueprintPageItems } from "../_lib/blueprint-pagination.mts";
import { coreCatalogSortFields } from "../_lib/catalog-sort";
import { useI18n } from "../_lib/i18n-provider";
import { notifySite } from "../_lib/site-notice";
import { CatalogHero, CatalogLoginLink, CatalogSortControl } from "./catalog-list-ui";

export function BlueprintLibrary() {
  const { generation, ready, token, user } = useAuthSnapshot();
  const location = useLibraryLocation(coreCatalogSortFields, "updated");
  const sessionKey = user ? `${user.id}:${generation}` : "guest";
  return <BlueprintLibrarySession key={sessionKey + ":" + location.key} location={location} actor={user?.id} ready={ready} token={token} />;
}

function BlueprintLibrarySession({ ready, token, location, actor }: { actor?: string; ready: boolean; token: string; location: ReturnType<typeof useLibraryLocation> }) {
  const { t } = useI18n();
  const { q: submittedQuery, sort, order: sortDirection, change } = location;
  const [query, setQuery] = useState(submittedQuery);
  const loadPage = useCallback(async (cursor: string, signal: AbortSignal) => {
    const page = await loadBlueprintPage<BlueprintSummary>(
      (path, requestSignal) => apiRequest(path, { signal: requestSignal }, token),
      { limit: 36, query: submittedQuery, sort, order: sortDirection }, cursor, signal,
    );
    return { ...page, nextCursor: page.hasMore ? page.nextCursor : "" };
  }, [sort, sortDirection, submittedQuery, token]);
  const { page, pageNumber, error, refresh, loadMore, loading, loadingMore } = useCursorCollection({
    scope: JSON.stringify([sort, sortDirection, submittedQuery, token]), ready, loadPage,
    mergeItems: mergeBlueprintPageItems<BlueprintSummary>,
  });
  useLibraryPosition(location.target, pageNumber, !!page && !loadingMore && !error, !!page?.nextCursor, loadMore);
  const records = page?.items ?? [];
  const notifyLoadError = useEffectEvent((reason: unknown) => notifySite(cleanError(reason), t("blueprints.title"), "danger"));
  useEffect(() => { if (error) notifyLoadError(error); }, [error]);

  function search(event: FormEvent) {
    event.preventDefault();
    if (submittedQuery === query.trim()) refresh();
    change({ q: query.trim() });
  }

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <CatalogHero
        actions={actor
          ? <Link className="button-primary" href="/blueprints/upload">{t("blueprints.upload")}</Link>
          : <CatalogLoginLink nextPath="/blueprints/upload" />}
        description={<>{t("blueprints.subtitle")}<span className="mt-1 block">{t("blueprints.uploadHint")}</span></>}
        kicker={t("blueprints.kicker")}
        title={t("blueprints.title")}
      >
          <form className="flex flex-wrap items-center gap-2" onSubmit={search}>
            <input aria-label={t("blueprints.search")} name="q" type="search" autoComplete="off" spellCheck={false} className="field flex-[1_1_16rem]" value={query} placeholder={t("browse.searchHint")} onChange={(event) => setQuery(event.target.value)} />
            <CatalogSortControl  direction={sortDirection} field={sort} fields={coreCatalogSortFields} onDirectionChange={order => change({ order })} onFieldChange={sort => change({ sort })} />
            <button className="button-primary focus-ring shrink-0 px-6" type="submit">{t("globalCatalog.searchAction")}</button>
          </form>
      </CatalogHero>

      <section className="mx-auto max-w-7xl px-4 py-7">
        {loading ? <p className="py-16 text-center text-[var(--muted)]">{t("common.loading")}</p> : null}
        {error ? <div className="mb-4 rounded-lg border border-[var(--red)] p-4"><p role="alert">{cleanError(error)}</p>
          <IconButton icon="refresh" label={t("common.retry")} onClick={page ? loadMore : refresh} /></div> : null}
        {!loading && !error && records.length === 0 ? <p className="surface rounded-lg border border-[var(--line)] p-12 text-center text-[var(--muted)]">{t("blueprints.empty")}</p> : null}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {records.map((item) => (
            <article key={item.id} id={"card-" + item.id} className="surface flex min-h-64 flex-col overflow-hidden rounded-lg border border-[var(--line)] interactive-card hover:border-[var(--accent)]">
              {item.coverUrl ? <BlueprintCover key={item.coverUrl} path={item.coverUrl} token={token} /> : null}
              <div className="flex flex-1 flex-col p-5">
              <div className="flex items-start justify-between gap-3"><span className="rounded-md bg-[var(--panel-subtle)] px-2 py-1 font-mono text-xs font-bold uppercase">{item.sourceFormat}</span><span className="text-xs font-bold text-[var(--accent)]">{statusText(t, item.status)}</span></div>
              <h2 className="mt-4 font-bold [overflow-wrap:anywhere]">{item.title}</h2>
              <code className="mt-1 text-xs text-[var(--muted)]">{item.id}</code>
              <p className="mt-3 line-clamp-3 flex-1 text-sm leading-6 text-[var(--muted)]">{plainText(item.description) || t("blueprints.noIntroduction")}</p>
              <BlueprintRequiredMods compact mods={item.requiredMods} />
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--line)] pt-4 text-sm"><div><dt className="text-[var(--muted)]">{t("blueprints.dimensions")}</dt><dd className="mt-1 font-bold">{item.size.join(" × ")}</dd></div><div><dt className="text-[var(--muted)]">{t("blueprints.blocks")}</dt><dd className="mt-1 font-bold">{item.blockCount.toLocaleString()}</dd></div></dl>
<div className="mt-4 flex items-center justify-between gap-3"><span className="truncate text-sm text-[var(--muted)]">{item.uploader.username}</span><Link className="button-secondary focus-ring px-3 py-2 text-sm" onClick={() => markLibraryCard("/blueprints", item.id, actor)} href={`/blueprints/${item.id}`}>{t("blueprints.open")}</Link></div>
              </div>
            </article>
          ))}
        </div>
        {page?.nextCursor ? <button className="button-secondary focus-ring mt-5 w-full" disabled={loadingMore} type="button" onClick={() => void loadMore()}>{loadingMore ? t("common.loading") : t("blueprints.loadMore")}</button> : null}
      </section>
    </main>
  );
}

export function BlueprintRequiredMods({ mods = [], compact = false }: { mods?: BlueprintRequiredMod[]; compact?: boolean }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const limited = compact && mods.length > 3;
  if (!mods.length && compact) return null;
  return <section className={compact ? "mt-4" : "mt-6 border-t border-[var(--line)] pt-5"}>
    <p className="text-xs font-bold uppercase text-[var(--muted)]">{t("blueprints.requiredMods")}</p>
    {mods.length ? <div className="mt-2 flex flex-wrap gap-2">
      {(limited && !expanded ? mods.slice(0, 3) : mods).map((mod) => <Link key={mod.projectCode} className="focus-ring rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-1.5 text-xs font-bold hover:border-[var(--accent)] hover:text-[var(--accent)]" href={`/mods/${encodeURIComponent(mod.siteId)}`}>
        {mod.secondaryName || mod.primaryName || mod.modId || mod.siteId}
        {mod.modId && mod.modId !== (mod.secondaryName || mod.primaryName) ? <span className="ml-1 font-mono font-normal text-[var(--muted)]">{mod.modId}</span> : null}
      </Link>)}
      {limited && <button className="focus-ring min-h-9 min-w-9 font-bold text-[var(--accent)]" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? t("interaction.collapse") : "+" + (mods.length - 3)}</button>}
    </div> : <p className="mt-2 text-sm text-[var(--muted)]">{t("blueprints.noRequiredMods")}</p>}
  </section>;
}

function BlueprintCover({ path, token }: { path: string; token?: string }) {
  const { ref, near } = useNearViewport<HTMLDivElement>();
  const [source, setSource] = useState("");
  useEffect(() => {
    if (!near) return;
    const controller = new AbortController();
    let objectURL = "";
    const headers = new Headers();
    if (isBearerAccessToken(token)) headers.set("Authorization", `Bearer ${token}`);
    backendFetch(`${API_BASE_URL}${path}`, { credentials: "include", headers, signal: controller.signal })
      .then((response) => response.ok && response.status !== 204 ? response.blob() : null)
      .then((blob) => {
        if (!blob || controller.signal.aborted) return;
        objectURL = URL.createObjectURL(blob);
        setSource(objectURL);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [near, path, token]);
  return <div ref={ref} className="relative aspect-[121/75] bg-[var(--panel-subtle)]">{source ? <Image unoptimized fill alt="" className="object-cover" sizes="(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw" src={source} /> : null}</div>;
}

export function statusText(t: (key: string) => string, status: string) {
  return t(`blueprints.status.${status}`);
}

function plainText(markdown: string) {
  return markdown.replace(/[`*_>#\[\]()!-]/g, " ").replace(/\s+/g, " ").trim();
}

function cleanError(error: unknown, fallback = "") {
  return error instanceof Error ? error.message : fallback || String(error);
}
