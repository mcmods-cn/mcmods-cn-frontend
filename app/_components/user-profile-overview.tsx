"use client";

import { contentPath } from "../_lib/navigation";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState } from "react";
import { FavoritePages } from "./favorite-pages";
import { useHistoryPage } from "./use-history-page";
import { useSectionData } from "./use-section-data";
import { SectionStatus } from "./section-status";
import { apiRequest } from "../_lib/api";
import { favoriteItemHref, FavoriteCollectionItem, loadPublicFavoriteCollections, loadPublicFavoriteItems } from "../_lib/favorite-api";
import { useI18n } from "../_lib/i18n-provider";
import { CatalogResourceIconValue } from "./catalog-resource-icon";

type ShowcaseItem = {
  entityType: string;
  publicId: string;
  name: string;
  summary: string;
  iconUrl: string;
  href: string;
  roles: string[];
  updatedAt: string;
};

type ContributionActivity = {
  id: string;
  entityType: string;
  action: "created" | "edited";
  name: string;
  href: string;
  occurredAt: string;
};

type ContributionsPayload = {
  year: number;
  from: string;
  to: string;
  total: number;
  days: Array<{ date: string; count: number }>;
  years: number[];
  recentActivity: ContributionActivity[];
  recentActivityTruncated: boolean;
};

const sections = ["claimedAuthors", "developerProjects", "editorProjects", "uploads", "posts"] as const;
type ShowcaseSectionKey = (typeof sections)[number];

type ShowcasePayload = {
  claimedAuthors: ShowcaseItem[];
  developerProjects: ShowcaseItem[];
  editorProjects: ShowcaseItem[];
  uploads: ShowcaseItem[];
  posts: ShowcaseItem[];
  pages?: Record<ShowcaseSectionKey, { hasMore: boolean; nextCursor: string }>;
  contributions: ContributionsPayload;
};

type Owner = { userId: string; token?: string };

export function UserProfileOverview(props: Owner) {
  return <Overview key={JSON.stringify([props.userId, props.token])} {...props} />;
}

function Overview({ userId, token }: Owner) {
  const { t } = useI18n();
  const endpoint = `/api/v1/users/${encodeURIComponent(userId)}/showcase`;
  const data = useSectionData(useCallback((signal: AbortSignal) => apiRequest<ShowcasePayload>(endpoint, { signal }, token), [endpoint, token]));
  const showcase = data.data;
  const [chosen, setChosen] = useState("");
  const folders = useHistoryPage(true, useCallback((cursor, signal) => loadPublicFavoriteCollections(userId, token, cursor, signal), [userId, token]), t("favorites.loadFailed"));
  const collections = folders.committed?.items ?? [];
  const selected = collections.find(item => item.id === chosen) ?? collections[0];
  const [year, setYear] = useState<number>();
  const years = useSectionData(useCallback((signal: AbortSignal) => apiRequest<ContributionsPayload>(
    `/api/v1/users/${encodeURIComponent(userId)}/contributions?year=${year}`, { signal }, token), [userId, token, year]), year !== undefined);

  return <div className="grid min-w-0 grid-cols-1 gap-4">
    <SectionStatus {...data} retry={data.refresh} />
    {showcase && (sections.some(key => showcase[key]?.length)
      ? sections.map(key => showcase[key]?.length ? <ShowcaseSection key={key} section={key} initial={showcase} endpoint={endpoint} token={token} /> : null)
      : <p className="surface p-4 text-sm">{t("social.noWorks")}</p>)}
    {(folders.loading || folders.message || selected || folders.hasPagination) && <section className="surface min-w-0 p-5">
      <h2 className="text-xl font-black">{t("favorites.publicCollections")}</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">{t("favorites.publicCollectionsDescription")}</p>
      {selected && <select aria-label={t("favorites.publicCollections")} disabled={folders.loading} className="field mt-2 w-full sm:max-w-xs" value={selected.id} onChange={event => setChosen(event.target.value)}>
        {collections.map(item => <option key={item.id} value={item.id}>{item.isDefault ? t("favorites.defaultFolder") : item.name}</option>)}
      </select>}
      <FavoritePages pages={folders} />
      {selected && <PublicItems key={selected.id} userId={userId} token={token} folderId={selected.id} />}
    </section>}
    {!!years.error && <SectionStatus {...years} retry={years.refresh} />}
    {showcase?.contributions && <ContributionHeatmap contribution={years.data ?? showcase.contributions}
      loading={years.loading} message="" onYearChange={setYear} />}
  </div>;
}

