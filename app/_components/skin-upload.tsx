"use client";
import { useAssetDraft } from "./use-asset-draft";

import { useTextureAvailability } from "./use-texture-availability";
import { ReadError } from "./read-failure";
import { Button } from "./ui/controls";
import { useDefaultLocaleName } from "./default-locale-name";
import { ApiError } from "../_lib/api";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { createEmptyLocalizedContent, ensureLocalizedContent, updateLocalizedContent } from "../_lib/content-language";
import { supportedLocales, useI18n, type Locale } from "../_lib/i18n-provider";
import { localizedAssetContentPayload } from "../_lib/localized-asset-update.mts";
import type { LocalizedContentFields, LocalizationVersion } from "../_lib/editor-types";
import { createSkin, SkinKind, SkinModel, SkinVisibility, type SkinServiceInfo } from "../_lib/skin-api";
import { uploadUserFileToOSS } from "../_lib/oss-upload";
import { notifySite } from "../_lib/site-notice";
import { SkinPreview2D } from "./skin-preview";
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

export function SkinUpload() {
  const { token, user } = useAuthSnapshot();
  return <SkinUploadContent key={`${user?.id || "guest"}:${token}`} />;
}

function SkinUploadContent() {
  const router = useRouter();
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const canUpload = hasPermission(user, "skin.library.upload");
  const service = useTextureAvailability(token, canUpload);
  const [libraryOnly, setLibraryOnly] = useState(false);
  const [wardrobeFull, setWardrobeFull] = useState(false);
  const [candidate, setCandidate] = useState("");
  const [validating, setValidating] = useState(false);
  const [file, setFile] = useState<File>();
  const [initialLocale] = useState(locale as Locale);
  const [selectedLocale, setSelectedLocale] = useState<Locale>(initialLocale);
  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialLocale);
  const [localizations, setLocalizations] = useState<LocalizationVersion<LocalizedContentFields>[]>(() => [createEmptyLocalizedContent(initialLocale)]);
  const [kind, setKind] = useState<SkinKind>("skin");
  const [model, setModel] = useState<SkinModel>("default");
  const [visibility, setVisibility] = useState<SkinVisibility>("public");
  const [tags, setTags] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const recovery = useAssetDraft(`${user?.id}:skin-upload`, ready && !!user, localizations, defaultLocale,
    { kind, model, visibility, tags: parseTags(tags), libraryOnly }, !!file, uploading || validating, (items, language) => {
      setLocalizations(items); setDefaultLocale(language); setSelectedLocale(language);
    });
  const [previewURL, setPreviewURL] = useState("");
  const validationGeneration = useRef(0);
  const validated = useRef<{ file: File; kind: SkinKind } | null>(null);
  const submitAbort = useRef<AbortController | null>(null);
  const candidateFile = useRef<File | undefined>(undefined);
  const uploadedFile = useRef<{ file: File; kind: SkinKind; id: string } | null>(null);
  const selected = localizations.find((item) => item.locale === selectedLocale) ?? createEmptyLocalizedContent(selectedLocale);
  const defaultVersion = localizations.find((item) => item.locale === defaultLocale) ?? createEmptyLocalizedContent(defaultLocale);
  const nameField = useDefaultLocaleName(defaultLocale, defaultVersion.fields.name, setSelectedLocale);

  useEffect(() => {
    let active = true;
    const url = file ? URL.createObjectURL(file) : "";
    queueMicrotask(() => { if (active) setPreviewURL(url); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file]);
  useEffect(() => () => {
    validationGeneration.current++;
    submitAbort.current?.abort();
  }, []);

  async function chooseFile(nextFile?: File, nextKind = kind) {
    const generation = ++validationGeneration.current;
    candidateFile.current = nextFile;
    setCandidate(nextFile?.name || "");
    setValidating(!!nextFile);
    validated.current = null;
    setError("");
    setDimensions("");
    setFile(undefined);
    if (!nextFile) return;
    try {
      const size = await validateTexture(nextFile, nextKind, t, service.data);
      if (generation !== validationGeneration.current) return;
      setValidating(false);
      validated.current = { file: nextFile, kind: nextKind };
      setFile(nextFile);
      setDimensions(`${size.width} × ${size.height}`);
      setLocalizations(items => items.find(item => item.locale === selectedLocale)?.fields.name.trim()
        ? items : updateLocalizedContent(items, selectedLocale, { name: nextFile.name.replace(/\.png$/i, "") }));
    } catch (reason) {
      if (generation !== validationGeneration.current) return;
      setValidating(false);
      setFile(undefined);
      setError(reason instanceof Error ? reason.message : t("skins.invalidPng"));
    }
  }

  async function submit() {
    if (recovery.pending || !service.available || !file || validated.current?.file !== file || validated.current.kind !== kind || !token || submitAbort.current || uploading || !defaultVersion.fields.name.trim()) return;
    const controller = new AbortController();
    submitAbort.current = controller;
    setUploading(true);
    setError("");
    try {
      let fileId = uploadedFile.current?.file === file && uploadedFile.current.kind === kind ? uploadedFile.current.id : undefined;
      if (!fileId) {
        const uploaded = await uploadUserFileToOSS(file, token, kind === "skin" ? "minecraft_skin" : "minecraft_cape", undefined, controller.signal);
        controller.signal.throwIfAborted();
        if (!uploaded.id) throw new Error(t("skins.uploadFailed"));
        fileId = uploaded.id;
        uploadedFile.current = { file, kind, id: fileId };
      }
      const created = await createSkin({
        ...(libraryOnly ? { libraryOnly } : {}),
        fileId,
        name: defaultVersion.fields.name.trim(),
        description: defaultVersion.fields.summary,
        kind,
        model: kind === "skin" ? model : "default",
        visibility,
        tags: parseTags(tags),
        ...localizedAssetContentPayload(defaultLocale, localizations),
      }, token, controller.signal);
      if (controller.signal.aborted) return;
      notifySite(t("skins.uploadSubmitted"), created.name, "success");
      recovery.accept(true);
      router.push(`/skins/${created.publicId}`);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof ApiError && reason.code === "WARDROBE_FULL") setWardrobeFull(true);
      const message = reason instanceof Error ? reason.message : t("skins.uploadFailed");
      setError(message);
      notifySite(message, t("skins.uploadTitle"), "danger");
    } finally {
      submitAbort.current = null;
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!user || !token) return <LoginRequiredState nextPath="/skins/upload" />;
  if (!canUpload) return <PageFeedback title={t("admin.permissionDeniedTitle")} description={t("admin.permissionDeniedBody")} />;
  if (service.loading && !service.data) return <PageFeedback title={t("common.loading")} />;
  if (!service.available) return <PageFeedback title={t("skins.uploadUnavailable")} action={
    <div className="flex flex-wrap items-center justify-center gap-3">
      {service.failure ? <ReadError error={service.failure} retry={service.refresh} /> :
        <Button busy={service.loading} onClick={service.refresh}>{t("common.retry")}</Button>}
      <Link className="target-link" href="/skins">{t("skins.title")}</Link>
    </div>
  } />;

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <header className="border-b border-[var(--line)] bg-[var(--panel)]">
        <div className="mx-auto max-w-6xl px-4 py-7">
          <Link className="text-sm font-semibold text-[var(--accent)]" href="/skins">← {t("skins.title")}</Link>
          <h1 className="mt-2">{t("skins.uploadTitle")}</h1>
          <p className="mt-2 max-w-3xl text-[var(--muted)]">{t("skins.uploadSubtitle")}</p>
        </div>
      </header>
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      {recovery.notice}
      <fieldset disabled={uploading || recovery.pending} className="surface grid min-w-0 gap-5 rounded-lg p-5">
          <ContentLanguageSwitcher defaultLocale={defaultLocale} value={selectedLocale} versions={localizations} onChange={setSelectedLocale} />
          <label className="text-sm font-semibold">{t("mods.submission.defaultLocale")}<select className="field mt-2" value={defaultLocale} onChange={(event) => { const next = event.target.value as Locale; setDefaultLocale(next); nameField.focus(next); setLocalizations((items) => ensureLocalizedContent(items, next)); }}>
            {supportedLocales.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
          </select></label>
          <label className="block text-sm font-semibold">{t("skins.textureFile")}
            <span className="button-secondary mt-2 flex cursor-pointer items-center focus-group">
              {t(candidate ? "interaction.replace" : "skins.textureFile")}
              <input className="sr-only" accept="image/png,.png" disabled={uploading} type="file" onChange={(event) => { const selected = event.target.files?.[0]; event.target.value = ""; if (selected) void chooseFile(selected); }} />
            </span>
            <span className="mt-2 block [overflow-wrap:anywhere]" role="status">{candidate} {validating ? t("interaction.validating") : dimensions}</span>
            <span className="mt-2 block text-xs font-normal leading-5 text-[var(--muted)]">{t("skins.textureHint")}</span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold">{t("skins.kind")}<select className="field mt-2" disabled={uploading} value={kind} onChange={(event) => { const next = event.target.value as SkinKind; setKind(next); void chooseFile(candidateFile.current, next); }}><option value="skin">{t("skins.kindSkin")}</option><option value="cape">{t("skins.kindCape")}</option></select></label>
            <label className="text-sm font-semibold">{t("skins.model")}<select className="field mt-2" disabled={kind === "cape"} value={model} onChange={(event) => setModel(event.target.value as SkinModel)}><option value="default">{t("skins.modelDefault")}</option><option value="slim">{t("skins.modelSlim")}</option></select></label>
          </div>
          <label className="text-sm font-semibold">{t("skins.name")} ({selectedLocale})<input id={nameField.inputId} className="field mt-2" maxLength={80} value={selected.fields.name} onChange={(event) => setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { name: event.target.value }))} /></label>
          <label className="text-sm font-semibold">{t("skins.description")} ({selectedLocale})<textarea className="field mt-2 min-h-32 resize-y" maxLength={1000} value={selected.fields.summary} onChange={(event) => setLocalizations((items) => updateLocalizedContent(items, selectedLocale, { summary: event.target.value }))} /></label>
          <label className="text-sm font-semibold">{t("skins.tags")}<input className="field mt-2" value={tags} placeholder={t("skins.tagInput")} onChange={(event) => setTags(event.target.value)} /><span className="mt-2 block text-xs font-normal text-[var(--muted)]">{t("skins.tagHint")}</span></label>
          <label className="text-sm font-semibold">{t("skins.visibility")}<select className="field mt-2" value={visibility} onChange={(event) => setVisibility(event.target.value as SkinVisibility)}><option value="public">{t("skins.visibilityPublic")}</option><option value="unlisted">{t("skins.visibilityUnlisted")}</option><option value="private">{t("skins.visibilityPrivate")}</option></select></label>
          {error ? <p className="rounded-lg border border-[var(--red)]/40 bg-[var(--red)]/10 p-3 text-sm font-bold text-[var(--red)]">{error}</p> : null}
          {wardrobeFull && <label><input type="checkbox" checked={libraryOnly} onChange={event => setLibraryOnly(event.target.checked)} /> {t("interaction.libraryOnly")}</label>}
          {nameField.hint}
          <div className="editor-actions"><Button variant="primary" busy={uploading} disabled={!file || !defaultVersion.fields.name.trim()}
            onClick={() => void submit()}>{t("skins.submit")}</Button></div>
        </fieldset>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <section className="surface overflow-hidden rounded-lg">
            <SkinPreview2D className="h-[430px] w-full p-8" kind={kind} label={selected.fields.name} model={model} src={previewURL} />
            <div className="border-t border-[var(--line)] p-4">
              <h2 className="font-semibold">{t("skins.preview2D")}</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">{dimensions || (validating ? t("interaction.validating") : candidate || t("skins.noFileSelected"))}</p>
            </div>
          </section>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4 text-sm leading-6 text-[var(--muted)]">{t("skins.reviewHint")}</section>
        </aside>
      </div>
    </main>
  );
}

