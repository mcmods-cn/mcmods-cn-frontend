"use client";

import { Icon, type IconName } from "./ui/icon";
import { Badge } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { navigateAdmin, useAdminQuery } from "./admin-navigation";
import Link from "next/link";
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  adminProjectDetailStateMatches,
  beginAdminProjectDetailLoad,
  completeAdminProjectDetailLoad,
  failAdminProjectDetailLoad,
  type AdminProjectDetailState,
  visibleAdminProjectDetail,
} from "../_lib/admin-project-detail-state.mts";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";

type SiteMetricPoint = {
  date: string;
  activeUsers: number;
  views: number;
  actions: number;
  newUsers: number;
  reviewSubmissions: number;
};

export type AdminDashboardData = {
  cards: Array<{ label: string; value: number; tone: string }>;
  overview: {
    onlineUsers: number;
    monthlyActiveUsers: number;
    totalUsers: number;
    totalProjects: number;
    approvedProjects: number;
    pendingReviews: number;
    viewsToday: number;
    actionsToday: number;
    oss: {
      sampledAt?: string;
      activeFiles: number;
      storedBytes: number;
      sourceBytes: number;
      pendingScans: number;
      quarantinedFiles: number;
      uploadsToday: number;
    };
    trend: SiteMetricPoint[];
    updatedAt: string;
  };
};

type ProjectSummary = {
  id: string;
  type: string;
  name: string;
  url: string;
  reviewStatus: string;
  views: number;
  editCount: number;
  heat: number;
  rating: number;
  favorites: number;
  comments: number;
  downloads: number;
  createdAt: string;
  updatedAt: string;
  lastEditedAt?: string;
};

type ProjectMetricPoint = {
  date: string;
  views: number;
  heat: number;
  favorites: number;
  comments: number;
  ratings: number;
  downloads: number;
};

type ProjectList = { items: ProjectSummary[]; limit: number; hasMore: boolean; nextCursor?: string };
type ProjectDetail = { project: ProjectSummary; trend: ProjectMetricPoint[]; days: number };
type SiteMetric = "activeUsers" | "views" | "actions" | "newUsers";
type ProjectMetric = "heat" | "views" | "favorites" | "comments" | "ratings" | "downloads";

const emptyOverview: AdminDashboardData["overview"] = {
  onlineUsers: 0,
  monthlyActiveUsers: 0,
  totalUsers: 0,
  totalProjects: 0,
  approvedProjects: 0,
  pendingReviews: 0,
  viewsToday: 0,
  actionsToday: 0,
  oss: {
    activeFiles: 0,
    storedBytes: 0,
    sourceBytes: 0,
    pendingScans: 0,
    quarantinedFiles: 0,
    uploadsToday: 0,
  },
  trend: [],
  updatedAt: "",
};

const projectTypes = ["", "mod", "modpack", "plugin", "addon", "datapack", "map", "resource_pack", "shader_pack", "minecraft_server"];

