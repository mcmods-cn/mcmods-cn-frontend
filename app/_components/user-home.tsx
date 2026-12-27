"use client";

import { SectionNav } from "./ui/section-nav";
import Link from "next/link";
import { Icon } from "./ui/icon";
import { useSearchParams } from "next/navigation";
import { Activity, useCallback, useState } from "react";
import { retryAuthentication, useAuthSnapshot } from "../_lib/auth";
import { useSectionData } from "./use-section-data";
import { SectionStatus } from "./section-status";
import { FavoriteCollectionsPanel } from "./favorite-collections-panel";
import { UserFilesPanel } from "./user-files-panel";
import { UserSettingsPanel, useNotificationSettings, type ProfileSettings } from "./user-settings-panel";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import type { AITokenBalance } from "../_lib/user-api";
import { UserEconomyPanel } from "./user-economy-panel";
import { UserPlayerProfilesPanel } from "./user-player-profiles-panel";
import { UserCommentWatchesPanel } from "./user-comment-watches-panel";
import { UserDraftsPanel } from "./user-drafts-panel";
import { UserProfileOverview } from "./user-profile-overview";
import { UserAvatar } from "./user-avatar";
import { UserStatisticsPanel } from "./user-statistics-panel";
import { ProjectFollowsPanel } from "./project-follows-panel";

type UserOverview = {
  followers: number;
  following: number;
  blocked: number;
  aiBalance: AITokenBalance;
};

export function UserHome() {
  const { generation, token, user } = useAuthSnapshot();
  return <UserHomeSession key={`${generation}:${user?.id || "guest"}:${token || "guest"}`} />;
}

function UserHomeSession() {
  const { locale, t } = useI18n();
  const { ready, error, token, user } = useAuthSnapshot();
  const searchParams = useSearchParams();
  const activeSection = accountSection(searchParams.get("section") || searchParams.get("tab"));
  const [visited, setVisited] = useState([activeSection]);
  if (!visited.includes(activeSection)) setVisited([...visited, activeSection]);
  const settings = useSectionData(useCallback((signal: AbortSignal) =>
    apiRequest<ProfileSettings>("/api/v1/users/me/profile-settings", { signal }, token), [token]), !!token);
  const metrics = useSectionData(useCallback((signal: AbortSignal) =>
    apiRequest<UserOverview>("/api/v1/users/me/overview", { signal }, token), [token]), !!token);
  const notifications = useNotificationSettings(token, visited.includes("settings"));
  const profile = settings.data;
  const overview = metrics.data;
  const previewClass = "button-secondary focus-ring min-h-9 shrink-0 gap-1.5 px-2.5 py-1 text-xs";
  const previewLabel = <><Icon name="eye" size={16} /><span className="max-sm:sr-only">{t("user.previewAsVisitor")}</span></>;

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <section className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-4 py-6">
        {!ready ? <p role="status">{t("common.loading")}</p> : error && !user ? <SectionStatus loading={false} error={t("site.authTemporarilyUnavailable")} retry={() => void retryAuthentication()} /> : !user ? (
          <div className="surface rounded-lg p-6">
            <h1 className="text-2xl font-bold">{t("user.loginRequiredTitle")}</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">{t("user.loginRequiredDescription")}</p>
            <Link className="button-primary focus-ring mt-4 inline-flex" href={`/login?next=${encodeURIComponent(`/user?${searchParams}`)}`}>
              {t("user.goLogin")}
            </Link>
          </div>
        ) : (
          <>
            <div
              className="surface relative p-4 sm:p-6"
              style={profile?.profileBackgroundUrl ? {
                backgroundImage: `url("${profile.profileBackgroundUrl.replaceAll('"', "%22")}")`,
                backgroundPosition: "center",
                backgroundSize: "cover",
              } : undefined}
            >
              {profile?.profileBackgroundUrl ? (
                <div className="absolute inset-0 rounded-xl bg-[var(--background)] opacity-80" aria-hidden="true" />
              ) : null}
              <div className="relative z-10 flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-4">
                  <UserAvatar avatarUrl={profile?.avatarUrl ?? user.avatarUrl} className="rounded-lg" onlineStatus={profile?.onlineStatus ?? "hidden"} size={80} username={user.username} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--accent)]">{t("user.title")}</p>
                    <h1 className="truncate text-2xl font-bold">{user.username}</h1>
                    <p className="mt-2 wrap-anywhere text-sm tabular-nums text-[var(--muted)]">ID {profile?.publicId || user.id}</p>
                  </div>
                </div>
                {profile?.publicId ? <Link className={previewClass} href={`/user/${encodeURIComponent(profile.publicId)}?preview=1`}>
                  {previewLabel}
                </Link> : <button className={previewClass} disabled type="button">{previewLabel}</button>}
              </div>
              <div className="relative z-10 mt-3 grid grid-cols-2 border-t border-[var(--line)] pt-2 tabular-nums sm:grid-cols-4">
                <AccountMetric href={profile?.publicId ? `/user/${encodeURIComponent(profile.publicId)}/following` : undefined} label={t("user.myFollowing")} value={overview ? formatTokenCount(overview.following, locale) : "-"} />
                <AccountMetric className="sm:border-l sm:border-[var(--line)]" href={profile?.publicId ? `/user/${encodeURIComponent(profile.publicId)}/followers` : undefined} label={t("user.myFollowers")} value={overview ? formatTokenCount(overview.followers, locale) : "-"} />
                <AccountMetric className="sm:border-x sm:border-[var(--line)]" href={profile?.publicId ? `/user/${encodeURIComponent(profile.publicId)}/blocked` : undefined} label={t("user.myBlocked")} value={overview ? formatTokenCount(overview.blocked, locale) : "-"} />
                <AIBalanceMetric balance={overview?.aiBalance ?? null} locale={locale} />
              </div>
            </div>

            <div className="surface min-w-0">
              <SectionNav label={t("user.accountSections")} active={activeSection} previous={t("common.previous")} next={t("common.next")}>
              {accountSections.map(({ id, label }) => (
                <Link
                  aria-current={activeSection === id ? "page" : undefined}
                  key={id}
                  href={`/user?section=${id}`}
                  scroll={false}
                  onNavigate={event => {
                    // Keep the account session mounted across same-page section changes.
                    if (window.location.pathname !== "/user") return;
                    event.preventDefault();
                    if (activeSection !== id) window.history.pushState(null, "", `/user?section=${id}`);
                  }}
                >{t(label)}</Link>
              ))}
              </SectionNav>
            </div>
            <SectionStatus {...settings} retry={settings.refresh} />
            <SectionStatus {...metrics} retry={metrics.refresh} />
            {visited.map(id => <Activity key={id} mode={activeSection === id ? "visible" : "hidden"}>
              {{
                "overview": <UserProfileOverview token={token} userId={profile?.publicId || user.id} />,
                "statistics": <UserStatisticsPanel token={token} />,
                "settings": <UserSettingsPanel notifications={notifications} profile={profile} commit={settings.commit} refresh={settings.refresh} />,
                "drafts": <UserDraftsPanel token={token} />,
                "favorites": <FavoriteCollectionsPanel token={token} />,
                "project-follows": <ProjectFollowsPanel token={token} />,
                "comment-watches": <UserCommentWatchesPanel token={token} />,
                "files": <UserFilesPanel token={token} />,
                "economy": <UserEconomyPanel token={token} user={user} onBackgroundChange={url => { if (profile) settings.commit({ ...profile, profileBackgroundUrl: url }); else void settings.refresh(); }} />,
                "players": <UserPlayerProfilesPanel user={user} token={token} />,
              }[id]}
            </Activity>)}
          </>
        )}
      </section>
    </main>
  );
}