function PublicItems({ userId, token, folderId }: Owner & { folderId: string }) {
  const { t } = useI18n();
  const pages = useHistoryPage(true, useCallback((cursor, signal) =>
    loadPublicFavoriteItems(userId, folderId, token, cursor, signal), [userId, folderId, token]), t("favorites.loadFailed"));
  return <>
    {pages.page && (pages.page.items.length ? <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {pages.page.items.map(item => <FavoriteCard item={item} key={item.entityType + item.entityPublicId} />)}
    </div> : <p className="mt-4">{t("favorites.empty")}</p>)}
    <FavoritePages pages={pages} />
  </>;
}

function ShowcaseSection({ section, initial, endpoint, token }: { section: ShowcaseSectionKey; initial: ShowcasePayload; endpoint: string; token?: string }) {
  const { t } = useI18n();
  const [items, setItems] = useState(initial[section]);
  const [page, setPage] = useState(initial.pages?.[section]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef(false);

  async function append() {
    if (!page?.nextCursor || request.current) return;
    request.current = true;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ [section + "Cursor"]: page.nextCursor });
      const next = await apiRequest<ShowcasePayload>(endpoint + "?" + params, {}, token);
      setItems(current => [...new Map([...current, ...next[section]].map(item => [item.entityType + item.publicId, item])).values()]);
      setPage(next.pages?.[section]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("user.showcaseLoadFailed"));
    } finally {
      request.current = false;
      setLoading(false);
    }
  }

  return <section className="surface min-w-0 p-5">
    <h2 className="text-xl font-black">{t(section === "posts" ? "user.communityPosts" : "user." + section)}</h2>
    <p className="mt-1 text-sm text-[var(--muted)]">{t("user." + section + "Description")}</p>
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">{items.map(item => <ShowcaseCard item={item} key={item.entityType + item.publicId} />)}</div>
    {error && <p role="alert">{error}</p>}
    {page?.hasMore && page.nextCursor && <button className="button-secondary focus-ring mt-2" type="button" disabled={loading} onClick={append}>{t(error ? "common.retry" : "social.more")}</button>}
  </section>;
}

function ShowcaseCard({ item }: { item: ShowcaseItem }) {
  const { t } = useI18n();
  const href = contentPath(item.href);
  const body = <>
      <CatalogResourceIconValue className="h-14 w-14" fallbackName={item.name} value={item.iconUrl} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <strong className="min-w-0 truncate text-[var(--accent)]">{item.name}</strong>
          <small className="rounded-full bg-[var(--panel-subtle)] px-2 py-1 font-bold text-[var(--muted)]">{entityTypeLabel(item.entityType, t)}</small>
        </span>
        {item.summary ? <span className="mt-2 line-clamp-2 block text-sm leading-6 text-[var(--muted)]">{item.summary}</span> : null}
        <span className="mt-3 flex flex-wrap gap-2">{item.roles.map((role) => <small className="rounded-full border border-[var(--line)] px-2 py-1 font-bold" key={role}>{roleLabel(role, t)}</small>)}</span>
      </span>
    </>;
  return href ? <Link className="focus-ring flex min-w-0 gap-4 rounded-lg border border-[var(--line)] p-4 interactive-card hover:border-[var(--accent)]" href={href}>{body}</Link>
    : <div className="flex min-w-0 gap-4 p-4">{body}</div>;
}

function FavoriteCard({ item }: { item: FavoriteCollectionItem }) {
  const name = item.metadata.primaryName || item.metadata.secondaryName || item.metadata.title || item.entityPublicId;
  return <Link className="focus-ring flex min-w-0 items-center gap-3 rounded-lg border border-[var(--line)] p-3 hover:border-[var(--accent)]" href={favoriteItemHref(item)}><CatalogResourceIconValue className="h-11 w-11" fallbackName={name} value={item.metadata.iconUrl || ""} /><span className="min-w-0"><strong className="block truncate">{name}</strong><small className="mt-1 block truncate text-[var(--muted)]">{item.entityPublicId}</small></span></Link>;
}

