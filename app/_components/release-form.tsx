"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { captureAuthenticatedSession } from "../_lib/auth";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import {
  projectFilesPath, uploadProjectFileToOSS, type CreateProjectFileInput, type FileProject,
  type ManagedFile, type ProjectReleaseChannel, type ReleaseMetadata,
} from "../_lib/project-download-api";
import { addDependencyLinks, changelogBytes, maxChangelogBytes, projectFileRule, splitValues } from "../_lib/release-form.mts";
import { isSimpleProjectType, largeProjectPath, simpleProjectConfig } from "../_lib/simple-project-api";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { ModResourcePickerDialog } from "./editor/mod-resource-picker";
import { MarkdownRenderer } from "./markdown-renderer";
import { MinecraftVersionPicker, useMinecraftVersionConfig } from "./minecraft-version-picker";
import { Button, Input, Select, Textarea } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Icon } from "./ui/icon";
import { ProgressBar } from "./ui/progress-bar";
import { useDraftWarning } from "./use-draft-warning";

type Props = {
  token: string;
  subjectId: string;
  project: FileProject;
  versions?: string[];
  loaders?: string[];
  editing?: ManagedFile;
  blocked?: boolean;
  onCancel?: () => void;
  onSaved: (metadata: ReleaseMetadata) => void;
  onBusy: (busy: boolean) => void;
  onDenied: (error: ApiError) => void;
};

function readReceipt(key: string): CreateProjectFileInput | undefined {
  try {
    const value = JSON.parse(readBrowserStorage(key, true) || "null");
    if (value?.ossFileId && Array.isArray(value.loaders) && Array.isArray(value.gameVersions)) return value;
  } catch { /* Ignore damaged local receipts. */ }
}

type Field = "file" | "version" | "versions" | "loaders" | "changelog";

