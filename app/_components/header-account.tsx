"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { apiRequest } from "../_lib/api";
import type { FileProject, ManagedPage } from "../_lib/project-download-api";
import { readCollection } from "../_lib/collection-api";
import { canAccessAdmin, canAccessReviewQueue, captureAuthenticatedSession, clearAuth, hasPermission, type AuthUser } from "../_lib/auth";
import type { EconomyOverview } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { Badge } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Icon, type IconName } from "./ui/icon";
import { IconButton, IconLink } from "./ui/icon-button";
import { Popover, usePopover } from "./ui/popover";

export type UnreadSummary = { total: number; messages: number; notifications: number };

const desktop = () => matchMedia("(min-width: 768px)").matches;
function watchWidth(update: () => void) {
  const query = matchMedia("(min-width: 768px)");
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}

type Props = { user: AuthUser; token: string; unread?: UnreadSummary };

export function HeaderAccount(props: Props) {
  const wide = useSyncExternalStore(watchWidth, desktop, () => false);
  return <AccountControl key={String(wide)} {...props} wide={wide} />;
}

function Avatar({ user }: { user: AuthUser }) {
  return <span className="account-image" aria-hidden="true">
    {user.avatarUrl ? <Image unoptimized width={44} height={44} alt="" src={user.avatarUrl} />
      : Array.from(user.username.trim())[0]?.toLocaleUpperCase()}
  </span>;
}

function Counter({ count }: { count?: number }) {
  return count && count > 0 ? <Badge tone="accent" className="unread-count">{count > 99 ? "99+" : count}</Badge> : null;
}

function AccountControl({ user, token, unread, wide }: Props & { wide: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { rootProps, triggerProps, open, toggle, close, id } = usePopover({ enabled: wide, openOnFocus: true });
  const [sheet, setSheet] = useState(false);
  const [economy, setEconomy] = useState<{ level: number; balance?: EconomyOverview["balances"][number]; updated: number }>();
  const shown = open || sheet;
  const dismiss = () => { close(); setSheet(false); };

  useEffect(() => {
    if (!shown || (economy && Date.now() - economy.updated < 60_000)) return;
    const session = captureAuthenticatedSession(token, user.id);
    if (!session.isCurrent()) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, session.signal]);
    void readCollection<EconomyOverview>("/api/v1/users/me/economy", ["balanceLimit", "inventoryLimit", "pendingLimit"], { signal }, token).then(result => {
      if (signal.aborted || !session.isCurrent() || !Number.isFinite(result.level)) return;
      setEconomy({ level: result.level, balance: result.balances?.[0], updated: Date.now() });
    }).catch(() => { /* Optional metrics. Keep account actions available. */ });
    return () => controller.abort();
  }, [shown, economy, token, user.id]);

  const sections: { href: string; icon: IconName; key: string; count?: number }[] = [
    { href: `/user/${encodeURIComponent(user.id)}`, icon: "user", key: "site.profile" },
    { href: "/user?section=favorites", icon: "bookmark", key: "favorites.title" },
    { href: "/messages", icon: "bell", key: "site.notifications", count: unread?.notifications },
    { href: "/messages?tab=chats", icon: "chat", key: "site.chats", count: unread?.messages },
    { href: "/user?section=files", icon: "folder", key: "user.fileManager" },
    { href: "/user?section=economy", icon: "wallet", key: "user.economyAndProgression" },
    { href: "/user?section=players", icon: "cube", key: "skins.playerProfiles" },
  ];
  if (canAccessReviewQueue(user)) sections.push({ href: "/reviews", icon: "review", key: "site.reviewQueue" });
  if (canAccessAdmin(user)) sections.push({ href: "/admin", icon: "shield", key: "common.admin" });
  sections.push({ href: "/user?section=settings", icon: "settings", key: "user.settings" });
  const balance = economy?.balance;
  const card = <div className="account-content">
    <div className="account-identity">
      <Avatar user={user} />
      <div className="min-w-0">
        <strong className="block truncate">{user.username}</strong>
        <span className="block truncate font-mono text-xs text-[var(--muted)]">UID {user.id}</span>
      </div>
      {!wide && <IconButton icon="close" label={t("common.close")} onClick={dismiss} />}
    </div>
    <div className="account-metrics">
      {user.roleCodes.length ? <Badge tone="accent">{user.roleCodes.join(" · ")}</Badge> :
        canAccessAdmin(user) && <Badge tone="accent">{t("site.adminAccess")}</Badge>}
      {economy && <Badge>{t("site.level", { level: economy.level })}</Badge>}
      {balance && Number.isFinite(balance.balance) && <Badge>{balance.name || balance.code} {balance.balance.toLocaleString(locale)}</Badge>}
    </div>
    <nav aria-label={t("user.accountSections")}>
      {sections.map(({ href, icon, key, count }) =>
        <Link key={href} prefetch={false} href={href} onClick={dismiss}>
          <Icon name={icon} />{t(key)}<Counter count={count} />
        </Link>)}
      {shown && hasUploadGrant(user) && <FileManagerLink
        key={JSON.stringify([user.id, user.permissionVersion, user.rbacVersion, user.projectAclVersion, token])}
        token={token} user={user} dismiss={dismiss} />}
    </nav>
    <button type="button" className="account-logout" onClick={async () => {
      dismiss();
      if (await clearAuth()) { router.replace("/"); router.refresh(); }
    }}><Icon name="logout" />{t("common.logout")}</button>
  </div>;

  return <>
    <IconLink href="/messages" icon="mail" size={20} label={t("common.messages")}
      tooltip={unread?.total ? t("site.unread", { count: unread.total }) : t("site.messageCenter")}
      badge={<Counter count={unread?.total} />} />
    <div className="account-anchor" {...(wide ? rootProps : {})}>
      <button {...triggerProps} type="button" className="account-trigger" aria-label={user.username} title={shown ? undefined : user.username}
        aria-haspopup={wide ? undefined : "dialog"} aria-expanded={shown} aria-controls={shown ? id : undefined}
        onClick={wide ? toggle : () => setSheet(true)}>
        <Avatar user={user} />
      </button>
      {wide ? <Popover open={open} id={id} role="region" aria-label={user.username} className="account-popover align-end">
        {card}
      </Popover> : sheet && <Dialog sheet id={id} aria-label={user.username} onDismiss={dismiss}>{card}</Dialog>}
    </div>
  </>;
}

// The index returns 403 for an ordinary account. Avoid probing it on every menu open.
function hasUploadGrant(user: AuthUser) {
  const prefix = "project.download.upload.";
  return hasPermission(user, prefix + "*") || user.permissionRules.some(rule =>
    rule.allow && rule.code.startsWith(prefix) && hasPermission(user, rule.code));
}

// The current project index must also confirm a grant before the link appears.
function FileManagerLink({ token, user, dismiss }: Props & { dismiss: () => void }) {
  const { t } = useI18n();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const session = captureAuthenticatedSession(token, user.id);
    if (!session.isCurrent()) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, session.signal]);
    apiRequest<ManagedPage<FileProject>>("/api/v1/my/manageable-file-projects?limit=1", { signal }, token)
      .then(page => {
        if (!signal.aborted && session.isCurrent() && page.items.length) setAvailable(true);
      })
      .catch(() => { /* No management link without a confirmed grant. */ });
    return () => controller.abort();
  }, [token, user.id]);
  return available ? <Link prefetch={false} href="/manage/files" onClick={dismiss}>
    <Icon name="file" />{t("releases.menu")}
  </Link> : null;
}
