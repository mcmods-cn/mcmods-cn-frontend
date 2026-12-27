"use client";

/* eslint-disable @next/next/no-img-element */

import { useSearchParams } from "next/navigation";
import { pageNumber as parsePage } from "../_lib/page-location.mts";
import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { Skeleton } from "./ui/controls";
import { calendarDate as formatDate } from "../_lib/localized-units.mts";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import {
  loadAboutPage,
  loadBlackroom,
  loadBlackroomRecord,
  loadSiteChangelog,
  loadSiteChangelogs,
  type BlackroomRecord,
} from "../_lib/site-affairs-api";
import { useHistoryPage } from "./use-history-page";
import { CommentSection } from "./comment-section";
import { MarkdownRenderer } from "./markdown-renderer";

export function AboutSitePage() {
  const { locale } = useI18n();
  return <AboutSitePageContent key={locale} />;
}

function AboutSitePageContent() {
  const { locale, t } = useI18n();
  const load = useCallback((signal: AbortSignal) => loadAboutPage(locale, signal), [locale]);
  const { value: page, error, retry } = useAffairsDetail(load);
  if (!page) return <PageState error={error} retry={retry} />;
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><article className="mx-auto max-w-5xl">
    <AffairsHeader kicker={t("siteAffairs.title")} title={page.title} />
    {page.locale !== locale ? <p className="mt-4 rounded-lg border border-[var(--warning)] bg-[var(--panel)] px-4 py-3 text-sm font-bold">{t("siteAffairs.fallback", { locale: page.locale })}</p> : null}
    <section className="markdown-preview mt-8"><MarkdownRenderer emptyText="" markdown={page.bodyMarkdown} /></section>
  </article></main>;
}

export function SiteChangelogListPage() {
  const { locale } = useI18n();
  return <SiteChangelogList key={locale} locale={locale} />;
}

function SiteChangelogList({ locale }: { locale: string }) {
  const { t } = useI18n();
  const read = useCallback((cursor: string, signal: AbortSignal) => loadSiteChangelogs(locale, cursor, signal), [locale]);
  const { headingRef, pageNumber, page, delay, message, loading, retry, canGoBack, canGoNext, previous, next } = useHistoryPage(true, read, t("common.loadFailed"), "page");
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><section className="mx-auto max-w-5xl">
    <AffairsHeader kicker={t("siteAffairs.title")} title={t("siteAffairs.changelogs")}  headingRef={headingRef} />
    <ListStatus delay={delay} loading={loading} message={message} retry={retry} initial={!page} />
    <div aria-busy={loading} className="mt-7 grid gap-4">{page?.items.map((item) => <article className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5" key={item.id}>
      <time className="text-sm font-bold text-[var(--accent)]" dateTime={item.changeDate}>{formatDate(item.changeDate, locale)}</time>
      <h2 className="mt-2 text-xl font-bold"><Link id={"entry-" + item.id} className="target-link hover:text-[var(--accent)] hover:underline" href={`/site-affairs/changelogs/${item.id}${pageNumber > 1 ? "?fromPage=" + pageNumber : ""}`}>{item.title}</Link></h2>
      <p className="mt-2 text-sm text-[var(--muted)]">{t("siteAffairs.language", { locale: item.locale })}</p>
      <p className="mt-3 line-clamp-3 whitespace-pre-line leading-7 text-[var(--muted)]">{item.summary}</p>
    </article>)}</div>
    {!loading && page?.items.length === 0 && !message ? <p className="mt-8 text-center font-bold text-[var(--muted)]">{t("siteAffairs.noChangelogs")}</p> : null}
		<div className="mt-6 flex justify-between"><button className="button-secondary focus-ring" disabled={!canGoBack} type="button" onClick={previous}>{t("common.previous")}</button><button className="button-secondary focus-ring" disabled={!canGoNext} type="button" onClick={next}>{t("common.next")}</button></div>
  </section></main>;
}

export function SiteChangelogDetailPage({ id }: { id: string }) {
  const { locale } = useI18n();
  return <SiteChangelogDetailContent key={`${id}:${locale}`} id={id} />;
}

