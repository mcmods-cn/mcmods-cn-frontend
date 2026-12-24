"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Activity, useCallback, useEffect, useRef, useState } from "react";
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
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (current && nav.current) {
      const rect = current.getBoundingClientRect();
      const box = nav.current.getBoundingClientRect();
      if (rect.left < box.left || rect.right > box.right) nav.current.scrollLeft += rect.left - box.left - (box.width - rect.width) / 2;
    }
  }, [activeSection, locale, user]);

  const settings = useSectionData(useCallback((signal: AbortSignal) =>
    apiRequest<ProfileSettings>("/api/v1/users/me/profile-settings", { signal }, token), [token]), !!token);
  const metrics = useSectionData(useCallback((signal: AbortSignal) =>
    apiRequest<UserOverview>("/api/v1/users/me/overview", { signal }, token), [token]), !!token);
  const notifications = useNotificationSettings(token, visited.includes("settings"));
  const profile = settings.data;
  const overview = metrics.data;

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
              className="surface relative overflow-hidden rounded-lg p-6"
              style={profile?.profileBackgroundUrl ? {
                backgroundImage: `url("${profile.profileBackgroundUrl.replaceAll('"', "%22")}")`,
                backgroundPosition: "center",
                backgroundSize: "cover",
              } : undefined}
            >
              {profile?.profileBackgroundUrl ? (
                <div className="absolute inset-0 bg-[var(--background)] opacity-80" aria-hidden="true" />
              ) : null}
              <div className="relative z-10 flex items-center gap-4">
                <UserAvatar avatarUrl={profile?.avatarUrl ?? user.avatarUrl} className="rounded-lg" onlineStatus={profile?.onlineStatus ?? "hidden"} size={80} username={user.username} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--accent)]">{t("user.title")}</p>
                  <h1 className="truncate text-2xl font-bold">{user.username}</h1>
                  <p className="mt-2 text-sm text-[var(--muted)]">ID {profile?.publicId || user.id}</p>
                </div>
              </div>
              <div className="relative z-10 mt-4 flex flex-wrap gap-2">
                <Link className="button-secondary focus-ring" href="/tools/playground">
                  {t("user.openPlayground")}
                </Link>
                {profile?.publicId ? <Link className="button-secondary focus-ring" href={`/user/${encodeURIComponent(profile.publicId)}?preview=1`}>
                  {t("user.previewAsVisitor")}
                </Link> : <button className="button-secondary focus-ring" disabled type="button">{t("user.previewAsVisitor")}</button>}
              </div>
              <div className="relative z-10 mt-5 grid grid-cols-2 border-y border-[var(--line)] sm:grid-cols-4">
                <AccountMetric href={profile?.publicId ? `/user/${encodeURIComponent(profile.publicId)}/following` : undefined} label={t("user.myFollowing")} value={overview ? formatTokenCount(overview.following, locale) : "-"} />
                <AccountMetric className="sm:border-l sm:border-[var(--line)]" href={profile?.publicId ? `/user/${encodeURIComponent(profile.publicId)}/followers` : undefined} label={t("user.myFollowers")} value={overview ? formatTokenCount(overview.followers, locale) : "-"} />
                <AccountMetric className="sm:border-x sm:border-[var(--line)]" href={profile?.publicId ? `/user/${encodeURIComponent(profile.publicId)}/blocked` : undefined} label={t("user.myBlocked")} value={overview ? formatTokenCount(overview.blocked, locale) : "-"} />
                <AIBalanceMetric balance={overview?.aiBalance ?? null} locale={locale} />
              </div>
            </div>

            <nav ref={nav} aria-label={t("user.accountSections")} className="surface flex min-w-0 max-w-full overflow-x-auto rounded-lg border-b border-[var(--line)]">
              {accountSections.map(({ id, label }) => (
                <Link
                  aria-current={activeSection === id ? "page" : undefined}
                  className={`focus-ring shrink-0 whitespace-nowrap border-b-2 px-3 py-3 font-black sm:px-5 sm:py-4 ${activeSection === id ? "border-[var(--accent)] text-[var(--accent)]" : "border-transparent text-[var(--muted)]"}`}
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
            </nav>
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
      <div className="mt-1 text-2xl font-black">{value}</div>
    </>
  );
  if (href) return <Link className={`focus-ring px-3 py-4 transition hover:bg-[var(--panel-subtle)] hover:text-[var(--accent)] ${className}`} href={href}>{content}</Link>;
  return <div className={`px-3 py-4 ${className}`}>{content}</div>;
}

function AIBalanceMetric({ balance, locale }: { balance: AITokenBalance | null; locale: string }) {
  const { t } = useI18n();
  const consumed = balance ? balance.usedTokens + balance.reservedTokens : 0;
  const percent = !balance || balance.unlimited || balance.limitTokens <= 0 ? 0 : Math.min(100, Math.round((consumed / balance.limitTokens) * 100));
  return (
    <div className="px-3 py-4">
      <div className="text-sm font-semibold text-[var(--muted)]">{t("user.todayAITokenBalance")}</div>
      <div className="mt-1 text-2xl font-black text-[var(--accent)]">
        {!balance ? "-" : balance.unlimited ? t("user.unlimited") : formatTokenCount(balance.remainingTokens, locale)}
      </div>
      {balance ? (
        <>
          {!balance.unlimited ? (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
              <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${percent}%` }} />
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
