"use client";
import { useAssetDraft } from "./use-asset-draft";

import { Button } from "./ui/controls";
import { useDefaultLocaleName } from "./default-locale-name";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { createEmptyLocalizedContent, ensureLocalizedContent, updateLocalizedContent } from "../_lib/content-language";
import { supportedLocales, useI18n, type Locale } from "../_lib/i18n-provider";
import { localizedAssetContentPayload } from "../_lib/localized-asset-update.mts";
import type { LocalizedContentFields, LocalizationVersion } from "../_lib/editor-types";
import { formatBytes, type OSSUploadMetrics, uploadUserFileToOSS } from "../_lib/oss-upload";
import { notifySite } from "../_lib/site-notice";
import { ToolsPlayground } from "./tools-playground";
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { AspectImageCropDialog } from "./aspect-image-crop-dialog";
import { FileDropZone } from "./file-drop-zone";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

const blueprintAccept = ".nbt,.schem,.schematic,.litematic";

export function BlueprintUpload() {
  const { token, user } = useAuthSnapshot();
  return <BlueprintUploadContent key={`${user?.id || "guest"}:${token}`} />;
}

function BlueprintUploadContent() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [blueprint, setBlueprint] = useState<File>();
  const [cover, setCover] = useState<File>();
	const [coverCropFile, setCoverCropFile] = useState<File>();
	const [coverPreview, setCoverPreview] = useState("");
  const [initialLocale] = useState(locale as Locale);
  const [selectedLocale, setSelectedLocale] = useState<Locale>(initialLocale);
  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialLocale);
  const [localizations, setLocalizations] = useState<LocalizationVersion<LocalizedContentFields>[]>(() => [createEmptyLocalizedContent(initialLocale)]);
  const [uploading, setUploading] = useState(false);
  const recovery = useAssetDraft(`${user?.id}:blueprint-upload`, ready && !!user, localizations, defaultLocale,
    null, !!blueprint || !!cover, uploading || !!coverCropFile, (items, language) => {
      setLocalizations(items); setDefaultLocale(language); setSelectedLocale(language);
    });
  const submitAbort = useRef<AbortController | null>(null);
  useEffect(() => () => submitAbort.current?.abort(), []);
  const [progress, setProgress] = useState<{ loaded: number; total: number; stalled: boolean; retryCount: number }>();
  const [stage, setStage] = useState("blueprints.uploadPage.uploading");
  function report(loaded: number, total: number, { stalled, retryCount }: OSSUploadMetrics) {
    setProgress({ loaded, total, stalled, retryCount });
  }
  const [uploadedBlueprint, setUploadedBlueprint] = useState<{ file: File; publicId: string }>();
  const uploadedCover = useRef<{ publicId: string; file: File; fileId: string } | null>(null);
  const selected = localizations.find((item) => item.locale === selectedLocale) ?? createEmptyLocalizedContent(selectedLocale);
  const defaultVersion = localizations.find((item) => item.locale === defaultLocale) ?? createEmptyLocalizedContent(defaultLocale);
  const nameField = useDefaultLocaleName(defaultLocale, defaultVersion.fields.name, setSelectedLocale);

  useEffect(() => () => { if (coverPreview) URL.revokeObjectURL(coverPreview); }, [coverPreview]);

  function selectBlueprint(file?: File) {
    if (!file) return;
    setBlueprint(file);
    setUploadedBlueprint(undefined);
    uploadedCover.current = null;
    if (!selected.fields.name) setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { name: file.name.replace(/\.[^.]+$/, "") }));
  }

  async function submit() {
    if (recovery.pending || !blueprint || !token || submitAbort.current || uploading || !defaultVersion.fields.name.trim()) return;
    const controller = new AbortController();
    submitAbort.current = controller;
    setUploading(true);
    setStage("blueprints.uploadPage.uploading");
    setProgress(undefined);
    try {
      let publicId = uploadedBlueprint?.file === blueprint ? uploadedBlueprint.publicId : undefined;
      if (!publicId) {
        const uploaded = await uploadUserFileToOSS(blueprint, token, "blueprint_library", report, controller.signal);
        controller.signal.throwIfAborted();
        const receipt = uploaded.blueprint;
        if (!receipt?.id) throw new Error(t("blueprints.uploadFailed"));
        publicId = receipt.id;
        if (receipt.disposition !== "new" || !receipt.canEdit || receipt.nextAction !== "edit") {
          const resume = receipt.canEdit && receipt.disposition === "owned" && receipt.nextAction === "resume";
          router.push(`/blueprints/${encodeURIComponent(publicId)}${resume ? "/edit" : ""}`);
          return;
        }
        setUploadedBlueprint({ file: blueprint, publicId });
      }
      if (cover && (uploadedCover.current?.publicId !== publicId || uploadedCover.current.file !== cover)) {
        setProgress(undefined);
        setStage("blueprints.uploadPage.cover");
        const receipt = await uploadUserFileToOSS(cover, token, `blueprint_cover:${publicId}`, report, controller.signal);
        controller.signal.throwIfAborted();
        uploadedCover.current = { publicId, file: cover, fileId: receipt.id };
      }
      setStage("interaction.savingMetadata");
      setProgress(undefined);
      const coverFileId = cover && uploadedCover.current?.file === cover ? uploadedCover.current.fileId : "";
      const detail = await apiRequest<{ coverFileId: string; publishedRevisionId?: string }>(`/api/v1/blueprints/${encodeURIComponent(publicId)}`, { signal: controller.signal }, token);
      await apiRequest(`/api/v1/blueprints/${encodeURIComponent(publicId)}`, {
        method: "PUT",
        signal: controller.signal,
        body: JSON.stringify({
          baseRevisionId: detail.publishedRevisionId ?? "",
          ...(coverFileId && detail.coverFileId !== coverFileId ? { coverFileId, expectedCoverFileId: detail.coverFileId } : {}),
          title: defaultVersion.fields.name.trim(),
          description: defaultVersion.fields.contentMarkdown,
          ...localizedAssetContentPayload(defaultLocale, localizations),
        }),
      }, token);
      if (controller.signal.aborted) return;
      notifySite(t("blueprints.uploadQueuedNotice"), t("blueprints.title"), "success");
      recovery.accept(true);
      router.push(`/blueprints/${publicId}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      notifySite(error instanceof Error ? error.message : String(error), t("blueprints.title"), "danger");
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
      <fieldset disabled={uploading || recovery.pending} className="space-y-6">
        <ContentLanguageSwitcher defaultLocale={defaultLocale} value={selectedLocale} versions={localizations} onChange={setSelectedLocale} />
        <label className="block font-semibold">{t("mods.submission.defaultLocale")}<select className="field mt-2" value={defaultLocale} onChange={(event) => { const next = event.target.value as Locale; setDefaultLocale(next); nameField.focus(next); setLocalizations((items) => ensureLocalizedContent(items, next)); }}>
          {supportedLocales.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
        </select></label>
        <div><span className="mb-2 block font-semibold">{t("blueprints.uploadPage.file")}</span><FileDropZone accept={blueprintAccept} className="min-h-44 p-6" disabled={uploading} hint={t("blueprints.dropFileHint")} title={blueprint?.name || t("blueprints.dropFile")} onFiles={(files) => selectBlueprint(files[0])} /></div>
        <label className="block"><span className="mb-2 block font-semibold">{t("blueprints.uploadPage.name")} ({selectedLocale})</span><input id={nameField.inputId} className="field" maxLength={120} value={selected.fields.name} onChange={(event) => setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { name: event.target.value }))} /></label>
        <section className="surface rounded-lg border border-[var(--line)] p-5">
          <h2 id="blueprint-cover-title" className="font-semibold">{t("blueprints.uploadPage.cover")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("blueprints.uploadPage.coverHint")}</p>
          <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(260px,360px)] md:items-start">
            <div>
              <input className="field" name="cover" aria-labelledby="blueprint-cover-title" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { setCoverCropFile(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
            <div className="relative aspect-[121/75] overflow-hidden rounded-md bg-[var(--panel-subtle)]">{coverPreview ? <Image unoptimized fill alt="" className="object-cover" src={coverPreview} /> : <div className="grid h-full place-items-center text-sm text-[var(--muted)]">121 : 75</div>}</div>
          </div>
        </section>
        <section><div className="mb-2 flex items-center justify-between gap-3"><h2 id="blueprint-upload-heading" className="font-semibold">{t("blueprints.introduction")} ({selectedLocale})</h2><span className="text-sm text-[var(--muted)]">Markdown</span></div><ToolsPlayground embedded documentId={`blueprint-upload:${selectedLocale}:content`} labelledBy="blueprint-upload-heading" value={selected.fields.contentMarkdown} onChange={(contentMarkdown) => setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { contentMarkdown }))} /></section>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_280px] sm:items-center">
          {uploadedBlueprint && !uploading ? <Link className="button-secondary focus-ring" href={`/blueprints/${encodeURIComponent(uploadedBlueprint.publicId)}`}>{t("blueprints.open")}</Link> : null}
        {uploading ? <div className="surface grid gap-2 rounded-lg p-5" role="status">
          <strong>{t(stage)}</strong>
          {progress && progress.total > 0 ? <>
            <progress aria-label={t(stage) + " · " + (stage === "blueprints.uploadPage.cover" ? cover?.name : blueprint?.name)} className="w-full" max={progress.total} value={progress.loaded} />
            <span>{formatBytes(progress.loaded)} / {formatBytes(progress.total)} · {Math.floor(progress.loaded * 100 / progress.total)}%</span>
            {progress.stalled ? t("interaction.stalled") : progress.retryCount ? t("common.retry") + " × " + progress.retryCount : null}
          </> : <progress aria-label={t(stage) + " · " + (stage === "blueprints.uploadPage.cover" ? cover?.name : blueprint?.name)} className="w-full" />}
        </div> : null}
          {nameField.hint}
          <Button variant="primary" className="w-full sm:col-start-2" busy={uploading}
            disabled={!blueprint || !defaultVersion.fields.name.trim()} onClick={() => void submit()}>{t("blueprints.upload")}</Button>
        </div>
      </fieldset>
    </div>
    <AspectImageCropDialog aspectHeight={75} aspectWidth={121} file={coverCropFile} minimumHeight={75} minimumWidth={121}
      outputs={[{ key: "cover", width: 1210, height: 750, type: "image/webp", quality: 0.86 }]}
      onCancel={() => setCoverCropFile(undefined)} onConfirm={(output) => { setCoverCropFile(undefined); setCover(output.files.get("cover")); setCoverPreview(output.previewUrl); }} />
  </main>;
}