function SiteChangelogDetailContent({ id }: { id: string }) {
  const { locale, t } = useI18n();
  const load = useCallback((signal: AbortSignal) => loadSiteChangelog(id, locale, signal), [id, locale]);
  const page = parsePage(useSearchParams().get("fromPage"));
  const back = (page > 1 ? "?page=" + page : "") + "#entry-" + encodeURIComponent(id);
  const { value: item, error, retry } = useAffairsDetail(load);
  if (!item) return <PageState error={error} retry={retry} />;
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><article className="mx-auto max-w-5xl">
    <Link className="target-link font-bold text-[var(--accent)] hover:underline" href={"/site-affairs/changelogs" + back}>← {t("siteAffairs.changelogs")}</Link>
    <h1 className="mt-5">{item.title}</h1>
    <p className="mt-3 text-sm text-[var(--muted)]">{formatDate(item.changeDate, locale)} · {t("siteAffairs.language", { locale: item.locale })}</p>
    {item.locale !== locale ? <p className="mt-4 rounded-lg border border-[var(--warning)] px-4 py-3 text-sm font-bold">{t("siteAffairs.fallback", { locale: item.locale })}</p> : null}
    <section className="markdown-preview mt-8"><MarkdownRenderer emptyText="" markdown={item.bodyMarkdown} /></section>
  </article></main>;
}

export function BlackroomListPage() {
  const { t } = useI18n();
  const { headingRef, pageNumber, page, delay, message, loading, retry, canGoBack, canGoNext, previous, next } = useHistoryPage(true, loadBlackroom, t("common.loadFailed"), "page");
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><section className="mx-auto max-w-6xl">
    <AffairsHeader kicker={t("siteAffairs.title")} title={t("siteAffairs.blackroom")}  headingRef={headingRef} />
    <ListStatus delay={delay} loading={loading} message={message} retry={retry} initial={!page} />
    <div aria-busy={loading} className="mt-7 grid gap-4 md:grid-cols-2">{page?.items.map((item) => <BlackroomCard pageNumber={pageNumber} item={item} key={item.id} />)}</div>
    {!loading && page?.items.length === 0 && !message ? <p className="mt-8 text-center font-bold text-[var(--muted)]">{t("siteAffairs.noBans")}</p> : null}
    <div className="mt-6 flex justify-between"><button className="button-secondary focus-ring" disabled={!canGoBack} type="button" onClick={previous}>{t("common.previous")}</button><button className="button-secondary focus-ring" disabled={!canGoNext} type="button" onClick={next}>{t("common.next")}</button></div>
  </section></main>;
}

export function BlackroomDetailPage({ id }: { id: string }) {
  return <BlackroomDetailContent key={id} id={id} />;
}

function BlackroomDetailContent({ id }: { id: string }) {
  const { locale, t } = useI18n();
  const load = useCallback((signal: AbortSignal) => loadBlackroomRecord(id, signal), [id]);
  const page = parsePage(useSearchParams().get("fromPage"));
  const back = (page > 1 ? "?page=" + page : "") + "#entry-" + encodeURIComponent(id);
  const { value: item, error, retry } = useAffairsDetail(load);
  if (!item) return <PageState error={error} retry={retry} />;
  return <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]"><article className="mx-auto max-w-5xl">
    <Link className="target-link font-bold text-[var(--accent)] hover:underline" href={"/site-affairs/blackroom" + back}>← {t("siteAffairs.blackroom")}</Link>
    <section className="mt-5 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-6"><div className="flex items-center gap-4">
      {item.avatarUrl ? <img width={64} height={64} alt="" className="h-16 w-16 rounded-full object-cover" src={item.avatarUrl} /> : <span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--panel-subtle)] text-2xl font-bold">{item.username.slice(0, 1)}</span>}
      <div><h1>{item.username}</h1><Link className="target-link text-sm text-[var(--accent)] hover:underline" href={`/user/${item.userId}`}>{t("siteAffairs.userProfile")}</Link></div>
    </div><dl className="mt-6 grid gap-4 sm:grid-cols-2"><Meta label={t("siteAffairs.reason")} value={item.customReason || item.reasonCode} /><Meta label={t("siteAffairs.status")} value={banStatus(item, t)} /><Meta label={t("siteAffairs.startsAt")} value={new Date(item.startsAt).toLocaleString(locale)} /><Meta label={t("siteAffairs.endsAt")} value={item.endsAt ? new Date(item.endsAt).toLocaleString(locale) : t("siteAffairs.permanent")} /></dl></section>
    <section className="mt-8"><h2 className="text-2xl font-bold">{t("siteAffairs.publicRecord")}</h2><div className="markdown-preview mt-4"><MarkdownRenderer emptyText={t("siteAffairs.noPublicRecord")} markdown={item.publicRecordMarkdown || ""} /></div></section>
    <CommentSection targetKey={item.id} targetType="ban_record" />
  </article></main>;
}