export function AdminDashboardPanel({ initialData, token, featureStatus, storageInventory }: {
  initialData: AdminDashboardData;
  token: string;
  featureStatus?: React.ReactNode;
  storageInventory?: React.ReactNode;
}) {
  const { locale, t } = useI18n();
  const [refreshedDashboard, setRefreshedDashboard] = useState<AdminDashboardData | null>(null);
  const requestedMetric = useAdminQuery("overview").get("metric");
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [clock, setClock] = useState(0);

  useEffect(() => {
    const updateClock = () => setClock(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active: AbortController | undefined;
    const refresh = () => {
      active?.abort();
      const controller = new AbortController();
      active = controller;
      if (document.visibilityState !== "visible") { setRefreshing(false); return; }
      setRefreshing(true);
      void apiRequest<AdminDashboardData>("/api/v1/admin/dashboard", { cache: "no-store", signal: controller.signal }, token)
        .then((value) => { if (!controller.signal.aborted) { setRefreshedDashboard(value); setFailed(false); setClock(Date.now()); } })
        .catch(() => { if (!controller.signal.aborted) setFailed(true); })
        .finally(() => { if (!controller.signal.aborted) setRefreshing(false); });
    };
    if (attempt) refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [attempt, token]);

  const dashboard = refreshedDashboard ?? initialData;
  const overview = dashboard.overview ?? emptyOverview;
  const siteMetrics: Array<{ key: SiteMetric; label: string }> = [
    { key: "activeUsers", label: t("admin.dashboard.activeUsers") },
    { key: "views", label: t("admin.dashboard.views") },
    { key: "actions", label: t("admin.dashboard.actions") },
    { key: "newUsers", label: t("admin.dashboard.newUsers") },
  ];
  const siteMetric = siteMetrics.find(item => item.key === requestedMetric)?.key ?? "activeUsers";
  const updatedAt = overview.updatedAt ? new Date(overview.updatedAt) : null;
  const stale = failed || !updatedAt || (clock > 0 && clock - updatedAt.getTime() > 120_000);

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 [overflow-wrap:anywhere] [&>section]:min-w-0">
      <section className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <DashboardCard icon="user" label={t("admin.dashboard.onlineUsers")} value={overview.onlineUsers} hint={t("admin.dashboard.onlineHint")} locale={locale} />
        <DashboardCard icon="history" label={t("admin.dashboard.monthlyActiveUsers")} value={overview.monthlyActiveUsers} hint={t("admin.dashboard.monthlyActiveHint")} locale={locale} />
        <DashboardCard icon="cube" label={t("admin.dashboard.totalProjects")} value={overview.totalProjects} hint={t("admin.dashboard.approvedProjects", { count: overview.approvedProjects })} locale={locale} />
        <DashboardCard icon="review" label={t("admin.dashboard.pendingReviews")} value={overview.pendingReviews} hint={t("admin.dashboard.reviewHint")} locale={locale} />
        <DashboardCard icon="shield" label={t("admin.dashboard.totalUsers")} value={overview.totalUsers} hint={t("admin.dashboard.siteTotal")} locale={locale} />
        <DashboardCard icon="eye" label={t("admin.dashboard.viewsToday")} value={overview.viewsToday} hint={t("admin.dashboard.today")} locale={locale} />
        <DashboardCard icon="list" label={t("admin.dashboard.actionsToday")} value={overview.actionsToday} hint={t("admin.dashboard.today")} locale={locale} />
        {featureStatus}
      </section>

      <section className="surface rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-xl font-bold">{t("admin.dashboard.siteTrend")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("admin.dashboard.lastThirtyDays")}</p></div>
          <div className="flex items-center gap-2">
            <Badge tone={stale ? "warning" : "accent"} role="status">
              {stale ? t("admin.dashboard.dataStale") : t("admin.dashboard.liveData")}
              {updatedAt && " · " + updatedAt.toLocaleTimeString(locale)}
            </Badge>
            <IconButton label={t(failed ? "common.retry" : "common.refresh")} icon="refresh"
              busy={refreshing} onClick={() => setAttempt(value => value + 1)} />
          </div>
        </div>
        {failed && <p role="alert" className="editor-error">{t("common.loadFailed")}</p>}
        <MetricTabs items={siteMetrics} value={siteMetric} onChange={metric => navigateAdmin("overview", { metric })} />
        <LineChart interactionHint={t("admin.dashboard.chartInteractionHint")} points={overview.trend.map((point) => ({ date: point.date, value: point[siteMetric] }))} label={siteMetrics.find((item) => item.key === siteMetric)?.label ?? ""} locale={locale} />
      </section>

      <section className="surface rounded-xl p-4 sm:p-5">
        <div>
          <h2 className="text-xl font-bold">{t("admin.dashboard.ossOverview")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.dashboard.ossOverviewDescription")} {overview.oss.sampledAt && new Date(overview.oss.sampledAt).toLocaleString(locale)}</p>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <MiniMetric label={t("admin.dashboard.ossActiveFiles")} value={formatNumber(overview.oss.activeFiles, locale)} />
          <MiniMetric label={t("admin.dashboard.ossStoredBytes")} value={formatBytes(overview.oss.storedBytes)} />
          <MiniMetric label={t("admin.dashboard.ossSourceBytes")} value={formatBytes(overview.oss.sourceBytes)} />
          <MiniMetric label={t("admin.dashboard.ossPendingScans")} value={formatNumber(overview.oss.pendingScans, locale)} />
          <MiniMetric label={t("admin.dashboard.ossQuarantinedFiles")} value={formatNumber(overview.oss.quarantinedFiles, locale)} />
          <MiniMetric label={t("admin.dashboard.ossUploadsToday")} value={formatNumber(overview.oss.uploadsToday, locale)} />
        </div>
        {storageInventory}
      </section>
    </div>
  );
}

export function AdminProjectWorkbenchPanel({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [projects, setProjects] = useState<ProjectList>({ items: [], limit: 30, hasMore: false });
  const params = useAdminQuery("projects");
  const query = params.get("q") ?? "";
  const projectType = projectTypes.find(value => value === params.get("type")) ?? "";
  const [projectCursor, setProjectCursor] = useState("");
  const [projectCursorHistory, setProjectCursorHistory] = useState<string[]>([]);
  const [automaticID, setSelectedID] = useState("");
  const selectedID = params.get("project") || automaticID;
  const [listAttempt, setListAttempt] = useState(0);
  const [projectDetailState, setProjectDetailState] = useState<AdminProjectDetailState<ProjectDetail>>({ status: "idle" });
  const [projectDetailAttempt, setProjectDetailAttempt] = useState(0);
  const days = [7, 30, 90, 365].find(value => value === Number(params.get("days"))) ?? 30;
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [projectsError, setProjectsError] = useState("");
  const projectMetrics: Array<{ key: ProjectMetric; label: string }> = [
    { key: "heat", label: t("admin.dashboard.heat") },
    { key: "views", label: t("admin.dashboard.dailyViews") },
    { key: "favorites", label: t("admin.dashboard.favorites") },
    { key: "comments", label: t("admin.dashboard.comments") },
    { key: "ratings", label: t("admin.dashboard.ratings") },
    { key: "downloads", label: t("admin.dashboard.downloads") },
  ];

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoadingProjects(true);
      const parameters = new URLSearchParams({ limit: "40" });
      if (query.trim()) parameters.set("q", query.trim());
      if (projectType) parameters.set("type", projectType);
      if (projectCursor) parameters.set("cursor", projectCursor);
      void apiRequest<ProjectList>(`/api/v1/admin/dashboard/projects?${parameters}`, { signal: controller.signal }, token)
        .then((result) => {
          if (controller.signal.aborted) return;
          setProjects(result);
          setProjectsError("");
          setSelectedID(result.items[0]?.id || "");
        })
        .catch(() => { if (!controller.signal.aborted) setProjectsError(t("admin.dashboard.projectsLoadFailed")); })
        .finally(() => { if (!controller.signal.aborted) setLoadingProjects(false); });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [listAttempt, projectCursor, projectType, query, t, token]);

  useEffect(() => {
    if (!selectedID) return;
    const controller = new AbortController();
    const request = beginAdminProjectDetailLoad(selectedID, days);
    void apiRequest<ProjectDetail>(
      `/api/v1/admin/dashboard/projects/${encodeURIComponent(selectedID)}?days=${days}`,
      { signal: controller.signal },
      token,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setProjectDetailState(completeAdminProjectDetailLoad(request, result.project.id, result.days, result));
      })
      .catch(() => {
        if (!controller.signal.aborted) setProjectDetailState(failAdminProjectDetailLoad(request));
      });
    return () => controller.abort();
  }, [days, projectDetailAttempt, selectedID, token]);

  const projectMetric = projectMetrics.find(item => item.key === params.get("metric"))?.key ?? "heat";

  function changeProject(values: Record<string, string>, replace = false) {
    navigateAdmin("projects", { q: query, type: projectType, metric: projectMetric, days: String(days), project: selectedID, ...values }, replace);
  }

  function resetProject(filters?: Record<string, string>) {
    setLoadingProjects(true);
    setProjectsError("");
    setProjectDetailState({ status: "idle" });
    setSelectedID("");
    if (filters || params.has("project")) changeProject({ project: "", ...filters }, !!filters);
  }

  const projectDetail = visibleAdminProjectDetail(projectDetailState, selectedID, days);
  const detailStateMatchesSelection = adminProjectDetailStateMatches(projectDetailState, selectedID, days);

  function selectProject(projectID: string) {
    if (projectID === selectedID) { changeProject({ project: projectID }); return; }
    setProjectDetailState(beginAdminProjectDetailLoad(projectID, days));
    changeProject({ project: projectID });
  }

  return (
      <section data-admin-filter className="grid min-h-[560px] min-w-0 grid-cols-1 gap-4 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.2fr)]">
        <div className="surface min-w-0 rounded-xl p-4">
          <div className="flex items-start justify-between gap-3"><div><h2 className="text-xl font-bold">{t("admin.dashboard.projects")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("admin.dashboard.projectPage", { count: projectCursorHistory.length + 1 })}</p></div></div>
          {projectsError ? <p className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm font-bold text-red-800">{projectsError} <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setLoadingProjects(true); setListAttempt(value => value + 1); }} /></p> : null}
          <div data-admin-filter="" className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px] xl:grid-cols-1 2xl:grid-cols-[1fr_180px]">
            <label>{t("common.search")}<input name="q" autoComplete="off" className="field" type="search" maxLength={100} value={query} onChange={(event) => { setProjectCursor(""); setProjectCursorHistory([]); resetProject({ q: event.target.value }); }} placeholder={t("admin.dashboard.searchProjects") + "…"} /></label>
            <label>{t("adminUI.projectType")}<select name="type" className="field" value={projectType} onChange={(event) => { setProjectCursor(""); setProjectCursorHistory([]); resetProject({ type: event.target.value }); }}>{projectTypes.map((type) => <option value={type} key={type || "all"}>{type ? t(`admin.dashboard.projectTypes.${type}`) : t("admin.dashboard.allTypes")}</option>)}</select></label>
          </div>
          <div className="focus-scroll mt-3 max-h-[470px] space-y-2 overflow-y-auto pr-1">
            {loadingProjects ? <p className="py-12 text-center text-sm font-bold text-[var(--muted)]">{t("common.loading")}</p> : null}
            {!loadingProjects && !projectsError && projects.items.length === 0 ? <p className="py-12 text-center text-sm font-bold text-[var(--muted)]">{t("admin.dashboard.noProjects")}</p> : null}
            {!loadingProjects && !projectsError && projects.items.map((project) => <button className={`focus-ring w-full rounded-lg border p-3 text-left ${selectedID === project.id ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] hover:bg-[var(--panel-subtle)]"}`} key={project.id} type="button" onClick={() => selectProject(project.id)}><div className="flex items-start justify-between gap-3"><span className="min-w-0"><strong className="block truncate">{project.name}</strong><span className="mt-1 block truncate font-mono text-xs text-[var(--muted)]">{t(`admin.dashboard.projectTypes.${project.type}`)} · {project.id}</span></span><span className="shrink-0 text-right"><strong className="block text-[var(--accent)]">{formatNumber(project.heat, locale)}</strong><span className="text-xs text-[var(--muted)]">{t("admin.dashboard.heat")}</span></span></div></button>)}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
            <button className="button-secondary focus-ring" disabled={projectCursorHistory.length === 0 || loadingProjects} type="button" onClick={() => { const previousCursor = projectCursorHistory.at(-1) ?? ""; resetProject(); setProjectCursorHistory((current) => current.slice(0, -1)); setProjectCursor(previousCursor); }}>{t("common.previous")}</button>
            <span className="text-xs font-bold text-[var(--muted)]">{t("admin.dashboard.projectPage", { count: projectCursorHistory.length + 1 })}</span>
            <button className="button-secondary focus-ring" disabled={!projects.hasMore || !projects.nextCursor || !!projectsError || loadingProjects} type="button" onClick={() => { if (!projects.nextCursor) return; resetProject(); setProjectCursorHistory((current) => [...current, projectCursor]); setProjectCursor(projects.nextCursor ?? ""); }}>{t("common.next")}</button>
          </div>
        </div>

        <div className="surface min-w-0 rounded-xl p-4 sm:p-5">
          {!selectedID ? (
            <div className="grid min-h-80 place-items-center text-center text-sm font-bold text-[var(--muted)]">{t("admin.dashboard.selectProject")}</div>
          ) : projectDetail ? (
            <ProjectAnalytics detail={projectDetail} days={days} metric={projectMetric} metrics={projectMetrics} locale={locale} onDaysChange={(value) => { setProjectDetailState(beginAdminProjectDetailLoad(selectedID, value)); changeProject({ days: String(value) }); }} onMetricChange={metric => changeProject({ metric })} t={t} />
          ) : detailStateMatchesSelection && projectDetailState.status === "error" ? (
            <div className="grid min-h-80 place-items-center text-center">
              <div>
                <p className="text-sm font-bold text-red-700">{t("admin.dashboard.projectLoadFailed")}</p>
                <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setProjectDetailState(beginAdminProjectDetailLoad(selectedID, days)); setProjectDetailAttempt((current) => current + 1); }} />
              </div>
            </div>
          ) : (
            <div className="grid min-h-80 place-items-center text-center text-sm font-bold text-[var(--muted)]">{t("common.loading")}</div>
          )}
        </div>
      </section>
  );
}

