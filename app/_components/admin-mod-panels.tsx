"use client";

import { usePanelRead, ReadStatus } from "./admin-panel-read";
import { TicketAction } from "./ticket-action";
import { IconButton } from "./ui/icon-button";
import { Badge } from "./ui/controls";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { MinecraftVersionConfig } from "../_lib/mod-api";
import { cacheMinecraftVersionConfig } from "../_lib/minecraft-version-api";
import { minecraftLoaderCodeKey } from "../_lib/minecraft-version-selection.mts";
import { useI18n } from "../_lib/i18n-provider";
import { MinecraftVersionPicker } from "./minecraft-version-picker";
import { AdminPanelHeading, navigateAdmin, useAdminDirty, useAdminQuery } from "./admin-navigation";
import { contentReviewHistoryHref, reviewChanges } from "../_lib/admin-review-preview.mts";
import { AdminReviewPreview, CatalogReviewPreview } from "./admin-review-preview";
import { formatBytes } from "../_lib/oss-upload";
import { useAuthSnapshot } from "../_lib/auth";
import { LoginRequiredState } from "./page-feedback";
import type { ProjectEditorApplication } from "./project-editor-application";
import { mergeProjectEditorReviewPage, projectEditorReviewPagePath } from "../_lib/project-editor-review-pagination.mts";

type ModContentReviewItem = {
  id: string;
  source: string;
  modSiteId: string;
  modName: string;
  userId?: string;
  username: string;
  title: string;
  summary: string;
  createdAt: string;
  reviewUrl: string;
  category: string;
  operation: string;
  aggregateType: string;
  projectType?: string;
  projectId?: string;
  reviewerScope: "global" | "project";
};

type ReviewQueueFacet = { value: string; count: number };
type ReviewQueueResponse = {
  items: ModContentReviewItem[];
  total: number;
  facets: { categories: ReviewQueueFacet[]; operations: ReviewQueueFacet[]; projectTypes: ReviewQueueFacet[] };
};

function versionSourceName(sourceUrl: string) {
  try {
    const hostname = new URL(sourceUrl).hostname;
    return hostname.includes("bangbang93.com") ? "BMCLAPI" : hostname;
  } catch {
    return sourceUrl;
  }
}

function loaderSyncSourceURLs(status: NonNullable<MinecraftVersionConfig["loaderSyncs"]>[number]) {
  return [...(status.sourceUrls ?? []), status.sourceUrl]
    .map((sourceUrl) => sourceUrl.trim())
    .filter((sourceUrl, index, sourceUrls) => sourceUrl !== "" && sourceUrls.indexOf(sourceUrl) === index);
}

