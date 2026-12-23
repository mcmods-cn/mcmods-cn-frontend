"use client";

import { translationProgress } from "../_lib/translation-progress.mts";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type WheelEvent as ReactWheelEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { canAccessAdmin, canAccessReviewQueue, clearAuth, type AuthUser, useAuthSnapshot } from "../_lib/auth";
import { Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { useTheme } from "./theme-provider";
import { LoginReturnLink } from "./page-feedback";
import { useSiteBrand } from "./site-brand-provider";
import { BackendStatusBanner } from "./backend-status-banner";
import { keepFocusInDialog, usePickerDialog } from "./picker-dialog-focus";

type HeaderNavItem = {
  labelKey: string;
  href: string;
  external?: boolean;
  children?: HeaderNavItem[];
};

const navItems: HeaderNavItem[] = [
  {
    labelKey: "nav.mods",
    href: "/mods",
    children: [
      { labelKey: "nav.modsTags", href: "/mods-tag" },
      { labelKey: "nav.recipeTypes", href: "/recipe-types" },
    ],
  },
  { labelKey: "nav.modpacks", href: "/modpacks" },
  { labelKey: "nav.plugins", href: "/plugins" },
  { labelKey: "nav.addons", href: "/addons" },
  { labelKey: "nav.datapacks", href: "/datapacks" },
  { labelKey: "nav.maps", href: "/maps" },
  { labelKey: "nav.resourcePacks", href: "/resource-packs" },
  { labelKey: "nav.shaders", href: "/shaders" },
  { labelKey: "nav.authors", href: "/authors" },
  { labelKey: "nav.tutorials", href: "/tutorials" },
  { labelKey: "nav.issues", href: "/issues" },
  { labelKey: "nav.news", href: "/news" },
  { labelKey: "nav.discussions", href: "/discussions" },
  { labelKey: "nav.servers", href: "/servers" },
  { labelKey: "nav.skins", href: "/skins" },
  { labelKey: "nav.blueprints", href: "/blueprints" },
  { labelKey: "nav.tools", href: "/tools" },
  {
    labelKey: "nav.siteAffairs",
    href: "/site-affairs/about",
    children: [
      { labelKey: "nav.aboutSite", href: "/site-affairs/about" },
      { labelKey: "nav.siteChangelogs", href: "/site-affairs/changelogs" },
      { labelKey: "nav.blackroom", href: "/site-affairs/blackroom" },
      { labelKey: "nav.externalWiki", href: "https://wiki.mcmods.cn", external: true },
    ],
  },
];

export function SiteHeader({ unread }: { unread: number }) {
  const { t, locale, setLocale } = useI18n();
  const pathname = usePathname();
  const { toggleTheme } = useTheme();
  const { token, user } = useAuthSnapshot();
  const brand = useSiteBrand();
  const router = useRouter();
  const [panel, setPanel] = useState<"menu" | "account" | "search">();
  const panelId = useId();
  const dialog = usePickerDialog(!!panel);
  const [filter, setFilter] = useState("");
  const choices = navItems.flatMap(item => [
    ...(item.children?.some(child => child.href === item.href) ? [] : [item]),
    ...(item.children ?? []),
  ]).filter(item => t(item.labelKey).toLocaleLowerCase(locale).includes(filter.trim().toLocaleLowerCase(locale)));
  const headerRef=useRef<HTMLElement>(null);
  useEffect(()=>{
    const header=headerRef.current;
    if(!header) return;
    const measure=()=>document.documentElement.style.setProperty("--site-header-height",Math.ceil(header.getBoundingClientRect().height)+"px");
    const observer=new ResizeObserver(measure);
    measure(); observer.observe(header);
    return ()=>{ observer.disconnect(); document.documentElement.style.removeProperty("--site-header-height"); };
  },[]);
  const navigationRef = useRef<HTMLElement>(null);
  const navigationScrollTimerRef = useRef<number | null>(null);
  const [navigationEdges, setNavigationEdges] = useState({ left: true, right: false });
  const previousEdges = useRef(navigationEdges);

  useEffect(() => {
    const navigation = navigationRef.current;
    if (!navigation) return;
    const updateEdges = () => {
      const maximum = Math.max(0, navigation.scrollWidth - navigation.clientWidth);
      const left = navigation.scrollLeft <= 1;
      const right = navigation.scrollLeft >= maximum - 1;
      if (previousEdges.current.left === left && previousEdges.current.right === right) return;
      previousEdges.current = { left, right };
      setNavigationEdges(previousEdges.current);
    };
    updateEdges();
    navigation.addEventListener("scroll", updateEdges, { passive: true });
    const observer = new ResizeObserver(updateEdges);
    observer.observe(navigation);
    return () => {
      navigation.removeEventListener("scroll", updateEdges);
      observer.disconnect();
    };
  }, [locale]);

  useEffect(() => () => {
    if (navigationScrollTimerRef.current !== null) window.clearInterval(navigationScrollTimerRef.current);
  }, []);

  function scrollNavigation(direction: -1 | 1, smooth = true) {
    navigationRef.current?.scrollBy({ left: direction * 240, behavior: smooth ? "smooth" : "auto" });
  }

  function stopNavigationScroll() {
    if (navigationScrollTimerRef.current === null) return;
    window.clearInterval(navigationScrollTimerRef.current);
    navigationScrollTimerRef.current = null;
  }

  function startNavigationScroll(direction: -1 | 1) {
    stopNavigationScroll();
    scrollNavigation(direction);
    navigationScrollTimerRef.current = window.setInterval(() => scrollNavigation(direction, false), 90);
  }

  function handleNavigationWheel(event: ReactWheelEvent<HTMLElement>) {
    const navigation = navigationRef.current;
    if (!navigation || navigation.scrollWidth <= navigation.clientWidth) return;
    const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (!delta) return;
    event.preventDefault();
    navigation.scrollLeft += delta;
  }

  return (
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-[var(--line)] bg-[color-mix(in_srgb,var(--panel)_94%,transparent)] backdrop-blur">
      <BackendStatusBanner />
      <div className="mx-auto flex max-w-7xl items-center gap-1 px-2 py-2 lg:gap-3 lg:px-4">
        <Link className="flex shrink-0 items-center gap-3" href="/" aria-label={t("common.home")}>
          {brand.logoUrl ? <Image unoptimized width={44} height={44} alt="" className="h-10 w-10 rounded-lg object-contain" src={brand.logoUrl} /> : <span className="grid h-10 w-10 place-items-center rounded-lg bg-[var(--accent)] font-black text-[var(--on-accent)]">M</span>}
          <span className="hidden max-w-48 truncate text-lg font-black tracking-normal lg:block">{brand.siteName}</span>
        </Link>

        <button className="focus-ring h-11 min-w-0 flex-1 truncate rounded-lg border border-[var(--line)] px-2 font-bold lg:hidden"
          type="button" aria-expanded={panel === "menu"} aria-controls={panelId} aria-haspopup="dialog"
          onClick={() => { setFilter(""); setPanel("menu"); }}>☰ {t("site.menu")}</button>
        <button type="button" aria-label={t("common.search")} aria-controls={panelId} aria-expanded={panel === "search"}
          className="focus-ring grid size-11 shrink-0 place-items-center lg:hidden" onClick={() => setPanel("search")}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        </button>
        <HeaderNavScrollButton direction={-1} disabled={navigationEdges.left} label={t("site.scrollNavigationLeft")}
          onClick={scrollNavigation} onMouseEnter={startNavigationScroll} onMouseLeave={stopNavigationScroll} onWheel={handleNavigationWheel}/>
        <nav ref={navigationRef} className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 lg:flex" aria-label={t("site.mainNavigation")} onWheel={handleNavigationWheel}>
          {navItems.map(item => <HeaderNavLink key={item.href} item={item} />)}
        </nav>
        <HeaderNavScrollButton
          direction={1}
          disabled={navigationEdges.right}
          label={t("site.scrollNavigationRight")}
          onClick={scrollNavigation}
          onMouseEnter={startNavigationScroll}
          onMouseLeave={stopNavigationScroll}
          onWheel={handleNavigationWheel}
        />

        <div className="flex shrink-0 items-center gap-1 lg:gap-2">
          <details className="relative lg:hidden">
            <summary className="focus-ring grid size-11 cursor-pointer list-none place-items-center rounded-lg border border-[var(--line)]" aria-label={t("user.settings")}>
              <span aria-hidden="true">⋯</span>
            </summary>
            <div className="absolute -right-16 top-full z-50 mt-2 grid max-h-[75dvh] w-56 overflow-auto gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 shadow-xl">
              <label className="grid gap-2 text-sm font-semibold">
                {t("common.language")}
                <select className="field" value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
                  {supportedLocales.map((item) => <option key={item.code} value={item.code}>{item.label} · {t("site.progress", { percent: translationProgress[item.code] })}</option>)}
                </select>
              </label>
              <button className="button-secondary focus-ring" type="button" onClick={toggleTheme}>{t("common.toggleTheme")}</button>
            </div>
          </details>
          <select
            aria-label={t("common.language")}
            className="focus-ring hidden max-w-40 rounded-lg border border-[var(--line)] bg-[var(--panel)] px-2 py-2 text-sm font-semibold lg:block"
            value={locale}
            onChange={(event) => setLocale(event.target.value as Locale)}
          >
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label} · {t("site.progress", { percent: translationProgress[item.code] })}
              </option>
            ))}
          </select>
          <button className="button-secondary focus-ring hidden px-3 py-2 text-sm lg:inline-flex" type="button" onClick={toggleTheme}>
            {t("common.toggleTheme")}
          </button>
          {user ? (
            <>
              <button type="button" aria-expanded={panel === "account"} aria-controls={panelId} aria-haspopup="dialog"
                aria-label={user.username} title={user.username} onClick={() => setPanel("account")}
                className="focus-ring grid size-11 place-items-center overflow-hidden rounded-full border border-[var(--line)] bg-[var(--panel-subtle)] text-sm font-black text-[var(--accent)]">
                {user.avatarUrl ? <Image unoptimized width={44} height={44} alt="" className="size-full object-cover" src={user.avatarUrl} /> : avatarText(user)}
              </button>
              <Link
                className="focus-ring relative flex h-11 min-w-11 items-center justify-center place-items-center rounded-full border border-[var(--line)] bg-[var(--panel)] px-3 text-sm font-bold hover:border-[var(--accent)]"
                href="/messages"
                aria-label={t("common.messages")} title={t("site.messageCenter")}
              >
                <span className="hidden lg:block">{t("common.messages")}</span>
                <span className="text-lg lg:hidden" aria-hidden="true">✉</span>
                {token && unread > 0 ? <span className="absolute -top-1 right-0 rounded-full bg-[var(--red)] px-1.5 py-0.5 text-[10px] leading-none text-white">{unread > 99 ? "99+" : unread}</span> : null}
              </Link>
            </>
          ) : (
            <LoginReturnLink className="button-primary focus-ring max-w-24 break-words px-2 py-2 text-sm" nextPath={pathname || "/"} />
          )}
        </div>
      </div>
      {panel && <dialog ref={dialog} id={panelId} onKeyDown={keepFocusInDialog} onCancel={() => setPanel(undefined)}
        aria-labelledby={panelId + "-title"} className="fixed inset-0 m-auto max-h-[92dvh] w-[min(24rem,94vw)] overflow-y-auto overscroll-contain rounded-xl bg-[var(--panel)] text-[var(--foreground)] shadow-xl backdrop:bg-black/50"
        onClick={event => { if (event.target === event.currentTarget || (event.target as Element).closest("a")) setPanel(undefined); }}>
        <div className="p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id={panelId + "-title"} className="min-w-0 truncate font-bold">{panel === "account" ? user?.username : t(panel === "search" ? "common.search" : "site.mainNavigation")}</h2>
            <button className="button-secondary focus-ring min-h-11" type="button" onClick={() => setPanel(undefined)}>{t("common.close")}</button>
          </div>
          {panel === "account" && user ? <>
            <nav className="grid p-2" aria-label={t("user.accountSections")}>
              <ProfileMenuLink href={`/user/${user.id}`}>{t("user.title")}</ProfileMenuLink>
              <ProfileMenuLink href="/user?section=favorites">{t("favorites.title")}</ProfileMenuLink>
              <ProfileMenuLink href="/user?section=files">{t("user.fileManager")}</ProfileMenuLink>
              <ProfileMenuLink href="/user?section=economy">{t("user.economyAndProgression")}</ProfileMenuLink>
              <ProfileMenuLink href="/user?section=players">{t("skins.playerProfiles")}</ProfileMenuLink>
              <ProfileMenuLink href="/user?section=settings">{t("user.settings")}</ProfileMenuLink>
              {canAccessReviewQueue(user) ? <ProfileMenuLink href="/reviews">{t("site.reviewQueue")}</ProfileMenuLink> : null}
              {canAccessAdmin(user) ? <ProfileMenuLink href="/admin">{t("common.admin")}</ProfileMenuLink> : null}
            </nav>
            <div className="border-t border-[var(--line)] p-2">
              <button className="focus-ring w-full rounded-md px-3 py-2 text-left text-sm font-bold text-[var(--red)] hover:bg-[var(--panel-subtle)]" type="button" onClick={async () => { setPanel(undefined); if (await clearAuth()) { router.replace("/"); router.refresh(); } }}>
                {t("common.logout")}
              </button>
            </div>
          </> : panel === "menu" ? <>
            <input className="field mt-3" type="search" aria-label={t("common.search")} placeholder={t("common.search")} value={filter} onChange={e => setFilter(e.target.value)} />
            <nav aria-label={t("site.mainNavigation")} className="mt-2 grid">
              {choices.map(item => <Link key={item.href} href={item.href} target={item.external ? "_blank" : undefined}
                rel={item.external ? "noopener noreferrer external" : undefined}
                aria-current={pathname === item.href || pathname.startsWith(item.href + "/") ? "page" : undefined}
                className="focus-ring min-h-11 rounded-md px-3 py-3 font-semibold hover:bg-[var(--panel-subtle)] aria-[current=page]:bg-[var(--accent)] aria-[current=page]:text-[var(--on-accent)]">
                {t(item.labelKey)}{item.external && " ↗"}
              </Link>)}
            </nav>
            {!choices.length && <p role="status">{t("site.noSections")}</p>}
          </> : <form role="search" className="mt-4 grid gap-3" onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setPanel(undefined);
            router.push(String(data.get("section")) + "?q=" + encodeURIComponent(String(data.get("q")).trim()));
          }}>
            <select className="field" name="section" aria-label={t("site.mainNavigation")}>
              {navItems.filter(item => ["/mods", "/modpacks", "/tutorials", "/servers"].includes(item.href)).map(item => <option key={item.href} value={item.href}>{t(item.labelKey)}</option>)}
            </select>
            <input className="field" name="q" type="search" aria-label={t("common.search")} required />
            <button className="button-primary focus-ring">{t("common.search")}</button>
          </form>}
        </div>
      </dialog>}
    </header>
  );
}

