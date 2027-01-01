"use client";

/* eslint-disable @next/next/no-img-element */
import { readCollection } from "../_lib/collection-api";
import { collectWindows } from "../_lib/collection-pages.mts";
import { IconButton } from "./ui/icon-button";
import { ServerAddress } from "./server-address";
import Link from "next/link";
import { PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { apiRequest } from "../_lib/api";
import { type AuthSnapshot, hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { formatMinecraftLanguages } from "../_lib/minecraft-languages";
import { type ServerDetail as ServerDetailRecord, type ServerHistory, type ServerMod, serverIconURL } from "../_lib/server-api";
import { nearestSample, chartSeries } from "../_lib/server-history.mts";
import { serverReturnHref } from "../_lib/server-cursor-pagination.mts";
import { useNearViewport } from "./use-near-viewport";
import type { ServerPreview } from "../_lib/server-preview.mts";
import { ProjectModList } from "./project-mod-list";
import { MarkdownRenderer } from "./markdown-renderer";
import { ServerSubmissionWizard } from "./server-submission-wizard";
import { RatingPanel } from "./rating-panel";
import { ContentMetricsPanel } from "./content-metrics-panel";
import { ProjectChangelog } from "./project-changelog";
import { UnifiedReportButton } from "./unified-report-dialog";
import { ProjectFollowButton } from "./project-follow-button";
import { ProjectEditorApplicationButton } from "./project-editor-application";
import { ProjectDetailLoadFeedback, useProjectDetailQuery } from "./project-detail-load-boundary";

type HistoryRange = ServerHistory["range"];
const ranges: HistoryRange[] = ["24h", "7d", "30d", "90d"];

function serverModText(mod: ServerMod) {
  return [mod.modName, mod.modSlug, mod.modId, mod.id, mod.version].join(" ");
}

type ServerDetailProps = { serverId: string; preview?: ServerPreview };

export function ServerDetail(props: ServerDetailProps) {
  const auth = useAuthSnapshot();
  return <ServerDetailSession auth={auth} key={`${auth.generation}:${auth.user?.id || "guest"}:${props.serverId}`} {...props} />;
}

function ServerDetailSession({ auth, serverId, preview }: ServerDetailProps & { auth: AuthSnapshot }) {
  const { locale, t } = useI18n();
  const { token } = auth;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawRange = searchParams.get("range");
  const range: HistoryRange = ranges.includes(rawRange as HistoryRange) ? rawRange as HistoryRange : "24h";
  const [history, setHistory] = useState<ServerHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [editOpen, setEditOpen] = useState(() => searchParams.has("draft"));
  const readDetail = useCallback((signal: AbortSignal) =>
    readCollection<ServerDetailRecord>(`/api/v1/servers/${encodeURIComponent(serverId)}`, ["modLimit"], { signal }, token), [serverId, token]);
  // A public preview never grants permission. Editors and restored drafts
  // need the authoritative authenticated record and optimistic edit version.
  const needsDetail = editOpen || ["project.edit." + serverId, "server.edit." + serverId, "server.review", "admin.*"]
    .some(permission => hasPermission(auth.user, permission));
  const load = useCallback(async (signal: AbortSignal) =>
    preview && !needsDetail ? preview : readDetail(signal), [preview, needsDetail, readDetail]);
  const loadMods = useCallback(async (signal: AbortSignal) => {
    const current = await readDetail(signal);
    if (current.id !== serverId || current.reviewStatus !== "approved") throw new Error(t("servers.detail.loadFailed"));
    return collectWindows(current, page => page.mods, page => page.modPage, async (offset, limit) => {
      const next = await readCollection<ServerDetailRecord>("/api/v1/servers/" + encodeURIComponent(serverId)
        + "?modOffset=" + offset + "&modLimit=" + limit, ["modLimit"], { signal }, token);
      if (next.id !== serverId || next.reviewStatus !== "approved" || next.profileVersion !== current.profileVersion) throw new Error(t("servers.detail.loadFailed"));
      return next;
    }, signal);
  }, [readDetail, serverId, t, token]);
  const { state, retry } = useProjectDetailQuery(auth, serverId, load);
  const published = state.status === "ready" && state.data.reviewStatus === "approved";

  useEffect(() => {
    if (!published) return;
    const controller = new AbortController();
    const { signal } = controller;
    queueMicrotask(() => { if (!signal.aborted) { setHistory(null); setHistoryError(null); } });
    apiRequest<ServerHistory>(`/api/v1/servers/${encodeURIComponent(serverId)}/history?range=${range}&resolution=900`, { signal }, token)
      .then((result) => { if (!signal.aborted) setHistory(result); })
      .catch((reason) => { if (!signal.aborted) setHistoryError(reason instanceof Error ? reason.message : ""); });
    return () => controller.abort();
  }, [published, historyAttempt, range, serverId, token]);

  function changeRange(nextRange: HistoryRange) {
    const next = new URLSearchParams(searchParams.toString());
    if (nextRange === "24h") next.delete("range");
    else next.set("range", nextRange);
    router.replace(next.size ? `${pathname}?${next.toString()}` : pathname, { scroll: false });
  }

  if (state.status !== "ready") return <ProjectDetailLoadFeedback errorTitle={t("servers.detail.loadFailed")} notFoundTitle={t("servers.detail.notFound")} onRetry={retry} state={state} />;
  const record = state.data;
  const canEdit = Boolean(token && record.canEdit);
  const modCount = "modCount" in record ? record.modCount : record.mods.length;
  const moreMods = "modCount" in record ? record.moreMods : record.modPage?.hasMore;

  return (
    <main className="min-h-screen bg-[var(--background)] [overflow-wrap:anywhere]">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <Link className="font-bold text-[var(--accent)]" href={serverReturnHref(searchParams.get("from"), serverId)}>← {t("servers.detail.back")}</Link>
        {record.reviewStatus !== "approved" ? <div className="mt-5 rounded-lg border border-[var(--warning)] bg-[var(--warning-soft)] p-4 text-sm font-bold">{t(`servers.reviewStatus.${record.reviewStatus}`)}</div> : null}

        <header className="mt-5 grid grid-cols-1 gap-5 border-b border-[var(--line)] pb-7 sm:grid-cols-[96px_minmax(0,1fr)_auto] sm:items-center">
          {record.iconUrl
            ? <img alt="" className="h-24 w-24 rounded-xl border border-[var(--line)] object-cover [image-rendering:pixelated]" height={96} src={serverIconURL(record.iconUrl)} width={96} />
            : <span className="grid h-24 w-24 place-items-center rounded-xl bg-[var(--panel-subtle)] text-4xl font-black text-[var(--muted)]">?</span>}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-black tracking-tight sm:text-4xl">{record.name}</h1>
              <span className={`rounded-full px-2.5 py-1 text-xs font-black ${record.online ? "bg-[var(--success-soft)] text-[var(--success)]" : "bg-[var(--panel-subtle)] text-[var(--muted)]"}`}>
                {t(record.online ? "servers.online" : "servers.offline")}
              </span>
              {record.modded ? <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-black text-[var(--accent)]">{record.loader || t("servers.modded")}</span> : null}
            </div>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{record.shortDescription || t("servers.noSummary")}</p>
            <div className="mt-2"><ServerAddress key={record.id} id={record.id} address={record.address} /></div>
          </div>
          <div>
            {published && <><ProjectFollowButton publicId={record.id} />
            <UnifiedReportButton className="button-secondary focus-ring mb-3 w-full" targetId={record.id} targetSummary={record.name} targetType="server" />
            <ProjectEditorApplicationButton canEdit={canEdit} projectId={record.id} projectName={record.name} projectType="minecraft_server" returnPath={`/servers/${serverId}`} /></>}
            {canEdit ? <IconButton icon="edit" label={t("common.edit")} onClick={() => setEditOpen(true)} /> : null}
            <div className="grid grid-cols-2 gap-5 text-center sm:grid-cols-1 sm:text-right">
            <span><strong className="block text-2xl">{record.online && typeof record.playersOnline === "number" ? `${record.playersOnline}/${record.playersMax ?? "?"}` : "—"}</strong><small className="text-[var(--muted)]">{t("servers.players")}</small></span>
            <span><strong className="block text-2xl">{typeof record.latencyMs === "number" ? `${record.latencyMs} ms` : "—"}</strong><small className="text-[var(--muted)]">{t("servers.latency")}</small></span>
            </div>
          </div>
        </header>

        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_330px]">
          <div className="min-w-0 space-y-8">
            {published && <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-black">{t("servers.detail.playerHistory")}</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">{t("servers.detail.playerHistoryHint")}</p>
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label={t("servers.detail.range")}>
                  {ranges.map((value) => <button key={value} className={`focus-ring rounded-md border px-3 py-2 text-sm font-black ${range === value ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)]"}`} type="button" onClick={() => changeRange(value)}>{t(`servers.ranges.${value}`)}</button>)}
                </div>
              </div>
              {historyError !== null ? <div className="mt-4 flex flex-wrap items-center gap-3"><p role="alert" className="text-sm font-bold text-[var(--red)]">{historyError || t("servers.detail.loadFailed")}</p><button className="button-secondary focus-ring" type="button" onClick={() => setHistoryAttempt((attempt) => attempt + 1)}>{t("common.retry")}</button></div> : <PlayerHistoryChart history={history} locale={locale} />}
            </section>}

            <section>
              <h2 className="text-2xl font-black">{t("servers.detail.introduction")}</h2>
              <div className="markdown-preview mt-4 border-t border-[var(--line)] pt-5">
                <MarkdownRenderer emptyText={t("servers.detail.noIntroduction")} markdown={record.bodyMarkdown} />
              </div>
            </section>

            <section>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black">{t("servers.detail.mods")}</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">{t(record.modListComplete ? "servers.detail.modListComplete" : "servers.detail.modListInferred")}</p>
                </div>
              </div>
              {record.mods.length ? <ProjectModList mods={record.mods} total={modCount} hasMore={moreMods} loadAll={loadMods} searchText={serverModText}>
                {mod => {
                  const content = (
                    <>
                      <ServerModIcon src={mod.iconUrl} />
                      <span className="min-w-0"><strong className="block">{mod.modName || mod.id}</strong><small className="block font-mono text-[var(--muted)]">{mod.id}{mod.version ? ` · ${mod.version}` : ""}</small></span>
                    </>
                  );
                  return mod.resolved && mod.modSlug
                    ? <Link prefetch={false} key={mod.id} className="flex items-center gap-3 rounded-lg border border-[var(--line)] p-3 hover:border-[var(--accent)]" href={`/mods/${mod.modSlug}`}>{content}</Link>
                    : <div key={mod.id} className="flex items-center gap-3 rounded-lg border border-dashed border-[var(--line)] p-3" title={t("servers.detail.uncollectedMod")}>{content}</div>;
                }}
              </ProjectModList> : <p className="col-span-full rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-[var(--muted)]">{t("servers.detail.noMods")}</p>}
            </section>
          </div>

          <aside className="min-w-0 space-y-4">
            <InfoPanel record={record} />
            {record.links.length ? (
              <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
                <h2 className="font-black">{t("servers.detail.links")}</h2>
                <div className="mt-3 grid gap-2">
                  {record.links.map((link, index) => <a key={`${link.url}-${index}`} className="focus-ring rounded-md border border-[var(--line)] px-3 py-2 text-sm font-bold text-[var(--accent)] hover:border-[var(--accent)]" href={link.url} rel="noreferrer noopener" target="_blank">{link.label || t(`servers.linkKinds.${link.kind}`)} ↗</a>)}
                </div>
              </section>
            ) : null}
            {published && <ContentMetricsPanel sidebar publicId={record.id} />}
          </aside>
        </div>
        {published && <><div className="mt-8"><ProjectChangelog targetId={record.id} targetType="minecraft_server" /></div>
        <RatingPanel targetId={record.id} targetName={record.name} targetType="minecraft_server" /></>}
      </div>
      {editOpen && canEdit && "declaredMods" in record ? (
        <ServerSubmissionWizard
          initialServer={record}
          token={token}
          onClose={() => setEditOpen(false)}
          onSubmitted={() => {
            setEditOpen(false);
            retry();
          }}
        />
      ) : null}
    </main>
  );
}

function ServerModIcon({ src }: { src?: string }) {
  const { ref, near } = useNearViewport<HTMLSpanElement>();
  return <span ref={ref} className="grid h-10 w-10 shrink-0 place-items-center rounded bg-[var(--panel-subtle)]">
    {near && src ? <img alt="" loading="lazy" decoding="async" className="rounded object-cover [image-rendering:pixelated]" height={40} width={40} src={serverIconURL(src)} /> : "?"}
  </span>;
}

function InfoPanel({ record }: { record: ServerDetailRecord | ServerPreview }) {
  const { t } = useI18n();
  const rows = [
    [t("servers.version"), record.minecraftVersions.join(" · ") || record.minecraftVersion || "—"],
    [t("servers.detail.language"), formatMinecraftLanguages(record.languages)],
    [t("servers.detail.category"), t(`servers.tags.${record.primaryTag}`)],
    [t("servers.detail.dedicatedClient"), t(record.dedicatedClient ? "common.yes" : "common.no")],
    [t("servers.whitelist"), t(record.hasWhitelist ? "common.yes" : "common.no")],
    [t("servers.onlineMode"), t(record.onlineMode ? "common.yes" : "common.no")],
  ];
  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
      <h2 className="font-black">{t("servers.detail.information")}</h2>
      <dl className="mt-3 divide-y divide-[var(--line)]">
        {rows.map(([label, value]) => <div key={label} className="grid grid-cols-[120px_1fr] gap-3 py-3 text-sm"><dt className="font-bold text-[var(--muted)]">{label}</dt><dd className="text-right font-bold">{value}</dd></div>)}
      </dl>
      {record.motd ? <div className="mt-3 rounded-md bg-[var(--panel-subtle)] p-3 text-sm leading-6"><span className="block text-xs font-bold text-[var(--muted)]">MOTD</span>{record.motd}</div> : null}
    </section>
  );
}

function PlayerHistoryChart({ history, locale }: { history: ServerHistory | null; locale: string }) {
  const { t } = useI18n();
  const [width, setWidth] = useState(320);
  const host = useRef<HTMLDivElement>(null);
  const ready = !!history?.points.length;
  useEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(1, entry.contentRect.width)));
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [ready]);
  const { points, timestamps, segments, maxPlayers, firstTime, timeSpan } = useMemo(() => chartSeries(history, Math.ceil(width)), [history, width]);
  const height = 280;
  const margin = { left: 54, right: 12, top: 18, bottom: 38 };
  const plotWidth = Math.max(1, width - margin.left - margin.right);
  const plotHeight = height - margin.top - margin.bottom;
  const chartMax = niceMaximum(maxPlayers);
  const x = useCallback((index: number) => margin.left + (timestamps[index] - firstTime) / timeSpan * plotWidth, [firstTime, margin.left, plotWidth, timeSpan, timestamps]);
  const y = useCallback((value: number) => margin.top + plotHeight - (value / chartMax) * plotHeight, [chartMax, margin.top, plotHeight]);
  const plot = useMemo(() => segments.map((segment, index) => {
    if (segment.length === 1) return <circle key={index} cx={x(segment[0])} cy={y(points[segment[0]].playersOnline!)} r="2" fill="var(--accent)" />;
    const path = segment.map((i, j) => `${j ? "L" : "M"}${x(i).toFixed(2)},${y(points[i].playersOnline!).toFixed(2)}`).join(" ");
    return <path key={index} d={path} fill="none" stroke="var(--accent)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />;
  }), [points, segments, x, y]);
  const [selected, setSelected] = useState(-1);
  const activeIndex = points.length ? Math.min(selected < 0 ? points.length - 1 : selected, points.length - 1) : -1;
  const active = activeIndex >= 0 ? points[activeIndex] : null;

  if (!history) return <div className="mt-5 h-64 animate-pulse rounded-lg bg-[var(--panel-subtle)]" />;
  if (!points.length) return <div className="mt-5 rounded-lg border border-dashed border-[var(--line)] py-20 text-center text-sm font-bold text-[var(--muted)]">{t("servers.detail.noHistory")}</div>;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(chartMax * ratio));
  const intervals = Math.max(1, Math.min(5, Math.floor(plotWidth / 82)));
  const xTicks = Array.from({ length: intervals + 1 }, (_, index) => firstTime + timeSpan * index / intervals);

  function chooseFromPointer(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const svgX = ((event.clientX - bounds.left) / bounds.width) * width;
    const targetTime = firstTime + Math.max(0, Math.min(1, (svgX - margin.left) / plotWidth)) * timeSpan;
    setSelected(nearestSample(timestamps, targetTime));
  }

  return (
    <div className="mt-5">
      <div ref={host} className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)]">
        <svg
          aria-label={t("servers.detail.chartAria")}
          className="focus-ring block h-auto w-full touch-pan-y"
          role="img"
          tabIndex={0}
          viewBox={`0 0 ${width} ${height}`}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") { event.preventDefault(); setSelected(Math.max(0, activeIndex - 1)); }
            if (event.key === "ArrowRight") { event.preventDefault(); setSelected(Math.min(points.length - 1, activeIndex + 1)); }
          }}
          onPointerDown={chooseFromPointer}
          onPointerMove={(event) => { if (event.pointerType === "mouse") chooseFromPointer(event); }}
        >
          {yTicks.map((tick) => <g key={tick}><line stroke="var(--line)" strokeWidth="1" x1={margin.left} x2={width - margin.right} y1={y(tick)} y2={y(tick)} /><text fill="var(--muted)" fontSize="12" textAnchor="end" x={margin.left - 9} y={y(tick) + 4}>{tick}</text></g>)}
          {xTicks.map((tick, index) => <text key={tick} fill="var(--muted)" fontSize="12" textAnchor={index === 0 ? "start" : index === xTicks.length - 1 ? "end" : "middle"} x={margin.left + (plotWidth * index) / (xTicks.length - 1)} y={height - 12}>{formatChartTime(tick, locale, history.range)}</text>)}
          {plot}
          {active ? (
            <>
              <line stroke="var(--accent)" strokeDasharray="4 4" x1={x(activeIndex)} x2={x(activeIndex)} y1={margin.top} y2={margin.top + plotHeight} />
              {active.online && typeof active.playersOnline === "number" ? <circle cx={x(activeIndex)} cy={y(active.playersOnline)} fill="var(--panel)" r="5" stroke="var(--accent)" strokeWidth="3" /> : active.online ? null : <circle cx={x(activeIndex)} cy={margin.top + plotHeight} fill="var(--danger)" r="4" />}
            </>
          ) : null}
        </svg>
      </div>
      <div aria-live="polite" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="font-bold">
          {active ? `${new Date(active.checkedAt).toLocaleString(locale)} · ${active.online && typeof active.playersOnline === "number" ? t("servers.detail.playersAtTime", { count: active.playersOnline, max: active.playersMax ?? "?" }) : active.online ? `${t("servers.online")} · ${t("servers.players")} —` : t("servers.offline")}` : "—"}
        </span>
        <span className="text-xs text-[var(--muted)]">{t("servers.detail.updatedAt", { time: new Date(history.generatedAt).toLocaleString(locale) })}</span>
      </div>
    </div>
  );
}

function niceMaximum(value: number) {
  if (value <= 10) return 10;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * magnitude;
}

function formatChartTime(timestamp: number, locale: string, range: HistoryRange) {
  const date = new Date(timestamp);
  return range === "24h"
    ? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(locale, { month: "2-digit", day: "2-digit" });
}