export function MinecraftVersionConfigPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [config, setConfig] = useState<MinecraftVersionConfig | null>(null);
  const [versionCode, setVersionCode] = useState("");
  const [versionType, setVersionType] = useState<MinecraftVersionConfig["versions"][number]["type"]>("release");
  const [loaderCode, setLoaderCode] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [baseline, setBaseline] = useState<MinecraftVersionConfig | null>(null);
  const [prior, setPrior] = useState<MinecraftVersionConfig>();
  const [attempt, setAttempt] = useState(0);
  const dirty = !!config && !!baseline && JSON.stringify(config) !== JSON.stringify(baseline);
  const staged = !!versionCode.trim() || !!loaderCode.trim();
  const [invalid, setInvalid] = useState("");
  useAdminDirty(dirty || staged);
  const differences = prior && baseline ? reviewChanges({ versions: prior.versions, loaders: prior.loaders }, {
    versions: baseline.versions, loaders: baseline.loaders,
  }) : [];

  useEffect(() => {
    if (baseline) return;
    const controller = new AbortController();
    apiRequest<MinecraftVersionConfig>("/api/v1/admin/config/minecraft-versions", { signal: controller.signal, cache: "no-store" }, token)
      .then(result => {
        if (controller.signal.aborted) return;
        setConfig(result);
        setBaseline(result);
        setMessage("");
      })
      .catch(error => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : t("admin.minecraftVersions.loadFailed"));
      });
    return () => controller.abort();
  }, [attempt, baseline, t, token]);

  if (!config) return <section className="surface p-5">
    {message ? <div role="alert" className="flex flex-wrap items-center gap-3">{message}
      <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setMessage(""); setAttempt(value => value + 1); }} />
    </div> : <p role="status">{t("common.loading")}</p>}
  </section>;

  function addVersion() {
    const code = versionCode.trim();
    if (!code || config!.versions.some((item) => item.code === code)) return setInvalid("version");
    setInvalid("");
    setConfig((current) => current ? { ...current, versions: [...current.versions, { code, type: versionType }] } : current);
    setVersionCode("");
  }

  function removeVersion(code: string) {
    setConfig((current) => current ? {
      ...current,
      versions: current.versions.filter((item) => item.code !== code),
      loaders: current.loaders.map((loader) => ({ ...loader, versions: loader.versions.filter((version) => version !== code) })),
    } : current);
  }

  function addLoader() {
    const code = loaderCode.trim();
    if (!code || config!.loaders.some((item) => minecraftLoaderCodeKey(item.code) === minecraftLoaderCodeKey(code))) return setInvalid("loader");
    setInvalid("");
    setConfig((current) => current ? { ...current, loaders: [...current.loaders, { code, name: code, versions: [] }] } : current);
    setLoaderCode("");
  }

  function updateLoader(code: string, update: (loader: MinecraftVersionConfig["loaders"][number]) => MinecraftVersionConfig["loaders"][number]) {
    setConfig((current) => current ? { ...current, loaders: current.loaders.map((loader) => loader.code === code ? update(loader) : loader) } : current);
  }

  async function save() {
    if (!canWrite || saving || syncing || staged) return;
    setSaving(true);
    setMessage("");
    try {
      const saved = await apiRequest<MinecraftVersionConfig>("/api/v1/admin/config/minecraft-versions", { method: "PUT", body: JSON.stringify({ versions: config!.versions, loaders: config!.loaders }) }, token);
      cacheMinecraftVersionConfig(saved);
      setConfig(saved);
      setBaseline(saved);
      setPrior(undefined);
      setMessage(t("admin.minecraftVersions.saved"));
      return saved;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("admin.minecraftVersions.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function syncVersions() {
    if (!canWrite || saving || syncing || staged) return;
    const previous = dirty ? window.confirm(t("admin.flow.sync")) && await save() : config;
    if (!previous) return;
    setSyncing(true);
    setMessage("");
    try {
      const synced = await apiRequest<MinecraftVersionConfig>("/api/v1/admin/config/minecraft-versions/sync", { method: "POST" }, token);
      cacheMinecraftVersionConfig(synced);
      setConfig(synced);
      setBaseline(synced);
      setPrior(previous);
      const failedCount = synced.loaderSyncs?.filter((item) => item.status === "failed").length ?? 0;
      setMessage(failedCount > 0 ? t("admin.minecraftVersions.syncedPartial", { count: failedCount }) : t("admin.minecraftVersions.synced"));
    } catch (error) {
      if (error instanceof ApiError && error.code === "MINECRAFT_SYNC_CONFLICT") {
        setConfig(null);
        setBaseline(null);
        setAttempt(value => value + 1);
      }
      setMessage(error instanceof Error ? error.message : t("admin.minecraftVersions.syncFailed"));
    } finally {
      setSyncing(false);
    }
  }

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><AdminPanelHeading className="text-2xl font-semibold">{t("admin.minecraftVersions.title")}</AdminPanelHeading><p className="mt-1 text-sm text-[var(--muted)]">{t("admin.minecraftVersions.description")}</p></div>
      {canWrite ? <div className="flex flex-wrap gap-2"><button className="button-secondary focus-ring" disabled={saving || syncing || staged} type="button" onClick={() => void syncVersions()}>{syncing ? t("admin.minecraftVersions.syncing") : t("admin.minecraftVersions.sync")}</button><button className="button-primary focus-ring" disabled={saving || syncing || staged} type="button" onClick={() => void save()}>{saving ? t("admin.minecraftVersions.saving") : t("common.save")}</button></div> : null}
    </header>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-[var(--muted)]">
      <span>{t("admin.minecraftVersions.source")}: {config.sourceUrl ? <a className="text-[var(--accent)] hover:underline" href={config.sourceUrl} rel="noopener noreferrer" target="_blank">{versionSourceName(config.sourceUrl)}</a> : "-"}</span>
      <span>{config.lastSyncedAt ? t("admin.minecraftVersions.lastSynced", { time: config.lastSyncedAt.replace("T", " ").replace("Z", " UTC") }) : t("admin.minecraftVersions.neverSynced")}</span>
      {config.latestRelease ? <span>{t("admin.minecraftVersions.latestRelease", { version: config.latestRelease })}</span> : null}
      {config.latestSnapshot ? <span>{t("admin.minecraftVersions.latestSnapshot", { version: config.latestSnapshot })}</span> : null}
    </div>
    {message ? <p className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-bold">{message}</p> : null}
    {!!differences.length && prior && <details className="mb-4 rounded-lg border border-[var(--line)] p-3">
      <summary>{t("admin.flow.remote")} · {t("admin.flow.diff", { count: differences.length })}</summary>
      <ul className="max-h-64 overflow-auto text-sm">{differences.map(row => <li key={row.field + row.path}>{row.field}{row.path} · {String(row.before ?? "—")} → {String(row.after ?? "—")}</li>)}</ul>
      <button type="button" className="button-secondary focus-ring" disabled={saving || syncing || dirty} onClick={() => {
        setConfig({ ...config, versions: prior.versions, loaders: prior.loaders });
        setMessage(t("admin.flow.unsaved"));
      }}>{t("admin.flow.restore")}</button>
    </details>}
    {staged && <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-[var(--warning)]">
      {t("admin.minecraftVersions.unadded")} <strong>{[versionCode, loaderCode].filter(Boolean).join(" · ")}</strong>
      <button type="button" className="button-secondary" onClick={() => { setVersionCode(""); setLoaderCode(""); setInvalid(""); }}>{t("common.clear")}</button>
    </div>}
    <fieldset className="grid min-w-0 gap-5" disabled={!canWrite || saving || syncing}>
    <section className="surface min-w-0 p-5">
      <h3 className="text-lg font-black">{t("admin.minecraftVersions.versionList")}</h3>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 max-sm:w-full">{t("admin.code")}<input name="versionCode" autoComplete="off" spellCheck={false} className="field max-w-xs" value={versionCode} placeholder="1.21.1…" aria-invalid={invalid === "version"} onChange={event => { setInvalid(""); setVersionCode(event.target.value); }} /></label>
        <label>{t("adminUI.type")}<select name="versionType" className="field w-auto" value={versionType} onChange={(event) => setVersionType(event.target.value as typeof versionType)}>{(["release", "snapshot", "april_fools", "legacy"] as const).map((type) => <option key={type} value={type}>{t(`admin.minecraftVersions.types.${type}`)}</option>)}</select></label>
        <button className="button-secondary focus-ring" type="button" onClick={addVersion}>+ {t("common.create")}</button>
          {invalid === "version" && <p role="alert" className="text-sm text-[var(--danger)]">{t("admin.minecraftVersions.uniqueCode")}</p>}
      </div>
      <div className="focus-scroll mt-4 flex max-h-80 flex-wrap gap-2 overflow-auto">
        {config.versions.map((version) => <span key={version.code} className="inline-flex min-w-0 items-center gap-2 rounded-md wrap-anywhere max-sm:w-full border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold">
          {version.code}<small className="text-[var(--muted)]">{t(`admin.minecraftVersions.types.${version.type}`)}</small>
          <IconButton className="ml-auto" icon="trash" tone="danger" label={t("common.delete") + " · " + version.code} onClick={() => window.confirm(t("editorFlow.confirmDelete") + " " + version.code) && removeVersion(version.code)} />
        </span>)}
      </div>
    </section>
    <section className="surface min-w-0 p-5">
      <h3 className="text-lg font-black">{t("admin.minecraftVersions.loaderList")}</h3>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 max-sm:flex-1">{t("admin.code")}<input name="loaderCode" autoComplete="off" spellCheck={false} className="field max-w-sm" value={loaderCode} placeholder="Forge…" aria-invalid={invalid === "loader"} onChange={event => { setInvalid(""); setLoaderCode(event.target.value); }} /></label>
        <button className="button-secondary focus-ring" type="button" onClick={addLoader}>+ {t("common.create")}</button>
          {invalid === "loader" && <p role="alert" className="text-sm text-[var(--danger)]">{t("admin.minecraftVersions.uniqueCode")}</p>}
      </div>
      <div className="mt-5 grid min-w-0 grid-cols-1 gap-4">
        {config.loaders.map((loader) => {
          const key = minecraftLoaderCodeKey(loader.code);
          const syncStatus = config.loaderSyncs?.find(item => minecraftLoaderCodeKey(item.code) === key);
          // New automatic loaders have no receipt until their first save.
          const status = syncStatus?.status ?? (["fabric", "forge", "neoforge", "liteloader"].includes(key) ? "pending" : "manual");
          const syncSourceURLs = syncStatus ? loaderSyncSourceURLs(syncStatus) : [];
          return <article key={loader.code} className="rounded-lg border border-[var(--line)] p-4">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 max-sm:w-full">{t("admin.displayName")}<input name="loaderName" autoComplete="off" className="field max-w-xs font-bold" value={loader.name} onChange={(event) => updateLoader(loader.code, (item) => ({ ...item, name: event.target.value }))} /></label>
              <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-2">
                <code className="wrap-anywhere text-xs text-[var(--muted)]">{loader.code}</code>
                <Badge tone={status === "synced" ? "accent" : status === "failed" ? "danger" : status === "pending" ? "warning" : undefined}>
                  {t(`admin.minecraftVersions.syncStatus.${status}`)}
                </Badge>
              </div>
              <div className="ml-auto flex min-w-0 items-center gap-2 max-sm:w-full">
                <button className="button-secondary focus-ring min-w-0 wrap-anywhere" type="button" onClick={() => updateLoader(loader.code, (item) => ({ ...item, versions: config.versions.map((version) => version.code) }))}>{t("admin.minecraftVersions.selectAll")}</button>
                <button className="button-secondary focus-ring min-w-0 wrap-anywhere" type="button" onClick={() => updateLoader(loader.code, (item) => ({ ...item, versions: [] }))}>{t("admin.minecraftVersions.clear")}</button>
                <IconButton className="ml-auto" icon="trash" label={t("common.delete")} tone="danger" onClick={() => window.confirm(t("editorFlow.confirmDelete")) && setConfig((current) => current ? { ...current, loaders: current.loaders.filter((item) => item.code !== loader.code) } : current)} />
              </div>
            </div>
            {syncStatus ? <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-[var(--panel-subtle)] px-3 py-2 text-xs text-[var(--muted)]">
              {syncSourceURLs.map((sourceUrl, sourceIndex) => <a key={sourceUrl} className="text-[var(--accent)] hover:underline" href={sourceUrl} rel="noopener noreferrer" target="_blank">{t("admin.minecraftVersions.loaderSource")}{syncSourceURLs.length > 1 ? ` ${sourceIndex + 1}` : ""}: {versionSourceName(sourceUrl)}</a>)}
              <span>{t("admin.minecraftVersions.supportedCount", { count: syncStatus.versionCount })}</span>
              {syncStatus.usedFallback ? <span>{t("admin.minecraftVersions.fallbackUsed")}</span> : null}
              <span>{syncStatus.lastSyncedAt ? t("admin.minecraftVersions.lastSynced", { time: syncStatus.lastSyncedAt.replace("T", " ").replace("Z", " UTC") }) : t("admin.minecraftVersions.neverSynced")}</span>
            </div> : null}
            {syncStatus?.error ? <p className="mt-2 break-words text-xs text-[var(--red)]">{t("admin.minecraftVersions.sourceError")}: {syncStatus.error}</p> : null}
            <MinecraftVersionPicker className="mt-3 w-full" config={config} values={loader.versions} onChange={(versions) => updateLoader(loader.code, (item) => ({ ...item, versions }))} />
          </article>;
        })}
      </div>
    </section>
    </fieldset>
  </section>;
}

export function ModReviewQueuePanel({ kind, token }: { kind: "content" | "editor"; token: string }) {
  const { t } = useI18n();
  const [items, setItems] = useState<Array<ModContentReviewItem | ProjectEditorApplication>>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const params = useAdminQuery("reviews-content");
  const category = params.get("category") ?? "";
  const operation = params.get("operation") ?? "";
  const projectType = params.get("projectType") ?? "";
  const search = params.get("q") ?? "";
  const revision = params.get("revision") ?? "";
  const page = Math.min(20000, Math.max(0, Math.floor(Number(params.get("page")) || 1) - 1));
  const [searchInput, setSearchInput] = useState(search);
  const [lastSearch, setLastSearch] = useState(search);
  function filter(values: Record<string, string>) {
    navigateAdmin("reviews-content", { category, operation, projectType, q: search, ...values });
  }
  useAdminDirty(Object.values(notes).some(Boolean));
  const [loaded, setLoaded] = useState("");
  const [failed, setFailed] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [failedCursor, setFailedCursor] = useState("");
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState<ReviewQueueResponse["facets"]>({ categories: [], operations: [], projectTypes: [] });
  const [editorNextCursor, setEditorNextCursor] = useState("");
  const [editorLoadingMore, setEditorLoadingMore] = useState(false);
  const [reading, setReading] = useState(true);
  const [reviewing, setReviewing] = useState(false);
  const reviewLock = useRef(false);
  const editorPageRequest = useRef<number | null>(null);
  const requestGeneration = useRef(0);
  const requestController = useRef<AbortController | null>(null);
  const pageSize = 50;
  const contentSearch = new URLSearchParams();
  if (category) contentSearch.set("category", category);
  if (operation) contentSearch.set("operation", operation);
  if (projectType) contentSearch.set("projectType", projectType);
  if (search) contentSearch.set("q", search);
  contentSearch.set("limit", String(pageSize));
  contentSearch.set("offset", String(page * pageSize));
  const contentEndpoint = `/api/v1/reviews/content?${contentSearch}`;
  const requestKey = kind === "content" ? contentEndpoint : kind;
  const stale = failed || loaded !== requestKey || reading;
  async function load(editorCursor = "") {
    const appendEditorPage = kind === "editor" && Boolean(editorCursor);
    if (appendEditorPage && editorPageRequest.current !== null) return;
    const generation = ++requestGeneration.current;
    setReading(true);
    setFailed(false);
    editorPageRequest.current = appendEditorPage ? generation : null;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    if (appendEditorPage) setEditorLoadingMore(true);
    else if (kind === "editor") setEditorNextCursor("");
    try {
      const endpoint = kind === "content"
        ? contentEndpoint
        : projectEditorReviewPagePath("pending", pageSize, editorCursor);
      const result = await apiRequest<{
        items: Array<ModContentReviewItem | ProjectEditorApplication>;
        total?: number;
        facets?: ReviewQueueResponse["facets"];
        hasMore?: boolean;
        nextCursor?: string;
      }>(endpoint, { signal: controller.signal }, token);
      if (generation !== requestGeneration.current) return;
      setLoaded(requestKey);
      setItems((current) => appendEditorPage ? mergeProjectEditorReviewPage(current, result.items) : result.items);
      if (kind === "content") {
        if (result.facets) setFacets(result.facets);
        const total = result.total ?? result.items.length;
        setTotal(total);
        const lastPage = Math.max(1, Math.ceil(total / pageSize));
        if (page + 1 > lastPage) navigateAdmin("reviews-content", { category, operation, projectType, q: search, page: String(lastPage) }, true);
      } else {
        setEditorNextCursor(result.hasMore ? result.nextCursor ?? "" : "");
      }
      setMessage("");
      return result.items[0];
    } catch (error) {
      if (generation !== requestGeneration.current || (error as { name?: string }).name === "AbortError") return;
      setFailed(true);
      setFailedCursor(editorCursor);
      setMessage(error instanceof Error ? error.message : t("admin.reviews.loadFailed"));
    } finally {
      if (generation === requestGeneration.current) {
        setReading(false);
        editorPageRequest.current = null;
        setEditorLoadingMore(false);
      }
    }
  }
  const readQueue = useEffectEvent(load);
  useEffect(() => {
    const timer = window.setTimeout(() => void readQueue(), 0);
    return () => {
      window.clearTimeout(timer);
      requestGeneration.current += 1;
      requestController.current?.abort();
    };
  }, [requestKey, token]);

  if (lastSearch !== search) { setSearchInput(search); setLastSearch(search); }

  async function review(item: ModContentReviewItem | ProjectEditorApplication, status: "approved" | "rejected") {
    if (reviewLock.current || stale || isUnavailable(item)) return;
    reviewLock.current = true;
    setReviewing(true);
    const generation = requestGeneration.current;
    const url = "reviewUrl" in item ? item.reviewUrl : `/api/v1/admin/project-editor-applications/${item.id}`;
    try {
      await apiRequest(url, { method: "PATCH", body: JSON.stringify({ status, note: notes[reviewKey(item)] ?? "", revision: "reviewUrl" in item ? undefined : item.revision }) }, token);
      if (generation !== requestGeneration.current) return;
      setReceipt(t("admin.flow.accepted", { id: item.id }));
      setNotes(current => ({ ...current, [reviewKey(item)]: "" }));
      setItems(current => current.filter(row => row !== item));
      if (kind === "content") {
        if (revision === item.id) navigateAdmin("reviews-content", { category, operation, projectType, q: search, page: String(page + 1) }, true);
        await load();
      } else {
        const index = items.indexOf(item);
        const next = items[index + 1] ?? (editorNextCursor ? await load(editorNextCursor) : undefined) ?? items[index - 1];
        if (next) requestAnimationFrame(() => document.getElementById("review-" + next.id)?.focus());
      }
    } catch (error) {
      if (generation === requestGeneration.current) setMessage(error instanceof Error ? error.message : t("admin.reviews.reviewFailed"));
    } finally {
      reviewLock.current = false;
      setReviewing(false);
    }
  }

return <fieldset className="min-w-0" disabled={reading || reviewing}>
  <p className="text-sm text-[var(--muted)]">{t(`admin.reviews.${kind}Description`)}</p>
  {kind === "content" ? <form data-admin-filter="" className="surface mt-4 grid grid-cols-1 items-end gap-3 p-4 md:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_repeat(3,minmax(135px,1fr))_auto]" onSubmit={(event) => { event.preventDefault(); filter({ q: searchInput.trim() }); }}>
    <label>{t("common.search")}<input name="q" autoComplete="off" className="field" type="search" maxLength={100} value={searchInput} placeholder={t("admin.reviews.searchPlaceholder") + "…"} onChange={(event) => setSearchInput(event.target.value)} /></label>
    <label>{t("adminUI.reviewType")}<select name="category" className="field" value={category} onChange={(event) => { filter({ category: event.target.value }); }}>
      <option value="">{t("admin.reviews.allCategories")}</option>
      {facets.categories.map((facet) => <option key={facet.value} value={facet.value}>{reviewFacetLabel(t, "categories", facet.value)} ({facet.count})</option>)}
    </select></label>
    <label>{t("admin.operation")}<select name="operation" className="field" value={operation} onChange={(event) => { filter({ operation: event.target.value }); }}>
      <option value="">{t("admin.reviews.allOperations")}</option>
      {facets.operations.map((facet) => <option key={facet.value} value={facet.value}>{reviewFacetLabel(t, "operations", facet.value)} ({facet.count})</option>)}
    </select></label>
    <label>{t("adminUI.projectType")}<select name="projectType" className="field" value={projectType} onChange={(event) => { filter({ projectType: event.target.value }); }}>
      <option value="">{t("admin.reviews.allProjectTypes")}</option>
      {facets.projectTypes.map((facet) => <option key={facet.value} value={facet.value}>{reviewFacetLabel(t, "categories", facet.value)} ({facet.count})</option>)}
    </select></label>
    <div className="flex gap-2"><button className="button-primary focus-ring" type="submit">{t("common.search")}</button><IconButton icon="reset" label={t("common.clear")} onClick={() => { setSearchInput(""); navigateAdmin("reviews-content"); }} /></div>
  </form> : null}
  {message ? <p className="mt-4 rounded-lg border border-[var(--line)] p-3 text-sm font-bold">{message}</p> : null}
  {receipt && <p role="status" className="my-3 font-bold">{receipt}</p>}
  {failed && <IconButton icon="refresh" label={t("common.retry")} onClick={() => void load(failedCursor)} />}
  {reading && <p role="status">{t("common.loading")}</p>}
  <div className="mt-5 grid min-w-0 gap-4">
    {(!stale || (editorLoadingMore && !failed && loaded === requestKey)) && items.map(item => <ReviewCard key={reviewKey(item)} item={item} token={token}
      open={revision === item.id} toggle={() => filter({ revision: revision === item.id ? "" : item.id, page: String(page + 1) })}
      note={notes[reviewKey(item)] ?? ""} setNote={note => setNotes(current => ({ ...current, [reviewKey(item)]: note }))}
      decide={status => void review(item, status)} />)}
    {!stale && items.length === 0 && <p>{t("admin.reviews.empty")}</p>}
  </div>
  {kind === "content" && (page > 0 || total > pageSize) ? <nav className="mt-5 flex items-center justify-between gap-3" aria-label={t("admin.reviews.paginationLabel")}><button className="button-secondary focus-ring" disabled={page === 0} type="button" onClick={() => filter({ page: String(page) })}>{t("common.previous")}</button><span className="text-sm font-bold text-[var(--muted)]">{t("admin.reviews.pageSummary", { page: page + 1, pages: Math.max(1, Math.ceil(total / pageSize)), total })}</span><button className="button-secondary focus-ring" disabled={(page + 1) * pageSize >= total} type="button" onClick={() => filter({ page: String(page + 2) })}>{t("common.next")}</button></nav> : null}
  {kind === "editor" && editorNextCursor ? <button className="button-secondary focus-ring mt-5 w-full" disabled={editorLoadingMore} type="button" onClick={() => void load(editorNextCursor)}>{editorLoadingMore ? t("common.loading") : t("admin.reviews.loadMore")}</button> : null}
</fieldset>;
}
export function ProjectReviewQueuePage() {
  const { ready, token, user } = useAuthSnapshot();
  const { t } = useI18n();
  if (!ready) return <section className="surface p-6 font-bold text-[var(--muted)]">{t("common.loading")}</section>;
  if (!token) return <LoginRequiredState nextPath="/reviews" description={t("admin.reviews.loginRequired")} />;
  return <section className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6"><header className="mb-6"><p className="text-sm font-black text-[var(--accent)]">{t("admin.reviews.projectQueueKicker")}</p><h1 className="mt-1 text-3xl font-black">{t("admin.reviews.projectQueueTitle")}</h1><p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("admin.reviews.projectQueueDescription")}</p></header><ModReviewQueuePanel key={`${user?.id}:${user?.permissionVersion}:${user?.rbacVersion}:${user?.projectAclVersion ?? ""}`} kind="content" token={token} /></section>;
}

function reviewFacetLabel(t: (key: string, values?: Record<string, string | number>) => string, group: "categories" | "operations", value: string) {
  return t(`admin.reviews.${group}.${value}`);
}

type ReviewItem = ModContentReviewItem | ProjectEditorApplication;
function reviewKey(item: ReviewItem) {
  return ("source" in item ? item.source : "editor") + "-" + item.id;
}

function isUnavailable(item: ReviewItem) {
  return "reviewUrl" in item && ["catalog", "localization"].includes(item.source) &&
    (item.reviewUrl !== "/api/v1/content-revisions/" + item.id || !/^[a-z0-9]{9}$/.test(item.id) ||
      !(item.source === "localization" ? item.aggregateType === "catalog_localization" :
        /^catalog_editor_(resource|tag|recipe_type|recipe_template|recipe)$/.test(item.aggregateType)));
}

function ReviewCard({ item, token, open, toggle, note, setNote, decide }: {
  item: ReviewItem; token: string; open: boolean; toggle: () => void; note: string; setNote: (note: string) => void;
  decide: (status: "approved" | "rejected") => void;
}) {
  const { t, locale } = useI18n();
  const content = "reviewUrl" in item;
  const href = content ? contentReviewHistoryHref(item) : item.targetUrl;
  const preview = content && ["mod", "modpack", "simple_project", "project_changelog"].includes(item.aggregateType);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  const revision = usePanelRead<{ stale: boolean; canApprove: boolean; canReject: boolean }>(
    "/api/v1/export-revisions/" + encodeURIComponent(item.id), content && item.source === "export" && open ? token : undefined);
  const checkExport = content && item.source === "export";
  const actions = <>
    {checkExport && !open && <button type="button" className="button-secondary" onClick={toggle}>{t("admin.reviews.viewDetails")}</button>}
    {checkExport && open && (!revision.value || revision.error ? <ReadStatus error={revision.error} retry={revision.refresh} />
      : revision.value.stale && <p role="status">{t("drafts.revisionConflict")}</p>)}
    <label>{t("adminUI.notes")}<textarea name="note" className="field min-h-20 resize-y" value={note} placeholder={t("admin.reviews.notePlaceholder") + "…"} onChange={event => setNote(event.target.value)} /></label>
      <div className="flex flex-wrap justify-end gap-2">
        <IconButton icon="close" tone="danger" disabled={checkExport && !revision.value?.canReject} label={t("admin.reviews.reject")} onClick={() => decide("rejected")} />
        <IconButton icon="check" tone="accent" disabled={checkExport && (!revision.value?.canApprove || revision.value.stale)} label={t("admin.reviews.approve")} onClick={() => decide("approved")} />
      </div>
  </>;
  return <article className="surface focus-ring min-w-0 space-y-3 p-4 [overflow-wrap:anywhere]" ref={ref} tabIndex={-1} id={"review-" + item.id}
    onKeyDown={event => {
      if (event.target !== event.currentTarget || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      const sibling = event.key === "ArrowDown" ? ref.current?.nextElementSibling : ref.current?.previousElementSibling;
      if (sibling instanceof HTMLElement) sibling.focus();
    }}>
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        {content && <div className="text-sm">{reviewFacetLabel(t, "categories", item.category)} · {reviewFacetLabel(t, "operations", item.operation)}
          {item.reviewerScope === "project" && <span> · {t("admin.reviews.projectScoped")}</span>}</div>}
        <h3 className="text-lg font-bold">{content ? item.modName : item.targetName} · {content ? item.title : t("admin.reviews.applicationKinds.editor")}</h3>
        <p className="text-sm text-[var(--muted)]">{item.username} · {new Date(item.createdAt).toLocaleString(locale)} · {item.id}</p>
        <p className="text-sm">{content ? item.projectId && item.projectType + " · " + item.projectId : item.targetType + " · " + item.targetId}</p>
      </div>
      {href && <Link className="button-secondary focus-ring" href={href} target="_blank" rel="noopener noreferrer">{t("admin.reviews.viewDetails")}</Link>}
    </header>
    <p className="whitespace-pre-wrap text-sm">{(content ? item.summary : item.proofMarkdown) || t("admin.reviews.noDescription")}</p>
    {!content && item.attachments.map(file => <TicketAction key={file.id} token={token}
      path={`/api/v1/admin/project-editor-applications/${item.id}/attachments/${file.id}/presign`}>{file.originalName} · {formatBytes(file.sizeBytes)}</TicketAction>)}
    {preview && <AdminReviewPreview revisionId={item.id} token={token} open={open} toggle={toggle} target={item} />}
    {isUnavailable(item) ? <p role="alert">{t("admin.flow.unavailable")}</p> :
      content && ["catalog", "localization"].includes(item.source)
        ? <CatalogReviewPreview key={item.id + item.aggregateType} id={item.id} aggregate={item.aggregateType} token={token} open={open} toggle={toggle}>{actions}</CatalogReviewPreview>
        : actions}
  </article>;
}
