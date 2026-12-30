"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { loginReturnHref } from "../_lib/navigation";
import { apiRequest } from "../_lib/api";
import { communityCategoryLabel } from "../_lib/community-category.mts";
import { loadCommunityPosts, communityPostCollection, communityPostCoverURL, type CommunityPostSummary } from "../_lib/community-post-api";
import { useI18n } from "../_lib/i18n-provider";
import { useCatalogTitle } from "./use-catalog-title";
import { projectDisplayNames, type ProjectCatalogStats } from "../_lib/mod-catalog-data";
import { pluginLoaders, simpleProjectOptionLabel } from "../_lib/simple-project-facets.mts";
import type { BackendModList, BackendModCard } from "../_lib/mod-api";
import type { BackendModpackCard, BackendModpackList } from "../_lib/modpack-api";
import { largeProjectIconURL, localizedSimpleProject, simpleProjectIconURL, type SimpleProjectCard, type SimpleProjectList } from "../_lib/simple-project-api";
import { serverIconURL, serverPrimaryTags, type ServerCatalogItem, type ServerCatalogResponse } from "../_lib/server-api";
import { useSiteBrand } from "./site-brand-provider";
import { ServerAddress } from "./server-address";
import { BrandLogo } from "./ui/brand-logo";
import { Badge, Button, Input, Select, Skeleton } from "./ui/controls";
import { Icon, type IconName } from "./ui/icon";
import { IconButton } from "./ui/icon-button";

type Category = { name: string; href: string; icon: IconName };
const shortcuts: Category[] = [
  { name: "mods", href: "/mods", icon: "cube" },
  { name: "modpacks", href: "/modpacks", icon: "layers" },
  { name: "plugins", href: "/plugins", icon: "plug" },
  { name: "resourcePacks", href: "/resource-packs", icon: "image" },
  { name: "shaders", href: "/shaders", icon: "sun" },
  { name: "maps", href: "/maps", icon: "map" },
  { name: "datapacks", href: "/datapacks", icon: "codeBlock" },
  { name: "servers", href: "/servers", icon: "server" },
  { name: "authors", href: "/authors", icon: "user" },
];
const searchCategories = [...shortcuts, ...["addons", "tutorials", "news", "discussions"].map(name => ({ name, href: "/" + name }))];
const resources = shortcuts.filter(item => ["resourcePacks", "shaders", "maps", "datapacks"].includes(item.name));

type Resource = {
  id: string; name: string; summary: string; href: string; icon: string;
  versions: string[]; loaders: string[]; timestamp: string; stats?: ProjectCatalogStats;
};

function project(record: BackendModCard | BackendModpackCard, type: "mod" | "modpack", locale: string): Resource {
  const { primaryName: name, secondaryName: localizedName, siteId, iconUrl } = record;
  const compatibilities = record.compatibilities ?? [];
  return {
    id: siteId, name: projectDisplayNames({ name, localizedName }, locale).displayName || siteId,
    href: `/${type}s/${encodeURIComponent(siteId)}`, icon: largeProjectIconURL({ type, siteId, iconUrl }),
    versions: [...new Set(compatibilities.flatMap(entry => entry.versions))],
    loaders: compatibilities.map(entry => entry.loader), summary: record.summary, stats: record.stats,
    timestamp: record.updatedAt || record.publishedAt || record.createdAt,
  };
}

function plugin(record: SimpleProjectCard, locale: string): Resource {
  const { name, summary } = localizedSimpleProject(record, locale);
  return {
    id: record.siteId, name: name || record.siteId, summary, href: "/plugins/" + encodeURIComponent(record.siteId),
    icon: simpleProjectIconURL(record), versions: record.minecraftVersions, loaders: record.loaders,
    timestamp: record.updatedAt || record.publishedAt || record.createdAt,
  };
}

async function loadHotMods(signal: AbortSignal, locale: string) {
  const result = await apiRequest<BackendModList>(`/api/v1/mods?sort=heat&order=desc&limit=6&offset=0&locale=${encodeURIComponent(locale)}`, { signal, cache: "no-store" });
  return (result.items ?? []).map(item => project(item, "mod", locale));
}
async function loadModpacks(signal: AbortSignal, locale: string) {
  const result = await apiRequest<BackendModpackList>(`/api/v1/modpacks?sort=published&order=desc&limit=3&offset=0&locale=${encodeURIComponent(locale)}`, { signal, cache: "no-store" });
  return (result.items ?? []).map(item => project(item, "modpack", locale));
}
async function loadPlugins(signal: AbortSignal, locale: string) {
  const result = await apiRequest<SimpleProjectList>(`/api/v1/content-projects/plugin?sort=published&order=desc&limit=3&offset=0&locale=${encodeURIComponent(locale)}`, { signal, cache: "no-store" });
  return (result.items ?? []).map(item => plugin(item, locale));
}
async function loadServers(signal: AbortSignal, locale: string) {
  const result = await apiRequest<ServerCatalogResponse>("/api/v1/servers?sort=heat&order=desc&limit=3", { signal, cache: "no-store", headers: { "Accept-Language": locale } });
  return result.items ?? [];
}

