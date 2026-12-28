"use client";

import { CreatorIdentityAvatar } from "./creator-identity";
import { apiErrorMessage } from "../_lib/api-error.mts";

import Link from "next/link";
import { useCallback, useState } from "react";
import { apiRequest } from "../_lib/api";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { type CatalogSortField, coreCatalogSortFields } from "../_lib/catalog-sort";
import { CreatorSummary, creatorHref } from "../_lib/community-api";
import { useCursorCollection } from "./use-cursor-collection";
import { loadCreatorPage, mergeCreatorPageItems } from "../_lib/creator-pagination.mts";
import { useI18n } from "../_lib/i18n-provider";
import { CatalogHero, CatalogLoginLink, CatalogSortControl } from "./catalog-list-ui";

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
        actions={user
          ? hasPermission(user, "creator.create") && <Link className="button-primary" href="/authors/new">{t("creators.create")}</Link>
          : <CatalogLoginLink nextPath="/authors/new" />}
        description={t("creators.description")}
        kicker={t("creators.kicker")}
        title={t("creators.title")}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--panel-subtle)] p-1">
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
            className="field flex-[1_1_16rem] self-center" name="q" autoComplete="off" spellCheck={false}
            value={query}
            placeholder={t("browse.searchHint")}
            onChange={(event) => change({ q: event.target.value })}
          />
          <CatalogSortControl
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
              className="focus-ring group flex min-w-0 gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 interactive-card hover:border-[var(--accent)]"
              id={"card-" + creator.publicId}
              onClick={() => markLibraryCard("/authors", creator.publicId, user?.id)}
              href={creatorHref(creator)}
              key={creator.publicId}
            >
              <CreatorIdentityAvatar creator={creator} size="catalog" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[length:var(--type-card)] font-bold group-hover:text-[var(--accent)]">{creator.name}</span>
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
      className={`focus-ring min-h-[var(--target)] rounded-lg px-3 text-sm font-semibold tabular-nums ${active ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)] hover:bg-[var(--panel-subtle)]"}`}
      type="button"
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
