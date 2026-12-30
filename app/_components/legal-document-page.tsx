"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { effectiveDate, legalVersion, loadLegalDocuments, sectionIds, type LegalKind, type LegalSection } from "../_lib/legal-documents.mts";
import { useSiteBrand } from "./site-brand-provider";
import { Badge } from "./ui/controls";
import { Icon } from "./ui/icon";
import "./legal-document.css";

function sectionNumber(index: number) {
  return String(index + 1).padStart(2, "0");
}

function Contents({ kind, sections }: { kind: LegalKind; sections: Record<string, LegalSection> }) {
  const { t, locale } = useI18n();
  const [current, setCurrent] = useState<string>("scope");
  useEffect(() => {
    const headings = sectionIds[kind].map(id => document.getElementById(id));
    function track() {
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const active = atEnd ? headings.at(-1) : headings.findLast(el => el && el.getBoundingClientRect().top <= 180);
      setCurrent(active?.id ?? "scope");
    }
    track();
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    return () => {
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", track);
    };
  }, [kind, locale]);

  const list = <ol className="space-y-1">
    {sectionIds[kind].map((id, index) => (
      <li key={id}>
        <a href={`#${id}`} aria-current={current === id ? "location" : undefined}
          className="target-link w-full gap-3 rounded-lg px-3 py-2 text-sm leading-5 text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--foreground)] aria-[current=location]:bg-[var(--accent-soft)] aria-[current=location]:font-semibold aria-[current=location]:text-[var(--accent-strong)]">
          <span aria-hidden className="font-mono text-xs tabular-nums">{sectionNumber(index)}</span>
          {sections[id][0]}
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

export function LegalDocumentPage({ kind }: { kind: LegalKind }) {
  const { t, locale } = useI18n();
  const site = useSiteBrand().siteName || "MCMods-cn";
  const { summary, sections }: { summary: string; sections: Record<string, LegalSection> } = use(loadLegalDocuments(locale))[kind];
  return <main className="legal-document mx-auto max-w-6xl px-4 py-6 wrap-anywhere sm:px-6 sm:py-10 lg:px-8">
    <header className="mb-6 flex flex-wrap items-center justify-between gap-5 sm:mb-8">
      <div>
        <Badge tone="accent">{t("legal.category")}</Badge>
        <h1 className="mt-3 tracking-tight">{t(`footer.${kind}`)}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[0.8125rem] leading-5 text-[var(--muted)] tabular-nums">
          {t("legal.dates")} <time dateTime={effectiveDate}>{effectiveDate}</time>
          <span aria-hidden>·</span> {legalVersion}
        </p>
      </div>
      <nav aria-label={t("legal.category")} className="surface grid w-full grid-cols-2 gap-1 p-1 text-sm sm:w-auto sm:max-w-full print:hidden">
        {(["terms", "privacy"] as const).map(key => (
          <Link key={key} href={`/${key}`} aria-current={kind === key ? "page" : undefined}
            className="target-link min-h-11 justify-center gap-2 rounded-lg px-2 py-2 text-center font-medium text-[var(--muted)] hover:bg-[var(--panel-subtle)] aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:font-bold aria-[current=page]:text-[var(--accent-strong)] sm:px-4">
            <Icon name={key === "terms" ? "file" : "shield"} className="shrink-0" size={18} />
            {t(`footer.${key}`)}
          </Link>
        ))}
      </nav>
    </header>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] lg:gap-10 print:block">
      <Contents kind={kind} sections={sections} />
      <article className="surface mx-auto min-w-0 max-w-3xl p-5 sm:p-8 lg:p-10">
        <aside className="rounded-lg bg-[var(--accent-soft)] p-4 text-sm leading-6 text-[var(--accent-strong)] sm:px-5">
          <strong className="mb-1 flex items-center gap-2"><Icon name="shield" size={18} />{t("legal.summary")}</strong>
          {summary}
        </aside>
        {sectionIds[kind].map((id, index) => {
          const [heading, ...paragraphs] = sections[id];
          return <section key={id} aria-labelledby={id} className="mt-8 border-b border-[var(--line)] pb-8 last:border-0 last:pb-0">
            <h2 id={id} tabIndex={-1} className="flex scroll-mt-24 items-baseline gap-3 text-xl sm:text-[1.375rem]">
              <span aria-hidden className="font-mono text-base font-semibold text-[var(--accent)] tabular-nums">{sectionNumber(index)}</span>
              {heading}
            </h2>
            {paragraphs.map((text, i) => (
              <p key={i} className={i === 0 && (id === "copyright" || id === "sharing")
                ? "mt-4 rounded-lg bg-[var(--panel-subtle)] p-4 font-semibold leading-7" : "mt-3 text-base leading-7 text-pretty"}>
                {text.replaceAll("{site}", () => site)}
              </p>
            ))}
            {id === "contact" && <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm font-semibold text-[var(--accent)]">
              <Link href="/issues" prefetch={false} className="target-link gap-2 rounded-sm hover:underline">
                {t("footer.feedback")} <Icon name="arrowRight" size={16} />
              </Link>
              <Link href="/site-affairs/about" prefetch={false} className="target-link gap-2 rounded-sm hover:underline">
                {t("nav.aboutSite")} <Icon name="arrowRight" size={16} />
              </Link>
            </div>}
          </section>;
        })}
      </article>
    </div>
  </main>;
}
