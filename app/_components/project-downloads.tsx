"use client";

import { FormEvent, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { filteredFilePage } from "../_lib/project-file-filter.mts";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import {
  projectFilesPath,
  uploadProjectFileToOSS,
  type CreateProjectFileInput,
  type ProjectDownloadTicket,
  type ProjectFile,
  type ProjectFilesResponse,
  type ProjectFileSource,
  type ProjectReleaseChannel,
} from "../_lib/project-download-api";

type ProjectDownloadsProps = {
  projectType: string;
  projectId: string;
  projectName: string;
  token: string;
  suggestedVersions?: string[];
  suggestedLoaders?: string[];
};

const allFilter = "*";
const sourceOptions: Array<ProjectFileSource | typeof allFilter> = [allFilter, "internal", "modrinth", "curseforge"];
const projectFileSources: ProjectFileSource[] = ["internal", "modrinth", "curseforge"];
const projectFilePageLimit = 20;

type ProjectFilesData = Omit<ProjectFilesResponse, "source" | "limit" | "hasMore" | "nextCursor">;

export function ProjectDownloads(props: ProjectDownloadsProps) {
  const { user, generation, ready, error } = useAuthSnapshot();
  const { t } = useI18n();
  if (!ready && !error) return <p role="status">{t("common.loading")}</p>;
  return (
    <ProjectDownloadsSession
      subjectId={user?.id}
      key={JSON.stringify([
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
  subjectId,
  projectType,
  projectId,
  projectName,
  token,
  suggestedVersions = [],
  suggestedLoaders = [],
}: ProjectDownloadsProps & { subjectId?: string }) {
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
  const [facets, setFacets] = useState({ versions: [] as string[], loaders: [] as string[] });
  const [canUpload, setCanUpload] = useState<boolean>();
  const [selected, setSelected] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string[]>([]);
  const deleted = useRef(new Set<string>());
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(allFilter);
  const [loader, setLoader] = useState(allFilter);
  const [source, setSource] = useState<ProjectFileSource | typeof allFilter>(allFilter);
  const activeDownloads = useRef(new Set<string>());
  const [downloading, setDownloading] = useState<ReadonlySet<string>>(new Set());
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
        const filter = { version: version === allFilter ? "" : version, loader: loader === allFilter ? "" : loader };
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
        if (!filter.version && !filter.loader) setCanUpload(page.canUpload);
        setFacets((old) => ({
          versions: uniqueOptions(old.versions, page.versions),
          loaders: uniqueOptions(old.loaders, page.loaders),
        }));
        if (source === "internal")
          page = { ...page, items: page.items.filter((file) => !deleted.current.has(file.id)) };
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
    [basePath, token, loader, version],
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
    if (!token || canUpload !== undefined || (loader === allFilter && version === allFilter)) return;
    const controller = new AbortController();
    apiRequest<ProjectFilesResponse>(basePath + "?source=internal&limit=1", { signal: controller.signal }, token)
      .then((page) => {
        if (!controller.signal.aborted) setCanUpload(page.canUpload);
      })
      .catch(() => {
        /* Only a successful permission read enables uploads. */
      });
    return () => controller.abort();
  }, [basePath, token, canUpload, loader, version]);
  function resetResults() {
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    setPages({});
    setFailures({});
    setPending({});
    setSelected([]);
    setMessage("");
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
  const versions = uniqueOptions(suggestedVersions, facets.versions);
  const loaders = uniqueOptions(suggestedLoaders, facets.loaders);
  const hasMoreForSelection = more.length > 0;

  async function download(file: ProjectFile) {
    const key = `${file.source}:${file.id}`;
    if (activeDownloads.current.has(key)) return;
    activeDownloads.current.add(key);
    setDownloading(new Set(activeDownloads.current));
    setMessage("");
    try {
      const ticket = await apiRequest<ProjectDownloadTicket>(file.downloadPath, { method: "POST" }, token);
      const anchor = document.createElement("a");
      anchor.href = ticket.url;
      anchor.download = ticket.filename || file.fileName;
      anchor.rel = "noreferrer";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      if (file.source === "internal") {
        setPages((current) => {
          const internal = current.internal;
          return internal
            ? {
                ...current,
                internal: {
                  ...internal,
                  items: internal.items.map((item) =>
                    item.id === file.id ? { ...item, downloadCount: item.downloadCount + 1 } : item,
                  ),
                },
              }
            : current;
        });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("mods.detail.downloads.downloadFailed"));
    } finally {
      activeDownloads.current.delete(key);
      setDownloading(new Set(activeDownloads.current));
    }
  }

  async function remove(files: ProjectFile[]) {
    if (
      removing.length ||
      !files.length ||
      !canUpload ||
      !window.confirm(
        t("mods.detail.downloads.deleteConfirm", {
          name: files.map((file) => file.fileName + " · " + file.versionName).join("\n"),
        }),
      )
    )
      return;
    setRemoving(files.map((file) => file.id));
    setMessage("");
    const failed: string[] = [];
    const session = captureAuthenticatedSession(token, subjectId);
    try {
      for (const file of files) {
        if (!session.isCurrent()) return;
        try {
          await apiRequest(
            basePath + "/" + encodeURIComponent(file.id),
            { method: "DELETE", signal: session.signal },
            token,
          );
          deleted.current.add(file.id);
          setSelected((previous) => previous.filter((id) => id !== file.id));
          setPages((current) =>
            current.internal
              ? {
                  ...current,
                  internal: {
                    ...current.internal,
                    items: current.internal.items.filter((item) => item.id !== file.id),
                  },
                }
              : current,
          );
        } catch (error) {
          failed.push(
            file.fileName + " · " + (error instanceof Error ? error.message : t("mods.detail.downloads.deleteFailed")),
          );
        }
      }
      if (failed.length) setMessage(failed.join("\n"));
    } finally {
      setRemoving([]);
    }
  }

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]">
        <div className="border-b border-[var(--line)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-black">{t("mods.detail.downloads.title")}</h2>
          </div>
          <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("mods.detail.downloads.subtitle")}</p>
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          <div>
            <span className="text-xs font-black uppercase tracking-wide text-[var(--muted)]">
              {t("mods.detail.downloads.minecraftVersion")}
            </span>
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              <FilterButton
                active={version === allFilter}
                onClick={() => {
                  if (version !== allFilter) {
                    resetResults();
                    setVersion(allFilter);
                  }
                }}
              >
                {t("mods.detail.downloads.all")}
              </FilterButton>
              {versions.map((item) => (
                <FilterButton
                  key={item}
                  active={version === item}
                  onClick={() => {
                    if (version !== item) {
                      resetResults();
                      setVersion(item);
                    }
                  }}
                >
                  {item}
                </FilterButton>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-black">
              {t("mods.detail.downloads.loader")}
              <select
                className="field mt-2"
                value={loader}
                onChange={(event) => {
                  resetResults();
                  setLoader(event.target.value);
                }}
              >
                <option value={allFilter}>{t("mods.detail.downloads.allLoaders")}</option>
                {loaders.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-black">
              {t("mods.detail.downloads.source")}
              <select
                className="field mt-2"
                value={source}
                onChange={(event) => {
                  setSelected([]);
                  setMessage("");
                  setSource(event.target.value as ProjectFileSource | typeof allFilter);
                }}
              >
                {sourceOptions.map((item) => (
                  <option key={item} value={item}>
                    {item === allFilter
                      ? t("mods.detail.downloads.allSources")
                      : t(`mods.detail.downloadSources.${item}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <details className="mt-3">
          <summary className="focus-ring cursor-pointer font-bold">{t("editorFlow.exactFilter")}</summary>
          <form
            className="mt-2 grid min-w-0 gap-3 sm:grid-cols-3"
            key={JSON.stringify([version, loader])}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const v = String(data.get("version")).trim() || allFilter,
                l = String(data.get("loader")).trim() || allFilter;
              if (v === version && l === loader) return;
              resetResults();
              setVersion(v);
              setLoader(l);
              setFacets((previous) => ({
                versions: uniqueOptions(previous.versions, v === allFilter ? [] : [v]),
                loaders: uniqueOptions(previous.loaders, l === allFilter ? [] : [l]),
              }));
            }}
          >
            <label>
              {t("mods.detail.downloads.minecraftVersion")}
              <input
                className="field"
                name="version"
                maxLength={100}
                defaultValue={version === allFilter ? "" : version}
              />
            </label>
            <label>
              {t("mods.detail.downloads.loader")}
              <input
                className="field"
                name="loader"
                maxLength={100}
                defaultValue={loader === allFilter ? "" : loader}
              />
            </label>
            <button type="submit" className="focus-ring button-secondary">
              {t("common.search")}
            </button>
          </form>
        </details>
      </section>

      {message ? (
        <div className="rounded-lg border border-[var(--red)]/40 bg-[var(--red)]/10 p-4 text-sm font-bold text-[var(--red)]">
          {message}
        </div>
      ) : null}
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
      {selected.length > 0 && (
        <button
          type="button"
          className="button-secondary focus-ring"
          disabled={!!removing.length}
          onClick={() =>
            void remove(filtered.filter((file) => file.source === "internal" && selected.includes(file.id)))
          }
        >
          {t("common.delete")} ({selected.length})
        </button>
      )}
      {groups.length ? (
        <div className="space-y-4">
          {groups.map((group) => (
            <section
              className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]"
              key={group.key}
            >
              <div className="border-b border-[var(--line)] bg-[var(--panel-subtle)] px-4 py-3">
                <h3 className="font-black">{group.label}</h3>
              </div>
              <div className="divide-y divide-[var(--line)]">
                {group.items.map((file) => (
                  <ProjectFileRow
                    key={`${file.source}:${file.id}`}
                    file={file}
                    locale={locale}
                    deletingAllowed={!!canUpload && file.source === "internal"}
                    deleting={!!removing.length}
                    checked={selected.includes(file.id)}
                    onCheck={() =>
                      setSelected((old) =>
                        old.includes(file.id) ? old.filter((id) => id !== file.id) : [...old, file.id],
                      )
                    }
                    downloading={downloading.has(`${file.source}:${file.id}`)}
                    onDelete={() => void remove([file])}
                    onDownload={() => void download(file)}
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

      {canUpload && subjectId ? (
        <ProjectFileUpload
          subjectId={subjectId}
          basePath={basePath}
          loaders={uniqueOptions(suggestedLoaders, facets.loaders.slice().sort())}
          defaultLoader={suggestedLoaders[0] || ""}
          defaultVersion={suggestedVersions[0] || ""}
          projectId={projectId}
          projectName={projectName}
          projectType={projectType}
          token={token}
          versions={uniqueOptions(suggestedVersions, facets.versions.slice().sort())}
          onCreated={() => readPage("internal")}
        />
      ) : null}
    </div>
  );
}

function ProjectFileRow({
  checked,
  onCheck,
  deleting,
  file,
  locale,
  deletingAllowed,
  downloading,
  onDownload,
  onDelete,
}: {
  file: ProjectFile;
  locale: string;
  checked: boolean;
  onCheck: () => void;
  deleting: boolean;
  deletingAllowed: boolean;
  downloading: boolean;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const name = file.displayName || file.fileName;
  const [copied, setCopied] = useState("");

  const scanBlocked =
    file.source === "internal" && file.scanStatus !== "clean" && file.scanStatus !== "trusted_generated";
  const downloadLabel = scanBlocked
    ? t(file.scanStatus === "rejected" ? "mods.detail.downloads.scanRejected" : "mods.detail.downloads.scanPending")
    : downloading
      ? t("mods.detail.downloads.preparing")
      : t("mods.detail.downloads.download");
  return (
    <div className="flex flex-col flex-wrap gap-3 px-4 py-3 [overflow-wrap:anywhere] md:flex-row md:items-center">
      <ReleaseMark channel={file.releaseChannel} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <strong className="text-base">
            {name} · {file.versionName}
          </strong>
          <SourceBadge source={file.source} />
          <ChannelBadge channel={file.releaseChannel} />
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
          <span>
            {[file.loaders.join(" / "), file.gameVersions.join(" / ")].filter(Boolean).join(" · ") ||
              t("mods.detail.notProvided")}
          </span>
          <span className="min-w-0 font-mono">{file.fileName}</span>
          <button
            className="focus-ring"
            type="button"
            onClick={() =>
              Promise.resolve()
                .then(() => navigator.clipboard.writeText(file.fileName))
                .then(
                  () => setCopied(t("editorFlow.copied")),
                  () => setCopied(t("common.copyFailed")),
                )
            }
          >
            {copied || t("editorFlow.copy")}
          </button>
          <span>{formatBytes(file.sizeBytes)}</span>
          <span>{t("mods.detail.downloads.downloadCount", { count: formatCount(file.downloadCount, locale) })}</span>
          <span>{t("mods.detail.downloads.updated", { date: formatProjectFileDate(file.publishedAt, locale) })}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {deletingAllowed && (
          <input aria-label={file.fileName} type="checkbox" disabled={deleting} checked={checked} onChange={onCheck} />
        )}
        {deletingAllowed ? (
          <button
            className="button-secondary focus-ring text-[var(--red)]"
            type="button"
            disabled={deleting}
            onClick={onDelete}
          >
            {t("common.delete")}
          </button>
        ) : null}
        <button
          className="button-primary focus-ring"
          disabled={downloading || scanBlocked}
          type="button"
          onClick={onDownload}
        >
          {downloadLabel}
        </button>
      </div>
    </div>
  );
}

function ProjectFileUpload({
  defaultLoader,
  defaultVersion,
  subjectId,
  basePath,
  projectType,
  projectId,
  projectName,
  token,
  versions,
  loaders,
  onCreated,
}: {
  defaultLoader: string;
  defaultVersion: string;
  subjectId: string;
  basePath: string;
  projectType: string;
  projectId: string;
  projectName: string;
  token: string;
  versions: string[];
  loaders: string[];
  onCreated: () => Promise<void>;
}) {
  const { t } = useI18n();

  const fileRule = projectFileRule(projectType);
  const acceptedExtensions = fileRule.extensions;
  const acceptedFileTypes = fileRule.accept;
  const acceptedFormats = acceptedExtensions.join(" / ");
  const [file, setFile] = useState<File>();
  const [manualName, setDisplayName] = useState<string>();
  const displayName = manualName ?? file?.name.replace(/\.(?:jar|mrpack|zip)$/i, "") ?? "";
  const [versionName, setVersionName] = useState("");
  const [manualVersions, setGameVersions] = useState<string>();
  const [manualLoaders, setLoaderValues] = useState<string>();
  const gameVersions = manualVersions ?? defaultVersion;
  const loaderValues = manualLoaders ?? defaultLoader;
  const [channel, setChannel] = useState<ProjectReleaseChannel>("release");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const uploadInFlight = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const receiptKey = JSON.stringify(["project-file", subjectId, basePath]);
  const [receipt, setReceipt] = useState<CreateProjectFileInput | null>(() => {
    try {
      const saved = JSON.parse(readBrowserStorage(receiptKey, true) || "null");
      return saved?.ossFileId && Array.isArray(saved.loaders) && Array.isArray(saved.gameVersions) ? saved : null;
    } catch {
      return null;
    }
  });
  const owner = useRef<ReturnType<typeof captureAuthenticatedSession> | null>(null);
  const transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(), []);

  function remember(value: CreateProjectFileInput | null) {
    writeBrowserStorage(receiptKey, value ? JSON.stringify(value) : "", true);
    setReceipt(value);
  }

  async function register(
    input: CreateProjectFileInput,
    session: ReturnType<typeof captureAuthenticatedSession>,
    signal: AbortSignal,
  ) {
    await withVerifiedSession(
      token,
      session,
      () => apiRequest<ProjectFile>(basePath, { method: "POST", body: JSON.stringify(input), signal }, token),
      signal,
    );
    remember(null);
  }
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (uploadInFlight.current) return;
    if (!receipt && (!file || !acceptedExtensions.some((extension) => file.name.toLowerCase().endsWith(extension)))) {
      fileInput.current?.focus();
      setMessage(t("mods.detail.downloads.unsupportedFileFormat", { formats: acceptedFormats }));
      return;
    }
    const parsedVersions = splitValues(gameVersions);
    const parsedLoaders = splitValues(loaderValues);
    if (
      !receipt &&
      (!versionName.trim() || !parsedVersions.length || (fileRule.requiresLoader && !parsedLoaders.length))
    ) {
      event.currentTarget
        .querySelector<HTMLInputElement>(
          !versionName.trim() ? "[name=version]" : !parsedVersions.length ? "[name=versions]" : "[name=loaders]",
        )
        ?.focus();
      setMessage(t("mods.detail.downloads.metadataRequired"));
      return;
    }
    uploadInFlight.current = true;
    setUploading(true);
    setMessage("");
    setProgress(0);
    const controller = new AbortController();
    transfer.current = controller;
    try {
      const session = receipt ? captureAuthenticatedSession(token, subjectId) : owner.current;
      if (!session?.isCurrent()) throw new DOMException("Session changed", "AbortError");
      const signal = AbortSignal.any([controller.signal, session.signal]);
      if (receipt) {
        await register(receipt, session, signal);
      } else if (file) {
        const metadata = {
          displayName: displayName.trim() || file.name,
          versionName: versionName.trim(),
          releaseChannel: channel,
          gameVersions: parsedVersions,
          loaders: parsedLoaders,
        };
        const uploaded = await uploadProjectFileToOSS(
          file,
          token,
          projectType,
          projectId,
          session,
          signal,
          (record) => remember({ ...metadata, ossFileId: record.id }),
          (loaded, total) => setProgress(total > 0 ? Math.round((loaded / total) * 85) : 0),
        );
        signal.throwIfAborted();
        await register({ ...metadata, ossFileId: uploaded.id }, session, signal);
      }
      signal.throwIfAborted();
      if (fileInput.current) fileInput.current.value = "";
      setProgress(100);
      setMessage(t("mods.detail.downloads.uploaded"));
      setFile(undefined);
      setDisplayName(undefined);
      setVersionName("");
      await onCreated();
    } catch (error) {
      if (!controller.signal.aborted)
        setMessage(error instanceof Error ? error.message : t("mods.detail.downloads.uploadFailed"));
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
    }
  }

  return (
    <details className="rounded-lg border border-[var(--line)] bg-[var(--panel)]">
      <summary className="cursor-pointer px-5 py-4 font-black">{t("mods.detail.downloads.uploadTitle")}</summary>
      <form className="border-t border-[var(--line)] p-5" onSubmit={submit}>
        <p className="text-sm leading-6 text-[var(--muted)]">
          {t("mods.detail.downloads.uploadDescription", { project: projectName })}
        </p>
        {receipt && (
          <div className="mt-4 break-all" role="status">
            {receipt.displayName} · {receipt.versionName} · {receipt.ossFileId}
            <button
              type="button"
              className="button-secondary focus-ring"
              disabled={uploading}
              onClick={() => remember(null)}
            >
              {t("common.cancel")}
            </button>
          </div>
        )}
        <fieldset className="mt-5 grid min-w-0 gap-4 sm:grid-cols-2" disabled={uploading || Boolean(receipt)}>
          <label className="text-sm font-black sm:col-span-2">
            {t("mods.detail.downloads.projectFile", { formats: acceptedFormats })}
            <input
              className="field mt-2"
              ref={fileInput}
              type="file"
              accept={acceptedFileTypes}
              required
              onChange={(event) => {
                const next = event.target.files?.[0];
                owner.current = captureAuthenticatedSession(token, subjectId);
                setFile(next);
              }}
            />
          </label>
          <label className="text-sm font-black">
            {t("mods.detail.downloads.displayName")}
            <input
              className="field mt-2"
              maxLength={200}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </label>
          <label className="text-sm font-black">
            {t("mods.detail.downloads.versionName")}
            <input
              className="field mt-2"
              name="version"
              maxLength={120}
              required
              value={versionName}
              placeholder="1.0.0"
              onChange={(event) => setVersionName(event.target.value)}
            />
          </label>
          <label className="text-sm font-black">
            {t("mods.detail.downloads.gameVersions")}
            <input
              className="field mt-2"
              name="versions"
              required
              value={gameVersions}
              list={`project-file-versions-${projectId}`}
              placeholder="1.21.1, 1.20.1"
              onChange={(event) => setGameVersions(event.target.value)}
            />
            <datalist id={`project-file-versions-${projectId}`}>
              {versions.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
          <label className="text-sm font-black">
            {t("mods.detail.downloads.loaders")}
            <input
              className="field mt-2"
              name="loaders"
              required={fileRule.requiresLoader}
              value={loaderValues}
              list={`project-file-loaders-${projectId}`}
              placeholder={fileRule.requiresLoader ? "NeoForge, Forge" : t("mods.detail.notProvided")}
              onChange={(event) => setLoaderValues(event.target.value)}
            />
            <datalist id={`project-file-loaders-${projectId}`}>
              {loaders.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
          <label className="text-sm font-black">
            {t("mods.detail.downloads.releaseChannel")}
            <select
              className="field mt-2"
              value={channel}
              onChange={(event) => setChannel(event.target.value as ProjectReleaseChannel)}
            >
              {(["release", "beta", "alpha"] as const).map((item) => (
                <option key={item} value={item}>
                  {t(`mods.detail.downloads.channels.${item}`)}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {uploading ? (
          <div className="mt-5">
            <div className="flex justify-between text-sm font-bold">
              <span>{t("mods.detail.downloads.uploading")}</span>
              <span>{progress}%</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
              <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : null}
        {message ? (
          <p role="alert" className="mt-4 text-sm font-bold">
            {message}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end">
          <button className="button-primary focus-ring" disabled={uploading} type="submit">
            {uploading
              ? t("mods.detail.downloads.uploading")
              : receipt
                ? t("common.retry")
                : t("mods.detail.downloads.upload")}
          </button>
        </div>
      </form>
    </details>
  );
}

function FilterButton({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      className={`focus-ring shrink-0 rounded-full px-4 py-2 text-sm font-bold ${active ? "bg-[var(--foreground)] text-[var(--background)]" : "border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)]"}`}
      type="button"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function ReleaseMark({ channel }: { channel: ProjectReleaseChannel }) {
  const styles = channel === "release" ? "bg-cyan-500" : channel === "beta" ? "bg-lime-600" : "bg-amber-500";
  return (
    <span
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg text-lg font-black text-white ${styles}`}
      aria-hidden
    >
      {channel.slice(0, 1).toUpperCase()}
    </span>
  );
}

function SourceBadge({ source }: { source: ProjectFileSource }) {
  const { t } = useI18n();
  return (
    <span className="rounded bg-[var(--panel-subtle)] px-2 py-0.5 text-[11px] font-black text-[var(--muted)]">
      {t(`mods.detail.downloadSources.${source}`)}
    </span>
  );
}

function ChannelBadge({ channel }: { channel: ProjectReleaseChannel }) {
  const { t } = useI18n();
  if (channel === "release") return null;
  return (
    <span className="rounded bg-amber-400/15 px-2 py-0.5 text-[11px] font-black text-amber-700 dark:text-amber-300">
      {t(`mods.detail.downloads.channels.${channel}`)}
    </span>
  );
}

function DownloadSkeleton() {
  return (
    <div className="space-y-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      {[0, 1, 2].map((item) => (
        <div className="h-14 animate-pulse rounded-md bg-[var(--panel-subtle)]" key={item} />
      ))}
    </div>
  );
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
  filter: { version: string; loader: string },
) {
  const direct = (after: string) => {
    const params = new URLSearchParams({ source, limit: String(projectFilePageLimit) });
    if (after) params.set("cursor", after);
    return apiRequest<ProjectFilesResponse>(basePath + "?" + params, { signal }, token);
  };
  if (!filter.version && !filter.loader) return direct(cursor);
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
    loaders: uniqueOptions(current.loaders, ...pages.map((page) => page.loaders)),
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

function splitValues(value: string) {
  return Array.from(
    new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

function projectFileRule(projectType: string) {
  switch (projectType) {
    case "modpack":
      return { extensions: [".mrpack", ".zip"], accept: ".mrpack,.zip,application/zip", requiresLoader: true };
    case "map":
    case "resource_pack":
    case "shader_pack":
    case "datapack":
      return { extensions: [".zip"], accept: ".zip,application/zip", requiresLoader: false };
    case "addon":
      return {
        extensions: [".jar", ".zip"],
        accept: ".jar,.zip,application/java-archive,application/zip",
        requiresLoader: true,
      };
    default:
      return { extensions: [".jar"], accept: ".jar,application/java-archive", requiresLoader: true };
  }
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