function ProjectAnalytics({ detail, days, metric, metrics, locale, onDaysChange, onMetricChange, t }: {
  detail: ProjectDetail;
  days: number;
  metric: ProjectMetric;
  metrics: Array<{ key: ProjectMetric; label: string }>;
  locale: string;
  onDaysChange: (value: number) => void;
  onMetricChange: (value: string) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}) {
  const project = detail.project;
  return <div>
    <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wide text-[var(--accent)]">{t(`admin.dashboard.projectTypes.${project.type}`)}</p><h2 className="mt-1 truncate text-2xl font-bold">{project.name}</h2><p className="mt-1 font-mono text-xs text-[var(--muted)]">{project.id} · {project.reviewStatus}</p></div><Link className="button-secondary focus-ring" href={project.url}>{t("admin.dashboard.openProject")}</Link></div>
    <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4"><MiniMetric label={t("admin.dashboard.totalViews")} value={formatNumber(project.views, locale)} /><MiniMetric label={t("admin.dashboard.heat")} value={formatNumber(project.heat, locale)} /><MiniMetric label={t("admin.dashboard.editCount")} value={formatNumber(project.editCount, locale)} /><MiniMetric label={t("admin.dashboard.rating")} value={project.rating ? project.rating.toFixed(2) : "—"} /></div>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><MetricTabs items={metrics} value={metric} onChange={onMetricChange} compact /><select className="field w-auto min-w-32" name="days" aria-label={t("admin.dashboard.days", { count: days })} value={days} onChange={(event) => onDaysChange(Number(event.target.value))}>{[7, 30, 90, 365].map((value) => <option value={value} key={value}>{t("admin.dashboard.days", { count: value })}</option>)}</select></div>
    <LineChart interactionHint={t("admin.dashboard.chartInteractionHint")} points={detail.trend.map((point) => ({ date: point.date, value: point[metric] }))} label={metrics.find((item) => item.key === metric)?.label ?? ""} locale={locale} />
    <p className="mt-3 text-xs text-[var(--muted)]">{t("admin.dashboard.projectUpdated", { time: new Date(project.updatedAt).toLocaleString(locale) })}</p>
  </div>;
}