function BlackroomCard({ item, pageNumber }: { item: BlackroomRecord; pageNumber: number }) {
  const { t } = useI18n();
  return <article className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5"><div className="flex gap-4">
    {item.avatarUrl ? <img width={56} height={56} alt="" className="h-14 w-14 rounded-full object-cover" src={item.avatarUrl} /> : <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-[var(--panel-subtle)] text-xl font-bold">{item.username.slice(0, 1)}</span>}
    <div className="min-w-0 flex-1"><h2 className="truncate text-xl font-bold">{item.username}</h2><p className="mt-1 text-sm text-[var(--muted)]">{item.customReason || item.reasonCode}</p><p className="mt-2 font-bold text-[var(--accent)]">{banStatus(item, t)}</p></div>
  </div><Link id={"entry-" + item.id} className="button-secondary focus-ring mt-4 block text-center" href={`/site-affairs/blackroom/${item.id}${pageNumber > 1 ? "?fromPage=" + pageNumber : ""}`}>{t("siteAffairs.viewRecord")}</Link></article>;
}

function banStatus(item: BlackroomRecord, t: (key: string, params?: Record<string, string | number>) => string) {
  if (item.status === "released") return t("siteAffairs.released");
  if (item.status === "permanent") return t("siteAffairs.permanent");
	if (item.status === "unknown") return t("siteAffairs.unknownStatus");
  if (!item.endsAt) return t("siteAffairs.permanent");
  const remaining = Math.max(0, new Date(item.endsAt).getTime() - Date.now());
  if (remaining <= 0) return t("siteAffairs.released");
  const hours = Math.ceil(remaining / 3_600_000);
  return hours >= 24 ? t("siteAffairs.daysRemaining", { count: Math.ceil(hours / 24) }) : t("siteAffairs.hoursRemaining", { count: hours });
}

function AffairsHeader({ kicker, title,headingRef }: {headingRef?:React.Ref<HTMLHeadingElement>; kicker: string; title: string }) { return <header className="border-b border-[var(--line)] pb-6"><p className="font-bold text-[var(--accent)]">{kicker}</p><h1 ref={headingRef} tabIndex={-1} className="mt-2">{title}</h1></header>; }
function Meta({ label, value }: { label: string; value: string }) { return <div><dt className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{label}</dt><dd className="mt-1 font-bold">{value}</dd></div>; }
function PageMessage({ message, retry, delay }: { delay: number; message: string; retry: () => void }) {
  const { t } = useI18n();
  return <div className="mt-6 flex flex-wrap items-center gap-3 rounded-lg border border-[var(--red)] p-4" role="alert"><span>{message}</span><button className="button-secondary focus-ring" onClick={retry} type="button" disabled={!!delay}>{delay ? t("common.retryIn", { seconds: delay }) : t("common.retry")}</button></div>;
}
function useAffairsDetail<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ value?: T; error?: ReadFailure }>({});
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(value => {
      if (!controller.signal.aborted) setState({ value });
    }).catch(reason => {
      if (!controller.signal.aborted) setState({ error: readFailure(reason) });
    });
    return () => controller.abort();
  }, [attempt, load]);
  return { ...state, retry: () => { setState({}); setAttempt(n => n + 1); } };
}

function PageState({ error, retry }: { error?: ReadFailure; retry: () => void }) {
  const { t } = useI18n();
  return <main className="min-h-screen px-4 py-8"><article className="mx-auto max-w-5xl space-y-4">
    <h1 className="sr-only">{t("siteAffairs.title")}</h1>
    {error ? <ReadError error={error} retry={retry} /> : <>
      <p role="status" className="sr-only">{t("common.loading")}</p>
      <Skeleton className="h-5 w-32" /><Skeleton className="h-10 w-2/3" />
      <Skeleton className="h-5 w-48" /><Skeleton className="h-36 w-full" />
    </>}
  </article></main>;
}

function ListStatus({ loading, message, retry, initial, delay }: { delay: number; loading: boolean; message: string; retry: () => void; initial: boolean }) {
  const { t } = useI18n();
  if (message) return <PageMessage delay={delay} message={message} retry={retry} />;
  if (!loading) return null;
  return <div role="status" className={initial?"mt-4":"sr-only"}>{t("common.loading")}
    {initial && <div aria-hidden="true" className="mt-2 h-32 rounded-xl bg-[var(--panel-subtle)] motion-safe:animate-pulse" />}
  </div>;
}
