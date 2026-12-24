"use client";

import { projectTextOverflow } from "../_lib/project-text-limits.mts";
import Image from "next/image";
import Link from "next/link";
import { type Dispatch, type SetStateAction, FormEvent, useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { licenseOptions, maintenanceOptions, sourceOptions } from "../_lib/mod-catalog-data";
import type { BackendModAuthor, BackendModCompatibility, MinecraftVersionConfig } from "../_lib/mod-api";
import { loadMinecraftVersionConfig } from "../_lib/minecraft-version-api";
import {
  modpackCategoryOptions,
  modpackIconURL,
  modpackPackagingMethodOptions,
  modpackTypeOptions,
  type BackendModpackImportResult,
  type BackendModpackImportSelection,
  type BackendModpackMod,
  type BackendModpackRecord,
  type CreateModpackPayload,
} from "../_lib/modpack-api";
import type { CatalogResourceRef } from "../_lib/editor-types";
import { editableContentLanguages } from "../_lib/content-language";
import { useI18n } from "../_lib/i18n-provider";
import { normalizeProjectSiteIdInput } from "../_lib/project-identifiers";
import { AntiAbuseChallengeDialog } from "./anti-abuse-challenge";
import { CreatorPicker } from "./creator-picker";
import { FileDropZone } from "./file-drop-zone";
import { ReviewLockGate } from "./review-edit-lock";
import { CompatibilityEditor, fallbackMinecraftConfig, ModLinkEditor } from "./editor/project-fields";
import { ModResourcePickerDialog } from "./editor/mod-resource-picker";
import { SquareImageCropDialog } from "./square-image-crop-dialog";
import { ToolsPlayground } from "./tools-playground";
import { useAutoDraft } from "../_lib/use-auto-draft";
import { mergeImported } from "../_lib/editor-merge.mts";
import { ProjectImportState } from "./editor/project-import-state";
import { FilePreview } from "./editor/file-preview";
import { useProjectImages } from "./editor/use-project-images";
import { useProjectImport } from "./editor/use-project-import";
import { useProjectEditorKey, useProjectSubmission } from "./editor/use-project-submission";
import { DraftAutosaveStatus, useDraftRevisionBaseline } from "./draft-autosave-status";
import { Field, FormSection, SelectField } from "./project-editor-fields";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { OSSUploadBatchStatus } from "./oss-upload-batch-status";

type ModpackDraft = Omit<CreateModpackPayload, "searchKeywords"> & {
  searchKeywords: string;
  importSelection?: BackendModpackImportSelection;
};

const environmentOptions = ["clientOnly", "serverOnly", "bothRequired"] as const;
const emptyDraft = (): ModpackDraft => ({
  siteId: "",
  primaryName: "",
  secondaryName: "",
  abbreviation: "",
  summary: "",
  defaultLocale: "zh-CN",
  environment: "bothRequired",
  primaryCategory: "adventure",
  packType: "native",
  packagingMethod: "other",
  compatibilities: [],
  tags: [],
  searchKeywords: "",
  authors: [],
  officialStatus: "development",
  sourceStatus: "unknown",
  license: "Custom",
  curseforgeProjectId: "",
  modrinthProjectId: "",
  iconUrl: "",
  bodyMarkdown: "",
  submissionMethod: "manual",
  links: [],
  galleryImages: [],
  mods: [],
});

export function ModpackEditor({
  siteId,
  importMethod = "manual",
  importURL = "",
}: {
  siteId?: string;
  importMethod?: string;
  importURL?: string;
}) {
  const editorKey = useProjectEditorKey("modpack", siteId, importMethod, importURL);
  return <ModpackEditorForm key={editorKey} siteId={siteId} importMethod={importMethod} importURL={importURL} />;
}

function ModpackEditorForm({
  siteId,
  importMethod,
  importURL,
}: {
  siteId?: string;
  importMethod: string;
  importURL: string;
}) {
  const { t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [draft, setDraft] = useState<ModpackDraft>(emptyDraft);
  const [publicId, setPublicId] = useState("");
  const { baseRevisionId, loadPublished, restoreBaseline, conflict, comparison } = useDraftRevisionBaseline(
    draft,
    setDraft,
  );
  const [minecraftConfig, setMinecraftConfig] = useState<MinecraftVersionConfig>(fallbackMinecraftConfig);
  const [loading, setLoading] = useState(Boolean(siteId));
  const [message, setMessage] = useState("");
  const [changeReason, setChangeReason] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [iconCropFile, setIconCropFile] = useState<File>();
  const automaticImportRef = useRef(false);
  const loadedEditorKey = useRef("");
  const [recordLoaded, setRecordLoaded] = useState(!siteId);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [markdownUploading, setMarkdownUploading] = useState(false);
  const {
    stableDraft,
    iconFileId,
    restoreIcon,
    uploadIcon,
    iconPreviewUrl,
    setIconPreviewUrl,
    iconUploading,
    uploadGallery,
    galleryUploading,
    galleryUploadTasks,
    retryGalleryUpload,
  } = useProjectImages({
    token,
    iconSource: `modpack_icon:${siteId || "draft"}`,
    gallerySource: `modpack_gallery:${siteId || "draft"}`,
    draft,
    gallerySize: draft.galleryImages.length,
    setDraft,
    setMessage,
  });
  const { importing, importProgress, importFromProvider, importState } = useProjectImport<BackendModpackImportResult>({
    token,
    endpoint: "/api/v1/modpack-imports",
    failure: t("modpacks.editor.importFailed"),
    onMessage: setMessage,
    applyResult: (imported) => setDraft((current) => mergeImported(current, emptyDraft(), draftFromRecord(imported))),
  });
  const autoDraft = useAutoDraft({
    draftKey: `modpack:${siteId || "new"}`,
    projectKey: `modpack:${siteId || "new"}`,
    editUrl: siteId ? `/modpacks/${encodeURIComponent(siteId)}/edit` : "/modpacks/new",
    enabled: ready && Boolean(token) && !loading && !importing && recordLoaded,
    kind: "modpack",
    title: draft.primaryName.trim() || t(siteId ? "modpacks.editor.editTitle" : "modpacks.editor.createTitle"),
    token,
    value: { baseRevisionId, changeReason, iconFileId, draft: stableDraft },
    onRestore: (payload) => {
      restoreIcon(payload.draft.iconUrl, payload.iconFileId);
      restoreBaseline(payload.baseRevisionId);
      setChangeReason(payload.changeReason);
      setDraft(payload.draft);
    },
  });

  useEffect(() => {
    loadMinecraftVersionConfig()
      .then(setMinecraftConfig)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!ready || !siteId || !token) return;
    const editorKey = `${siteId}:${token}`;
    if (loadedEditorKey.current === editorKey) return;
    let cancelled = false;
    apiRequest<BackendModpackRecord>(`/api/v1/modpacks/${encodeURIComponent(siteId)}/editor`, {}, token)
      .then((record) => {
        if (cancelled) return;
        loadedEditorKey.current = editorKey;
        setRecordLoaded(true);
        setDraft(draftFromRecord(record));
        setIconPreviewUrl(modpackIconURL(record), record.iconUrl);
        setPublicId(record.id);
        loadPublished(record.publishedRevisionId, draftFromRecord(record));
      })
      .catch((error) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : t("modpacks.editor.loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt, loadPublished, ready, setIconPreviewUrl, siteId, t, token]);

  useEffect(() => {
    if (
      !ready ||
      !token ||
      siteId ||
      !importURL ||
      automaticImportRef.current ||
      (importMethod !== "modrinth" && importMethod !== "curseforge")
    )
      return;
    const timer = window.setTimeout(() => {
      automaticImportRef.current = true;
      void importFromProvider(importMethod, importURL);
    }, 0);
    return () => window.clearTimeout(timer);
  });

  const blocked =
    loading ||
    importing ||
    conflict ||
    autoDraft.recovery !== "ready" ||
    !recordLoaded ||
    iconUploading ||
    galleryUploading ||
    markdownUploading;
  const { challenge, dismissChallenge, submitting, persistSubmission } = useProjectSubmission<CreateModpackPayload>({
    siteId,
    token,
    completeDraft: autoDraft.completeDraft,
    onMessage: setMessage,
    blocked,
    endpoint: "/api/v1/modpacks",
    pagePath: "/modpacks",
    keyPrefix: "modpack",
    editFallback: (record) => siteId || record.siteId,
    title: (record) => record.primaryName,
    failure: t("modpacks.editor.saveFailed"),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (challenge || blocked || submitting) return;
    const snapshot = payloadFromDraft(draft);
    const limit = projectTextOverflow(snapshot);
    if (limit) {
      setMessage(
        t("projectSubmission.characterLimit", {
          field: t(`mods.submission.fields.${limit.field}`),
          count: limit.limit,
        }),
      );
      return;
    }
    await persistSubmission({ snapshot, baseRevisionId: baseRevisionId ?? undefined, changeReason });
  }

  function addSelectedMods(resources: CatalogResourceRef[]) {
    setDraft((current) => {
      const existing = new Map(current.mods.filter(isManual).map((mod) => [modIdentity(mod), mod]));
      const selected = resources.map(resourceToModpackMod).map((item) => existing.get(modIdentity(item)) ?? item);
      return { ...current, mods: deduplicateMods([...current.mods.filter((mod) => !isManual(mod)), ...selected]) };
    });
  }

  if (!ready || (Boolean(token) && (loading || importing)))
    return (
      <PageFeedback
        title={importing ? t("modpacks.editor.importProgress", { progress: importProgress }) : t("common.loading")}
        progress={importing ? importProgress : undefined}
        action={importing?<ProjectImportState state={importState}/>:undefined}
      />
    );
  if (!token) return <LoginRequiredState nextPath={siteId ? `/modpacks/${siteId}/edit` : "/modpacks/new"} />;
  if (!recordLoaded)
    return (
      <PageFeedback
        title={message || t("common.loadFailed")}
        tone="danger"
        action={
          <button
            className="button-secondary focus-ring"
            type="button"
            onClick={() => {
              setLoading(true);
              setMessage("");
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            {t("common.retry")}
          </button>
        }
      />
    );

  const submitButton = (
    <button className="button-primary focus-ring" disabled={submitting || blocked} type="submit">
      {submitting ? t("mods.submission.actions.submitting") : t("common.save")}
    </button>
  );
  const editor = (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <form
        onInputCapture={autoDraft.markEdited}
        className="mx-auto max-w-[1440px] px-4 py-6 lg:px-6"
        onSubmit={submit}
      >
        <fieldset disabled={submitting || Boolean(challenge)} className="min-w-0">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div>
              <Link
                className="text-sm font-bold text-[var(--accent)] hover:underline"
                href={siteId ? `/modpacks/${siteId}` : "/modpacks"}
              >
                {t("modpacks.detail.back")}
              </Link>
              <h1 className="mt-2 text-3xl font-black">
                {t(siteId ? "modpacks.editor.editTitle" : "modpacks.editor.createTitle")}
              </h1>
            </div>
            <div className="grid justify-items-end gap-2">
              <DraftAutosaveStatus
                retry={autoDraft.retry}
                error={autoDraft.error}
                savedAt={autoDraft.savedAt}
                status={autoDraft.status}
                restoreChoice={autoDraft.restoreChoice}
              />
              {autoDraft.recovery === "failed" && (
                <button className="button-secondary focus-ring" type="button" onClick={autoDraft.continuePublished}>
                  {t("editorFlow.continuePublished")}
                </button>
              )}
              {submitButton}
            </div>
          </header>
          <ProjectImportState state={importState} />

          <FormSection title={t("mods.submission.sections.identity")}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("mods.submission.fields.siteId")}>
                <input
                  className="field font-mono"
                  required
                  value={draft.siteId}
                  onChange={(event) => setDraft({ ...draft, siteId: normalizeProjectSiteIdInput(event.target.value) })}
                />
              </Field>
              {publicId ? (
                <Field label={t("mods.submission.fields.uniqueId")}>
                  <input className="field font-mono" readOnly value={publicId} />
                </Field>
              ) : null}
              <Field label={t("mods.submission.fields.primaryName")}>
                <input
                  className="field"
                  required
                  value={draft.primaryName}
                  onChange={(event) => setDraft({ ...draft, primaryName: event.target.value })}
                />
              </Field>
              <Field label={t("mods.submission.fields.secondaryName")}>
                <input
                  className="field"
                  value={draft.secondaryName}
                  onChange={(event) => setDraft({ ...draft, secondaryName: event.target.value })}
                />
              </Field>
              <Field label={t("mods.submission.fields.abbreviation")}>
                <input
                  className="field"
                  maxLength={32}
                  value={draft.abbreviation}
                  onChange={(event) => setDraft({ ...draft, abbreviation: event.target.value })}
                />
              </Field>
              <Field label={t("modpacks.editor.sourceLocale")} required>
                <select
                  className="field"
                  required
                  value={draft.defaultLocale}
                  onChange={(event) => setDraft({ ...draft, defaultLocale: event.target.value })}
                >
                  <option disabled value="">
                    {t("modpacks.editor.sourceLocalePlaceholder")}
                  </option>
                  {editableContentLanguages.map((language) => (
                    <option key={language} value={language}>
                      {language}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {draft.importSelection ? (
              <p
                className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm"
                data-testid="modpack-import-selection"
              >
                {t("modpacks.editor.importSelection", {
                  provider: draft.importSelection.provider,
                  version: draft.importSelection.versionName || draft.importSelection.versionId,
                  file: draft.importSelection.fileName,
                  publishedAt: draft.importSelection.publishedAt,
                })}
              </p>
            ) : null}
            <Field label={t("mods.submission.fields.summary")}>
              <textarea
                className="field min-h-24"
                value={draft.summary}
                onChange={(event) => setDraft({ ...draft, summary: event.target.value })}
              />
            </Field>
            <div className="mt-4 flex items-center gap-4">
              <div className="grid h-28 w-28 place-items-center overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)]">
                {draft.iconUrl ? (
                  <FilePreview
                    token={token}
                    alt={t("mods.submission.fields.icon")}
                    className="h-full w-full object-contain"
                    fileId={iconFileId}
                    source={iconPreviewUrl}
                  />
                ) : (
                  "?"
                )}
              </div>
              <label className="button-secondary focus-ring cursor-pointer">
                {iconUploading ? t("mods.submission.actions.uploadingIcon") : t("mods.submission.actions.uploadIcon")}
                <input
                  accept="image/*"
                  className="sr-only"
                  type="file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) setIconCropFile(file);
                  }}
                />
              </label>
            </div>
          </FormSection>

          <PackClassification draft={draft} setDraft={setDraft} minecraftConfig={minecraftConfig} />

          <FormSection title={t("mods.submission.sections.authors")}>
            <CreatorPicker
              value={draft.authors}
              onChange={(authors: BackendModAuthor[]) => setDraft({ ...draft, authors })}
            />
          </FormSection>
          <FormSection
            title={t("mods.submission.sections.links")}
            description={t("mods.submission.sections.linksHint")}
          >
            <ModLinkEditor links={draft.links} onChange={(links) => setDraft({ ...draft, links })} />
          </FormSection>
          <FormSection title={t("modpacks.editor.modList")} description={t("modpacks.editor.modListHint")}>
            <ModRows
              mods={draft.mods}
              onChange={(mods) => setDraft({ ...draft, mods })}
              onRemove={(index) =>
                setDraft((current) => ({
                  ...current,
                  mods: current.mods.filter((_, itemIndex) => itemIndex !== index),
                }))
              }
            />
            <button className="button-secondary focus-ring mt-4" type="button" onClick={() => setPickerOpen(true)}>
              + {t("modpacks.editor.selectMods")}
            </button>
          </FormSection>
          <FormSection title={t("mods.submission.sections.body")}>
            <ToolsPlayground
              embedded
              onBusyChange={setMarkdownUploading}
              documentId={`modpack:${siteId || "draft"}:body`}
              editorTitle={t("mods.submission.sections.body")}
              value={draft.bodyMarkdown}
              onChange={(bodyMarkdown) => setDraft({ ...draft, bodyMarkdown })}
            />
          </FormSection>
          <FormSection title={t("mods.submission.sections.gallery")}>
            <FileDropZone
              accept="image/*"
              disabled={galleryUploading}
              hint={t("mods.submission.hints.galleryDrop")}
              multiple
              title={t("mods.submission.actions.uploadGallery")}
              onFiles={(files) => void uploadGallery(files)}
            />
            <OSSUploadBatchStatus busy={galleryUploading} tasks={galleryUploadTasks} onRetry={retryGalleryUpload} />
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {draft.galleryImages.map((image, index) => (
                <div className="rounded-lg border border-[var(--line)] p-2" key={`${image.fileId}-${index}`}>
                  <span className="block truncate text-sm">{image.name}</span>
                  <button
                    className="mt-2 text-sm font-bold text-[var(--red)]"
                    type="button"
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        galleryImages: current.galleryImages.filter((_, itemIndex) => itemIndex !== index),
                      }))
                    }
                  >
                    {t("common.delete")}
                  </button>
                </div>
              ))}
            </div>
          </FormSection>
          {siteId ? (
            <FormSection title={t("mods.submission.changeReason")}>
              <textarea
                className="field min-h-24"
                value={changeReason}
                onChange={(event) => setChangeReason(event.target.value)}
              />
            </FormSection>
          ) : null}
          {comparison}
          {message ? (
            <p className="mb-5 rounded-lg border border-[var(--red)] p-3 font-bold text-[var(--red)]" role="alert">
              {message}
            </p>
          ) : null}
          <div className="flex justify-end">{submitButton}</div>
          <SquareImageCropDialog
            file={iconCropFile}
            minimumSize={128}
            outputSizes={[128]}
            onCancel={() => setIconCropFile(undefined)}
            onConfirm={(output) => {
              setIconCropFile(undefined);
              void uploadIcon(output);
            }}
          />
          <ModResourcePickerDialog
            open={pickerOpen}
            token={token}
            value={draft.mods.filter((item) => isManual(item)).map(modpackModToResource)}
            onClose={() => setPickerOpen(false)}
            onConfirm={(resources) => {
              addSelectedMods(resources);
              setPickerOpen(false);
            }}
          />
        </fieldset>
      </form>
      {challenge ? (
        <AntiAbuseChallengeDialog
          key={challenge.value.id}
          challenge={challenge.value}
          busy={submitting}
          onCancel={() => {
            dismissChallenge();
            setMessage("");
          }}
          onSubmit={(proof) => void persistSubmission(challenge.attempt, proof)}
        />
      ) : null}
    </main>
  );
  return siteId && publicId ? (
    <ReviewLockGate entityType="modpack" publicId={publicId} returnHref={`/modpacks/${siteId}`}>
      {editor}
    </ReviewLockGate>
  ) : (
    editor
  );
}

function ModRows({
  mods,
  onRemove,
  onChange,
}: {
  onChange: (mods: BackendModpackMod[]) => void;
  mods: BackendModpackMod[];
  onRemove: (index: number) => void;
}) {
  const { t } = useI18n();
  if (!mods.length)
    return (
      <p className="rounded-lg border border-dashed border-[var(--line)] p-5 text-center text-sm text-[var(--muted)]">
        {t("modpacks.detail.noMods")}
      </p>
    );
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {mods.map((mod, index) => (
        <div
          className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3"
          key={`${mod.provider}-${mod.providerProjectId}-${mod.identifier}-${index}`}
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded bg-[var(--panel)] font-black">
            {mod.iconUrl ? (
              <Image alt="" className="h-10 w-10 object-contain" height={40} src={mod.iconUrl} width={40} />
            ) : mod.modPublicId ? (
              [...(mod.modName || mod.identifier || "M")].slice(0, 2).join("")
            ) : (
              "?"
            )}
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate">
              {mod.modName || mod.identifier || mod.providerProjectId || mod.fileName}
            </strong>
            <span className="block truncate text-xs text-[var(--muted)]">
              {mod.provider}
              {mod.providerProjectId ? ` · ${mod.providerProjectId}` : ""}
            </span>
            {(["clientRequired", "serverRequired"] as const).map((key) => (
              <label className="block text-sm" key={key}>
                <input
                  type="checkbox"
                  checked={mod[key]}
                  onChange={(event) =>
                    onChange(mods.map((row, i) => (i === index ? { ...row, [key]: event.target.checked } : row)))
                  }
                />
                {t("editorFlow." + key)}
              </label>
            ))}
          </span>
          <button
            aria-label={`${t("common.delete")} ${mod.modName || mod.identifier || mod.providerProjectId || mod.fileName || ""}`}
            className="font-bold text-[var(--red)]"
            type="button"
            onClick={() => onRemove(index)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

function isManual(mod: BackendModpackMod) {
  return mod.provider === "manual" && !mod.providerProjectId;
}

function modIdentity(mod: BackendModpackMod) {
  return mod.modPublicId
    ? "project:" + mod.modPublicId
    : [mod.provider, mod.providerProjectId, mod.identifier?.trim().toLowerCase()].join(":");
}

function resourceToModpackMod(resource: CatalogResourceRef): BackendModpackMod {
  return {
    modPublicId: resource.unresolved ? undefined : resource.publicId,
    modSiteId: resource.source?.siteId,
    modName: resource.resolvedName || resource.id,
    iconUrl: resource.iconUrl,
    provider: "manual",
    identifier: resource.unresolved ? resource.rawIdentifier || resource.id : "",
    clientRequired: true,
    serverRequired: true,
    resolved: !resource.unresolved,
  };
}
function modpackModToResource(mod: BackendModpackMod): CatalogResourceRef {
  return {
    publicId: mod.modPublicId || `unresolved:mod:${mod.identifier}`,
    id: mod.identifier || mod.modSiteId || mod.modName,
    registry: "mods",
    kind: "mod",
    names: {},
    resolvedName: mod.modName,
    iconUrl: mod.iconUrl,
    unresolved: !mod.modPublicId,
    rawIdentifier: mod.identifier,
    source: mod.modSiteId ? { publicId: mod.modPublicId || "", siteId: mod.modSiteId, name: mod.modName } : undefined,
  };
}
function deduplicateMods(mods: BackendModpackMod[]) {
  const seen = new Set<string>();
  return mods.filter((mod) => {
    const key = modIdentity(mod);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function draftFromRecord(
  record: CreateModpackPayload | BackendModpackRecord | BackendModpackImportResult,
): ModpackDraft {
  return {
    ...record,
    defaultLocale: record.defaultLocale === "und" ? "" : record.defaultLocale,
    packType: record.packType || "native",
    packagingMethod: record.packagingMethod || "other",
    searchKeywords: Array.isArray(record.searchKeywords) ? record.searchKeywords.join(", ") : record.searchKeywords,
    galleryImages: record.galleryImages || [],
    mods: record.mods || [],
    authors: record.authors || [],
    links: record.links || [],
    tags: record.tags || [],
    compatibilities: record.compatibilities || [],
  };
}
function payloadFromDraft(draft: ModpackDraft): CreateModpackPayload {
  const editable = { ...draft };
  delete editable.importSelection;
  return {
    ...editable,
    searchKeywords: draft.searchKeywords
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean),
  };
}

function PackClassification({
  draft,
  setDraft,
  minecraftConfig,
}: {
  draft: ModpackDraft;
  setDraft: Dispatch<SetStateAction<ModpackDraft>>;
  minecraftConfig: MinecraftVersionConfig;
}) {
  const { t } = useI18n();
  return (
    <FormSection title={t("mods.submission.sections.classification")}>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <SelectField
          label={t("mods.submission.fields.environment")}
          value={draft.environment}
          options={environmentOptions}
          optionLabel={(value) => t(`mods.environments.${value}`)}
          onChange={(environment) => setDraft({ ...draft, environment })}
        />
        <SelectField
          label={t("mods.groups.primary")}
          value={draft.primaryCategory}
          options={modpackCategoryOptions}
          optionLabel={(value) => t("modpacks.categories." + value)}
          onChange={(primaryCategory) => setDraft({ ...draft, primaryCategory })}
        />
        <SelectField
          label={t("modpacks.editor.packType")}
          value={draft.packType}
          options={modpackTypeOptions}
          optionLabel={(value) => t(`modpacks.packTypes.${value}`)}
          onChange={(packType) => setDraft({ ...draft, packType })}
        />
        <SelectField
          label={t("modpacks.editor.packagingMethod")}
          value={draft.packagingMethod}
          options={modpackPackagingMethodOptions}
          optionLabel={(value) => t(`modpacks.packagingMethods.${value}`)}
          onChange={(packagingMethod) => setDraft({ ...draft, packagingMethod })}
        />
        <SelectField
          label={t("mods.submission.fields.officialStatus")}
          value={draft.officialStatus}
          options={maintenanceOptions}
          optionLabel={(value) => t(`mods.statuses.${value}`)}
          onChange={(officialStatus) => setDraft({ ...draft, officialStatus })}
        />
        <SelectField
          label={t("mods.submission.fields.sourceStatus")}
          value={draft.sourceStatus}
          options={sourceOptions}
          optionLabel={(value) => t(`mods.sources.${value}`)}
          onChange={(sourceStatus) => setDraft({ ...draft, sourceStatus })}
        />
        <SelectField
          label={t("mods.submission.fields.license")}
          value={draft.license}
          options={licenseOptions}
          optionLabel={(value) => value}
          onChange={(license) => setDraft({ ...draft, license })}
        />
      </div>
      <div className="mt-5">
        <CompatibilityEditor
          config={minecraftConfig}
          value={draft.compatibilities}
          onChange={(compatibilities: BackendModCompatibility[]) => setDraft({ ...draft, compatibilities })}
        />
      </div>
      <div className="mt-4">
        <h3 className="mb-2 font-black">{t("modpacks.editor.categories")}</h3>
        <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 sm:grid-cols-2 lg:grid-cols-4">
          {modpackCategoryOptions.map((category) => (
            <label className="flex items-center gap-2 text-sm" key={category}>
              <input
                type="checkbox"
                checked={draft.tags.includes(category)}
                onChange={() =>
                  setDraft({
                    ...draft,
                    tags: draft.tags.includes(category)
                      ? draft.tags.filter((item) => item !== category)
                      : [...draft.tags, category],
                  })
                }
              />
              {t(`modpacks.categories.${category}`)}
            </label>
          ))}
        </div>
      </div>
      <Field label={t("mods.submission.fields.searchKeywords")}>
        <input
          className="field"
          value={draft.searchKeywords}
          onChange={(event) => setDraft({ ...draft, searchKeywords: event.target.value })}
        />
      </Field>
    </FormSection>
  );
}
