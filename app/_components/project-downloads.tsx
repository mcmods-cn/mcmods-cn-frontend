"use client";

import { TicketAction } from "./ticket-action";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { Badge, Button, Input, Skeleton } from "./ui/controls";
import { ChoiceSelect } from "./ui/choice-select";
import { MinecraftVersionPicker, useMinecraftVersionConfig } from "./minecraft-version-picker";
import { Icon } from "./ui/icon";
import { MarkdownRenderer } from "./markdown-renderer";
import { filteredFilePage, uniqueLoaders } from "../_lib/project-file-filter.mts";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import {
  projectFilesPath,
  fileManagerHref,
  type ProjectFile,
  type ProjectFilesResponse,
  type ProjectFileSource,
} from "../_lib/project-download-api";

type ProjectDownloadsProps = {
  projectType: string;
  projectId: string;
  token: string;
  suggestedVersions?: string[];
  suggestedLoaders?: string[];
};

const allFilter = "";
const channels = ["release", "beta", "alpha"] as const;
const sourceOptions: Array<ProjectFileSource | typeof allFilter> = [allFilter, "internal", "modrinth", "curseforge"];
const projectFileSources: ProjectFileSource[] = ["internal", "modrinth", "curseforge"];
const projectFilePageLimit = 20;

type ProjectFilesData = Omit<ProjectFilesResponse, "source" | "limit" | "hasMore" | "nextCursor">;

export function ProjectDownloads(props: ProjectDownloadsProps) {
  const { user, generation, ready, error, permissionsStale } = useAuthSnapshot();
  const { t } = useI18n();
  const query = useSearchParams();
  const version = query.get("fileMC")?.trim().slice(0, 100) || "";
  const loader = query.get("fileLoader")?.trim().slice(0, 100) || "";
  const build = query.get("build")?.trim().slice(0, 256) || "";
  const channel = channels.find(item => item === query.get("fileChannel")) ?? "";
  const source = sourceOptions.find(item => item === query.get("fileSource")) ?? "";
  if (!ready && !error) return <p role="status">{t("common.loading")}</p>;
  return (
    <ProjectDownloadsSession
      signedIn={Boolean(user && props.token && !error && !permissionsStale)}
      version={version} loader={loader} channel={channel} build={build} source={source}
      key={JSON.stringify([
        version, loader, channel, build,
        generation,
        user?.id,
        props.token,
        props.projectType,
        props.projectId,
        user?.permissionVersion,
        user?.rbacVersion,
        user?.projectAclVersion,
      ])}
      {...props}
    />
  );
}

