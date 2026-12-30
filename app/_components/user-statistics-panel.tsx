"use client";

import Link from "next/link";
import { ProgressBar } from "./ui/progress-bar";
import { useSearchParams } from "next/navigation";
import { updateLocation } from "../_lib/page-location.mts";
import { useCallback, useState } from "react";
import { statisticsCache } from "../_lib/statistics-cache.mts";
import { useSectionData } from "./use-section-data";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import type { UserLevelSummary } from "../_lib/user-api";

type ActivityStatistics = {
  actionCount: number;
  viewCount: number;
  editCount: number;
  createCount: number;
  deleteCount: number;
  markdownAddedBytes: number;
  markdownDeletedBytes: number;
  markdownChangedBytes: number;
  markdownNetBytes: number;
  activeDays: number;
  actionCounts: Record<string, number>;
  firstActivityAt?: string;
  lastActivityAt?: string;
  lastEditAt?: string;
  lastCommentAt?: string;
};

type UserStatistics = {
  userId: string;
  range: string;
  full: boolean;
  registeredDays: number;
  lastLoginAt?: string;
  totalActiveDays: number;
  recent7ActiveDays: number;
  recent30ActiveDays: number;
  currentActiveStreak: number;
  longestActiveStreak: number;
  cumulative?: ActivityStatistics;
  selectedRange?: ActivityStatistics;
  contentCreation: Array<{ contentType: string; total: number; existing: number; approved: number; pending: number; rejected: number }>;
  editReviews?: { total: number; approved: number; pending: number; rejected: number; other: number; editedObjectCount: number; revisionCount: number; lastEditAt?: string };
  community: {
    comments: number; replies: number; acceptedAnswers: number; likesGiven: number; likesReceived: number;
    favorites: number; followers: number; following: number; reports: number; effectiveReports: number;
    hiddenOrDeletedComments: number; lastCommentAt?: string;
  };
  level: UserLevelSummary;
  experienceSources?: Record<string, number>;
};

const ranges = ["all", "7d", "30d", "90d", "1y"] as const;

function createCache() { return statisticsCache<UserStatistics, ActivityStatistics>(); }
const counters = ["total", "existing", "approved", "pending", "rejected"] as const;

export function UserStatisticsPanel({ token }: { token: string }) {
  const { t } = useI18n();
  const [cache] = useState(createCache);
  const query = useSearchParams();
  const range = ranges.find(value => value === query.get("statsRange")) ?? "all";
  return <section className="grid gap-4">
    <div className="surface flex flex-wrap items-center justify-between gap-3 rounded-lg p-4">
      <div><h2 className="text-xl font-black">{t("user.statistics")}</h2><p className="text-sm text-[var(--muted)]">{t("user.statisticsDescription")}</p></div>
      <label className="text-sm font-semibold">{t("user.statisticsRange")} <select className="field ml-2 w-auto" value={range} onChange={(event) => updateLocation({ statsRange: event.target.value })}>{ranges.map(value => <option key={value} value={value}>{t(`user.statisticsRanges.${value}`)}</option>)}</select></label>
    </div>
    <StatisticsRange cache={cache} key={range} range={range} token={token} />
  </section>;
}