async function validateTexture(file: File, kind: SkinKind, t: (key: string) => string, limits?: SkinServiceInfo) {
  const bytes = Math.min(2 * 1024 * 1024, limits?.maxUploadBytes ?? Infinity);
  if (file.size <= 0 || file.size > bytes) throw new Error(t("skins.invalidPng"));
  const buffer = await file.slice(0, 24).arrayBuffer();
  const header = new DataView(buffer);
  if (buffer.byteLength < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) throw new Error(t("skins.invalidPng"));
  const size = { width: header.getUint32(16), height: header.getUint32(20) };
  const maxEdge = 1024;
  const supported = kind === "skin" ? sameScale(size, 64, 64) || sameScale(size, 64, 32)
    : sameScale(size, 64, 32) || (sameScale(size, 22, 17) && size.width / 22 * 64 <= maxEdge);
  if (size.width > maxEdge || size.height > maxEdge || size.width * size.height > (limits?.maxPixels ?? Infinity) || !supported) {
    throw new Error(t(kind === "skin" ? "skins.invalidSkinSize" : "skins.invalidCapeSize"));
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width !== size.width || bitmap.height !== size.height) throw new Error(t("skins.invalidPng"));
  } finally { bitmap.close(); }
  return size;
}

function sameScale(size: { width: number; height: number }, baseWidth: number, baseHeight: number) {
  if (size.width % baseWidth !== 0 || size.height % baseHeight !== 0) return false;
  const widthScale = size.width / baseWidth;
  return widthScale > 0 && widthScale === size.height / baseHeight;
}

function parseTags(value: string) {
  return [...new Set(value.split(/[,，\n]/).map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))].slice(0, 16);
}