function HeaderNavScrollButton({
  direction,
  disabled,
  label,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onWheel,
}: {
  direction: -1 | 1;
  disabled: boolean;
  label: string;
  onClick: (direction: -1 | 1) => void;
  onMouseEnter: (direction: -1 | 1) => void;
  onMouseLeave: () => void;
  onWheel: (event: ReactWheelEvent<HTMLElement>) => void;
}) {
  return (
    <button
      aria-label={label}
      className="focus-ring hidden size-11 lg:grid shrink-0 place-items-center rounded-md border border-[var(--line)] bg-[var(--panel)] text-lg font-black text-[var(--muted)] disabled:cursor-default disabled:opacity-30"
      disabled={disabled}
      title={label}
      type="button"
      onClick={() => onClick(direction)}
      onMouseEnter={() => onMouseEnter(direction)}
      onMouseLeave={onMouseLeave}
      onWheel={onWheel}
    >
      {direction < 0 ? "‹" : "›"}
    </button>
  );
}

function ProfileMenuLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link className="focus-ring min-h-11 rounded-md px-3 py-3 text-sm font-bold hover:bg-[var(--panel-subtle)] hover:text-[var(--accent)]" href={href}>{children}</Link>;
}

function HeaderNavLink({ item }: { item: HeaderNavItem }) {
  const { t } = useI18n();
  const pathname = usePathname();
  if (!item.children) {
    return (
      <Link
        aria-current={pathname === item.href ? "page" : undefined} className="focus-ring whitespace-nowrap rounded-md px-3 py-2 text-sm font-bold text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--foreground)]"
        href={item.href}
      >
        {t(item.labelKey)}
      </Link>
    );
  }

  return <HeaderNavMenu item={item} />;
}