function DashboardCard({ icon, label, value, hint, locale }: {
  icon: IconName; label: string; value: number; hint: string; locale: string;
}) {
  return <div className="surface grid min-w-0 content-start gap-1 p-4">
    <div className="mb-2 flex items-center justify-between gap-3 text-sm font-medium text-[var(--muted)]">
      {label}<Icon name={icon} className="shrink-0" />
    </div>
    <strong className="text-3xl leading-tight tabular-nums">{formatNumber(value, locale)}</strong>
    <span className="text-xs text-[var(--muted)]">{hint}</span>
  </div>;
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-[var(--panel-subtle)] p-3"><span className="block text-xs font-bold text-[var(--muted)]">{label}</span><strong className="mt-1 block text-xl font-bold tabular-nums">{value}</strong></div>;
}

function MetricTabs({ items, value, onChange, compact = false }: { items: Array<{ key: string; label: string }>; value: string; onChange: (value: string) => void; compact?: boolean }) {
  const { t } = useI18n();
  return <div className={`${compact ? "" : "mt-4"} flex max-w-full flex-wrap gap-2`}
    role="tablist" aria-label={t("admin.dashboard.siteTrend")}>
    {items.map((item, index) => <button key={item.key} role="tab" type="button"
      aria-selected={value === item.key} tabIndex={value === item.key ? 0 : -1}
      className="admin-metric" onClick={() => onChange(item.key)} onKeyDown={event => {
        const next = { Home: 0, End: items.length - 1, ArrowRight: (index + 1) % items.length,
          ArrowLeft: (index + items.length - 1) % items.length }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
        onChange(items[next].key);
      }}>{item.label}</button>)}
  </div>;
}

