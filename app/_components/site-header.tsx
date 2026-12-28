"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { type Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { translationProgress } from "../_lib/translation-progress.mts";
import { BackendStatusBanner } from "./backend-status-banner";
import { HeaderAccount, type UnreadSummary } from "./header-account";
import { DesktopNavigation, isSection, navItems } from "./header-navigation";
import { LoginReturnLink } from "./page-feedback";
import { useSiteBrand } from "./site-brand-provider";
import { useTheme } from "./theme-provider";
import { BrandLogo } from "./ui/brand-logo";
import { Button, Input, Select } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Icon } from "./ui/icon";
import { IconButton } from "./ui/icon-button";

function LanguageSelect() {
  const { t, locale, setLocale } = useI18n();
  const description = useId();
  const progress = (code: Locale) => t("site.progress", { percent: translationProgress[code] });
  return <label className="language-picker">
    <Select aria-label={t("common.language")} aria-describedby={description} value={locale}
      onChange={event => setLocale(event.target.value as Locale)}>
      {supportedLocales.map(item =>
        <option key={item.code} value={item.code}>{item.label} · {progress(item.code)}</option>)}
    </Select>
    <span className="language-face" aria-hidden="true">
      <Icon name="globe" size={16} />
      {supportedLocales.find(item => item.code === locale)?.label}
      <Icon name="down" size={16} />
    </span>
    <span className="sr-only" id={description}>{progress(locale)}</span>
  </label>;
}

function Preferences() {
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const details = useRef<HTMLDetailsElement>(null);
  function preserveLoginFocus(event: React.MouseEvent) {
    // Pointer toggles should leave the caret and gaze on the current field.
    if (document.activeElement?.closest("[data-login-card]")) event.preventDefault();
  }
  useEffect(() => {
    const node = details.current!;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !node.contains(event.target)) node.open = false;
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, []);
  return <>
    <div className="hidden items-center gap-1 lg:flex">
      <LanguageSelect />
      <IconButton className="theme-toggle" icon={theme === "dark" ? "sun" : "moon"} pressed={theme === "dark"}
        onMouseDown={preserveLoginFocus}
        label={t("common.toggleTheme")} onClick={toggleTheme} />
    </div>
    <details className="relative lg:hidden" ref={details} onKeyDown={event => {
      if (event.key === "Escape") {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary className="icon-button list-none" onMouseDown={preserveLoginFocus} aria-label={t("user.settings")}><Icon name="settings" size={20} /></summary>
      <div className="header-preferences">
        <LanguageSelect />
        <Button className="theme-toggle" aria-pressed={theme === "dark"} onMouseDown={preserveLoginFocus} onClick={toggleTheme}>
          <Icon name={theme === "dark" ? "sun" : "moon"} />{t("common.toggleTheme")}
        </Button>
      </div>
    </details>
  </>;
}

function MobileActions() {
  const { t, locale } = useI18n();
  const path = usePathname();
  const router = useRouter();
  const [panel, setPanel] = useState<"menu" | "search">();
  const [filter, setFilter] = useState("");
  const id = useId();
  const dismiss = () => setPanel(undefined);
  useEffect(() => {
    const desktop = matchMedia("(min-width: 1024px)");
    desktop.addEventListener("change", dismiss);
    return () => desktop.removeEventListener("change", dismiss);
  }, []);
  const choices = navItems.flatMap(item => item.children ?? [item])
    .filter(item => t(item.labelKey).toLocaleLowerCase(locale).includes(filter.trim().toLocaleLowerCase(locale)));
  return <>
    <button className="mobile-menu-trigger lg:hidden" type="button" aria-expanded={panel === "menu"}
      aria-controls={panel === "menu" ? id : undefined} aria-haspopup="dialog" onClick={() => { setFilter(""); setPanel("menu"); }}>
      <Icon name="menu" /><span className="truncate">{t("site.menu")}</span>
    </button>
    <IconButton icon="search" size={20} className="lg:hidden" label={t("common.search")} aria-haspopup="dialog"
      controls={panel === "search" ? id : undefined} expanded={panel === "search"} onClick={() => setPanel("search")} />
    {panel && <Dialog sheet id={id} aria-labelledby={id + "-title"} onDismiss={dismiss}>
      <div className="flex items-center justify-between">
        <h2 id={id + "-title"} className="font-bold">{t(panel === "search" ? "common.search" : "site.mainNavigation")}</h2>
        <IconButton icon="close" label={t("common.close")} onClick={dismiss} />
      </div>
      {panel === "menu" ? <>
        <Input className="mt-3" type="search" name="filter" autoComplete="off" aria-label={t("common.search")}
          placeholder={t("site.filterSections")} value={filter} onChange={event => setFilter(event.target.value)} />
        <nav aria-label={t("site.mainNavigation")} className="mobile-sections">
          {choices.map(item => <Link key={item.href} href={item.href} target={item.external ? "_blank" : undefined}
            rel={item.external ? "noopener noreferrer external" : undefined} onClick={dismiss}
            aria-current={path === item.href ? "page" : undefined} data-active={isSection(path, item.href)}>
            {t(item.labelKey)}{item.external && " ↗"}
          </Link>)}
        </nav>
        {!choices.length && <p role="status">{t("site.noSections")}</p>}
      </> : <form role="search" className="mt-4 grid gap-3" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        dismiss();
        router.push(String(data.get("section")) + "?q=" + encodeURIComponent(String(data.get("q")).trim()));
      }}>
        <Select name="section" aria-label={t("site.mainNavigation")}>
          {navItems.filter(item => ["/mods", "/modpacks", "/tutorials", "/servers"].includes(item.href))
            .map(item => <option key={item.href} value={item.href}>{t(item.labelKey)}</option>)}
        </Select>
        <Input name="q" type="search" aria-label={t("common.search")} required />
        <Button variant="primary" type="submit">{t("common.search")}</Button>
      </form>}
    </Dialog>}
  </>;
}

export function SiteHeader({ unread }: { unread?: UnreadSummary }) {
  const { t } = useI18n();
  const path = usePathname();
  const query = useSearchParams();
  const { token, user, loginRevision, ready, error } = useAuthSnapshot();
  const brand = useSiteBrand();
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = headerRef.current!;
    const measure = () => document.documentElement.style.setProperty("--site-header-height", Math.ceil(header.getBoundingClientRect().height) + "px");
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(header);
    return () => { observer.disconnect(); document.documentElement.style.removeProperty("--site-header-height"); };
  }, []);

  return <header ref={headerRef} className="site-header">
    <BackendStatusBanner />
    <div className="header-row" key={path + "?" + query.toString()}>
      <Link className="header-brand" data-nf-home href="/" aria-label={t("common.home")}>
        <BrandLogo src={brand.logoUrl} />
        <span className="hidden max-w-44 truncate lg:block">{brand.siteName}</span>
      </Link>
      <MobileActions />
      <DesktopNavigation />
      <Preferences />
      {!ready ? <span className="inline-flex size-11 shrink-0 items-center justify-center" role="status">{!error && <><Icon className="ui-spinner" name="loader" size={20} /><span className="sr-only">{t("common.loading")}</span></>}</span> : user ? <HeaderAccount key={loginRevision} user={user} token={token} unread={unread} />
        : <LoginReturnLink className="button-primary max-w-24 px-3 text-sm" nextPath={path || "/"} />}
    </div>
  </header>;
}
