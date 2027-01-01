"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import {
  ContentMetricActor,
  ContentMetricReference,
  ContentMetrics,
  getContentMetrics,
  recordContentMetricView,
} from "../_lib/content-metrics-api";
import { useI18n } from "../_lib/i18n-provider";

const recordedViews = new Set<string>();
const pendingViews = new Map<string, Promise<void>>();

function recordViewOnce(publicId: string, pageKey: string, viewer: string, token: string) {
  const day = new Date().toISOString().slice(0, 10);
  const key = `mcmods-content-view:${JSON.stringify([viewer, publicId, pageKey, day])}`;
  if (recordedViews.has(key)) return;
  try {
    if (window.sessionStorage.getItem(key) === "1") return;
  } catch {
    /* Storage is optional. */
  }
  const pending = pendingViews.get(key);
  if (pending) return pending;
  const request = recordContentMetricView(publicId, pageKey, token)
    .then(() => {
      if (recordedViews.size >= 512) recordedViews.delete(recordedViews.values().next().value!);
      recordedViews.add(key);
      try {
        window.sessionStorage.setItem(key, "1");
      } catch {
        /* The tab still knows this view succeeded. */
      }
    })
    .catch(() => undefined)
    .finally(() => pendingViews.delete(key));
  pendingViews.set(key, request);
  return request;
}

type MetricsProps = { publicId: string; pageKey?: string; sidebar?: boolean };

export function ContentMetricsPanel({ publicId, pageKey = "detail", sidebar = true }: MetricsProps) {
  const { locale } = useI18n();
  const { token, user } = useAuthSnapshot();
  return (
    <ContentMetricsPanelContent
      key={`${user?.id || "guest"}:${publicId}:${pageKey}:${token}:${locale}`}
      sidebar={sidebar}
      publicId={publicId}
      pageKey={pageKey}
    />
  );
}