function HeaderNavMenu({ item }: { item: HeaderNavItem }) {
  const { t } = useI18n();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusAfterOpen = useRef<"first" | "last" | undefined>(undefined);

  const closeTimerRef = useRef<number | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  function cancelClose() {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }

  function openMenu() {
    cancelClose();
    const trigger = triggerRef.current;
    if (!trigger) return;
    const bounds = trigger.getBoundingClientRect();
    const menuWidth = 208;
    setPosition({
      left: Math.max(8, Math.min(bounds.left, window.innerWidth - menuWidth - 8)),
      top: bounds.bottom,
    });
  }

  function focusMenuItem(edge: "first" | "last") {
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    if (!items?.length) { focusAfterOpen.current = edge; openMenu(); return; }
    items[edge === "first" ? 0 : items.length - 1].focus();
  }

  function returnToTrigger() {
    triggerRef.current?.focus();
  }

  function closeMenu() {
    focusAfterOpen.current = undefined;
    cancelClose();
    setPosition(null);
  }

  function scheduleClose() {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setPosition(null);
      closeTimerRef.current = null;
    }, 120);
  }

  useEffect(() => {
    if (!position) return;
    if (focusAfterOpen.current) {
      const edge = focusAfterOpen.current;
      focusAfterOpen.current = undefined;
      const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
      items?.[edge === "first" ? 0 : items.length - 1]?.focus();
    }
    const closeForViewportChange = (event: Event) => { if (!(event.target instanceof Node && menuRef.current?.contains(event.target))) setPosition(null); };
    window.addEventListener("resize", closeForViewportChange);
    window.addEventListener("scroll", closeForViewportChange, true);
    return () => {
      window.removeEventListener("resize", closeForViewportChange);
      window.removeEventListener("scroll", closeForViewportChange, true);
    };
  }, [position]);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  return (
    <>
      <span className="flex shrink-0 items-center" onBlur={scheduleClose}
        onPointerEnter={event => { if (event.pointerType === "mouse") openMenu(); }} onPointerLeave={scheduleClose}>
        {item.href !== "/site-affairs/about" && <Link href={item.href} onClick={closeMenu} className="focus-ring px-2 text-sm font-bold">{t(item.labelKey)}</Link>}
        <button type="button" aria-label={t(item.labelKey)}
          ref={triggerRef}
          aria-controls={menuId}
          aria-expanded={position !== null}
          aria-haspopup="menu"
          className="focus-ring min-h-11 min-w-11 whitespace-nowrap rounded-md px-2 text-sm font-bold hover:bg-[var(--panel-subtle)]"
          onClick={() => focusMenuItem("first")}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Tab" && !event.shiftKey && position) {
              event.preventDefault();
              focusMenuItem(event.key === "ArrowUp" ? "last" : "first");
            } else if (event.key === "Escape") {
              event.preventDefault();
              closeMenu();
            }
          }}
        >
          {item.href === "/site-affairs/about" && t(item.labelKey)} ▾
        </button>
      </span>
      {position ? createPortal(
        <div
          id={menuId}
          ref={menuRef}
          className="fixed z-[90] w-52 pt-2"
          role="menu"
          style={{ left: position.left, top: position.top, maxHeight: `calc(100dvh - ${position.top + 8}px)`, overflowY: "auto" }}
          onBlur={scheduleClose}
          onFocus={cancelClose}
          onKeyDown={(event) => {
            if (event.key === "Escape" || event.key === "Tab") {
              if (event.key === "Escape" || event.shiftKey) event.preventDefault();
              closeMenu();
              returnToTrigger();
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') || [])];
            const current = items.indexOf(document.activeElement as HTMLElement);
            const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          }}
          onMouseEnter={cancelClose}
          onMouseLeave={() => { if (!menuRef.current?.contains(document.activeElement)) scheduleClose(); }}
        >
          <div className="grid gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-2 shadow-2xl">
            {item.children?.map((child) => (
              child.external ? <a key={child.href} className="rounded-md px-3 py-2 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--foreground)]" href={child.href} rel="noopener noreferrer external" role="menuitem" target="_blank" onClick={closeMenu}>{t(child.labelKey)} ↗</a>
                : <Link key={child.href} className="rounded-md px-3 py-2 text-sm font-semibold text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--foreground)]" href={child.href} role="menuitem" tabIndex={-1} onClick={closeMenu}>{t(child.labelKey)}</Link>
            ))}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}

function avatarText(user: AuthUser) {
  const name = user.username || String(user.id);
  return name.trim().slice(0, 1).toUpperCase();
}