function StatisticsRange({ token, range, cache }: { token: string; range: string; cache: ReturnType<typeof createCache> }) {
  const { locale, t } = useI18n();
  const { data: statistics, error, loading, refresh } = useSectionData(useCallback(async (signal: AbortSignal) => {
    const cached = cache.get(range);
    if (cached) return cached;
    const value = await apiRequest<UserStatistics>(`/api/v1/users/me/statistics?range=${range}`, { signal }, token);
    signal.throwIfAborted();
    if (value.range !== range) throw new Error(t("user.statisticsLoadFailed"));
    cache.put(value);
    return value;
  }, [cache, range, t, token]));
  if (error) return <div className="surface flex flex-wrap items-center gap-3 p-4" role="alert">
    {error instanceof Error ? error.message : t("user.statisticsLoadFailed")}
    <button className="button-secondary focus-ring" onClick={() => void refresh()} type="button">{t("common.retry")}</button>
  </div>;
  if (!statistics) return <p className="surface p-6" role="status">{t("common.loading")}</p>;
  const selected = statistics.selectedRange ?? (range === "all" ? statistics.cumulative : undefined);
  const { level } = statistics;
  const highest = level.level > 0 && level.experienceToNextLevel === 0;
  return <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-black">{t("user.statisticsOverview")} · {t(`user.statisticsRanges.${range}`)}</h2>
        <button type="button" className="button-secondary focus-ring" disabled={loading} onClick={() => { cache.clear(); void refresh(); }}>{t("common.refresh")}</button>
      </div>
      <StatisticsSection title={t("user.activityStatistics")}>
        <Metric label={t("user.totalOperations")} value={number(selected?.actionCount, locale)} />
        <Metric label={t("user.totalEdits")} value={number(selected?.editCount, locale)} />
        <Metric label={t("user.activeDays")} value={number(selected?.activeDays, locale)} />
        <Metric label={t("user.createdContent")} value={number(selected?.createCount, locale)} />
      </StatisticsSection>

      <StatisticsSection title={t("user.editContribution")}>
        <Metric label={t("user.changedBytes")} value={number(selected?.markdownChangedBytes, locale)} />
        <Metric label={t("user.addedBytes")} value={number(selected?.markdownAddedBytes, locale)} />
        <Metric label={t("user.deletedBytes")} value={number(selected?.markdownDeletedBytes, locale)} />
        <Metric label={t("user.netBytes")} value={number(selected?.markdownNetBytes, locale)} />
      </StatisticsSection>
      <h2 className="text-lg font-black">{t("social.lifetime")}</h2>
      <StatisticsSection title={t("user.editContribution")}>
        <Metric label={t("user.approvedEdits")} value={number(statistics.editReviews?.approved, locale)} />
        <Metric label={t("user.rejectedEdits")} value={number(statistics.editReviews?.rejected, locale)} />
        <Metric label={t("user.editedObjects")} value={number(statistics.editReviews?.editedObjectCount, locale)} />
        <Metric label={t("user.revisionsCreated")} value={number(statistics.editReviews?.revisionCount, locale)} />
      </StatisticsSection>

      <section className="surface rounded-lg p-5">
        <h3 className="text-lg font-black">{t("user.contentCreationStatistics")}</h3>
        {statistics.contentCreation.length ? <>
          <p className="my-2">{t("user.createdContent")} · {number(statistics.contentCreation.reduce((sum, item) => sum + item.total, 0), locale)}</p>
          <div className="grid gap-2 sm:hidden">{statistics.contentCreation.map(item => (
            <details key={item.contentType} className="rounded border border-[var(--line)] p-3">
              <summary className="focus-ring cursor-pointer font-bold">{t(`user.statisticsContentTypes.${item.contentType}`)} · {number(item.total, locale)}</summary>
              <dl>{counters.map(key => <div className="mt-2 flex justify-between" key={key}><dt>{t(`user.${key}`)}</dt><dd>{number(item[key], locale)}</dd></div>)}</dl>
            </details>
          ))}</div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[640px] text-right text-sm tabular-nums">
              <thead><tr><th className="sticky left-0 bg-[var(--panel)] p-2 text-left">{t("user.contentType")}</th>{counters.map(key => <th key={key}>{t(`user.${key}`)}</th>)}</tr></thead>
              <tbody>{statistics.contentCreation.map(item => <tr className="border-t border-[var(--line)]" key={item.contentType}>
                <th scope="row" className="sticky left-0 bg-[var(--panel)] p-2 text-left">{t(`user.statisticsContentTypes.${item.contentType}`)}</th>
                {counters.map(key => <td key={key}>{number(item[key], locale)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        </> : <p className="mt-4 text-sm text-[var(--muted)]">{t("user.noStatistics")}</p>}
      </section>

      <details className="grid gap-3">
        <summary className="focus-ring cursor-pointer font-bold">{t("user.communityInteraction")} · {t("user.activityStatistics")}</summary>
      <StatisticsSection title={t("user.communityInteraction")}>
        <Metric label={t("user.commentsPublished")} value={number(statistics.community.comments, locale)} />
        <Metric label={t("user.repliesPublished")} value={number(statistics.community.replies, locale)} />
        <Metric label={t("user.acceptedAnswers")} value={number(statistics.community.acceptedAnswers, locale)} />
        <Metric label={t("user.likesReceived")} value={number(statistics.community.likesReceived, locale)} />
        <Metric label={t("user.favoritesCount")} value={number(statistics.community.favorites, locale)} />
        <Metric label={t("user.hiddenComments")} value={number(statistics.community.hiddenOrDeletedComments, locale)} />
      </StatisticsSection>

      <StatisticsSection title={t("user.activityStatistics")}>
        <Metric label={t("user.registeredDays")} value={number(statistics.registeredDays, locale)} />
        <Metric label={t("user.totalActiveDays")} value={number(statistics.totalActiveDays, locale)} />
        <Metric label={t("user.recent7ActiveDays")} value={number(statistics.recent7ActiveDays, locale)} />
        <Metric label={t("user.recent30ActiveDays")} value={number(statistics.recent30ActiveDays, locale)} />
        <Metric label={t("user.currentStreak")} value={number(statistics.currentActiveStreak, locale)} />
        <Metric label={t("user.longestStreak")} value={number(statistics.longestActiveStreak, locale)} />
      </StatisticsSection>
      </details>

      <section className="surface p-5 wrap-anywhere tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold">{t("user.levelAndExperience")}</h3>
            <p className="text-sm text-[var(--muted)]">{t("user.levelShort", { level: level.level })}</p>
          </div>
          <strong className="text-xl">{level.experience.toLocaleString(locale)} XP</strong>
        </div>
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
          <ProgressBar label={t("user.levelAndExperience")} value={highest ? 100 : level.progressPercent} />
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm text-[var(--muted)]">
          {!highest && <span>{level.experienceInLevel.toLocaleString(locale)} / {(level.experienceInLevel + level.experienceToNextLevel).toLocaleString(locale)} XP</span>}
          <span>{highest ? t("user.highestLevel") : t("user.experienceToNext", { count: level.experienceToNextLevel.toLocaleString(locale) })}</span>
          <span>{t("user.lifetimeExperience")} · {level.lifetimeExperience.toLocaleString(locale)} XP</span>
        </div>
        <Link className="target-link mt-2 text-sm font-semibold text-[var(--accent)] hover:underline" href="/permissions/compare" prefetch={false}>
          {t("user.compareLevels")}
        </Link>
      </section>
  </>;
}

function StatisticsSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="surface rounded-lg p-5"><h3 className="text-lg font-black">{title}</h3><div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">{children}</div></section>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-[var(--line)] min-w-0 bg-[var(--panel-subtle)] p-3 [overflow-wrap:anywhere]"><strong className="block text-lg sm:text-2xl">{value}</strong><span className="mt-1 block text-xs font-semibold text-[var(--muted)]">{label}</span></div>;
}

function number(value: number | undefined, locale: string) {
  return value === undefined ? "—" : value.toLocaleString(locale);
}
