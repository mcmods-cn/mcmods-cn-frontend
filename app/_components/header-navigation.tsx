"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { Icon } from "./ui/icon";
import { IconButton } from "./ui/icon-button";
import { Popover, usePopover } from "./ui/popover";

type HeaderNavItem = {
  labelKey: string;
  href: string;
  external?: boolean;
  children?: HeaderNavItem[];
};

export const navItems: HeaderNavItem[] = [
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

export function isSection(path: string, href: string) {
  return path === href || path.startsWith(href + "/");
}

function inSection(path: string, item: HeaderNavItem) {
  return isSection(path, item.href) || item.children?.some(child => isSection(path, child.href));
}

// Measure each whole group (including the split Mods trigger). Off-page items
// stay measurable for font changes without leaking partial links at the edges.
export function DesktopNavigation() {
  const { t, locale } = useI18n();
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  const [starts, setStarts] = useState(() => navItems.map((_, index) => index));
  const [first, setFirst] = useState(0);
  const page = Math.max(0, starts.findLastIndex(start => start <= first));
  const end = starts[page + 1] ?? navItems.length;
  const nextFocus = useRef<number | null>(null);

  useLayoutEffect(() => {
    const list = nav.current!;
    const nodes = [...list.children] as HTMLElement[];
    let initial = true;
    const measure = () => {
      if (!list.clientWidth) return;
      const gap = parseFloat(getComputedStyle(list).columnGap);
      const pages = [0];
      let width = 0;
      nodes.forEach((node, index) => {
        const size = node.getBoundingClientRect().width;
        if (width && width + gap + size > list.clientWidth - 1) {
          pages.push(index);
          width = 0;
        }
        width += size + (width ? gap : 0);
      });
      setStarts(previous => previous.join() === pages.join() ? previous : pages);
      const focused = nodes.findIndex(node => node.contains(document.activeElement));
      if (focused >= 0) setFirst(focused);
      else if (initial) setFirst(Math.max(0, navItems.findIndex(item => inSection(path, item))));
      initial = false;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    nodes.forEach(node => observer.observe(node));
    measure();
    return () => observer.disconnect();
  }, [locale, path]);

  useLayoutEffect(() => {
    const index = nextFocus.current;
    if (index === null) return;
    nextFocus.current = null;
    nav.current?.children[index]?.querySelector<HTMLElement>(".nav-item")?.focus({ preventScroll: true });
  });

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (!(event.target instanceof Element) || !event.target.matches(".nav-item")) return;
    const items = [...nav.current!.querySelectorAll<HTMLElement>(".nav-item")];
    const index = items.indexOf(event.target as HTMLElement);
    const dest = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (dest === undefined) return;
    event.preventDefault();
    const target = items[(dest + items.length) % items.length];
    const group = Number(target.closest<HTMLElement>("[data-index]")!.dataset.index);
    if (group >= starts[page] && group < end) target.focus({ preventScroll: true });
    else { nextFocus.current = group; setFirst(group); }
  }

  return <div className="desktop-nav hidden lg:flex">
    <IconButton icon="left" label={t("site.scrollNavigationLeft")} disabled={!page}
      onClick={() => setFirst(starts[page - 1])} />
    <nav aria-label={t("site.mainNavigation")} ref={nav} onKeyDown={navigate}>
      {navItems.map((item, index) => {
        const visible = index >= starts[page] && index < end;
        return <div key={item.href} data-index={index} className="nav-group" inert={!visible} data-active={!!inSection(path, item)}>
          {item.children
            ? <NavigationMenu key={String(visible)} item={item} path={path} />
            : <Link className="nav-item" aria-current={path === item.href ? "page" : undefined} href={item.href}>{t(item.labelKey)}</Link>}
        </div>;
      })}
    </nav>
    <IconButton icon="right" label={t("site.scrollNavigationRight")} disabled={end === navItems.length}
      onClick={() => setFirst(end)} />
  </div>;
}

function NavigationMenu({ item, path }: { item: HeaderNavItem; path: string }) {
  const { t } = useI18n();
  const { id, rootProps, triggerProps, open, pin, close } = usePopover();
  const links = useRef<HTMLDivElement>(null);
  const requested = useRef<number | null>(null);
  const split = !item.children!.some(child => child.href === item.href);

  function focus(index: number) {
    const items = links.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    if (items?.length && open) items[(index + items.length) % items.length].focus();
    else { requested.current = index; pin(); }
  }

  useLayoutEffect(() => {
    if (open && requested.current !== null) {
      const items = links.current!.querySelectorAll<HTMLElement>('[role="menuitem"]');
      items[requested.current === -1 ? items.length - 1 : 0]?.focus();
      requested.current = null;
    }
  }, [open]);

  return <div {...rootProps} className="nav-split">
    {split && <Link className="nav-item" href={item.href} aria-current={path === item.href ? "page" : undefined}
      onClick={() => close()}>{t(item.labelKey)}</Link>}
    <button type="button" {...triggerProps} className="nav-item" aria-haspopup="menu"
      aria-label={split ? t("site.expandNav", { section: t(item.labelKey) }) : undefined}
      onClick={() => focus(0)} onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          focus(event.key === "ArrowDown" ? 0 : -1);
        }
      }}>
      {!split && t(item.labelKey)}<Icon name="down" size={16} />
    </button>
    <Popover id={id} open={open} className={split ? "nav-menu" : "nav-menu align-end"}>
      <div ref={links} role="menu" aria-label={t(item.labelKey)} onKeyDown={event => {
        if (event.key === "Tab") {
          // Let native Tab proceed from the trigger in the document's order.
          close(true);
          return;
        }
        const current = [...links.current!.children].indexOf(event.target as Element);
        const index = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: -1 }[event.key];
        if (index !== undefined) { event.preventDefault(); focus(index); }
      }}>
        {item.children!.map(child => <Link key={child.href} role="menuitem" tabIndex={-1}
          href={child.href} target={child.external ? "_blank" : undefined}
          rel={child.external ? "noopener noreferrer external" : undefined}
          aria-current={path === child.href ? "page" : undefined} onClick={() => close()}>
          {t(child.labelKey)}{child.external && " ↗"}
        </Link>)}
      </div>
    </Popover>
  </div>;
}
