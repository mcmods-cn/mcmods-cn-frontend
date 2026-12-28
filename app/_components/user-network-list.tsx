"use client";

import { apiErrorMessage, readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { useSearchParams } from "next/navigation";
import { pageNumber, readCursorPage, updateLocation } from "../_lib/page-location.mts";
import Link from "next/link";
import { useSectionData } from "./use-section-data";
import { SectionStatus } from "./section-status";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { loadPublicUserProfile } from "../_lib/user-api";
import { userNetworkPagePath } from "../_lib/user-network-pagination.mts";

type NetworkType = "followers" | "following" | "blocked";

type UserConnection = {
  id: string;
  username: string;
  avatarUrl: string;
  signature: string;
};

type UserConnectionsPayload = {
  items: UserConnection[];
  page?: number;
  pageSize?: number;
  total?: number;
  limit?: number;
  hasMore?: boolean;
  nextCursor?: string;
};

export function UserNetworkList(props: { network: NetworkType; userId: string }) {
  const { token, user } = useAuthSnapshot();
  return <UserNetworkListSession key={`${user?.id || "guest"}:${token || "guest"}:${props.userId}:${props.network}`} {...props} />;
}

function UserNetworkListSession({ network, userId }: { network: NetworkType; userId: string }) {
  const { t, locale } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const header = useSectionData(useCallback((signal: AbortSignal) => loadPublicUserProfile(userId, token || undefined, signal), [userId, token]), ready);
  const profile = header.data;
  const [result, setPayload] = useState<{ data: UserConnectionsPayload; locale: string; page: number } | null>(null);
  const page = pageNumber(useSearchParams().get("networkPage"));
  const payload = result?.locale === locale && result.page === page ? result.data : null;
  const cursorHistory = useRef([""]);
  const setPage = (value: number) => updateLocation({ networkPage: value });
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState<{ error: ReadFailure; page: number }>();
  const [attempt, setAttempt] = useState(0);
  const [unblocking, setUnblocking] = useState(false);
  const unblockInFlight = useRef(false);
  const canLoadNetwork = network !== "blocked" || !!profile?.isOwn;

  useEffect(() => {
    if (!ready || !canLoadNetwork) return;
    const request = new AbortController();
    void (async () => {
      try {
        const read = (cursor: string, signal: AbortSignal) => apiRequest<UserConnectionsPayload>(
          userNetworkPagePath(userId, network as "followers" | "following", 24, cursor), { signal }, token || undefined);
        const { page: nextPayload, number } = network === "blocked"
          ? { page: await apiRequest<UserConnectionsPayload>("/api/v1/users/me/blocks?page=" + page + "&pageSize=24", { signal: request.signal }, token), number: page }
          : await readCursorPage(cursorHistory.current, page, request.signal, read);
        if (number !== page) { updateLocation({ networkPage: number }, true); return; }
        if (request.signal.aborted) return;
        if (network === "blocked" && typeof nextPayload.total === "number") {
          const lastPage = Math.max(1, Math.ceil(nextPayload.total / (nextPayload.pageSize || 24)));
          if (page > lastPage) {
            updateLocation({ networkPage: lastPage }, true);
            return;
          }
        }
        setPayload({ data: nextPayload, locale, page });
        setFailure(undefined);
        if (network !== "blocked") setMessage("");
      } catch (error) {
        if (!request.signal.aborted) setFailure({ error: readFailure(error), page });
      }
    })();
    return () => request.abort();
  }, [attempt, canLoadNetwork, locale, network, page, ready, token, userId]);

  async function unblockUser(item: UserConnection) {
    if (!token || unblockInFlight.current) return;
    unblockInFlight.current = true;
    setUnblocking(true);
    try {
      await apiRequest<{ blocked: boolean }>(`/api/v1/users/${encodeURIComponent(item.id)}/block`, { method: "DELETE" }, token);
      // The private endpoint uses offsets. Deletion shifts the next row
      // onto this page, so re-read it before allowing further navigation.
      setPayload(null);
      if (page > 1 && payload?.items.length === 1 && page === pages) setPage(page - 1);
      else setAttempt(value => value + 1);
      if (profile) header.commit({ ...profile, blocked: Math.max(0, profile.blocked - 1) });
      setMessage(t("user.unblockSucceeded"));
    } catch (error) {
      setMessage(apiErrorMessage(error, t, t("user.unblockFailed")));
    } finally { unblockInFlight.current = false; setUnblocking(false); }
  }

  const pages = Math.max(1, Math.ceil((payload?.total || 0) / (payload?.pageSize || 24)));
  const showPagination = Boolean(payload && (network === "blocked" ? pages > 1 : page > 1 || payload.hasMore));
  const profileHref = `/user/${encodeURIComponent(userId)}`;
  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]">
      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4">
        <Link className="target-link focus-ring w-fit font-bold text-[var(--accent)] hover:underline" href={profileHref}>← {t("user.backToProfile")}</Link>
        <section className="surface p-5 sm:p-6">
          <p className="text-sm font-bold text-[var(--accent)]">{profile?.username || userId}</p>
          <SectionStatus {...header} retry={header.refresh} />
          <h1 className="mt-1">{t(networkTitleKey(network))}</h1>
          <nav className="focus-scroll mt-5 flex overflow-x-auto p-1 border-b border-[var(--line)]" aria-label={t("user.networkTabs")}>
            <NetworkTab active={network === "followers"} count={profile?.followers} href={`${profileHref}/followers`} label={t("user.followers")} />
            <NetworkTab active={network === "following"} count={profile?.following} href={`${profileHref}/following`} label={t("user.following")} />
            {profile?.isOwn ? <NetworkTab active={network === "blocked"} count={profile.blocked} href={`${profileHref}/blocked`} label={t("user.blocked")} /> : null}
          </nav>
          {message ? <p role="status" className="mt-5 rounded-lg border border-[var(--line)] px-4 py-3 text-sm">{message}</p> : null}
          {!canLoadNetwork ? profile && <p role="alert">{t("user.blacklistPrivate")}</p> : !payload ? failure?.page === page ? <ReadError error={failure.error} retry={() => { setFailure(undefined); setMessage(""); setAttempt(value => value + 1); }} /> : <p className="mt-5 text-sm text-[var(--muted)]">{t("common.loading")}</p> : payload.items.length ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {payload.items.map((item) => <UserConnectionCard item={item} key={item.id} unblocking={unblocking} onUnblock={network === "blocked" ? unblockUser : undefined} />)}
            </div>
          ) : <p className="mt-5 rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">{t(networkEmptyKey(network))}</p>}
          {showPagination ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
              <button className="button-secondary focus-ring" disabled={unblocking || page <= 1} type="button" onClick={() => { setPayload(null); setPage(page - 1); }}>{t("common.previous")}</button>
              <span className="text-sm font-bold text-[var(--muted)]">{network === "blocked" ? t("user.networkPage", { page, pages }) : t("user.networkCursorPage", { page })}</span>
              <button className="button-secondary focus-ring" disabled={unblocking || page >= 50 || (network === "blocked" ? page >= pages : !payload?.hasMore || !payload.nextCursor)} type="button" onClick={() => { setPayload(null); setPage(page + 1); }}>{t("common.next")}</button>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}

