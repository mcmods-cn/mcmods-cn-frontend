"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { captureAuthenticatedSession } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import { projectFilesPath, type FileProject, type ManagedFile, type ManagedFiles } from "../_lib/project-download-api";
import { largeProjectPath } from "../_lib/simple-project-api";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { MarkdownRenderer } from "./markdown-renderer";
import { ReleaseForm } from "./release-form";
import { Badge, Button, Card } from "./ui/controls";
import { Icon } from "./ui/icon";

type WorkspaceProps = {
  token: string;
  subjectId: string;
  project: FileProject;
  backHref: string;
  onDenied: (error: ApiError) => void;
};

export function ReleaseWorkspace({ token, subjectId, project, backHref, onDenied }: WorkspaceProps) {
  const { t, locale } = useI18n();
  const base = projectFilesPath(project.projectType, project.projectId);
  const [history, setHistory] = useState<ManagedFiles>();
  const [retry, setRetry] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ManagedFile>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [uploadKey, setUploadKey] = useState(0);
  const request = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const seen = useRef(new Set<string>());

  const load = useCallback(async (cursor = "") => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const session = captureAuthenticatedSession(token, subjectId);
    const signal = AbortSignal.any([controller.signal, session.signal]);
    setLoading(true);
    setRetry(undefined);
    try {
      const query = new URLSearchParams({ source: "internal", manage: "1", limit: "20" });
      if (cursor) query.set("cursor", cursor);
      const page = await apiRequest<ManagedFiles>(base + "?" + query, { signal }, token);
      if (signal.aborted || !session.isCurrent()) return;
      if (page.canUpload !== true) throw new ApiError("", 403);
      if (!cursor) seen.current.clear();
      if (page.hasMore && (!page.nextCursor || seen.current.has(page.nextCursor))) throw new Error();
      if (page.nextCursor) seen.current.add(page.nextCursor);
      setHistory(previous => {
        if (!previous || !cursor) return page;
        const items = new Map(previous.items.map(item => [item.id, item]));
        for (const item of page.items) items.set(item.id, item);
        return { ...page, items: [...items.values()] };
      });
      if (!cursor) setSelected([]);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && [401, 403].includes(error.status)) onDenied(error);
      else setRetry(cursor);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [base, token, subjectId, onDenied]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      request.current?.abort();
      mutation.current?.abort();
    };
  }, [load]);

  function patch(id: string, fields: Partial<ManagedFile>) {
    setHistory(current => current && ({
      ...current, items: current.items.map(file => file.id === id ? { ...file, ...fields } : file),
    }));
  }

  async function changeStatus(files: ManagedFile[], restore = false) {
    if (busy || loading || !files.length || mutation.current) return;
    if (!restore && !window.confirm(t("releases.withdraw", { name: files.map(f => f.fileName).join("\n") }))) return;
    const controller = new AbortController();
    mutation.current = controller;
    const session = captureAuthenticatedSession(token, subjectId);
    const signal = AbortSignal.any([controller.signal, session.signal]);
    setBusy(true);
    setProblem("");
    setMessage("");
    let completed = 0;
    try {
      for (const file of files) {
        signal.throwIfAborted();
        const path = base + "/" + encodeURIComponent(file.id);
        if (restore) {
          const info = await apiRequest<Pick<ManagedFile, "canRestore" | "retainUntil">>(path, { signal }, token);
          if (signal.aborted || !session.isCurrent()) return;
          if (!info.canRestore) {
            patch(file.id, { canRestore: false, retainUntil: info.retainUntil });
            setProblem(t("releases.cannotRestore"));
            return;
          }
          if (!window.confirm(t("releases.restoreConfirm", { name: file.fileName }))) return;
        }
        const result = await withVerifiedSession(token, session, (_, owned) =>
          apiRequest<{ retainUntil?: string }>(path, { method: restore ? "PATCH" : "DELETE", signal: owned }, token), signal);
        patch(file.id, { status: restore ? "active" : "deleted", retainUntil: result.retainUntil, canRestore: undefined });
        setSelected(previous => previous.filter(id => id !== file.id));
        completed++;
      }
      setMessage(t(restore ? "releases.restored" : "releases.archived", { count: completed }));
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && [401, 403].includes(error.status)) return onDenied(error);
      setProblem(t("releases.actionFailed", { count: completed }));
    } finally {
      mutation.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  const failure = retry !== undefined && <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-[var(--danger)]">
    {t("common.loadFailed")} <Button disabled={busy} onClick={() => void load(retry)}>{t("common.retry")}</Button>
  </p>;
  const disabled = busy || loading;
  const formProps = { token, subjectId, project, onDenied, onBusy: setBusy };
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link className="target-link focus-ring font-semibold text-[var(--accent)] hover:underline" href={backHref}>
        ← {t("releases.projects")}
      </Link>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <strong>{project.slug}</strong><code className="text-sm text-[var(--muted)]">{project.projectId}</code>
        <Badge>{t("reviewStatuses." + project.reviewStatus)}</Badge>
        {project.reviewStatus === "approved" && <Link prefetch={false} className="button-secondary focus-ring"
          href={largeProjectPath(project.projectType, encodeURIComponent(project.slug)) + "?tab=downloads"}>
          <Icon name="download" />{t("mods.detail.downloads.title")}
        </Link>}
      </div>
    </div>
    {!history ? failure || <p role="status">{t("common.loading")}…</p> : (
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
        <Card className="min-w-0">
          <ReleaseForm key={uploadKey} {...formProps} blocked={disabled}
            versions={history.versions ?? history.items[0]?.gameVersions ?? []}
            loaders={history.loaders ?? history.items[0]?.loaders ?? []}
            onSaved={() => {
              setMessage(t("mods.detail.downloads.uploaded"));
              setProblem("");
              setUploadKey(n => n + 1);
              void load();
            }} />
        </Card>
        <Card className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-balance">{t("releases.history")}</h2>
            <Button disabled={disabled} onClick={() => void load()}><Icon name="refresh" />{t("common.refresh")}</Button>
          </div>
          {message && <p role="status" className="text-sm font-semibold text-[var(--accent)]">{message}</p>}
          {problem && <p role="alert" className="text-sm font-semibold text-[var(--danger)]">{problem}</p>}
          {selected.length > 0 && <Button className="text-[var(--danger)]" disabled={disabled}
            onClick={() => void changeStatus(history.items.filter(f => selected.includes(f.id)))}>
            {t("common.delete")} ({selected.length})
          </Button>}
          {!history.items.length && !history.hasMore && <p className="text-sm text-[var(--muted)]">{t("releases.empty")}</p>}
          <ul className="divide-y divide-[var(--line)]" aria-busy={loading}>
            {history.items.map(file => (
              <li key={file.id} className="min-w-0 space-y-2 py-4 first:pt-0 last:pb-0">
                <ReleaseInfo file={file} />
                <div className="flex flex-wrap items-center gap-2">
                  {file.status === "deleted" ? <>
                    {!file.releasedAt && file.retainUntil && <span className="text-xs text-[var(--muted)] tabular-nums">
                      {t("releases.until", { date: new Date(file.retainUntil).toLocaleString(locale) })}
                    </span>}
                    {!file.releasedAt && file.canRestore !== false && <Button disabled={disabled}
                      onClick={() => void changeStatus([file], true)}>{t("releases.restore")}</Button>}
                  </> : <>
                    <label className="flex min-h-11 items-center gap-2 pr-2 text-sm">
                      <input type="checkbox" aria-label={file.fileName} disabled={disabled} checked={selected.includes(file.id)}
                        onChange={() => setSelected(ids => ids.includes(file.id) ? ids.filter(id => id !== file.id) : [...ids, file.id])} />
                      {t("common.select")}
                    </label>
                    {!file.mirrored && <Button disabled={disabled} onClick={() => setEditing(file)}>
                      <Icon name="edit" />{t("common.edit")}
                    </Button>}
                    <Button disabled={disabled} className="text-[var(--danger)]" onClick={() => void changeStatus([file])}>
                      {t("common.delete")}
                    </Button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
          {failure || (history.hasMore && history.nextCursor &&
            <Button className="w-full" busy={loading} disabled={disabled} onClick={() => void load(history.nextCursor)}>
              {t("mods.detail.downloads.loadMore")}
            </Button>)}
        </Card>
        {editing && <ReleaseForm {...formProps} editing={editing} onCancel={() => setEditing(undefined)}
          onSaved={metadata => {
            patch(editing.id, metadata);
            setEditing(undefined);
            setMessage(t("releases.saved"));
            setProblem("");
          }} />}
      </div>
    )}
  </>;
}

function ReleaseInfo({ file }: { file: ManagedFile }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const tone = file.status === "active" ? "accent" : file.status === "processing" ? "warning"
    : file.status === "rejected" ? "danger" : undefined;
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-base font-bold">{file.displayName || file.fileName} · {file.versionName}</h3>
      <Badge tone={tone}>{t("releases." + file.status)}</Badge>
      <Badge>{t("mods.detail.downloads.channels." + file.releaseChannel)}</Badge>
      {file.mirrored && <Badge>{t("releases.mirrored")}</Badge>}
    </div>
    <p className="font-mono text-sm">{file.fileName}</p>
    <p className="text-sm">{[file.gameVersions.join(", "), file.loaders.join(", ")].filter(Boolean).join(" · ")}</p>
    <p className="text-sm text-[var(--muted)] tabular-nums">
      {formatBytes(file.sizeBytes)} · {t("mods.detail.downloads.downloadCount", { count: file.downloadCount.toLocaleString(locale) })}
      {file.publishedAt && " · " + new Date(file.publishedAt).toLocaleDateString(locale)}
    </p>
    {file.sha256 && <p className="font-mono text-xs break-all text-[var(--muted)]">SHA-256 · <span className="select-all">{file.sha256}</span></p>}
    {file.changelog && <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="focus-ring cursor-pointer py-2 text-sm font-semibold text-[var(--accent)] hover:underline">
        {t("mods.detail.tabs.changelog")}
      </summary>
      {open && <MarkdownRenderer markdown={file.changelog} emptyText="" />}
    </details>}
  </>;
}
