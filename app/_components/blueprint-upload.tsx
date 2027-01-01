"use client";
import { useAssetDraft } from "./use-asset-draft";

import { Button } from "./ui/controls";
import { useDefaultLocaleName } from "./default-locale-name";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { useAuthSnapshot } from "../_lib/auth";
import { createEmptyLocalizedContent, ensureLocalizedContent, updateLocalizedContent } from "../_lib/content-language";
import { supportedLocales, useI18n, type Locale } from "../_lib/i18n-provider";
import { localizedAssetContentPayload } from "../_lib/localized-asset-update.mts";
import type { LocalizedContentFields, LocalizationVersion } from "../_lib/editor-types";
import { formatBytes } from "../_lib/oss-upload";
import { blueprintAccept, blueprintUploadError, uploadBlueprintAsset, validBlueprint, type BlueprintProgress } from "../_lib/blueprint-upload";
import { BlueprintCoverField, type CoverDraft } from "./blueprint-cover-field";
import { ProgressBar } from "./ui/progress-bar";
import { notifySite } from "../_lib/site-notice";
import { ToolsPlayground } from "./tools-playground";
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { FileDropZone } from "./file-drop-zone";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

export function BlueprintUpload() {
  const { token, user } = useAuthSnapshot();
  return <BlueprintUploadContent key={`${user?.id || "guest"}:${token}`} />;
}