function LineChart({ points, label, locale, interactionHint }: {
  points: Array<{ date: string; value: number }>;
  label: string;
  locale: string;
  interactionHint: string;
}) {
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const draggingPointer = useRef<number | null>(null);
  const bounds = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const visible = points.length > 0;
  useEffect(() => {
    if (!visible || !bounds.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(160, Math.floor(entry.contentRect.width))));
    observer.observe(bounds.current);
    return () => observer.disconnect();
  }, [visible]);
  const geometry = useMemo(() => {
    const height = 260;
    const padding = { left: 54, right: 30, top: 28, bottom: 42 };
    const values = points.map((point) => Number.isFinite(point.value) ? point.value : 0);
    const maximum = Math.max(1, ...values);
    const minimum = Math.min(0, ...values);
    const range = Math.max(1, maximum - minimum);
    const coordinates = points.map((point, index) => ({
      x: padding.left + (points.length <= 1 ? 0 : index / (points.length - 1)) * (width - padding.left - padding.right),
      y: padding.top + (1 - (point.value - minimum) / range) * (height - padding.top - padding.bottom),
      ...point,
    }));
    return { width, height, padding, maximum, minimum, coordinates, path: coordinates.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ") };
  }, [points, width]);
  if (points.length === 0) return <div className="mt-4 grid h-64 place-items-center text-sm font-bold text-[var(--muted)]">—</div>;
  const matchingIndex = activeDate ? geometry.coordinates.findIndex((point) => point.date === activeDate) : -1;
  const selectedIndex = matchingIndex >= 0 ? matchingIndex : geometry.coordinates.length - 1;
  const selected = geometry.coordinates[selectedIndex];
  const selectedDate = formatChartDate(selected.date, locale, true);
  const updateFromPointer = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const chartX = ((event.clientX - bounds.left) / bounds.width) * geometry.width;
    const plotWidth = geometry.width - geometry.padding.left - geometry.padding.right;
    const ratio = Math.min(1, Math.max(0, (chartX - geometry.padding.left) / plotWidth));
    setActiveDate(points[Math.round(ratio * (points.length - 1))].date);
  };
  const finishPointerDrag = (event: PointerEvent<SVGSVGElement>) => {
    if (draggingPointer.current !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    draggingPointer.current = null;
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let nextIndex = selectedIndex;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") nextIndex -= 1;
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") nextIndex += 1;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = points.length - 1;
    else return;
    event.preventDefault();
    setActiveDate(points[Math.min(points.length - 1, Math.max(0, nextIndex))].date);
  };
  const accessibleValue = `${selectedDate}，${label}：${formatNumber(selected.value, locale)}`;
  return <div ref={bounds} className="mt-4 min-w-0">
    <output className="block text-base font-bold">{accessibleValue}</output>
    <div
      aria-label={`${label}。${interactionHint}`}
      aria-orientation="horizontal"
      aria-valuemax={points.length}
      aria-valuemin={1}
      aria-valuenow={selectedIndex + 1}
      aria-valuetext={accessibleValue}
      className="focus-ring rounded-lg"
      role="slider"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <svg
        aria-hidden="true"
        className="h-auto w-full cursor-col-resize select-none"
        style={{ touchAction: "pan-y" }}
        viewBox={`0 0 ${geometry.width} ${geometry.height}`}
        onPointerCancel={finishPointerDrag}
        onPointerDown={(event) => {
          draggingPointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          updateFromPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" || draggingPointer.current === event.pointerId) updateFromPointer(event);
        }}
        onPointerUp={finishPointerDrag}
      >
    <rect fill="transparent" height={geometry.height} width={geometry.width} x="0" y="0" />
    {[0, 0.5, 1].map((ratio) => { const y = geometry.padding.top + ratio * (geometry.height - geometry.padding.top - geometry.padding.bottom); const value = geometry.maximum - ratio * (geometry.maximum - geometry.minimum); return <g key={ratio}><line stroke="var(--line)" strokeDasharray="4 6" x1={geometry.padding.left} x2={geometry.width - geometry.padding.right} y1={y} y2={y} /><text fill="var(--muted)" fontSize="12" textAnchor="end" x={geometry.padding.left - 9} y={y + 4}>{new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value)}</text></g>; })}
    <path d={`${geometry.path} L${geometry.coordinates.at(-1)!.x},${geometry.height - geometry.padding.bottom} L${geometry.coordinates[0].x},${geometry.height - geometry.padding.bottom} Z`} fill="var(--accent-soft)" opacity="0.55" />
    <path d={geometry.path} fill="none" stroke="var(--accent)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />
    {geometry.coordinates.map((point, index) => index === 0 || index === points.length - 1 || (index % Math.ceil(points.length / Math.max(1, Math.floor((width - 84) / 90))) === 0 && geometry.coordinates.at(-1)!.x - point.x > 84) ? <text fill="var(--muted)" fontSize="12" key={point.date} textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"} x={point.x} y={geometry.height - 14}>{formatChartDate(point.date, locale)}</text> : null)}
    <line stroke="var(--accent)" strokeDasharray="3 4" strokeWidth="1.5" x1={selected.x} x2={selected.x} y1={geometry.padding.top} y2={geometry.height - geometry.padding.bottom} />
    <circle cx={selected.x} cy={selected.y} fill="var(--panel)" r="6" stroke="var(--accent)" strokeWidth="3" />

      </svg>
    </div>
    <p className="mt-2 text-center text-xs text-[var(--muted)]">{interactionHint}</p>
  </div>;
}

function formatChartDate(value: string, locale: string, includeYear = false) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(includeYear ? { year: "numeric" as const } : {}),
  });
}

function formatNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: Math.abs(value) >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 }).format(value);
}