const community = [
  { kind: "tutorial", title: "tutorialTitle", empty: "noTutorials", sort: "heat", icon: "review" },
  { kind: "discussion", title: "discussionTitle", empty: "noDiscussions", sort: "published", icon: "chat" },
  { kind: "news", title: "newsTitle", empty: "noNews", sort: "published", icon: "bell" },
] as const;
const feeds = community.map(({ kind, title, empty, sort, icon }) => ({
  title, empty, icon, href: `/${communityPostCollection(kind)}?sort=${sort}&order=desc`,
  load: async (signal: AbortSignal, locale: string) => (await loadCommunityPosts(kind, { sort, order: "desc", limit: 3, locale }, "", signal)).items,
}));

type HomeList<T> = { items: T[]; status: "loading" | "ready" | "failed"; busy: boolean; retry: () => void };

function useHomeList<T>(locale: string, load: (signal: AbortSignal, locale: string) => Promise<T[]>): HomeList<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ locale: string; attempt: number; items: T[]; status: "ready" | "failed" }>();
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal, locale).then((items) => {
      if (!controller.signal.aborted) setResult({ locale, attempt, items, status: "ready" });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ locale, attempt, items: [], status: "failed" });
    });
    return () => controller.abort();
  }, [load, locale, attempt]);
  const current = result?.attempt === attempt && (result.locale === locale || result.status === "ready") ? result : undefined;
  return { items: current?.items ?? [], status: current?.status ?? "loading", busy: current?.locale !== locale,
    retry: () => setAttempt((previous) => previous + 1) };
}

export function HomePage() {
  useCatalogTitle();
  const { t } = useI18n();
  return <>
    <DiscoveryHeader />
    <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-4 py-6 md:gap-10 md:py-8">
      <Feed title="hotTitle" icon="flame" href="/mods?sort=heat&order=desc" load={loadHotMods}
        empty="noResources" count={6} render={item => <ResourceCard item={item} key={item.id} />} />
      <Feed title="modpacksTitle" icon="layers" href="/modpacks?sort=published&order=desc" load={loadModpacks}
        empty="noModpacks" render={item => <ResourceCard item={item} key={item.id} />} />
      <Feed title="pluginsTitle" icon="plug" href="/plugins?sort=published&order=desc" load={loadPlugins}
        empty="noPlugins" render={item => <ResourceCard item={item} key={item.id} />} />
      <Feed title="serversTitle" icon="server" href="/servers" load={loadServers} more="allServers"
        empty="noServers" render={item => <ServerCard server={item} key={item.id} />} />
      <section aria-labelledby="home-resources">
        <SectionHeader title="resourcesTitle" icon="grid" id="home-resources" href="/addons" more="addons" />
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {resources.map(item => <Link key={item.href} href={item.href} prefetch={false}
            className="surface interactive-card group grid grid-cols-[auto_minmax(0,1fr)] gap-3 p-4 hover:border-[var(--accent)]">
            <span className="grid size-10 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"><Icon name={item.icon} size={20} /></span>
            <div>
              <h3 className="group-hover:text-[var(--accent)]">{t("nav." + item.name)}</h3>
              <p className="mt-1 text-sm leading-5 text-[var(--muted)]">{t("home.categories." + item.name + "Desc")}</p>
            </div>
          </Link>)}
        </div>
      </section>
      <div className="grid gap-6 lg:grid-cols-3">
        {feeds.map(feed => <Feed key={feed.title} {...feed} compact render={item => <CommunityRow item={item} key={item.id} />} />)}
      </div>
    </div>
  </>;
}