function ProjectDownloadsSession({
  signedIn, version, loader, channel, build, source,
  projectType,
  projectId,
  token,
  suggestedVersions = [],
  suggestedLoaders = [],
}: ProjectDownloadsProps & {
  signedIn: boolean;
  version: string;
  loader: string;
  build: string;
  channel: string;
  source: ProjectFileSource | typeof allFilter;
}) {
  const { locale, t } = useI18n();
  const [pages, setPages] = useState<Partial<Record<ProjectFileSource, ProjectFilesResponse>>>({});
  const [pending, setPending] = useState<Partial<Record<ProjectFileSource, boolean>>>({});
  const [failures, setFailures] = useState<Partial<Record<ProjectFileSource, { cursor: string; reason?: unknown }>>>(
    {},
  );
  const controllers = useRef(new Map<ProjectFileSource, AbortController>());
  const data = useMemo(() => {
    const available = projectFileSources.flatMap((source) => (pages[source] ? [pages[source]] : []));
    return available.length ? combineProjectFilePages(available) : undefined;
  }, [pages]);
  const [canUpload, setCanUpload] = useState(false);
  const filteredQuery = Boolean(version || loader || channel || build);
  const basePath = projectFilesPath(projectType, projectId);

  const readPage = useCallback(
    async (source: ProjectFileSource, cursor = "") => {
      const requests = controllers.current;
      if (cursor && requests.has(source)) return;
      requests.get(source)?.abort();
      const controller = new AbortController();
      requests.set(source, controller);
      setPending((value) => ({ ...value, [source]: true }));
      try {
        const filter = { version, loader, channel, build };
        let page: ProjectFilesResponse;
        try {
          page = await loadProjectFilePage(basePath, source, cursor, token, controller.signal, filter);
        } catch (error) {
          if (
            !cursor ||
            source !== "modrinth" ||
            !(error instanceof ApiError) ||
            error.code !== "PROJECT_FILE_CURSOR_EXPIRED"
          )
            throw error;
          cursor = "";
          page = await loadProjectFilePage(basePath, source, cursor, token, controller.signal, filter);
        }
        if (controller.signal.aborted) return;
        if (source !== "internal" && (page.warnings?.[source] || page.warnings?.providers)) {
          setFailures((current) => ({ ...current, [source]: { cursor } }));
          return;
        }
        if (!filteredQuery && source === "internal") setCanUpload(page.canUpload === true);
        setPages((current) => {
          const previous = current[source];
          const result = cursor && previous ? { ...page, ...mergeProjectFilePages(previous, [page]) } : page;
          return { ...current, [source]: result };
        });
        setFailures((current) => ({ ...current, [source]: undefined }));
      } catch (reason) {
        if (!controller.signal.aborted) setFailures((current) => ({ ...current, [source]: { cursor, reason } }));
      } finally {
        if (requests.get(source) === controller) {
          requests.delete(source);
          setPending((value) => ({ ...value, [source]: false }));
        }
      }
    },
    [basePath, token, loader, version, channel, build, filteredQuery],
  );

  // Provider selection only narrows the visible pages. Keep successful
  // pages and failed continuation cursors until the actual query changes.
  const loadMissing = useEffectEvent((key: ProjectFileSource) => {
    if (!pages[key] && !failures[key] && !controllers.current.has(key)) void readPage(key);
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const key of source === allFilter ? projectFileSources : [source]) loadMissing(key);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [readPage, source]);

  useEffect(() => {
    const requests = controllers.current;
    return () => {
      for (const request of requests.values()) request.abort();
      requests.clear();
    };
  }, []);

  useEffect(() => {
    if (!signedIn || (!filteredQuery && (pages.internal || !source || source === "internal"))) return;
    // The filtering adapter is anonymous. It cannot establish upload rights.
    const controller = new AbortController();
    apiRequest<ProjectFilesResponse>(basePath + "?source=internal&limit=1", { signal: controller.signal }, token)
      .then(page => { if (!controller.signal.aborted) setCanUpload(page.canUpload === true); })
      .catch(() => { /* A failed permission read leaves the shortcut hidden. */ });
    return () => controller.abort();
  }, [basePath, token, signedIn, source, filteredQuery, pages.internal]);

  function updateFilters(fields: Record<string, string>) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(fields)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.pushState(null, "", url);
  }

  const selectedSources = source === allFilter ? projectFileSources : [source];
  const failedSources = selectedSources.filter((key) => failures[key]);
  const loading = selectedSources.some((key) => !pages[key] && !failures[key]);
  const more = selectedSources.filter((key) => pages[key]?.hasMore && pages[key]?.nextCursor && !failures[key]);
  const loadingMore = more.some((key) => pending[key]);
  function loadMore() {
    for (const key of more) void readPage(key, pages[key]?.nextCursor);
  }

  const filtered = useMemo(
    () => (data?.items ?? []).filter((file) => source === allFilter || file.source === source),
    [data, source],
  );
  const groups = useMemo(
    () => groupProjectFiles(filtered, version, loader, t("mods.detail.notProvided")),
    [filtered, version, loader, t],
  );
  const versions = uniqueOptions(suggestedVersions, data?.versions ?? []);
  const [draftVersion, setDraftVersion] = useState(version);
  const [draftLoader, setDraftLoader] = useState(loader);
  const [draftChannel, setDraftChannel] = useState(channel);
  const { config } = useMinecraftVersionConfig();
  const loaders = uniqueLoaders(suggestedLoaders, data?.loaders ?? [], config?.loaders.map(item => item.code) ?? [], [draftLoader]);
  const hasMoreForSelection = more.length > 0;

  function issued(file: ProjectFile) {
    if (file.source !== "internal") return;
    setPages(current => {
      const internal = current.internal;
      if (!internal) return current;
      return {
        ...current,
        internal: {
          ...internal,
          items: internal.items.map(item =>
            item.id === file.id ? { ...item, downloadCount: item.downloadCount + 1 } : item,
          ),
        },
      };
    });
  }

  return (
    <div className="min-w-0 space-y-4">
      <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">{t("mods.detail.downloads.title")}</h2>
          {signedIn && canUpload && (
            <Link prefetch={false} href={fileManagerHref(projectId)} className="button-secondary focus-ring">
              <Icon name="folder" />{t(projectType === "mod" ? "releases.jar" : "releases.menu")}
            </Link>
          )}
        </div>
        <form className="mt-4 grid min-w-0 grid-cols-1 items-end gap-3 text-sm font-semibold sm:grid-cols-2"
          aria-label={t("mods.detail.downloads.title")}
          onSubmit={event => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            updateFilters({ fileMC: draftVersion, fileLoader: draftLoader, fileChannel: draftChannel,
              fileSource: source, build: String(fields.get("build") ?? "").trim() });
          }}
          onReset={() => {
            setDraftVersion("");
            setDraftLoader("");
            setDraftChannel("");
            updateFilters({ fileMC: "", fileLoader: "", fileChannel: "", fileSource: "", build: "" });
          }}>
          <label className="grid min-w-0 gap-1">{t("mods.detail.downloads.minecraftVersion")}
            <MinecraftVersionPicker multiple={false} allowClear label={t("mods.detail.downloads.minecraftVersion")}
              emptyLabelKey="minecraftVersionPicker.allVersions" config={config} extraCodes={versions}
              values={draftVersion ? [draftVersion] : []} onChange={values => setDraftVersion(values[0] ?? "")} />
          </label>
          <ChoiceSelect name="loader" label={t("mods.detail.downloads.loader")} value={draftLoader} onChange={setDraftLoader}
            options={[{ value: "", label: t("mods.detail.downloads.allLoaders") },
              ...loaders.map(item => ({ value: item, label: item }))]} />
          <ChoiceSelect name="channel" label={t("mods.detail.downloads.releaseChannel")} value={draftChannel} onChange={setDraftChannel}
            options={[{ value: "", label: t("common.all") },
              ...channels.map(item => ({ value: item, label: t(`mods.detail.downloads.channels.${item}`) }))]} />
          <ChoiceSelect name="source" label={t("mods.detail.downloads.source")} value={source}
            onChange={value => updateFilters({ fileSource: value })}
            options={sourceOptions.map(item => ({ value: item,
              label: item ? t(`mods.detail.downloadSources.${item}`) : t("mods.detail.downloads.allSources") }))} />
          <label className="grid min-w-0 gap-1">{t("releases.findBuild")}
            <Input name="build" type="search" autoComplete="off" spellCheck={false} maxLength={256}
              defaultValue={build} placeholder="1.2.0-beta…" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" type="submit"><Icon name="search" />{t("common.search")}</Button>
            <Button type="reset">{t("common.clear")}</Button>
          </div>
        </form>
      </section>

      {failedSources.map((key) => {
        const failure = failures[key];
        if (!failure) return null;
        const label = t(`mods.detail.downloadSources.${key}`);
        return (
          <div key={key} role="alert" className="rounded-lg border border-[var(--line)] p-3">
            <p>
              {failure.reason instanceof Error
                ? `${label} · ${failure.reason.message}`
                : t("mods.detail.downloads.providerUnavailable", { source: label })}
            </p>
            <button
              className="button-secondary focus-ring mt-2"
              disabled={pending[key]}
              type="button"
              onClick={() => void readPage(key, failure.cursor)}
            >
              {t("common.retry")}
            </button>
          </div>
        );
      })}
      {groups.length ? (
        <div className="space-y-4">
          {groups.map((group) => (
            <section
              className="rounded-xl border border-[var(--line)] bg-[var(--panel)]"
              key={group.key}
            >
              <div className="rounded-t-xl border-b border-[var(--line)] bg-[var(--panel-subtle)] px-4 py-3">
                <h3 className="font-black">{group.label}</h3>
              </div>
              <div className="divide-y divide-[var(--line)]">
                {group.items.map((file) => (
                  <ProjectFileRow
                    key={`${file.source}:${file.id}`}
                    file={file}
                    locale={locale}
                    token={token}
                    onDownload={() => issued(file)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : loading ? (
        <DownloadSkeleton />
      ) : hasMoreForSelection ? (
        <p role="status">{t("editorFlow.moreFiles")}</p>
      ) : !failedSources.length ? (
        <div className="rounded-lg border border-dashed border-[var(--line)] bg-[var(--panel)] p-10 text-center text-[var(--muted)]">
          {t("mods.detail.downloads.noFiles")}
        </div>
      ) : null}

      {!loading && hasMoreForSelection ? (
        <button
          className="button-secondary focus-ring w-full"
          disabled={loadingMore}
          type="button"
          onClick={() => void loadMore()}
        >
          {loadingMore ? t("mods.detail.downloads.loadingMore") : t("mods.detail.downloads.loadMore")}
        </button>
      ) : null}
    </div>
  );
}

function ProjectFileRow({ file, locale, token, onDownload }: {
  file: ProjectFile;
  locale: string;
  token: string;
  onDownload: () => void;
}) {
  const { t } = useI18n();
  const name = file.displayName || file.fileName;
  const [notesOpen, setNotesOpen] = useState(false);

  const scanBlocked =
    file.source === "internal" && file.scanStatus !== "clean" && file.scanStatus !== "trusted_generated";
  const downloadLabel = scanBlocked
    ? t(file.scanStatus === "rejected" ? "mods.detail.downloads.scanRejected" : "mods.detail.downloads.scanPending")
    : t("mods.detail.downloads.download");
  return (
    <div className="flex flex-col flex-wrap gap-3 px-4 py-3 [overflow-wrap:anywhere] md:flex-row md:items-center">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <strong className="text-base">
            {name} · {file.versionName}
          </strong>
          <Badge>{t(`mods.detail.downloadSources.${file.source}`)}</Badge>
          <Badge tone={file.releaseChannel === "release" ? "accent" : "warning"}>{t(`mods.detail.downloads.channels.${file.releaseChannel}`)}</Badge>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
          <span>
            {[file.loaders.join(" / "), file.gameVersions.join(" / ")].filter(Boolean).join(" · ") ||
              t("mods.detail.notProvided")}
          </span>
          <span className="min-w-0 font-mono">{file.fileName}</span>
          <CopyBuild value={file.fileName} label={t("editorFlow.copy")} />
          <CopyBuild value={file.versionName} label={t("releases.copyBuild")} />
          <span>{formatBytes(file.sizeBytes)}</span>
          <span>{t("mods.detail.downloads.downloadCount", { count: formatCount(file.downloadCount, locale) })}</span>
          <span>{t("mods.detail.downloads.updated", { date: formatProjectFileDate(file.publishedAt, locale) })}</span>
        </div>
        {file.changelog && (
          <details className="mt-2" onToggle={event => setNotesOpen(event.currentTarget.open)}>
            <summary className="focus-ring cursor-pointer py-2 text-sm font-semibold text-[var(--accent)] hover:underline">
              {t("mods.detail.tabs.changelog")}
            </summary>
            {notesOpen && <MarkdownRenderer markdown={file.changelog} emptyText="" />}
          </details>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <TicketAction path={file.downloadPath} token={token} disabled={scanBlocked} source={file.source}
          fileName={file.fileName} issued={onDownload} primary>{downloadLabel}</TicketAction>
      </div>
    </div>
  );
}

function CopyBuild({ value, label }: { value: string; label: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState("");
  return <button type="button" className="target-link focus-ring font-semibold text-[var(--accent)] hover:underline"
    aria-live="polite" onClick={async () => {
      try {
        await navigator.clipboard.writeText(value);
        setResult(t("editorFlow.copied"));
      } catch {
        setResult(t("common.copyFailed"));
      }
    }}>{result || label}</button>;
}

function DownloadSkeleton() {
  const { t } = useI18n();
  return <div role="status" aria-label={t("common.loading")} className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
    {[0, 1, 2].map(item => <Skeleton className="h-14" key={item} />)}
  </div>;
}

function groupProjectFiles(items: ProjectFile[], selectedVersion: string, selectedLoader: string, unknown: string) {
  const groups = new Map<string, { key: string; label: string; items: ProjectFile[] }>();
  for (const item of items) {
    const primaryLoader = selectedLoader !== allFilter ? selectedLoader : item.loaders.join(" / ") || unknown;
    const primaryVersion = selectedVersion !== allFilter ? selectedVersion : item.gameVersions[0] || unknown;
    const key = `${primaryLoader}:${primaryVersion}`;
    const group = groups.get(key) ?? { key, label: `${primaryLoader} ${primaryVersion}`, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

function uniqueOptions(...lists: string[][]) {
  return Array.from(
    new Set(
      lists
        .flat()
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

async function loadProjectFilePage(
  basePath: string,
  source: ProjectFileSource,
  cursor: string,
  token: string,
  signal: AbortSignal,
  filter: { version: string; loader: string; channel: string; build: string },
) {
  const direct = (after: string) => {
    const params = new URLSearchParams({ source, limit: String(projectFilePageLimit) });
    if (after) params.set("cursor", after);
    return apiRequest<ProjectFilesResponse>(basePath + "?" + params, { signal }, token);
  };
  if (!filter.version && !filter.loader && !filter.channel && !filter.build) return direct(cursor);
  // A private project can only be read by the authenticated browser.
  if (!cursor.startsWith("private.")) {
    const query = new URLSearchParams({ path: basePath, source, ...filter, cursor });
    const response = await fetch("/api/project-files?" + query, { signal, credentials: "omit", redirect: "error" });
    if (response.status !== 404 || !token) {
      const body = await response.json();
      if (!response.ok) throw new ApiError(body.error, response.status, body.code, body.retryAfter, body.details);
      return body.data as ProjectFilesResponse;
    }
  }
  const page = await filteredFilePage(filter, cursor.slice(8), direct);
  return { ...page, nextCursor: page.nextCursor ? "private." + page.nextCursor : "" };
}

function combineProjectFilePages(pages: ProjectFilesResponse[]): ProjectFilesData {
  return mergeProjectFilePages(
    {
      items: [],
      versions: [],
      loaders: [],
      providers: { internal: true, modrinth: false, curseforge: false },
      warnings: {},
      canUpload: false,
      uploadPermission: "",
    },
    pages,
  );
}

function mergeProjectFilePages(current: ProjectFilesData, pages: ProjectFilesResponse[]): ProjectFilesData {
  const items = new Map(current.items.map((item) => [`${item.source}:${item.id}`, item]));
  const warnings = { ...current.warnings };
  for (const page of pages) {
    for (const item of page.items) items.set(`${item.source}:${item.id}`, item);
    delete warnings[page.source];
    Object.assign(warnings, page.warnings);
  }
  return {
    items: Array.from(items.values()).sort(compareProjectFiles),
    versions: uniqueOptions(current.versions, ...pages.map((page) => page.versions)),
    loaders: uniqueLoaders(current.loaders, ...pages.map((page) => page.loaders)),
    providers: Object.assign({ ...current.providers }, ...pages.map((page) => page.providers)),
    warnings,
    canUpload: pages[0]?.canUpload ?? current.canUpload,
    uploadPermission: pages[0]?.uploadPermission ?? current.uploadPermission,
  };
}

function compareProjectFiles(left: ProjectFile, right: ProjectFile) {
  const dateDifference = new Date(right.publishedAt).valueOf() - new Date(left.publishedAt).valueOf();
  return dateDifference || left.fileName.localeCompare(right.fileName) || left.source.localeCompare(right.source);
}

function formatProjectFileDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "-";
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" }).format(date);
}

function formatCount(value: number, locale: string) {
  return new Intl.NumberFormat(locale, {
    notation: value >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value);
}