export function ReleaseForm({
  token, subjectId, project, versions = [], loaders = [], editing, blocked, onCancel, onSaved, onBusy, onDenied,
}: Props) {
  const { t, locale } = useI18n();
  const id = useId();
  const { projectType, projectId } = project;
  const base = projectFilesPath(projectType, projectId);
  const rule = projectFileRule(projectType);
  const formats = rule.extensions.join(" / ");
  const key = JSON.stringify(["project-file", subjectId, base]);
  const [receipt, setReceipt] = useState(() => editing ? undefined : readReceipt(key));
  const initial = editing ?? receipt;
  const [manualName, setName] = useState(initial?.displayName);
  const [versionName, setVersion] = useState(initial?.versionName ?? "");
  const [gameVersions, setVersions] = useState(initial?.gameVersions ?? versions.slice(0, 1));
  const [loaderText, setLoaders] = useState((initial?.loaders ?? loaders.slice(0, 1)).join(", "));
  const [channel, setChannel] = useState<ProjectReleaseChannel>(initial?.releaseChannel ?? "release");
  const [changelog, setChangelog] = useState(initial?.changelog ?? "");
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState(false);
  const [file, setFile] = useState<File>();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState<{ field: Field; text: string }>();
  const [error, setError] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const transfer = useRef<AbortController | null>(null);
  const owner = useRef<ReturnType<typeof captureAuthenticatedSession> | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { config } = useMinecraftVersionConfig();
  const options = isSimpleProjectType(projectType) ? simpleProjectConfig(projectType).loaders
    : config?.loaders.map(loader => loader.code) ?? [];
  const name = manualName ?? file?.name.replace(/\.(jar|mrpack|zip)$/i, "").slice(0, 200) ?? "";
  const bytes = changelogBytes(changelog);
  const releaseWarning = useDraftWarning((dirty || busy) && !receipt);
  useEffect(() => () => transfer.current?.abort(), []);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(n => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  function cancel() {
    if (!busy && (!dirty || window.confirm(t("common.discardChangesConfirm")))) onCancel?.();
  }

  function remember(value?: CreateProjectFileInput) {
    writeBrowserStorage(key, value ? JSON.stringify(value) : "", true);
    setReceipt(value);
  }

  function fail(field: Field, text: string) {
    setInvalid({ field, text });
    form.current?.querySelector<HTMLElement>(field === "versions" ? "[data-versions] button" : '[name="' + field + '"]')?.focus();
  }

  function attributes(field: Field) {
    return invalid?.field === field ? { "aria-invalid": true, "aria-describedby": id + "-error" } : {};
  }

  function feedback(field: Field) {
    return invalid?.field === field && <p role="alert" id={id + "-error"} className="text-sm font-semibold text-[var(--danger)]">{invalid.text}</p>;
  }

  function choose(files: FileList | null) {
    if (busy || blocked || receipt) return;
    const next = files?.length === 1 ? files[0] : undefined;
    setDirty(true);
    setInvalid(undefined);
    setError("");
    setFile(next);
    owner.current = captureAuthenticatedSession(token, subjectId);
    if (!next?.size || !rule.extensions.some(ext => next.name.toLowerCase().endsWith(ext))) {
      fail("file", t("mods.detail.downloads.unsupportedFileFormat", { formats }));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (transfer.current || blocked || cooldown) return;
    setError("");
    setInvalid(undefined);
    const metadata: ReleaseMetadata = {
      displayName: name.trim() || file?.name || editing?.fileName || "",
      versionName: versionName.trim(), gameVersions, loaders: splitValues(loaderText),
      releaseChannel: channel, changelog: changelog.trim(),
    };
    if (!receipt) {
      if (!editing && (!file?.size || !rule.extensions.some(ext => file.name.toLowerCase().endsWith(ext)))) {
        return fail("file", t("mods.detail.downloads.unsupportedFileFormat", { formats }));
      }
      if (!metadata.versionName) return fail("version", t("releases.missingVersion"));
      if (!gameVersions.length || gameVersions.length > 100) return fail("versions", t("releases.versionLimit"));
      if (rule.requiresLoader && !metadata.loaders.length) return fail("loaders", t("releases.missingLoader"));
      if (bytes > maxChangelogBytes) return fail("changelog", t("releases.notesLimit"));
    }
    const controller = new AbortController();
    transfer.current = controller;
    onBusy(true);
    setBusy(true);
    setProgress(undefined);
    try {
      const session = receipt || editing ? captureAuthenticatedSession(token, subjectId) : owner.current;
      if (!session?.isCurrent()) throw new DOMException("Session changed", "AbortError");
      const signal = AbortSignal.any([controller.signal, session.signal]);
      if (editing) {
        const path = base + "/" + encodeURIComponent(editing.id) + "/metadata";
        const result = await withVerifiedSession(token, session, (_, owned) =>
          apiRequest<ReleaseMetadata>(path, { method: "PATCH", signal: owned, body: JSON.stringify(metadata) }, token), signal);
        releaseWarning();
        onSaved({ ...metadata, ...result });
      } else {
        let registration = receipt;
        if (!registration && file) {
          const record = await uploadProjectFileToOSS(file, token, projectType, projectId, session, signal,
            record => remember({ ...metadata, ossFileId: record.id }),
            (loaded, total) => setProgress(total > 0 ? Math.round(loaded / total * 100) : undefined));
          registration = { ...metadata, ossFileId: record.id };
        }
        if (!registration) return;
        signal.throwIfAborted();
        setProgress(100);
        await withVerifiedSession(token, session, (_, owned) => apiRequest(base,
          { method: "POST", body: JSON.stringify(registration), signal: owned }, token), signal);
        remember();
        releaseWarning();
        onSaved(metadata);
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof ApiError) {
        if ([401, 403].includes(reason.status)) return onDenied(reason);
        if (reason.retryAfter) setCooldown(reason.retryAfter);
      }
      const fallback = reason instanceof ApiError ? reason.message
        : t(editing ? "common.loadFailed" : "mods.detail.downloads.uploadFailed");
      setError(apiErrorMessage(reason, t, fallback));
    } finally {
      transfer.current = null;
      setBusy(false);
      onBusy(false);
    }
  }

  const content = <>
    <form ref={form} onSubmit={submit} className="min-w-0 space-y-4" noValidate
      onChangeCapture={() => { setDirty(true); setInvalid(undefined); }}>
      <h2 className="font-bold text-balance" id={id + "-title"}>
        {editing ? t("common.edit") + " · " + editing.fileName : t("mods.detail.downloads.uploadTitle")}
      </h2>
      {receipt && <div className="space-y-2 text-sm" role="status">
        <p>{t("releases.receipt")} · {receipt.displayName} · {receipt.versionName}</p>
        <Button disabled={busy} onClick={() => {
          if (window.confirm(t("common.discardChangesConfirm"))) { remember(); setDirty(true); setError(""); }
        }}>{t("common.cancel")}</Button>
      </div>}
      <fieldset className="grid min-w-0 grid-cols-1 gap-4 text-sm font-semibold sm:grid-cols-2" disabled={busy || !!receipt || blocked}>
        {!editing && <div className="grid min-w-0 gap-1 sm:col-span-2">
          <label className={`focus-group relative grid min-w-0 cursor-pointer place-items-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center hover:border-[var(--accent)] ${dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--control-line)] bg-[var(--panel-subtle)]"}`}
            onDragOver={event => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={event => {
              event.preventDefault();
              setDragging(false);
              if (input.current) input.current.value = "";
              choose(event.dataTransfer.files);
            }}>
            <Icon name="file" size={20} />
            <span>{t("mods.detail.downloads.projectFile", { formats })}</span>
            <span className="min-w-0 font-normal text-[var(--muted)]">{file ? file.name + " · " + formatBytes(file.size) : t("releases.drop")}</span>
            <input ref={input} className="absolute inset-0 size-full cursor-pointer opacity-0" name="file" type="file"
              accept={rule.accept} required {...attributes("file")} onChange={event => choose(event.currentTarget.files)} />
          </label>
          {feedback("file")}
        </div>}
        <label className="grid min-w-0 gap-1 sm:col-span-2">
          {t("mods.detail.downloads.displayName")}
          <Input name="displayName" autoComplete="off" maxLength={200} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={id + "-version"}>{t("mods.detail.downloads.versionName")}</label>
          <Input name="version" id={id + "-version"} autoComplete="off" spellCheck={false} placeholder="1.0.0…"
            required {...attributes("version")} maxLength={120} value={versionName} onChange={e => setVersion(e.target.value)} />
          {feedback("version")}
        </div>
        <label className="grid min-w-0 content-start gap-1">{t("mods.detail.downloads.releaseChannel")}
          <Select name="releaseChannel" value={channel} onChange={e => setChannel(e.target.value as ProjectReleaseChannel)}>
            {(["release", "beta", "alpha"] as const).map(value => <option key={value} value={value}>
              {t("mods.detail.downloads.channels." + value)}
            </option>)}
          </Select>
        </label>
        <fieldset className="grid min-w-0 content-start gap-1 sm:col-span-2" data-versions="">
          <legend className="mb-1">{t("mods.detail.downloads.gameVersions")}</legend>
          <MinecraftVersionPicker values={gameVersions} config={config} className="w-full"
            errorId={invalid?.field === "versions" ? id + "-error" : undefined}
            onChange={values => { setVersions(values); setDirty(true); setInvalid(undefined); }} />
          {feedback("versions")}
        </fieldset>
        {(rule.requiresLoader || options.length > 0 || !!loaderText) && <div className="grid min-w-0 gap-1 sm:col-span-2">
          <label htmlFor={id + "-loaders"}>{t("mods.detail.downloads.loaders")}</label>
          <Input name="loaders" id={id + "-loaders"} list={id + "-options"} spellCheck={false} autoComplete="off"
            required={rule.requiresLoader} value={loaderText} {...attributes("loaders")}
            placeholder={projectType === "plugin" ? "paper, spigot…" : rule.requiresLoader ? "NeoForge, Forge…" : "…"}
            onChange={e => setLoaders(e.target.value)} />
          <datalist id={id + "-options"}>{[...new Set([...loaders, ...options])].map(value =>
            <option key={value} value={value} />)}</datalist>
          {feedback("loaders")}
        </div>}
        <div className="grid min-w-0 gap-2 sm:col-span-2">
          <label htmlFor={id + "-notes"}>{t("mods.detail.tabs.changelog")} · Markdown</label>
          <Textarea id={id + "-notes"} name="changelog" rows={6} value={changelog} autoComplete="off"
            {...attributes("changelog")} onChange={e => setChangelog(e.target.value)} />
          <span className="text-right text-xs font-normal text-[var(--muted)] tabular-nums">
            {bytes.toLocaleString(locale)} / {maxChangelogBytes.toLocaleString(locale)} B
          </span>
          {feedback("changelog")}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setPicking(true)}><Icon name="link" />{t("releases.dependencies")}</Button>
            <Button aria-expanded={preview} disabled={!changelog.trim()} onClick={() => setPreview(!preview)}>
              {t(preview ? "common.collapse" : "releases.preview")}
            </Button>
          </div>
          <p className="text-xs font-normal text-[var(--muted)]">{t("releases.dependencyHint")}</p>
          {preview && changelog.trim() && <div className="min-w-0 border-t border-[var(--line)] pt-3 font-normal">
            <MarkdownRenderer markdown={changelog} emptyText="" />
          </div>}
        </div>
      </fieldset>
      {busy && !editing && <div role="status" className="space-y-2 text-sm tabular-nums">
        <p>{t("mods.detail.downloads.uploading")} {progress !== undefined && progress + "%"}</p>
        <div className="h-2 overflow-hidden rounded-full bg-[var(--panel-subtle)]">
          <ProgressBar label={t("mods.detail.downloads.uploading")} value={progress} />
        </div>
      </div>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error} {cooldown > 0 && t("common.retryIn", { seconds: cooldown })}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {editing && <Button disabled={busy} onClick={cancel}>{t("common.cancel")}</Button>}
        <Button variant="primary" type="submit" busy={busy} disabled={blocked || !!cooldown}>
          {t(editing ? "common.save" : receipt ? "common.retry" : "releases.publish")}
        </Button>
      </div>
    </form>
    {picking && <ModResourcePickerDialog open token={token} value={[]} excludeSiteId={project.slug}
      projectTypes={isSimpleProjectType(projectType) && projectType !== "addon" ? [projectType] : ["mod"]}
      onClose={() => setPicking(false)} onConfirm={resources => {
        setChangelog(notes => addDependencyLinks(notes, t("releases.dependencies"), resources
          .filter(item => item.publicId !== projectId)
          .map(item => ({ name: item.resolvedName || item.id, path: largeProjectPath(item.kind, item.source?.siteId || item.id) }))));
        setPicking(false);
        setDirty(true);
      }} />}
  </>;

  return editing ? <Dialog aria-labelledby={id + "-title"} className="focus-scroll w-[min(42rem,100vw-2rem)] overflow-y-auto wrap-anywhere" onDismiss={cancel}>
    {content}
  </Dialog> : content;
}