function DiscoveryHeader() {
  const { t } = useI18n();
  const { user } = useAuthSnapshot();
  const brand = useSiteBrand();
  const router = useRouter();
  const [category, setCategory] = useState("/mods");
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    router.push(value ? `${category}?q=${encodeURIComponent(value)}` : category);
  }
  return <header className="border-b border-[var(--line)] bg-[var(--panel)]">
    <div className="mx-auto max-w-7xl px-4 pt-6 pb-4 lg:pt-10 lg:pb-6">
      <div className="grid items-center gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12">
        <div className="flex items-start gap-3">
          <BrandLogo size={56} src={brand.logoUrl} />
          <div className="min-w-0">
            <h1 className="tracking-tight">{t("home.heroTitle")}</h1>
            <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("home.heroDescription")}</p>
          </div>
        </div>
        <div>
          <form className="home-search" role="search" onSubmit={search}>
            <Select id="home-category" aria-label={t("home.searchCategory")} name="category" density="touch" value={category}
              onChange={event => setCategory(event.target.value)}>
              {searchCategories.map(item => <option key={item.href} value={item.href}>{t("nav." + item.name)}</option>)}
            </Select>
            <div>
              <Input id="home-search" aria-label={t("home.searchPlaceholder")} name="q" autoComplete="off" spellCheck={false}
                density="touch" placeholder={t("home.searchHint")} type="search" />
              <Button type="submit" variant="primary" className="min-h-11">
                <Icon name="search" /><span className="max-sm:sr-only">{t("home.searchAction")}</span>
              </Button>
            </div>
          </form>
          <div className="mt-1 flex flex-wrap gap-x-4 text-sm font-semibold text-[var(--accent)]">
            <Link className="target-link min-h-11 gap-1.5 rounded hover:underline" href={user ? "/mods/new" : loginReturnHref("/mods/new", null, "")}>
              <Icon name="plus" size={16} />{t(user ? "largeProjects.create.mod" : "browse.loginToSubmit")}
            </Link>
            <Link className="target-link min-h-11 gap-1.5 rounded hover:underline" href="/discussions"><Icon name="chat" size={16} />{t("home.discussions")}</Link>
            <Link className="target-link min-h-11 gap-1.5 rounded hover:underline" href="/tools"><Icon name="settings" size={16} />{t("nav.tools")}</Link>
          </div>
        </div>
      </div>
      <nav aria-label={t("home.categoryTitle")} className="mt-3 grid grid-cols-3 gap-1 border-t border-[var(--line)] pt-3 lg:mt-5 lg:grid-cols-9 lg:pt-5">
        {shortcuts.map(({ name, href, icon }) => <Link prefetch={false} href={href} key={href}
          className="interactive-card flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg py-2 text-center text-sm font-semibold text-balance hyphens-auto hover:bg-[var(--panel-subtle)]">
          <Icon name={icon} size={20} className="text-[var(--accent)]" />{t(name === "authors" ? "home.creators" : "nav." + name)}
        </Link>)}
      </nav>
    </div>
  </header>;
}

type Heading = { title: string; icon: IconName; href: string; more?: string };
function SectionHeader({ id, title, icon, href, more = "viewMore" }: Heading & { id: string }) {
  const { t } = useI18n();
  return <header className="flex flex-wrap items-center justify-between gap-x-3">
    <h2 id={id} className="flex items-center gap-2"><Icon name={icon} size={20} className="shrink-0 text-[var(--accent)]" />{t("home." + title)}</h2>
    <Link className="target-link min-h-11 gap-1.5 rounded text-sm font-semibold text-[var(--accent)] hover:underline" prefetch={false} href={href}>
      {t(more === "addons" ? "nav.addons" : "home." + more)}<Icon name="arrowRight" size={16} />
    </Link>
  </header>;
}

