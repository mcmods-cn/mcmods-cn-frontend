"use client";

import { ProgressBar } from "./ui/progress-bar";
import { anchorFrame } from "../_lib/anchor-frame";
import Link from "next/link";
import { CSSProperties, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { loadPublicUserCard, type OnlineStatus, type PublicUserCard } from "../_lib/user-api";

const statusClasses: Record<OnlineStatus, string> = {
  online: "bg-emerald-500",
  offline: "bg-red-500",
  hidden: "bg-amber-400",
};

export function OnlineStatusDot({ status, className = "", style }: { status: OnlineStatus; className?: string; style?: CSSProperties }) {
  const { t } = useI18n();
  const label = t(`user.onlineStatuses.${status}`);
  return (
    <span
      aria-label={label}
      className={`inline-block rounded-full border-2 border-[var(--panel)] ${statusClasses[status]} ${className}`}
      role="img"
      style={style}
      title={label}
    >
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function UserAvatar({
  username,
  avatarUrl,
  onlineStatus,
  size = 40,
  className = "",
}: {
  username: string;
  avatarUrl?: string;
  onlineStatus?: OnlineStatus;
  size?: number;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const dotSize = Math.max(10, Math.round(size * 0.28));
  return (
    <span
      className={`relative inline-grid shrink-0 place-items-center rounded-full bg-[var(--panel-subtle)] font-black text-[var(--foreground)] ${className}`}
      style={{ height: size, width: size, fontSize: Math.max(12, Math.round(size * 0.4)) }}
    >
      {avatarUrl && failedUrl !== avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img width={64} height={64} alt="" className="h-full w-full rounded-[inherit] object-cover" src={avatarUrl} onError={() => setFailedUrl(avatarUrl)} />
      ) : Array.from(username)[0]?.toUpperCase()}
      {onlineStatus && <OnlineStatusDot
        className="absolute bottom-0 right-0"
        status={onlineStatus}
        style={{ height: dotSize, width: dotSize } as CSSProperties}
      />}
    </span>
  );
}

type UserCardAvatarProps = {
  userId: string;
  username: string;
  avatarUrl?: string;
  onlineStatus: OnlineStatus;
  size?: number;
};

export function UserCardAvatar(props: UserCardAvatarProps) {
  const { generation, ready, token, user } = useAuthSnapshot();
  const viewerScope = `${generation}:${user?.id || "guest"}`;
  return <UserCardAvatarSession key={JSON.stringify([viewerScope, ready, token, props.userId])} {...props} ready={ready} token={token} viewerScope={viewerScope} />;
}

function UserCardAvatarSession({
  userId,
  username,
  avatarUrl,
  onlineStatus,
  size = 40,
  ready,
  token,
  viewerScope,
}: UserCardAvatarProps & { ready: boolean; token: string; viewerScope: string }) {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState<PublicUserCard | null>(null);
  const [error, setError] = useState("");
  const cardRef = useRef<HTMLSpanElement>(null);
  const explicit = useRef(false);
  const returning = useRef(false);
  const describeError = useEffectEvent((reason: unknown) => reason instanceof Error ? reason.message : t("user.userCardLoadFailed"));

  const clearTimers = useCallback(() => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  }, []);

  function placeCard() {
    const rect = triggerRef.current?.getBoundingClientRect();
    const panel = cardRef.current;
    if (!rect || !panel) return;
    const viewport = window.visualViewport;
    const y = (viewport?.offsetTop ?? 0) + 12;
    const x = (viewport?.offsetLeft ?? 0) + 12;
    const width = Math.min(320, (viewport?.width ?? window.innerWidth) - 24);
    const bottom = y + (viewport?.height ?? window.innerHeight) - 24;
    const below = bottom - rect.bottom - 8;
    const above = rect.top - y - 8;
    const height = panel.scrollHeight + 2;
    const flip = height > below && above > below;
    const available = Math.min(bottom - y, Math.max(100, flip ? above : below));
    const top = flip ? rect.top - Math.min(height, available) - 8 : rect.bottom + 8;
    const position = {
      width: width + "px", maxHeight: available + "px",
      left: Math.max(x, Math.min(rect.left, x + (viewport?.width ?? window.innerWidth) - 24 - width)) + "px",
      top: Math.max(y, Math.min(top, bottom - Math.min(height, available))) + "px",
    };
    if (Object.entries(position).every(([key, value]) => panel.style.getPropertyValue(key === "maxHeight" ? "max-height" : key) === value)) return;
    return () => { Object.assign(panel.style, position); };
  }

  function show(delay = 0) {
    clearTimers();
    openTimer.current = window.setTimeout(() => {
      setOpen(true);
    }, delay);
  }

  const dismiss = useCallback(() => {
    clearTimers();
    explicit.current = false;
    setOpen(false);
    setCard(null);
    setError("");
  }, [clearTimers]);

  function hide(delay = 150) {
    clearTimers();
    closeTimer.current = window.setTimeout(() => {
      if (!cardRef.current?.contains(document.activeElement) && document.activeElement !== triggerRef.current) dismiss();
    }, delay);
  }

  useEffect(() => {
    if (!ready || !open) return;
    const controller = new AbortController();
    void loadPublicUserCard(userId, viewerScope, controller.signal, token || undefined)
      .then((value) => { if (!controller.signal.aborted) setCard(value); })
      .catch((reason) => { if (!controller.signal.aborted) setError(describeError(reason)); });
    return () => controller.abort();
  }, [open, ready, token, userId, viewerScope]);

  useLayoutEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.parentElement?.contains(target)) dismiss();
    };
    const reposition = anchorFrame(placeCard);
    const observer = new ResizeObserver(reposition);
    if (cardRef.current) observer.observe(cardRef.current);
    reposition();
    window.visualViewport?.addEventListener("resize", reposition);
    window.visualViewport?.addEventListener("scroll", reposition);
    document.addEventListener("pointerdown", close);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      reposition.cancel();
      observer.disconnect();
      window.visualViewport?.removeEventListener("resize", reposition);
      window.visualViewport?.removeEventListener("scroll", reposition);
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [card, dismiss, error, open]);

  useEffect(() => clearTimers, [clearTimers]);

  return (
    <span
      className="relative inline-flex"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) hide(0); }}
      onFocus={() => { if (!returning.current) show(0); }}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        returning.current = true;
        dismiss();
        triggerRef.current?.focus({ preventScroll: true });
        returning.current = false;
      }}
      onMouseEnter={() => show(250)}
      onMouseLeave={() => hide()}
    >
      <button
        ref={triggerRef}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t("user.openUserCard", { name: username })}
        className="focus-ring rounded-full"
        type="button"
        onClick={() => {
          if (explicit.current) dismiss();
          else { explicit.current = true; show(); }
        }}
      >
        <UserAvatar avatarUrl={avatarUrl} onlineStatus={open ? card?.onlineStatus ?? "hidden" : onlineStatus} size={size} username={username} />
      </button>
      {open ? (
        <span
          aria-label={t("user.userCardTitle", { name: username })}
          className="fixed z-[80] block overflow-y-auto overscroll-contain w-[min(320px,calc(100vw-2rem))] rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 text-left shadow-2xl"
          role="dialog"
          ref={cardRef}
          onMouseEnter={clearTimers}
          onMouseLeave={() => hide()}
        >
          {card ? <PublicUserCardContent card={card} /> : error ? (
            <span className="block text-sm text-[var(--red)]">{error}</span>
          ) : <span className="block text-sm text-[var(--muted)]">{t("common.loading")}</span>}
        </span>
      ) : null}
    </span>
  );
}