function ContributionHeatmap({ contribution, loading, message, onYearChange }: {
  contribution: ContributionsPayload;
  loading: boolean;
  message: string;
  onYearChange: (year: number) => void;
}) {
  const { locale, t } = useI18n();
  const cells = useMemo(() => contributionCells(contribution), [contribution]);
  const active = cells.filter((cell) => cell.count > 0);
  const formatter = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }), [locale]);
  const monthLabels = useMemo(() => contributionMonthLabels(contribution, locale), [contribution, locale]);
  const activityGroups = useMemo(() => groupContributionActivities(contribution.recentActivity, locale), [contribution.recentActivity, locale]);
  const weekCount = Math.ceil(cells.length / 7);
  const chartWidth = Math.max(12, weekCount * 15 - 3);
  const currentYear = new Date().getUTCFullYear();
  const title = contribution.year === currentYear
    ? t("user.contributionsInLastYear", { count: contribution.total })
    : t("user.contributionsInYear", { count: contribution.total, year: contribution.year });
  const chartLabel = contribution.year === currentYear
    ? t("user.contributionChartLabel")
    : t("user.contributionChartLabelYear", { year: contribution.year });
  return (
    <section className="surface p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-xl font-black">{title}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("user.contributionsDescription")}</p>
        </div>
        <span className="text-xs font-bold text-[var(--muted)]">{contribution.from} – {contribution.to}</span>
      </div>
      <div className="mt-5 grid items-start gap-4 lg:grid-cols-[112px_minmax(0,1fr)]">
        <nav aria-label={t("user.contributionYears")} className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
          {contribution.years.map((year) => <button
            aria-pressed={year === contribution.year}
            className={`focus-ring min-w-24 rounded-lg px-3 py-2 text-left text-sm font-bold ${year === contribution.year ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--foreground)]"}`}
            disabled={loading}
            key={year}
            type="button"
            onClick={() => onYearChange(year)}
          >{year}</button>)}
        </nav>
        <div className="min-w-0">
          {message ? <p className="mb-3 rounded-lg border border-[var(--danger)] px-3 py-2 text-sm text-[var(--danger)]">{message}</p> : null}
          <div className={`overflow-x-auto pb-2 profile-opacity ${loading ? "opacity-50" : ""}`} role="region" aria-busy={loading} aria-label={chartLabel} tabIndex={0}>
            <div className="w-max">
              <div className="relative mb-2 h-5" style={{ width: `${chartWidth}px` }}>
                {monthLabels.map((month) => <span className="absolute top-0 whitespace-nowrap text-xs font-semibold text-[var(--muted)]" key={month.key} style={{ left: `${month.week * 15}px` }}>{month.label}</span>)}
              </div>
              <div className="grid w-max grid-flow-col grid-rows-7 gap-[3px]" style={{ gridAutoColumns: "12px" }}>
                {cells.map((cell) => {
                  if (cell.padding) return <span aria-hidden="true" className="h-3 w-3" key={cell.key} />;
                  const label = t("user.contributionDateLabel", { count: cell.count, date: formatter.format(dateFromKey(cell.date)) });
                  return <span aria-hidden="true" className={`h-3 w-3 rounded-sm ${contributionTone(cell.count)}`} key={cell.key} title={label} />;
                })}
              </div>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2 text-xs text-[var(--muted)]"><span>{t("user.less")}</span>{[0, 1, 3, 5, 8].map((count) => <span aria-hidden="true" className={`h-3 w-3 rounded-sm ${contributionTone(count)}`} key={count} />)}<span>{t("user.more")}</span></div>
        </div>
      </div>
      <div className="mt-8 border-t border-[var(--line)] pt-6">
        <h3 className="text-lg font-black">{t("user.recentContributionActivity")}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("user.recentContributionActivityDescription")}</p>
        {activityGroups.length ? <div className="mt-5 grid gap-6">{activityGroups.map((group) => <section key={group.key}>
          <div className="flex items-center gap-4"><h4 className="shrink-0 text-sm font-black">{group.label}</h4><span aria-hidden="true" className="h-px flex-1 bg-[var(--line)]" /></div>
          <div className="ml-3 mt-3 grid border-l-2 border-[var(--line)] pl-6">{group.items.map((item) => <ContributionActivityRow item={item} key={item.id} />)}</div>
        </section>)}</div> : <p className="mt-5 rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">{t("user.noRecentContributionActivity")}</p>}
        {contribution.recentActivityTruncated ? <p className="mt-3 text-xs text-[var(--muted)]">{t("user.recentContributionActivityTruncated")}</p> : null}
      </div>
      <ul className="sr-only">{active.map((cell) => <li key={cell.date}>{t("user.contributionDateLabel", { count: cell.count, date: formatter.format(dateFromKey(cell.date)) })}</li>)}</ul>
    </section>
  );
}