function Feed<T>({ load, render, empty, compact, count = 3, ...heading }: Heading & {
  load: (signal: AbortSignal, locale: string) => Promise<T[]>;
  render: (item: T) => ReactNode;
  empty: string;
  compact?: boolean;
  count?: number;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const { items, status, busy, retry } = useHomeList(locale, load);
  return <section aria-labelledby={id} aria-busy={busy} className="min-w-0">
    <SectionHeader {...heading} id={id} />
    {status === "failed" ? <div className="surface mt-3 flex items-center justify-between gap-2 p-3 text-sm">
      <span role="status">{t("home.sectionUnavailable")}</span>
      <IconButton label={t("common.retry")} icon="refresh" tooltip={t("common.retry") + " · " + t("home." + heading.title)} onClick={retry} />
    </div> : status === "ready" && !items.length ? <p className="surface mt-3 p-5 text-center text-sm text-[var(--muted)]">{t("home." + empty)}</p>
      : <div className={compact ? "surface mt-3 divide-y divide-[var(--line)]" : "mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"}>
        {status === "loading" ? <>
          <span role="status" className="sr-only">{t("common.loading")}</span>
          {Array.from({ length: count }, (_, index) => <Skeleton key={index} className={compact ? "h-20" : "h-44"} />)}
        </> : items.map(render)}
      </div>}
  </section>;
}

function ResourceCard({ item }: { item: Resource }) {
  const { t, locale } = useI18n();
  const loader = item.loaders?.[0];
  const format = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  return <Link href={item.href} prefetch={false} className="surface interactive-card group flex min-w-0 flex-col gap-3 p-4 hover:border-[var(--accent)]">
    <div className="flex items-center gap-3">
      <ResourceIcon src={item.icon} name={item.name} />
      <div className="min-w-0">
        <h3 className="line-clamp-2 group-hover:text-[var(--accent)]">{item.name}</h3>
        <Tags version={item.versions?.[0]} loader={loader && pluginLoaders.includes(loader) ? simpleProjectOptionLabel(loader, t) : loader} />
      </div>
    </div>
    <p className="line-clamp-2 text-sm leading-5 text-[var(--muted)]">{item.summary || t("home.resourceFallback")}</p>
    <div className="catalog-meta mt-auto flex flex-wrap items-center justify-between gap-2">
      <time dateTime={item.timestamp}>{t("mods.card.updated")} · {formatDate(item.timestamp, locale)}</time>
      {item.stats && <span className="flex gap-3">
        <span className="inline-flex items-center gap-1"><Icon name="download" size={16} /><span className="sr-only">{t("mods.card.siteDownloads")}</span>{format.format(item.stats.downloads)}</span>
        <span className="inline-flex items-center gap-1"><Icon name="bookmark" size={16} /><span className="sr-only">{t("mods.card.favorites")}</span>{format.format(item.stats.favorites)}</span>
      </span>}
    </div>
  </Link>;
}

function Tags({ version, loader, children }: { version?: string; loader?: string; children?: ReactNode }) {
  return <div className="mt-1 flex flex-wrap gap-1 empty:hidden">
    {version && <Badge tone="accent">MC {version}</Badge>}
    {loader && <Badge>{loader}</Badge>}
    {children}
  </div>;
}

function ResourceIcon({ src, name }: { src?: string; name: string }) {
  const [failed, setFailed] = useState("");
  const ink = Array.from(name).reduce((sum, letter) => (sum + letter.codePointAt(0)!) % 4, 0);
  return <span aria-hidden="true" className="catalog-icon size-14">
    {src && failed !== src ? <Image unoptimized alt="" className="card-media size-full object-contain"
      height={56} width={56} src={src} onError={() => setFailed(src)} /> :
      <span data-ink={ink} className="resource-initials text-lg">{Array.from(name.trim()).slice(0, 2).join("").toUpperCase() || "MC"}</span>}
  </span>;
}

function ServerCard({ server }: { server: ServerCatalogItem }) {
  const { t } = useI18n();
  return <article className="surface interactive-card flex min-w-0 flex-col gap-3 p-4 hover:border-[var(--accent)]">
    <Link className="group flex items-center gap-3 rounded-lg" prefetch={false} href={"/servers/" + encodeURIComponent(server.id)}>
      <ResourceIcon src={serverIconURL(server.iconUrl)} name={server.name} />
      <div className="min-w-0">
        <h3 className="line-clamp-2 group-hover:text-[var(--accent)]">{server.name}</h3>
        <Tags version={server.minecraftVersions?.[0]} loader={server.loader || (server.modded ? t("servers.modded") : undefined)}>
          {server.edition && <Badge>{server.edition}</Badge>}
          {serverPrimaryTags.includes(server.primaryTag) && <Badge>{t("servers.tags." + server.primaryTag)}</Badge>}
        </Tags>
      </div>
    </Link>
    <p className="line-clamp-2 text-sm leading-5 text-[var(--muted)]">{server.shortDescription || t("servers.noSummary")}</p>
    <div className="catalog-meta mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={server.online ? "accent" : undefined}>{t(server.online == null ? "common.unknownValue" : server.online ? "servers.online" : "servers.offline")}</Badge>
        {server.online && <span>{t("servers.players")} {server.playersOnline ?? "?"} / {server.playersMax ?? "?"}</span>}
      </div>
      <ServerAddress id={server.id} address={server.address} />
    </div>
  </article>;
}

function CommunityRow({ item }: { item: CommunityPostSummary }) {
  const { locale, t } = useI18n();
  const category = item.kind === "tutorial" && item.category && communityCategoryLabel(t, item.kind, item.category);
  return <Link className="group flex min-h-20 items-center gap-3 rounded-lg p-4 hover:bg-[var(--panel-subtle)]"
    href={`/${communityPostCollection(item.kind)}/${encodeURIComponent(item.id)}`} prefetch={false}>
    {item.coverUrl && <Image unoptimized width={56} height={40} src={communityPostCoverURL(item.coverUrl)} alt="" className="h-10 w-14 shrink-0 rounded object-cover" />}
    <div className="min-w-0 flex-1">
      <h3 className="truncate text-sm group-hover:text-[var(--accent)]">{item.title}</h3>
      <div className="catalog-meta mt-1 flex gap-2">
        {category && <span className="truncate text-[var(--accent)]">{category}</span>}
        <span className="truncate">{item.authorName}</span>
        <time className="ml-auto shrink-0" dateTime={item.createdAt}>{formatDate(item.createdAt, locale)}</time>
      </div>
    </div>
  </Link>;
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" }).format(date);
}