function NetworkTab({ active, count, href, label }: { active: boolean; count?: number; href: string; label: string }) {
  return <Link aria-current={active ? "page" : undefined} className={`focus-ring whitespace-nowrap border-b-2 px-5 py-3 font-black ${active ? "border-[var(--accent)] text-[var(--accent)]" : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]"}`} href={href}>{label} {count ?? "-"}</Link>;
}

function UserConnectionCard({ item, onUnblock, unblocking }: { item: UserConnection; unblocking: boolean; onUnblock?: (item: UserConnection) => void }) {
  const { t } = useI18n();
  return (
    <article className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--line)] p-4 hover:border-[var(--accent)]">
      <Link className="focus-ring flex min-w-0 flex-1 items-center gap-4" href={`/user/${encodeURIComponent(item.id)}`}>
        <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--accent)] text-xl font-black text-[var(--on-accent)]">
          {item.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img width={48} height={48} alt="" className="h-full w-full object-cover" src={item.avatarUrl} />
          ) : item.username.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0">
          <strong className="block truncate text-lg">{item.username}</strong>
          <small className="mt-1 block truncate text-[var(--muted)]">ID {item.id}</small>
          {item.signature ? <span className="mt-2 line-clamp-2 block text-sm leading-6 text-[var(--muted)]">{item.signature}</span> : null}
        </span>
      </Link>
      {onUnblock ? <button className="button-secondary focus-ring shrink-0" disabled={unblocking} type="button" onClick={() => onUnblock(item)}>{t("user.unblock")}</button> : null}
    </article>
  );
}

function networkTitleKey(network: NetworkType) {
  if (network === "followers") return "user.followersTitle";
  if (network === "following") return "user.followingTitle";
  return "user.blockedTitle";
}

function networkEmptyKey(network: NetworkType) {
  if (network === "followers") return "user.noFollowers";
  if (network === "following") return "user.noFollowing";
  return "user.noBlocked";
}
