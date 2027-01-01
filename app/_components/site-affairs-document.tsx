"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { effectiveDate, legalVersion, loadLegalDocuments } from "../_lib/legal-documents.mts";
import { documentCodes, documentLabel, type SiteAffairsPage, type SiteDocumentCode } from "../_lib/site-document.mts";
import { loadSiteDocument } from "../_lib/site-affairs-api";
import { normalizeUILocale } from "../_lib/ui-locale.mts";
import { useSiteBrand } from "./site-brand-provider";
import { MarkdownRenderer } from "./markdown-document";
import { Badge } from "./ui/controls";
import { Icon } from "./ui/icon";
import "./legal-document.css";

type Heading = { id: string; text: string };

function sectionNumber(index: number) {
  return String(index + 1).padStart(2, "0");
}

function outlineLabel(text: string, index: number) {
  // The navigation already displays its own ordinal next to each heading.
  const prefix = `${index + 1}. `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function Contents({ sections }: { sections: Heading[] }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState(sections[0].id);
  useEffect(() => {
    const headings = sections.map(({ id }) => document.getElementById(id));
    function track() {
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const active = atEnd ? headings.at(-1) : headings.findLast(el => el && el.getBoundingClientRect().top <= 180);
      setCurrent(active?.id ?? sections[0].id);
    }
    track();
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    return () => {
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", track);
    };
  }, [sections]);

  const list = <ol className="space-y-1">
    {sections.map(({ id, text }, index) => (
      <li key={id}>
        <a href={`#${id}`} aria-current={current === id ? "location" : undefined}
          className="target-link w-full gap-3 rounded-lg px-3 py-2 text-sm leading-5 text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--foreground)] aria-[current=location]:bg-[var(--accent-soft)] aria-[current=location]:font-semibold aria-[current=location]:text-[var(--accent-strong)]">
          <span aria-hidden className="font-mono text-xs tabular-nums">{sectionNumber(index)}</span>
          {outlineLabel(text, index)}
        </a>
      </li>
    ))}
  </ol>;
  const label = <span className="inline-flex items-center gap-2 text-sm font-semibold">
    <Icon name="orderedList" size={18} />{t("legal.toc")}
  </span>;
  return <nav aria-label={t("legal.toc")} className="min-w-0 self-start lg:sticky lg:top-24 print:hidden">
    <div className="focus-scroll hidden max-h-[calc(100dvh-7rem)] overflow-auto lg:block">
      <div className="mb-3 px-3">{label}</div>
      {list}
    </div>
    <details className="group surface px-4 lg:hidden">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between hover:text-[var(--accent)]">
        {label}<Icon name="down" className="group-open:rotate-180" />
      </summary>
      <div className="pb-4">{list}</div>
    </details>
  </nav>;
}

function useSiteDocument(code: SiteDocumentCode, locale: string, initial?: SiteAffairsPage) {
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<SiteAffairsPage | null | undefined>(initial);
  useEffect(() => {
    if (initial && !attempt) return;
    const controller = new AbortController();
    loadSiteDocument(code, locale, controller.signal).then(document => {
      if (!controller.signal.aborted) setPage(document);
    }).catch(() => {
      if (!controller.signal.aborted) setPage(null);
    });
    return () => controller.abort();
  }, [code, locale, attempt, initial]);
  return { page, retry: () => { setPage(undefined); setAttempt(value => value + 1); } };
}

type DocumentProps = { code: SiteDocumentCode; initial?: SiteAffairsPage };

export function SiteAffairsDocument({ code, initialLocale, initial }: DocumentProps & { initialLocale: string }) {
  const { locale } = useI18n();
  return <DocumentContent key={code + locale} code={code} initial={locale === initialLocale ? initial : undefined} />;
}

function DocumentContent({ code, initial }: DocumentProps) {
  const { t, locale } = useI18n();
  const { page, retry } = useSiteDocument(code, locale, initial);
  const site = useSiteBrand().siteName || "MCMods-cn";
  const language = normalizeUILocale(page?.locale ?? "") || locale;
  const edition = code === "about" ? undefined : use(loadLegalDocuments(language))[code];
  const [headings, setHeadings] = useState<Heading[]>([]);
  const outline = useMemo(() => {
    const anchors = new Map<string, string>();
    if (edition) Object.entries(edition.sections).forEach(([id, [title]], index) => {
      anchors.set(title, id);
      anchors.set(`${index + 1}. ${title}`, id);
    });
    return { anchors, onChange: setHeadings };
  }, [edition]);

  useEffect(() => {
    if (!headings.length || !location.hash) return;
    let id: string;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    if (headings.some(item => item.id === id)) document.getElementById(id)?.scrollIntoView();
  }, [headings]);

  const fallbackSummary = edition?.summary ?? t("siteAffairs.aboutSummary", { site });
  const fallbackSections: Record<string, readonly string[]> = edition?.sections ?? {
    about: [t("siteAffairs.aboutHeading"), t("siteAffairs.aboutBody")],
  };
  const baseline = (numbered: boolean) => Object.values(fallbackSections).map(([heading, ...body], index) =>
    ["## " + (numbered ? `${index + 1}. ` : "") + heading, ...body].join("\n\n")).join("\n\n");
  const source = page?.bodyMarkdown;
  const hasSummary = source?.startsWith(fallbackSummary + "\n");
  const summary = !page || hasSummary ? fallbackSummary : "";
  const markdown = source ? (hasSummary ? source.slice(fallbackSummary.length).trim() : source)
    : baseline(false).replaceAll("{site}", () => site.replace(/([\\`*_[\]<>])/g, "\\$1"));
  const original = edition && (!page || (hasSummary && [false, true].some(numbered =>
    markdown === baseline(numbered).replaceAll("{site}", "MCMods-cn"))));
  const date = page?.updatedAt || page?.effectiveDate || (original ? effectiveDate : "");
  return <main className="legal-document mx-auto w-full max-w-6xl px-4 py-6 wrap-anywhere sm:px-6 sm:py-10 lg:px-8">
    <header className="mb-6 flex flex-wrap items-center justify-between gap-5 sm:mb-8">
      <div>
        <Link className="target-link rounded-lg" href="/site-affairs"><Badge tone="accent">{t("nav.siteAffairs")}</Badge></Link>
        <h1 lang={language} className="mt-3 tracking-tight">{page?.title || t(documentLabel(code))}</h1>
        {date && <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[0.8125rem] leading-5 text-[var(--muted)] tabular-nums">
          {t("legal.dates")} <time dateTime={date}>{date.slice(0, 10)}</time>
          {original && <>· {legalVersion}</>}
        </p>}
      </div>
      <nav aria-label={t("nav.siteAffairs")} className="surface flex w-full flex-wrap gap-1 p-1 text-sm sm:w-auto sm:max-w-full print:hidden">
        {documentCodes.map(key => (
          <Link key={key} href={`/site-affairs/${key}`} aria-current={code === key ? "page" : undefined}
            className="target-link min-h-11 flex-1 justify-center gap-2 rounded-lg px-2 py-2 text-center font-medium text-[var(--muted)] hover:bg-[var(--panel-subtle)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:font-bold aria-[current=page]:text-[var(--accent-strong)] sm:px-4">
            <Icon name={key === "privacy" ? "shield" : "file"} className="shrink-0" size={18} />
            {t(documentLabel(key))}
          </Link>
        ))}
      </nav>
    </header>
    {page === null && <p role="status" className="mb-4 flex flex-wrap items-center gap-2 text-sm text-[var(--muted)] print:hidden">
      {t("siteAffairs.baseline")} <button type="button" className="button-secondary" onClick={retry}>{t("common.retry")}</button>
    </p>}
    {language !== locale && <p className="mb-4 text-sm text-[var(--muted)]">{t("siteAffairs.fallback", { locale: language })}</p>}
    <div className={headings.length ? "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] lg:gap-10 print:block" : ""}>
      {headings.length > 0 && <Contents sections={headings} />}
      <article lang={language} className="surface mx-auto min-w-0 max-w-3xl p-5 sm:p-8 lg:p-10">
        {summary && <aside className="mb-6 rounded-lg bg-[var(--accent-soft)] p-4 text-sm leading-6 text-[var(--accent-strong)] sm:px-5">
          <strong lang={locale} className="mb-1 flex items-center gap-2"><Icon name="shield" size={18} />{t("legal.summary")}</strong>
          {summary}
        </aside>}
        <section><MarkdownRenderer documentOutline={outline} emptyText="" markdown={markdown} /></section>
        <div lang={locale} className="mt-6 flex flex-wrap gap-x-6 gap-y-1 border-t border-[var(--line)] pt-4 text-sm font-semibold text-[var(--accent)]">
          <Link href="/issues" prefetch={false} className="target-link gap-2 rounded-sm hover:underline">
            {t("footer.feedback")} <Icon name="arrowRight" size={16} />
          </Link>
          {code !== "about" && <Link href="/site-affairs/about" prefetch={false} className="target-link gap-2 rounded-sm hover:underline">
            {t("nav.aboutSite")} <Icon name="arrowRight" size={16} />
          </Link>}
        </div>
      </article>
    </div>
  </main>;
}