function BlueprintUploadContent() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [blueprint, setBlueprint] = useState<File>();
  const [draft, setDraft] = useState<CoverDraft | null>();
  const cover = draft?.file;
  const [invalidFile, setInvalidFile] = useState(false);
  const [markdownBusy, setMarkdownBusy] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [initialLocale] = useState(locale as Locale);
  const [selectedLocale, setSelectedLocale] = useState<Locale>(initialLocale);
  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialLocale);
  const [localizations, setLocalizations] = useState<LocalizationVersion<LocalizedContentFields>[]>(() => [createEmptyLocalizedContent(initialLocale)]);
  const [uploading, setUploading] = useState(false);
  const recovery = useAssetDraft(`${user?.id}:blueprint-upload`, ready && !!user, localizations, defaultLocale,
    null, !!blueprint || !!cover, uploading || markdownBusy, (items, language) => {
      setLocalizations(items); setDefaultLocale(language); setSelectedLocale(language);
    });
  const submitAbort = useRef<AbortController | null>(null);
  useEffect(() => () => submitAbort.current?.abort(), []);
  const [progress, setProgress] = useState<BlueprintProgress>();
  const [stage, setStage] = useState("blueprints.uploadPage.uploading");
  const [uploadedBlueprint, setUploadedBlueprint] = useState<{ file: File; publicId: string }>();
  const uploadedCover = useRef<{ publicId: string; file: File; fileId: string } | null>(null);
  const selected = localizations.find((item) => item.locale === selectedLocale) ?? createEmptyLocalizedContent(selectedLocale);
  const defaultVersion = localizations.find((item) => item.locale === defaultLocale) ?? createEmptyLocalizedContent(defaultLocale);
  const nameField = useDefaultLocaleName(defaultLocale, defaultVersion.fields.name, setSelectedLocale);

  function selectBlueprint(file?: File) {
    if (!file) return;
    setUploadError("");
    setInvalidFile(!validBlueprint(file));
    if (!validBlueprint(file)) return;
    setBlueprint(file);
    setUploadedBlueprint(undefined);
    uploadedCover.current = null;
    if (!selected.fields.name) setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { name: file.name.replace(/\.[^.]+$/, "") }));
  }

  async function submit() {
    if (recovery.pending || invalidFile || markdownBusy || !blueprint || !token || submitAbort.current || uploading || !defaultVersion.fields.name.trim()) return;
    const controller = new AbortController();
    submitAbort.current = controller;
    setUploading(true);
    setUploadError("");
    let savingMetadata = false;
    setStage("blueprints.uploadPage.uploading");
    setProgress(undefined);
    try {
      let publicId = uploadedBlueprint?.file === blueprint ? uploadedBlueprint.publicId : undefined;
      if (!publicId) {
        const uploaded = await uploadBlueprintAsset(blueprint, token, controller.signal, setProgress);
        controller.signal.throwIfAborted();
        const receipt = uploaded.blueprint;
        publicId = receipt?.id || uploaded.blueprintId;
        if (!publicId) throw new Error(t("blueprints.uploadFailed"));
        if (receipt && (receipt.disposition !== "new" || !receipt.canEdit || receipt.nextAction !== "edit")) {
          const resume = receipt.canEdit && receipt.disposition === "owned" && receipt.nextAction === "resume";
          router.push(`/blueprints/${encodeURIComponent(publicId)}${resume ? "/edit" : ""}`);
          return;
        }
        if (!receipt) {
          const owner = await apiRequest<{ canEdit: boolean }>(`/api/v1/blueprints/${encodeURIComponent(publicId)}`, { signal: controller.signal }, token);
          if (!owner.canEdit) {
            router.push(`/blueprints/${encodeURIComponent(publicId)}`);
            return;
          }
        }
        setUploadedBlueprint({ file: blueprint, publicId });
      }
      if (cover && (uploadedCover.current?.publicId !== publicId || uploadedCover.current.file !== cover)) {
        setProgress(undefined);
        setStage("blueprints.uploadPage.cover");
        const receipt = await uploadBlueprintAsset(cover, token, controller.signal, setProgress, publicId);
        controller.signal.throwIfAborted();
        uploadedCover.current = { publicId, file: cover, fileId: receipt.id };
      }
      savingMetadata = true;
      setStage("interaction.savingMetadata");
      setProgress(undefined);
      const coverFileId = cover && uploadedCover.current?.file === cover ? uploadedCover.current.fileId : "";
      const detail = await apiRequest<{ coverFileId: string; publishedRevisionId?: string }>(`/api/v1/blueprints/${encodeURIComponent(publicId)}`, { signal: controller.signal }, token);
      await apiRequest(`/api/v1/blueprints/${encodeURIComponent(publicId)}`, {
        method: "PUT",
        signal: controller.signal,
        body: JSON.stringify({
          baseRevisionId: detail.publishedRevisionId ?? "",
          ...(coverFileId && detail.coverFileId !== coverFileId ? { coverFileId, expectedCoverFileId: detail.coverFileId ?? "" } : {}),
          title: defaultVersion.fields.name.trim(),
          description: defaultVersion.fields.contentMarkdown,
          ...localizedAssetContentPayload(defaultLocale, localizations),
        }),
      }, token);
      if (controller.signal.aborted) return;
      notifySite(t("blueprints.uploadQueuedNotice"), t("blueprints.title"), "success");
      recovery.accept(true);
      router.push(`/blueprints/${encodeURIComponent(publicId)}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = savingMetadata ? apiErrorMessage(error, t, error instanceof Error ? error.message : t("blueprints.uploadFailed"))
        : blueprintUploadError(error, t);
      setUploadError(message);
      notifySite(message, t("blueprints.title"), "danger");
    } finally {
      submitAbort.current = null;
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!user || !token) return <LoginRequiredState nextPath="/blueprints/upload" />;

  return <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
    <header className="border-b border-[var(--line)] bg-[var(--panel)]"><div className="mx-auto max-w-6xl px-4 py-7"><Link className="text-sm font-bold text-[var(--accent)]" href="/blueprints">{t("blueprints.title")}</Link><h1 className="mt-2 text-3xl font-semibold">{t("blueprints.uploadPage.title")}</h1><p className="mt-2 text-[var(--muted)]">{t("blueprints.uploadPage.subtitle")}</p></div></header>
    <div className="mx-auto max-w-6xl px-4 py-8">
      {recovery.notice}
      <fieldset disabled={uploading || recovery.pending} className="min-w-0 space-y-6">
        <ContentLanguageSwitcher defaultLocale={defaultLocale} value={selectedLocale} versions={localizations} onChange={setSelectedLocale} />
        <label className="block font-semibold">{t("mods.submission.defaultLocale")}<select className="field mt-2" value={defaultLocale} onChange={(event) => { const next = event.target.value as Locale; setDefaultLocale(next); nameField.focus(next); setLocalizations((items) => ensureLocalizedContent(items, next)); }}>
          {supportedLocales.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
        </select></label>
        <div className="min-w-0 wrap-anywhere">
          <span className="mb-2 block font-semibold">{t("blueprints.uploadPage.file")}</span>
          <FileDropZone accept={blueprintAccept} className="min-h-44 p-6" disabled={uploading || recovery.pending}
            hint={t("blueprints.dropFileHint") + " · 32 MiB"} title={blueprint?.name || t("blueprints.dropFile")}
            onFiles={files => selectBlueprint(files[0])} />
          {invalidFile && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{t("blueprints.fileLimit")}</p>}
        </div>
        <label className="block"><span className="mb-2 block font-semibold">{t("blueprints.uploadPage.name")} ({selectedLocale})</span><input id={nameField.inputId} autoComplete="off" name="blueprintName" className="field" maxLength={120} value={selected.fields.name} onChange={(event) => setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { name: event.target.value }))} /></label>
        <BlueprintCoverField draft={draft} token={token} disabled={uploading || recovery.pending}
          onChange={next => { setDraft(next); setUploadError(""); uploadedCover.current = null; }} />
        <section><div className="mb-2 flex items-center justify-between gap-3"><h2 id="blueprint-upload-heading" className="font-semibold">{t("blueprints.introduction")} ({selectedLocale})</h2><span className="text-sm text-[var(--muted)]">Markdown</span></div><ToolsPlayground embedded onBusyChange={setMarkdownBusy} documentId={`blueprint-upload:${selectedLocale}:content`} labelledBy="blueprint-upload-heading" value={selected.fields.contentMarkdown} onChange={(contentMarkdown) => setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { contentMarkdown }))} /></section>
        {uploadError && <p role="alert" className="text-sm text-[var(--danger)]">{uploadError}</p>}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_280px] sm:items-center">
          {uploadedBlueprint && !uploading ? <Link className="button-secondary focus-ring" href={`/blueprints/${encodeURIComponent(uploadedBlueprint.publicId)}`}>{t("blueprints.open")}</Link> : null}
          {uploading && <div className="grid min-w-0 gap-2 text-sm tabular-nums" role="status">
            <strong>{t(stage)}</strong>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--line)]">
              <ProgressBar label={progress ? t(`mods.exportImport.uploadPhases.${progress.phase}`) : t(stage)} max={progress?.total} value={progress?.loaded || undefined} />
            </div>
            {progress && <span>{t(`mods.exportImport.uploadPhases.${progress.phase}`)} · {progress.loaded ? formatBytes(progress.loaded) + " / " : ""}{formatBytes(progress.total)}
              {progress.retryCount ? " · " + t("common.retry") + " × " + progress.retryCount : null}
            </span>}
          </div>}
          {nameField.hint}
          <Button variant="primary" className="w-full sm:col-start-2" busy={uploading}
            disabled={invalidFile || markdownBusy || !blueprint || !defaultVersion.fields.name.trim()} onClick={() => void submit()}>{t("blueprints.upload")}</Button>
        </div>
      </fieldset>
    </div>
  </main>;
}
