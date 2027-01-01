import { normalizeUILocale } from "./ui-locale.mts";

export const documentCodes = ["about", "terms", "privacy"] as const;
export type SiteDocumentCode = typeof documentCodes[number];
export function documentLabel(code: SiteDocumentCode) {
  return code === "about" ? "nav.aboutSite" : `footer.${code}`;
}

export type SiteAffairsPage = {
  effectiveDate?: string;
  updatedAt?: string;
  code: string;
  locale: string;
  title: string;
  bodyMarkdown: string;
};

export function documentPath(code: SiteDocumentCode, locale: string) {
  return `/api/v1/site-affairs/${code}?locale=${encodeURIComponent(locale)}`;
}

export function siteDocument(code: SiteDocumentCode, data?: Record<string, unknown>): SiteAffairsPage | undefined {
  if (!data || (data.code !== code && !(code === "about" && data.code === undefined))) return;
  const locale = typeof data.locale === "string" && normalizeUILocale(data.locale);
  if (!locale || typeof data.title !== "string" || !data.title.trim() ||
      typeof data.bodyMarkdown !== "string" || !data.bodyMarkdown.trim()) return;
  const date = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)
    && Number.isFinite(Date.parse(value)) ? value : undefined;
  // The database seeds start with the document title. The public shell already
  // supplies that h1. Keep the editor's Markdown and any distinct headings intact.
  const title = data.title.trim();
  const source = data.bodyMarkdown.trim().replaceAll("\r\n", "\n");
  const prefix = "# " + title + "\n";
  const bodyMarkdown = source.startsWith(prefix) ? source.slice(prefix.length).trimStart() : source;
  return { code, locale, title, bodyMarkdown,
    effectiveDate: date(data.effectiveDate), updatedAt: date(data.updatedAt) };
}
