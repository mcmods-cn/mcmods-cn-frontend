"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AuthUser } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { adminNavGroups, adminPanels, panelAccess, type PanelId } from "./admin-panels";
import { adminURL } from "./admin-navigation";
import { useSiteBrand } from "./site-brand-provider";
import { useTheme } from "./theme-provider";
import { Dialog } from "./ui/dialog";
import { BrandLogo } from "./ui/brand-logo";
import { Input } from "./ui/controls";
import { Icon, type IconName } from "./ui/icon";
import { IconButton, IconLink } from "./ui/icon-button";

const groupIcons = {
  workbench: "grid", reviews: "review", automation: "refresh", "site-affairs": "globe",
  content: "smile", permission: "shield", economy: "wallet", progression: "up", monitoring: "eye",
  oss: "folder", logs: "list", ai: "diagram", infrastructure: "cube", users: "user",
  notifications: "bell", system: "settings",
} satisfies Record<(typeof adminPanels)[PanelId]["group"], IconName>;

type Props = {
  user: AuthUser;
  panel: PanelId;
  compact: boolean;
  setCompact: (value: boolean) => void;
  select: (panel: PanelId) => boolean;
  confirmExit: () => boolean;
  logout: () => void;
};

export function AdminSidebar({ user, panel, compact, setCompact, select, confirmExit, logout }: Props) {
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const brand = useSiteBrand();
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const current = adminPanels[panel].group;
  const [navigation, setNavigation] = useState({ panel, groups: [current] });
  if (navigation.panel !== panel) {
    setNavigation({ panel, groups: [...new Set([...navigation.groups, current])] });
  }
  const list = useRef<HTMLElement>(null);
  const groups = adminNavGroups.map(group => ({
    ...group,
    panels: group.panels.filter(id => panelAccess(user, id).read &&
      (!term || [id, t(group.title), t(adminPanels[id].title)].some(text => text.toLowerCase().includes(term)))),
  })).filter(group => group.panels.length);
  const rail = compact && !drawer;
  const homeLink = {
    href: "/",
    onNavigate(event: { preventDefault(): void }) {
      if (!confirmExit()) event.preventDefault();
      else setDrawer(false);
    },
  };
  useEffect(() => {
    const desktop = matchMedia("(min-width: 1024px)");
    const close = () => { if (desktop.matches) setDrawer(false); };
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, []);
  useEffect(() => {
    const nav = list.current;
    if (!nav) return;
    const link = nav.querySelector<HTMLElement>('[aria-current="page"]');
    if (term) nav.scrollTop = 0;
    else if (link) {
      const { top, bottom } = nav.getBoundingClientRect();
      const rect = link.getBoundingClientRect();
      if (rect.top < top + 4 || rect.bottom > bottom - 4) nav.scrollTop += rect.top - top - 52;
    }
  }, [panel, term, drawer, rail]);

  function open(id: PanelId) {
    if (!select(id)) return;
    setSearch("");
    setDrawer(false);
    requestAnimationFrame(() => {
      document.getElementById("admin-title")?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  }

  const menu = <>
    {!rail && <label className="admin-find">
      <Icon name="search" size={16} />
      <Input type="search" density="compact" name="panel" autoComplete="off" spellCheck={false}
        aria-label={t("adminUI.find")} placeholder={t("adminUI.find") + "…"} value={search}
        onChange={event => setSearch(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape" && search) { event.preventDefault(); setSearch(""); }
          if (event.key === "Enter" && groups[0]) { event.preventDefault(); open(groups[0].panels[0]); }
        }} />
    </label>}
    <nav ref={list} id="admin-navigation" aria-label={t("admin.navigation")} className="admin-tree">
      {!groups.length && <p role="status" className="p-3 text-sm text-[var(--muted)]">{t("adminUI.noResult")}</p>}
      {groups.map(group => {
        const active = group.id === current;
        const expanded = !!term || navigation.groups.some(id => id === group.id);
        const icon = groupIcons[group.id];
        function toggle() {
          if (rail) setCompact(false);
          setSearch("");
          const next = navigation.groups.filter(id => id !== group.id);
          setNavigation({ panel, groups: expanded && !rail && !term ? next : [...next, group.id] });
        }
        if (rail) return <IconButton key={group.id} label={t(group.title)} icon={icon} onClick={toggle}
          data-admin-group={group.id} aria-current={active ? "page" : undefined} tone={active ? "accent" : undefined} />;
        return <div key={group.id}>
          <button type="button" className="admin-group" data-admin-group={group.id}
            aria-expanded={expanded} aria-controls={"admin-group-" + group.id} onClick={toggle}>
            <Icon name={icon} /><span>{t(group.title)}</span><Icon name="right" size={16} />
          </button>
          <div id={"admin-group-" + group.id} hidden={!expanded} className="admin-links">
            {group.panels.map(id => !expanded && id !== panel ? null :
              <Link key={id} href={adminURL(id)} prefetch={false} data-admin-panel={id}
                aria-current={id === panel ? "page" : undefined}
                onNavigate={event => { event.preventDefault(); open(id); }}>
                {t(adminPanels[id].title)}
              </Link>)}
          </div>
        </div>;
      })}
    </nav>
    <div className="admin-tools">
      {rail ? <IconLink {...homeLink} icon="home" label={t("adminUI.backHome")} />
        : <Link {...homeLink} className="admin-home target-link"><Icon name="home" size={16} />{t("adminUI.backHome")}</Link>}
      <IconButton className="theme-toggle" icon={theme === "dark" ? "sun" : "moon"} pressed={theme === "dark"}
        label={t("common.toggleTheme")} onClick={toggleTheme} />
      <IconButton icon="logout" label={t("common.logout")} onClick={logout} />
      {!drawer && <IconButton icon={compact ? "right" : "left"} label={t(compact ? "adminUI.expand" : "adminUI.collapse")}
        onClick={() => { setSearch(""); setCompact(!compact); }} />}
    </div>
  </>;

  return <aside className="admin-sidebar">
    <div className="admin-brand">
      <Link {...homeLink} aria-label={brand.siteName}>
        <BrandLogo src={brand.logoUrl} />
        <span className={compact ? "min-w-0 lg:hidden" : "min-w-0"}>
          <span className="block truncate text-xs text-[var(--muted)]">{brand.siteName}</span>
          <strong>{t("admin.title")}</strong>
        </span>
      </Link>
      <IconButton controls="admin-navigation" expanded={drawer} label={t("admin.navigation")} className="lg:hidden"
        icon="menu" onClick={() => setDrawer(true)} />
    </div>
    {drawer ? <Dialog sheet className="admin-drawer" aria-label={t("admin.navigation")} onDismiss={() => setDrawer(false)}>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg">{t("admin.navigation")}</h2>
        <IconButton icon="close" label={t("common.close")} onClick={() => setDrawer(false)} />
      </div>
      {menu}
    </Dialog> : <div className="hidden min-h-0 flex-1 flex-col lg:flex">{menu}</div>}
  </aside>;
}
