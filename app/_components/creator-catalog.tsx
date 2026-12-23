"use client";

import { CreatorIdentityAvatar } from "./creator-identity";
import { apiErrorMessage } from "../_lib/api-error.mts";

import Link from "next/link";
import { useCallback, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { type CatalogSortField, coreCatalogSortFields } from "../_lib/catalog-sort";
import { CreatorSummary, creatorHref } from "../_lib/community-api";
import { useCursorCollection } from "./use-cursor-collection";
import { loadCreatorPage, mergeCreatorPageItems } from "../_lib/creator-pagination.mts";
import { useI18n } from "../_lib/i18n-provider";
import { CatalogHero, CatalogSortControl } from "./catalog-list-ui";

import { markLibraryCard, useLibraryLocation, useLibraryPosition } from "./use-library-location";

const creatorSortFields: CatalogSortField[] = [...coreCatalogSortFields, "relevance", "name"];

export function CreatorCatalog() {
  const { ready, token, user } = useAuthSnapshot();
  return <CreatorCatalogSession key={`${user?.id || "guest"}:${token}`} ready={ready} token={token} />;
}

function CreatorCatalogSession({ ready, token }: { ready: boolean; token: string }) {
  const { t } = useI18n();
  const { user } = useAuthSnapshot();
  const {
    q: query,
    kind: requested,
    sort,
    order: sortDirection,
    target,
    change,
  } = useLibraryLocation(creatorSortFields, "name");
  const kind = requested === "team" || requested === "author" ? requested : "";
  const setKind = (kind: string) => change({ kind });
  const [counts, setCounts] = useState({ author: 0, team: 0 });
  const loadPage = useCallback(
    async (cursor: string, signal: AbortSignal) => {
      const result = await loadCreatorPage<CreatorSummary>(
        (path, requestSignal) => apiRequest(path, { signal: requestSignal }, token || undefined),
        { limit: 48, kind, query, sort, order: sortDirection },
        cursor,
        signal,
      );
      if (!signal.aborted) {
        if (result.counts) setCounts(result.counts);
        else if (!kind && !cursor)
          setCounts({
            author: result.items.filter((item) => item.kind === "author").length,
            team: result.items.filter((item) => item.kind === "team").length,
          });
      }
      return result;
    },
    [kind, query, sort, sortDirection, token],
  );
  const { page, pageNumber, error, refresh, loadMore, loading, loadingMore } = useCursorCollection({
    scope: JSON.stringify([kind, query, sort, sortDirection, token]),
    ready,
    retainOnResume: true,
    debounceMs: 180,
    loadPage,
    mergeItems: mergeCreatorPageItems<CreatorSummary>,
  });
  useLibraryPosition(target, pageNumber, !loading && !loadingMore && !error && !!page, !!page?.nextCursor, loadMore);
  const items = page?.items ?? [];
  const message = error ? apiErrorMessage(error, t, t("creators.loadFailed")) : "";

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <CatalogHero
        actions={
          token ? (
            <Link className="button-primary focus-ring" href="/authors/new">
              + {t("creators.create")}
            </Link>
          ) : null
        }
        description={t("creators.description")}
        kicker={t("creators.kicker")}
        title={t("creators.title")}
      >
        <div className="grid gap-2 lg:grid-cols-[auto_minmax(260px,1fr)_minmax(280px,auto)]">
          <div className="flex h-12 overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--background)] p-1">
            <FilterButton active={kind === ""} onClick={() => setKind("")}>
              {t("creators.allKinds")}
            </FilterButton>
            <FilterButton active={kind === "author"} onClick={() => setKind("author")}>
              {t("creators.kinds.author")} {counts.author}
            </FilterButton>
            <FilterButton active={kind === "team"} onClick={() => setKind("team")}>
              {t("creators.kinds.team")} {counts.team}
            </FilterButton>
          </div>
          <input
            aria-label={t("creators.searchPlaceholder")}
            type="search"
            className="field h-12"
            value={query}
            placeholder={t("creators.searchPlaceholder")}
            onChange={(event) => change({ q: event.target.value })}
          />
          <CatalogSortControl
            className="min-h-12 lg:flex-nowrap"
            direction={sortDirection}
            field={sort}
            fields={creatorSortFields}
            onDirectionChange={(order) => change({ order })}
            onFieldChange={(sort) => change({ sort })}
          />
        </div>
      </CatalogHero>

      <section className="mx-auto max-w-7xl px-4 py-6">
        {message ? (
          <div className="mt-4 rounded-lg border border-[var(--red)] p-4 font-bold text-[var(--red)]">
            <p role="alert">{message}</p>
            <button
              className="button-secondary focus-ring mt-3"
              type="button"
              disabled={loading || loadingMore}
              onClick={page ? loadMore : refresh}
            >
              {t("common.retry")}
            </button>
          </div>
        ) : null}
        {loading ? <p className="py-16 text-center font-bold text-[var(--muted)]">{t("common.loading")}</p> : null}
        {!loading && !message && !items.length ? (
          <p className="py-16 text-center text-[var(--muted)]">{t("creators.noResults")}</p>
        ) : null}
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((creator) => (
            <Link
              className="focus-ring group flex min-w-0 gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-lg"
              id={"card-" + creator.publicId}
              onClick={() => markLibraryCard("/authors", creator.publicId, user?.id)}
              href={creatorHref(creator)}
              key={creator.publicId}
            >
              <CreatorIdentityAvatar creator={creator} size="catalog" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-lg font-black group-hover:text-[var(--accent)]">{creator.name}</span>
                  {creator.claimed ? (
                    <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-bold text-[var(--accent)]">
                      {t("creators.claimed")}
                    </span>
                  ) : null}
                  {creator.reviewStatus && creator.reviewStatus !== "approved" ? (
                    <span className="rounded-md bg-[var(--panel-subtle)] px-2 py-0.5 text-xs font-bold">
                      {t(`creators.reviewStatuses.${creator.reviewStatus}`)}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block font-mono text-xs text-[var(--muted)]">{creator.publicId}</span>
                <span className="mt-4 block text-sm font-semibold text-[var(--muted)]">
                  {t(`creators.kinds.${creator.kind}`)} · {t("creators.workCount", { count: creator.workCount })}
                </span>
              </span>
            </Link>
          ))}
        </div>
        {page?.nextCursor ? (
          <button
            className="button-secondary focus-ring mt-5 w-full"
            disabled={loadingMore}
            type="button"
            onClick={() => void loadMore()}
          >
            {loadingMore ? t("common.loading") : t("creators.loadMore")}
          </button>
        ) : null}
      </section>
    </main>
  );
}

function FilterButton({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className={`focus-ring whitespace-nowrap rounded-md px-4 py-2 text-sm font-black ${active ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)] hover:bg-[var(--panel-subtle)]"}`}
      type="button"
      onClick={onClick}
    >
      {children}
    </button>
  );
}