function PublicUserCardContent({ card }: { card: PublicUserCard }) {
  const { locale, t } = useI18n();
  const highest = card.level.level > 0 && card.level.experienceToNextLevel === 0;
  return (
    <>
      <span className="flex items-center gap-3">
        <UserAvatar avatarUrl={card.avatarUrl} onlineStatus={card.onlineStatus} size={48} username={card.username} />
        <span className="min-w-0 flex-1">
          <Link className="focus-ring block truncate rounded-sm font-black hover:text-[var(--accent)]" href={`/user/${encodeURIComponent(card.id)}`}>
            {card.username}
          </Link>
          <span className="mt-1 flex items-center gap-1.5 text-xs text-[var(--muted)]">
            <OnlineStatusDot className="h-3 w-3" status={card.onlineStatus} />
            {t(`user.onlineStatuses.${card.onlineStatus}`)} · {t("user.levelShort", { level: card.level.level })}
          </span>
        </span>
      </span>
      <span className="mt-4 block">
        <span className="flex flex-wrap justify-between gap-2 text-xs font-semibold wrap-anywhere tabular-nums">
          <span>{t("user.experience")}: {card.level.experience.toLocaleString(locale)}</span>
          <span>{highest ? t("user.highestLevel") : t("user.experienceToNext", { count: card.level.experienceToNextLevel.toLocaleString(locale) })}</span>
        </span>
        <span className="mt-2 block h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
          <ProgressBar label={t("user.levelAndExperience")} value={highest ? 100 : card.level.progressPercent} />
        </span>
      </span>
      <span className="mt-4 grid grid-cols-2 overflow-hidden rounded-lg border border-[var(--line)]">
        {Array.from({ length: 6 }, (_, index) => {
          const statistic = card.statistics[index];
          return (
            <span className={`min-h-16 border-[var(--line)] p-2 text-center ${index % 2 === 0 ? "border-r" : ""} ${index < 4 ? "border-b" : ""}`} key={index}>
              {statistic ? (
                <><strong className="block text-lg">{statistic.value.toLocaleString(locale)}</strong><span className="block text-[11px] text-[var(--muted)]">{t(`user.cardStatistics.${statistic.key}`)}</span></>
              ) : <span className="grid h-full place-items-center text-[var(--muted)]">—</span>}
            </span>
          );
        })}
      </span>
    </>
  );
}