function ContentMetricsPanelContent({ publicId, pageKey, sidebar }: Required<MetricsProps>) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const viewer = user?.id || "guest";
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [metrics, setMetrics] = useState<ContentMetrics>();

  useEffect(() => {
    if (!ready || !publicId) return;
    const controller = new AbortController();
    void recordViewOnce(publicId, pageKey, viewer, token);
    getContentMetrics(publicId, locale, token, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setMetrics(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [locale, pageKey, publicId, ready, token, viewer, attempt]);

  const labels = metricLabels(t);
  const formatMetricNumber = (value: number) => formatNumber(value, locale);
  if (!metrics)
    return failed ? (
      <div role="alert" className={sidebar ? "surface flex flex-wrap items-center gap-2 p-4 text-sm text-[var(--danger)]" : ""}>
        {labels.title} · {t("common.loadFailed")}{" "}
        <button
          className="button-secondary focus-ring"
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}
        >
          {t("common.retry")}
        </button>
      </div>
    ) : (
      <p role="status" className={sidebar ? "surface p-4 text-sm text-[var(--muted)]" : ""}>{t("common.loading")}…</p>
    );
  const references = [
    [labels.tutorials, metrics.tutorials],
    [labels.issues, metrics.issues],
    [labels.questions, metrics.discussions],
    [labels.news, metrics.news],
  ] as const;

  return (
    <section data-content-metrics="" className={`min-w-0 [overflow-wrap:anywhere] rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 tabular-nums ${sidebar ? "" : "mt-8 sm:p-6"}`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={sidebar ? "text-[1.0625rem] leading-6 font-bold text-balance" : "text-xl font-bold"}>{labels.title}</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {labels.updated} {formatDate(metrics.statisticsAsOf, locale)}
          </p>
        </div>
        {!sidebar && typeof metrics.heatScore === "number" ? (
          <MetricValue label={labels.heat} value={formatMetricNumber(metrics.heatScore)} accent />
        ) : null}
      </div>
      <dl className={sidebar ? "mt-4 grid gap-2" : "mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"}>
        {sidebar && typeof metrics.heatScore === "number" && (
          <MetricValue sidebar label={labels.heat} value={formatMetricNumber(metrics.heatScore)} accent />
        )}
        <MetricValue
          sidebar={sidebar}
          label={labels.totalViews}
          value={formatMetricNumber(metrics.totalViews)}
          hint={
            metrics.includesChildren && metrics.childViews
              ? `${labels.direct} ${formatMetricNumber(metrics.directViews)} · ${labels.children} ${formatMetricNumber(metrics.childViews)}`
              : undefined
          }
        />
        <MetricValue sidebar={sidebar} label={labels.edits} value={formatMetricNumber(metrics.editCount)} />
        <MetricValue sidebar={sidebar} label={labels.created} value={formatDate(metrics.createdAt, locale)} />
        <MetricValue
          sidebar={sidebar}
          label={labels.lastEdited}
          value={metrics.lastEditedAt ? formatDate(metrics.lastEditedAt, locale) : labels.notEdited}
        />
      </dl>
      <div className="mt-5">
        <ActorList
          sidebar={sidebar}
          actors={metrics.recentEditors}
          empty={labels.noEditors}
          locale={locale}
          title={labels.recentEditors}
        />
      </div>
      {metrics.editors.length ? (
        <div className="mt-5">
          <h3 className="text-sm font-bold text-balance">{labels.projectEditors}</h3>
          <div className={sidebar ? "focus-scroll mt-2 grid max-h-60 min-w-0 grid-cols-1 gap-1 overflow-y-auto p-1" : "focus-scroll mt-2 flex gap-2 overflow-x-auto p-1"}>
            {metrics.editors.map((editor) => (
              <Link
                className={actorLinkClass(sidebar)}
                href={editor.url}
                key={editor.id}
              >
                <Avatar avatar={editor.avatarUrl} name={editor.name} />
                <span className="min-w-0">
                  <strong className="block truncate text-sm">{editor.name}</strong>
                  <span className="block text-xs text-[var(--muted)]">
                    {editor.role === "developer" ? labels.verifiedDeveloper : labels.editor}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
      {metrics.developers.length ? (
        <div className="mt-5">
          <h3 className="text-sm font-bold text-balance">{labels.developers}</h3>
          <div className={sidebar ? "focus-scroll mt-2 grid max-h-60 min-w-0 grid-cols-1 gap-1 overflow-y-auto p-1" : "focus-scroll mt-2 flex gap-2 overflow-x-auto p-1"}>
            {metrics.developers.map((developer) => (
              <Link
                className={actorLinkClass(sidebar)}
                href={developer.url}
                key={`${developer.kind}-${developer.id}`}
              >
                <Avatar avatar={developer.avatarUrl} name={developer.name} />
                <span className="min-w-0">
                  <strong className="block truncate text-sm">{developer.name}</strong>
                  {developer.role ? (
                    <span className="block text-xs text-[var(--muted)]">{developer.role}</span>
                  ) : null}
                </span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
      {references.some(([, items]) => items.length) ? (
        <div className={`mt-4 grid gap-4 border-t border-[var(--line)] pt-4 ${sidebar ? "grid-cols-1" : "md:grid-cols-2 xl:grid-cols-4"}`}>
          {references.map(([title, items]) =>
            items.length ? <ReferenceList items={items} key={title} title={title} /> : null,
          )}
        </div>
      ) : null}
    </section>
  );
}

function MetricValue({
  label,
  value,
  hint,
  sidebar,
  accent = false,
}: {
  label: string;
  value: string;
  hint?: string;
  sidebar?: boolean;
  accent?: boolean;
}) {
  if (sidebar) return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
      <dt className="text-pretty text-[var(--muted)]">{label}</dt>
      <dd className={`font-semibold ${accent ? "text-[var(--accent)]" : ""}`}>{value}</dd>
      {hint && <dd className="basis-full text-xs text-[var(--muted)]">{hint}</dd>}
    </div>
  );
  return (
    <div className="rounded-lg bg-[var(--panel-subtle)] p-3">
      <dt className="text-xs font-bold text-[var(--muted)]">{label}</dt>
      <dd className={`mt-1 break-words text-lg font-black ${accent ? "text-[var(--accent)]" : ""}`}>{value}</dd>
      {hint ? <span className="mt-1 block text-[11px] text-[var(--muted)]">{hint}</span> : null}
    </div>
  );
}

function ActorList({
  sidebar,
  title,
  actors,
  empty,
  locale,
}: {
  title: string;
  sidebar: boolean;
  actors: ContentMetricActor[];
  empty: string;
  locale: string;
}) {
  return (
    <div>
      <h3 className="text-sm font-bold text-balance">{title}</h3>
      {actors.length ? (
        <div className={sidebar ? "focus-scroll mt-2 grid max-h-60 min-w-0 grid-cols-1 gap-1 overflow-y-auto p-1" : "focus-scroll mt-2 flex gap-2 overflow-x-auto p-1"}>
          {actors.map((actor) => (
            <Link
              className={actorLinkClass(sidebar)}
              href={actor.url}
              key={actor.id}
            >
              <Avatar avatar={actor.avatarUrl} name={actor.name} />
              <span className="min-w-0">
                <strong className="block truncate text-sm">{actor.name}</strong>
                <span className="block text-xs text-[var(--muted)]">
                  {formatDate(actor.occurredAt, locale)}
                  {actor.count && actor.count > 1 ? ` · ${actor.count}` : ""}
                </span>
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="mt-2 rounded-lg border border-dashed border-[var(--line)] p-3 text-xs text-[var(--muted)]">
          {empty}
        </p>
      )}
    </div>
  );
}

function actorLinkClass(sidebar: boolean) {
  return `focus-ring flex items-center gap-2 rounded-lg hover:bg-[var(--panel-subtle)] ${sidebar
    ? "min-h-11 min-w-0"
    : "min-w-44 shrink-0 border border-[var(--line)] p-2 hover:border-[var(--accent)]"}`;
}

function Avatar({ avatar, name }: { avatar?: string; name: string }) {
  return avatar ? (
    <Image
      unoptimized
      alt=""
      className="h-9 w-9 shrink-0 rounded-md object-cover"
      height={36}
      src={avatar}
      width={36}
    />
  ) : (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-[var(--accent-soft)] text-xs font-black text-[var(--accent)]">
      {[...name].slice(0, 2).join("")}
    </span>
  );
}

function ReferenceList({ title, items }: { title: string; items: ContentMetricReference[] }) {
  return (
    <div>
      <h3 className="text-sm font-bold text-balance">{title}</h3>
      <div className="mt-2 grid grid-cols-1 gap-1">
        {items.slice(0, 5).map((item) => (
          <Link
            className="focus-ring target-link min-w-0 rounded px-2 py-1 text-sm text-[var(--accent)] hover:bg-[var(--panel-subtle)] hover:underline"
            href={item.url}
            key={item.id}
            title={item.title}
          >
            <span className="min-w-0 truncate">{item.title}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

function metricLabels(t: (key: string) => string) {
  return {
    title: t("contentMetrics.title"),
    updated: t("contentMetrics.updated"),
    heat: t("contentMetrics.heat"),
    totalViews: t("contentMetrics.totalViews"),
    direct: t("contentMetrics.direct"),
    children: t("contentMetrics.children"),
    edits: t("contentMetrics.edits"),
    created: t("contentMetrics.created"),
    lastEdited: t("contentMetrics.lastEdited"),
    notEdited: t("contentMetrics.notEdited"),
    recentEditors: t("contentMetrics.recentEditors"),
    noEditors: t("contentMetrics.noEditors"),
    projectEditors: t("contentMetrics.projectEditors"),
    verifiedDeveloper: t("contentMetrics.verifiedDeveloper"),
    editor: t("contentMetrics.editor"),
    developers: t("contentMetrics.developers"),
    tutorials: t("contentMetrics.tutorials"),
    issues: t("contentMetrics.issues"),
    questions: t("contentMetrics.questions"),
    news: t("contentMetrics.news"),
  };
}