function ContributionActivityRow({ item }: { item: ContributionActivity }) {
  const { locale, t } = useI18n();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(item.occurredAt));
  const name = contentPath(item.href)
    ? <Link className="target-link font-bold text-[var(--accent)] hover:underline" href={contentPath(item.href)}>{item.name}</Link>
    : <strong>{item.name}</strong>;
  return <div className="relative grid gap-1 border-b border-[var(--line)] py-4 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
    <span aria-hidden="true" className="absolute -left-[35px] top-4 grid h-5 w-5 place-items-center rounded-full border-2 border-[var(--line)] bg-[var(--panel)] text-xs font-black text-[var(--accent)]">{item.action === "created" ? "+" : "✎"}</span>
    <p className="min-w-0 text-sm"><span>{t(item.action === "created" ? "user.contributionCreated" : "user.contributionEdited")}</span>{" "}{name}<span className="ml-2 text-xs text-[var(--muted)]">{entityTypeLabel(item.entityType, t)}</span></p>
    <time className="text-xs font-semibold text-[var(--muted)]" dateTime={item.occurredAt}>{date}</time>
  </div>;
}

function contributionCells(contribution: ShowcasePayload["contributions"]) {
  const counts = new Map(contribution.days.map((day) => [day.date, day.count]));
  const from = dateFromKey(contribution.from);
  const to = dateFromKey(contribution.to);
  const cells: Array<{ key: string; date: string; count: number; padding?: boolean }> = [];
  for (let index = 0; index < from.getUTCDay(); index += 1) cells.push({ key: `padding-${index}`, date: "", count: 0, padding: true });
  for (let cursor = from; cursor <= to; cursor = new Date(cursor.getTime() + 86_400_000)) {
    const date = cursor.toISOString().slice(0, 10);
    cells.push({ key: date, date, count: counts.get(date) || 0 });
  }
  return cells;
}

function contributionMonthLabels(contribution: ContributionsPayload, locale: string) {
  const formatter = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const from = dateFromKey(contribution.from);
  const to = dateFromKey(contribution.to);
  const padding = from.getUTCDay();
  const labels: Array<{ key: string; label: string; week: number }> = [];
  let previousMonth = -1;
  let dayIndex = 0;
  for (let cursor = from; cursor <= to; cursor = new Date(cursor.getTime() + 86_400_000)) {
    const month = cursor.getUTCMonth();
    if (month !== previousMonth) {
      labels.push({
        key: cursor.toISOString().slice(0, 7),
        label: formatter.format(cursor),
        week: Math.floor((padding + dayIndex) / 7),
      });
      previousMonth = month;
    }
    dayIndex += 1;
  }
  // The rolling year may start one day before the next month.
  const spaced: typeof labels = [];
  for (const entry of labels) {
    const prior = spaced.at(-1);
    if (prior && (entry.week - prior.week) * 15 < Math.max(45, prior.label.length * 9 + 6)) {
      if (spaced.length === 1) spaced[0] = entry;
      continue;
    }
    spaced.push(entry);
  }
  return spaced;
}

function groupContributionActivities(items: ContributionActivity[], locale: string) {
  const formatter = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const groups = new Map<string, { key: string; label: string; items: ContributionActivity[] }>();
  for (const item of items) {
    const date = new Date(item.occurredAt);
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    const group = groups.get(key) ?? { key, label: formatter.format(date), items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function dateFromKey(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

function contributionTone(count: number) {
  if (count <= 0) return "border border-[var(--line)] bg-[var(--panel-subtle)]";
  if (count === 1) return "bg-[color-mix(in_srgb,var(--accent)_35%,var(--panel))]";
  if (count <= 3) return "bg-[color-mix(in_srgb,var(--accent)_55%,var(--panel))]";
  if (count <= 6) return "bg-[color-mix(in_srgb,var(--accent)_75%,var(--panel))]";
  return "bg-[var(--accent)]";
}

const showcaseTypeAliases: Record<string, string> = {
  community_post: "communityPost",
  minecraft_server: "server",
  project_changelog: "changelog",
  recipe_type: "recipeType",
  recipe_template: "recipeTemplate",
  resource_pack: "resourcePack",
  shader_pack: "shaderPack",
};
const showcaseDirectTypes = new Set(["author", "mod", "modpack", "plugin", "map", "datapack", "addon", "blueprint", "skin", "tutorial", "issue", "news", "discussion", "resource", "recipe", "tag"]);

function entityTypeLabel(entityType: string, t: (key: string, params?: Record<string, string | number>) => string) {
  const key = showcaseTypeAliases[entityType] ?? (showcaseDirectTypes.has(entityType) ? entityType : "other");
  return t(`user.showcaseTypes.${key}`);
}

function roleLabel(role: string, t: (key: string, params?: Record<string, string | number>) => string) {
  return t(`user.showcaseRoles.${role}`);
}