const accountSections = [
  { id: "overview", label: "user.overview" },
  { id: "statistics", label: "user.statistics" },
  { id: "settings", label: "user.settings" },
  { id: "drafts", label: "drafts.title" },
  { id: "favorites", label: "favorites.title" },
  { id: "project-follows", label: "projectFollows.title" },
  { id: "comment-watches", label: "commentWatches.title" },
  { id: "files", label: "user.fileManager" },
  { id: "economy", label: "user.economyAndProgression" },
  { id: "players", label: "skins.playerProfiles" },
] as const;

function accountSection(value: string | null) {
  return accountSections.find(({ id }) => id === value)?.id ?? "overview";
}

function AccountMetric({ className = "", href, label, value }: { className?: string; href?: string; label: string; value: string }) {
  const content = (
    <>
      <div className="text-sm font-semibold text-[var(--muted)]">{label}</div>
      <div className="mt-1 text-lg font-bold sm:text-xl">{value}</div>
    </>
  );
  if (href) return <Link className={`focus-ring min-w-0 px-2 py-2 [overflow-wrap:anywhere] sm:px-3 hover:bg-[var(--panel-subtle)] hover:text-[var(--accent)] ${className}`} href={href}>{content}</Link>;
  return <div className={`min-w-0 px-2 py-2 [overflow-wrap:anywhere] sm:px-3 ${className}`}>{content}</div>;
}

function AIBalanceMetric({ balance, locale }: { balance: AITokenBalance | null; locale: string }) {
  const { t } = useI18n();
  const consumed = balance ? balance.usedTokens + balance.reservedTokens : 0;
  const percent = !balance || balance.unlimited || balance.limitTokens <= 0 ? 0 : Math.min(100, Math.round((consumed / balance.limitTokens) * 100));
  return (
    <div className="min-w-0 px-2 py-2 [overflow-wrap:anywhere] sm:px-3">
      <div className="text-sm font-semibold text-[var(--muted)]">{t("user.todayAITokenBalance")}</div>
      <div className="mt-1 text-lg font-bold sm:text-xl text-[var(--accent)]">
        {!balance ? "-" : balance.unlimited ? t("user.unlimited") : formatTokenCount(balance.remainingTokens, locale)}
      </div>
      {balance ? (
        <>
          {!balance.unlimited ? (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
              <div className="ui-progress" role="progressbar" aria-label={t("user.todayAITokenBalance")} aria-valuenow={percent} style={{ transform: `scaleX(${percent / 100})` }} />
            </div>
          ) : null}
          <div className="mt-2 text-xs text-[var(--muted)]">
            {t("user.aiTokenUsage", { used: formatTokenCount(balance.usedTokens, locale), reserved: formatTokenCount(balance.reservedTokens, locale) })}
          </div>
        </>
      ) : null}
    </div>
  );
}

function formatTokenCount(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(Math.max(0, value));
}
