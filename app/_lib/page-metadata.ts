import "server-only";
import { cache } from "react";
import { contentLanguageCandidates, normalizeContentLanguage } from "./content-language";
import { brandedTitle } from "./site-brand-metadata.mts";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { resolvePublicSiteURL } from "./deployment-env.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { serverAPIURL } from "./server-api-url";
import { defaultUILocale, normalizeUILocale, uiLocaleCookieName } from "./ui-locale.mts";
import { changelogCollections } from "./page-query.mts";
import { catalogSections } from "./project-catalog.mts";

export const siteOrigin = resolvePublicSiteURL(process.env.NEXT_PUBLIC_SITE_URL, process.env.NODE_ENV);
const sections = new Map(Object.entries({
  ...Object.fromEntries(catalogSections),
  "mods-tag": "nav.modsTags", "recipe-types": "nav.recipeTypes",
  authors: "nav.authors", teams: "nav.authors", tutorials: "nav.tutorials",
  issues: "nav.issues", news: "nav.news", discussions: "nav.discussions", tools: "nav.tools", servers: "nav.servers",
  "site-affairs": "nav.siteAffairs", skins: "nav.skins", blueprints: "nav.blueprints", players: "skins.playerProfiles",
  reviews: "site.reviewQueue", login: "login.title", admin: "common.admin", user: "user.title", messages: "site.messageCenter",
  permissions: "permissions.title", changelogs: "changelog.title",
}));
const kinds = new Map([["tutorial", "tutorials"], ["issue", "issues"], ["discussion", "discussions"], ["news", "news"]]);

// De-duplicate anonymous reads only within the current server render.
export const publicRecord = cache(async function publicRecord(path: string): Promise<{ status: number; data?: Record<string, unknown> }> {
  try {
    const response = await fetch(serverAPIURL(path), {
      cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: response.status };
    }
    const { data } = await response.json();
    return { status: response.status, data };
  } catch { return { status: 0 }; }
});

export async function metadataMessages() {
  const locale = normalizeUILocale((await cookies()).get(uiLocaleCookieName)?.value) ?? defaultUILocale;
  const messages = (await loadLocaleDictionary(locale)).default;
  return { locale, label: (key: string) => readMessage(messages, key) };
}

function detailPath(root: string, id: string) {
  if (!id || id === "new" || id === "upload") return;
  if ([...kinds.values()].includes(root)) return "/api/v1/community/posts/" + id;
  if (root === "teams" || root === "authors") return "/api/v1/creators/" + id;
  if (["mods", "modpacks", "blueprints", "skins", "servers", "changelogs"].includes(root)) return "/api/v1/" + root + "/" + id;
  const project = Object.entries(changelogCollections).find(([, slug]) => slug === root);
  if (project) return "/api/v1/content-projects/" + project[0] + "/" + id;
}

function plain(value: unknown, limit = 180) {
  return typeof value === "string" ? [...value.replace(/\s+/g, " ").trim()].slice(0, limit).join("") : "";
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function publicDetail(root: string, data: Record<string, unknown>, locale: string) {
  const creator = root === "authors" || root === "teams";
  const change = root === "changelogs";
  const record = asRecord(creator ? data.creator : change ? data.item : data);
  if (!record || (record.reviewStatus !== undefined && record.reviewStatus !== "approved")
    || (record.visibility !== undefined && record.visibility !== "public")) return;
  const source = creator ? data : record;
  const versions = new Map<string, Record<string, unknown>>();
  if (Array.isArray(source.localizations)) {
    for (const value of source.localizations) {
      const entry = asRecord(value);
      if (typeof entry?.locale === "string") versions.set(normalizeContentLanguage(entry.locale), entry);
    }
  }
  const languages = contentLanguageCandidates(locale, "", plain(source.defaultLocale));
  const translated = languages.map(language => versions.get(language)).find(Boolean) ?? versions.values().next().value;
  const chineseName = locale.startsWith("zh") && (root === "mods" || root === "modpacks") && plain(record.secondaryName);
  const name = change
    ? [plain(asRecord(data.target)?.name), plain(record.projectVersion)].filter(Boolean).join(" · ")
    : translated?.name ?? translated?.title ?? (chineseName || record.primaryName) ?? record.title ?? record.name ?? record.displayName;
  return {
    title: plain(name, 110),
    summary: plain(translated?.summary ?? record.summary ?? record.shortDescription ?? record.description
      ?? translated?.bodyMarkdown ?? translated?.contentMarkdown ?? source.descriptionMarkdown ?? record.bodyMarkdown),
    collection: kinds.get(String(record.kind)),
  };
}

export async function pageMetadata(brand: Promise<string>): Promise<Metadata> {
  const [{ label, locale }, request] = await Promise.all([metadataMessages(), headers()]);
  const path = request.get("x-site-path") || "/";
  const [, root, id, sub] = path.split("/");
  const privatePage = ["user", "messages", "admin", "permissions", "reviews", "login", "log"].includes(root)
    || /\/(new|edit|members|upload|history)$/.test(path);
  const filtered = request.get("x-site-filtered") === "1";
  const key = root === "site-affairs"
    ? new Map([["about", "nav.aboutSite"], ["changelogs", "nav.siteChangelogs"], ["blackroom", "nav.blackroom"]]).get(id) ?? "nav.siteAffairs"
    : sections.get(root);
  let title = key && label(key);
  let summary = root === "login" ? label("login.subtitle") : root ? undefined : label("home.title");
  const announcement = root === "site-affairs" && id === "changelogs" && sub && path.split("/").length === 4;
  let canonical = !privatePage && key && (!sub || announcement) ? path : "";
  let unavailable = false;
  const endpoint = announcement ? `/api/v1/site-affairs/changelogs/${sub}?locale=${locale}` : !privatePage && !sub && detailPath(root, id);
  if (endpoint) {
    const { data } = await publicRecord(endpoint);
    const detail = data && publicDetail(root, data, locale);
    if (detail) {
      title = detail.title || title;
      summary = detail.summary;
      if (detail.collection) canonical = "/" + detail.collection + "/" + id;
    } else {
      title = undefined;
      canonical = "";
      unavailable = true;
    }
  }
  if (path.endsWith("/new") || path.endsWith("/edit")) title = [label(path.endsWith("/new") ? "common.create" : "common.edit"), title].filter(Boolean).join(" · ");
  const siteName = await brand;
  return {
    title: brandedTitle(siteName, title),
    description: summary || [title, siteName].filter(Boolean).join(" · "),
    alternates: canonical ? { canonical: siteOrigin + canonical } : undefined,
    robots: privatePage || filtered || unavailable ? { index: false, follow: !privatePage } : undefined,
  };
}
