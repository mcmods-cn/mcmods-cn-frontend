"use client";

import { prepareSimpleProject, type ProjectIssue } from "../_lib/project-form.mts";
import { PickerDialog } from "./picker-dialog";
import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import type { CatalogResourceRef } from "../_lib/editor-types";
import { supportedLocales, useI18n, type Locale } from "../_lib/i18n-provider";
import type { BackendModAuthor } from "../_lib/mod-api";
import { licenseOptions, maintenanceOptions, sourceOptions } from "../_lib/mod-catalog-data";
import { normalizeProjectSiteIdInput } from "../_lib/project-identifiers";
import { normalizeSimpleProjectCollections } from "../_lib/simple-project-normalization.mts";
import {
  emptySimpleProject,
  simpleProjectConfig,
  simpleProjectIconURL,
  type SimpleProjectImportProvider,
  type SimpleProjectLocalization,
  type SimpleProjectParent,
  type SimpleProjectPayload,
  type SimpleProjectRecord,
  type SimpleProjectType,
} from "../_lib/simple-project-api";
import { AntiAbuseChallengeDialog } from "./anti-abuse-challenge";
import { CreatorPicker } from "./creator-picker";
import { ModResourceSelectionField, type ProjectResourceType } from "./editor/mod-resource-picker";
import { FileDropZone } from "./file-drop-zone";
import { MinecraftVersionPicker } from "./minecraft-version-picker";
import { ModLinkEditor } from "./editor/project-fields";
import { ReviewLockGate } from "./review-edit-lock";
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

export function SimpleProjectEditor({
  projectType,
  siteId,
  importMethod = "manual",
  importURL = "",
}: {
  projectType: SimpleProjectType;
  siteId?: string;
  importMethod?: string;
  importURL?: string;
}) {
  const editorKey = useProjectEditorKey(projectType, siteId, importMethod, importURL);
  return (
    <SimpleProjectEditorForm
      key={editorKey}
      projectType={projectType}
      siteId={siteId}
      importMethod={importMethod}
      importURL={importURL}
    />
  );
}

function SimpleProjectEditorForm({
  projectType,
  siteId,
  importMethod,
  importURL,
}: {
  projectType: SimpleProjectType;
  siteId?: string;
  importMethod: string;
  importURL: string;
}) {
  const { ready, token } = useAuthSnapshot();
  const { t } = useI18n();
  const config = simpleProjectConfig(projectType);
  const importProviders = config.providers;
  const [draft, setDraft] = useState<SimpleProjectPayload>(() => emptySimpleProject(projectType));
  const [publicId, setPublicId] = useState("");
  const [keywordsInput, setKeywordsInput] = useState("");
  const { baseRevisionId, loadPublished, restoreBaseline, conflict, comparison } = useDraftRevisionBaseline(
    { ...draft, searchKeywords: splitValues(keywordsInput) },
    (merged) => {
      setDraft(merged);
      setKeywordsInput(merged.searchKeywords.join(", "));
    },
  );
  const [selectedLocale, setSelectedLocale] = useState<Locale>("zh-CN");
  const [parentType, setParentType] = useState<ProjectResourceType>("mod");
  const [changeReason, setChangeReason] = useState("");
  const [iconCropFile, setIconCropFile] = useState<File>();
  const [loading, setLoading] = useState(Boolean(siteId));
  const [message, setMessage] = useState("");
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
    iconSource: `simple_project_icon:${projectType}:${siteId || "draft"}`,
    gallerySource: `simple_project_gallery:${projectType}:${siteId || "draft"}`,
    draft,
    gallerySize: draft.galleryImages.length,
    setDraft,
    setMessage,
  });
  const { importing, importProgress, importFromProvider, importState } = useProjectImport<SimpleProjectPayload>({
    token,
    endpoint: `/api/v1/content-project-imports/${projectType}`,
    failure: t("mods.submission.importFailed"),
    onMessage: setMessage,
    applyResult(result) {
      const imported = normalizeSimpleProjectCollections(result);
      setDraft((current) =>
        mergeImported(current, emptySimpleProject(projectType), {
          ...imported,
          projectType,
          parentProjects: projectType === "addon" ? current.parentProjects : imported.parentProjects,
        }),
      );
      setSelectedLocale((imported.defaultLocale || "en-US") as Locale);
      setKeywordsInput((current) => current || imported.searchKeywords.join(", "));
    },
  });

  useEffect(() => {
    if (!ready || !token || !siteId) return;
    const editorKey = `${projectType}:${siteId}:${token}`;
    if (loadedEditorKey.current === editorKey) return;
    const controller = new AbortController();
    apiRequest<SimpleProjectRecord>(
      `/api/v1/content-projects/${projectType}/${encodeURIComponent(siteId)}/editor`,
      { signal: controller.signal },
      token,
    )
      .then((record) => {
        if (controller.signal.aborted) return;
        loadedEditorKey.current = editorKey;
        setRecordLoaded(true);
        setDraft(normalizeSimpleProjectCollections(record));
        setIconPreviewUrl(simpleProjectIconURL(record), record.iconUrl);
        setPublicId(record.id);
        loadPublished(record.publishedRevisionId, normalizeSimpleProjectCollections(record));
        setSelectedLocale((record.defaultLocale || "zh-CN") as Locale);
        setKeywordsInput((record.searchKeywords || []).join(", "));
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setMessage(error instanceof Error ? error.message : t("largeProjects.editor.loadFailed"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadAttempt, loadPublished, projectType, ready, setIconPreviewUrl, siteId, t, token]);

  const localization = useMemo(() => localizationFor(draft, selectedLocale), [draft, selectedLocale]);
  const parentPickerValues = useMemo(
    () => draft.parentProjects.filter((item) => item.type === parentType).map(parentToPickerResource),
    [draft.parentProjects, parentType],
  );
  const autoDraft = useAutoDraft({
    draftKey: `simple-project:${projectType}:${siteId || "new"}`,
    projectKey: `simple-project:${projectType}:${siteId || "new"}`,
    editUrl: siteId ? `${config.path}/${encodeURIComponent(siteId)}/edit` : `${config.path}/new`,
    enabled: ready && Boolean(token) && !loading && recordLoaded,
    kind: "simple_project",
    title:
      localizationFor(draft, draft.defaultLocale).name.trim() ||
      t(siteId ? "largeProjects.editor.editTitle" : "largeProjects.editor.createTitle", {
        type: t(`largeProjects.types.${projectType}`),
      }),
    token,
    value: { baseRevisionId, changeReason, iconFileId, draft: stableDraft, keywordsInput },
    onRestore: (payload) => {
      restoreIcon(payload.draft.iconUrl, payload.iconFileId);
      restoreBaseline(payload.baseRevisionId);
      setChangeReason(payload.changeReason);
      setDraft(normalizeSimpleProjectCollections(payload.draft));
      setKeywordsInput(payload.keywordsInput);
      setSelectedLocale((payload.draft.defaultLocale || "zh-CN") as Locale);
    },
  });

  const selectLocale = setSelectedLocale;
  const [validated, setValidated] = useState(false);
  const validation = useMemo(
    () =>
      validated
        ? prepareSimpleProject(
            draft,
            config,
            supportedLocales.map((l) => l.code),
            Boolean(siteId),
          ).issues
        : [],
    [validated, draft, config, siteId],
  );
  function focusIssue(issue: ProjectIssue) {
    if (issue.locale && supportedLocales.some((item) => item.code === issue.locale))
      selectLocale(issue.locale as Locale);
    requestAnimationFrame(() => {
      const group = document.querySelector<HTMLElement>('[data-field="' + issue.field + '"]');
      const input = group?.matches("input,select,textarea")
        ? group
        : (group?.querySelector<HTMLElement>('input[type="url"],[contenteditable="true"]') ??
          group?.querySelector<HTMLElement>("input:not([type=hidden]),textarea,select,button"));
      if (input instanceof HTMLElement) input.focus();
      else group?.focus();
      input?.scrollIntoView({ block: "center" });
    });
  }

  useEffect(() => {
    const provider = importProviders.includes(importMethod as SimpleProjectImportProvider)
      ? (importMethod as SimpleProjectImportProvider)
      : undefined;
    if (!ready || !token || siteId || !provider || !importURL || automaticImportRef.current) return;
    const timer = window.setTimeout(() => {
      automaticImportRef.current = true;
      void importFromProvider(provider, importURL);
    }, 0);
    return () => window.clearTimeout(timer);
  });

  const { challenge, dismissChallenge, submitting, persistSubmission } = useProjectSubmission<SimpleProjectPayload>({
    siteId,
    token,
    completeDraft: autoDraft.completeDraft,
    onMessage: setMessage,
    blocked:
      loading ||
      importing ||
      conflict ||
      autoDraft.recovery !== "ready" ||
      !recordLoaded ||
      iconUploading ||
      galleryUploading ||
      markdownUploading,
    endpoint: `/api/v1/content-projects/${projectType}`,
    pagePath: config.path,
    keyPrefix: `simple-project:${projectType}`,
    editFallback: (record) => record.siteId,
    title: (record) => localizationFor(record, record.defaultLocale).name,
    failure: t("largeProjects.editor.saveFailed"),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (challenge) return;
    const { snapshot, issues } = prepareSimpleProject(
      { ...draft, searchKeywords: splitValues(keywordsInput) },
      config,
      supportedLocales.map((l) => l.code),
      Boolean(siteId),
    );
    setValidated(true);
    if (issues.length) {
      focusIssue(issues[0]);
      return;
    }
    await persistSubmission({ snapshot, baseRevisionId: baseRevisionId ?? undefined, changeReason });
  }

  if (!ready || (Boolean(token) && (loading || importing)))
    return (
      <PageFeedback
        title={importing ? t("mods.submission.importProgress", { progress: importProgress }) : t("common.loading")}
        progress={importing ? importProgress : undefined}
        action={importing ? <ProjectImportState state={importState} /> : undefined}
      />
    );
  if (!token) return <LoginRequiredState nextPath={siteId ? `${config.path}/${siteId}/edit` : `${config.path}/new`} />;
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

  const editor = (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <form
        noValidate
        onInputCapture={autoDraft.markEdited}
        className="mx-auto max-w-[1440px] px-4 py-6 lg:px-6"
        onSubmit={submit}
      >
        <fieldset disabled={submitting || Boolean(challenge)} className="min-w-0">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div>
              <Link
                className="text-sm font-bold text-[var(--accent)] hover:underline"
                href={siteId ? `${config.path}/${siteId}` : config.path}
              >
                ← {t("largeProjects.detail.back")}
              </Link>
              <h1 className="mt-2 text-3xl font-black">
                {t(siteId ? "largeProjects.editor.editTitle" : "largeProjects.editor.createTitle", {
                  type: t(`largeProjects.types.${projectType}`),
                })}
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
              <button
                className="button-primary focus-ring"
                disabled={
                  submitting ||
                  conflict ||
                  autoDraft.recovery !== "ready" ||
                  iconUploading ||
                  galleryUploading ||
                  markdownUploading
                }
                type="submit"
              >
                {submitting ? t("mods.submission.actions.submitting") : t("common.save")}
              </button>
            </div>
          </header>
          <ProjectImportState state={importState} />
          {validation.length > 0 && (
            <ul className="mb-4 rounded border border-[var(--red)] p-3" role="alert">
              {validation.map((issue, index) => (
                <li key={index}>
                  <button type="button" className="focus-ring underline" onClick={() => focusIssue(issue)}>
                    {issue.locale} {t(issue.label)}{" "}
                    {issue.field.startsWith("links[") && "#" + (Number(issue.field.slice(6, -1)) + 1)}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <IdentityFields
            {...{
              draft,
              setDraft,
              publicId,
              selectLocale,
              token,
              iconFileId,
              iconPreviewUrl,
              iconUploading,
              setIconCropFile,
            }}
          />

          <FormSection title={t("largeProjects.editor.localizedContent")}>
            <div className="flex flex-wrap gap-2">
              {supportedLocales.map((item) => (
                <button
                  className={`focus-ring rounded-md border px-3 py-2 text-sm font-bold ${selectedLocale === item.code ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)]"}`}
                  key={item.code}
                  aria-pressed={selectedLocale === item.code}
                  type="button"
                  onClick={() => selectLocale(item.code)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("largeProjects.fields.name")}>
                <input
                  className="field"
                  data-field="name"
                  aria-invalid={validation.some((i) => i.field === "name" && i.locale === selectedLocale)}
                  required={selectedLocale === draft.defaultLocale}
                  value={localization.name}
                  onChange={(event) => updateLocalization(setDraft, selectedLocale, { name: event.target.value })}
                />
              </Field>
              <Field label={t("largeProjects.fields.summary")}>
                <textarea
                  className="field min-h-24"
                  data-field="summary"
                  value={localization.summary}
                  onChange={(event) => updateLocalization(setDraft, selectedLocale, { summary: event.target.value })}
                />
              </Field>
            </div>
          </FormSection>

          <ClassificationFields {...{ draft, setDraft, config, keywordsInput, setKeywordsInput }} />

          {projectType === "addon" ? (
            <ParentsFields {...{ draft, setDraft, parentType, setParentType, parentPickerValues, token }} />
          ) : null}
          <FormSection title={t("mods.submission.sections.authors")}>
            <CreatorPicker
              value={draft.authors}
              onChange={(authors: BackendModAuthor[]) => setDraft({ ...draft, authors })}
            />
          </FormSection>
          <FormSection
            field="links"
            title={t("mods.submission.sections.links")}
            description={t("largeProjects.editor.linksRequired")}
          >
            <ModLinkEditor links={draft.links} onChange={(links) => setDraft({ ...draft, links })} />
          </FormSection>
          <FormSection
            title={t("mods.submission.sections.platformIDs")}
            description={t("largeProjects.editor.downloadSourcesHint")}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("mods.submission.fields.curseforgeProjectId")}>
                <input
                  className="field font-mono"
                  value={draft.curseforgeProjectId}
                  onChange={(event) => setDraft({ ...draft, curseforgeProjectId: event.target.value })}
                />
              </Field>
              <Field label={t("mods.submission.fields.modrinthProjectId")}>
                <input
                  className="field font-mono"
                  value={draft.modrinthProjectId}
                  onChange={(event) => setDraft({ ...draft, modrinthProjectId: event.target.value })}
                />
              </Field>
            </div>
          </FormSection>
          <FormSection
            field="body"
            title={t("mods.submission.sections.body")}
            description={t("mods.submission.sections.bodyHint")}
          >
            <div className="overflow-hidden rounded-lg border border-[var(--line)]">
              <ToolsPlayground
                embedded
                onBusyChange={setMarkdownUploading}
                documentId={`simple-project:${projectType}:${siteId || "draft"}:${selectedLocale}:body`}
                editorTitle={`${t("mods.submission.sections.body")} (${selectedLocale})`}
                uploadSource={`simple_project_text:${projectType}:${siteId || "draft"}`}
                value={localization.bodyMarkdown}
                onChange={(bodyMarkdown) => updateLocalization(setDraft, selectedLocale, { bodyMarkdown })}
              />
            </div>
          </FormSection>
          <FormSection field="gallery" title={t("mods.submission.sections.gallery")}>
            <FileDropZone
              accept="image/*"
              disabled={galleryUploading}
              hint={t("mods.submission.hints.galleryDrop")}
              multiple
              title={t("mods.submission.actions.uploadGallery")}
              onFiles={(files) => void uploadGallery(files)}
            />
            <OSSUploadBatchStatus busy={galleryUploading} tasks={galleryUploadTasks} onRetry={retryGalleryUpload} />
            <GalleryEditor
              token={token}
              images={draft.galleryImages}
              onChange={(galleryImages) => setDraft((current) => ({ ...current, galleryImages }))}
            />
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
            <p className="mb-5 rounded-xl border border-[var(--red)] p-4 font-bold text-[var(--red)]" role="alert">
              {message}
            </p>
          ) : null}
          <div className="flex justify-end">
            <button
              className="button-primary focus-ring"
              disabled={
                submitting ||
                conflict ||
                autoDraft.recovery !== "ready" ||
                iconUploading ||
                galleryUploading ||
                markdownUploading
              }
              type="submit"
            >
              {t("common.save")}
            </button>
          </div>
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
    <ReviewLockGate entityType={projectType} publicId={publicId} returnHref={`${config.path}/${siteId}`}>
      {editor}
    </ReviewLockGate>
  ) : (
    editor
  );
}

function localizationFor(draft: SimpleProjectPayload, locale: string): SimpleProjectLocalization {
  return (
    draft.localizations.find((item) => item.locale === locale) || { locale, name: "", summary: "", bodyMarkdown: "" }
  );
}
function updateLocalization(
  setDraft: React.Dispatch<React.SetStateAction<SimpleProjectPayload>>,
  locale: string,
  patch: Partial<SimpleProjectLocalization>,
) {
  setDraft((current) => ({
    ...current,
    localizations: current.localizations.some((item) => item.locale === locale)
      ? current.localizations.map((item) => (item.locale === locale ? { ...item, ...patch } : item))
      : [...current.localizations, { locale, name: "", summary: "", bodyMarkdown: "", ...patch }],
  }));
}
function splitValues(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}
function pickerResourceToParent(resource: CatalogResourceRef, type: ProjectResourceType): SimpleProjectParent {
  return {
    publicId: resource.unresolved ? undefined : resource.publicId,
    type: type as SimpleProjectParent["type"],
    identifier: resource.unresolved ? resource.rawIdentifier || resource.id : undefined,
    name: resource.resolvedName,
    siteId: resource.source?.siteId,
    iconUrl: resource.iconUrl,
    unresolved: resource.unresolved,
  };
}
function parentToPickerResource(parent: SimpleProjectParent): CatalogResourceRef {
  return {
    publicId: parent.publicId || `unresolved:${parent.type}:${parent.identifier}`,
    id: parent.identifier || parent.siteId || parent.name || "",
    registry: parent.type,
    kind: parent.type,
    names: {},
    resolvedName: parent.name,
    iconUrl: parent.iconUrl,
    unresolved: parent.unresolved,
    rawIdentifier: parent.identifier,
    source: parent.siteId
      ? { publicId: parent.publicId || "", siteId: parent.siteId, name: parent.name || parent.siteId }
      : undefined,
  };
}
function OptionGrid({
  field,
  label,
  options,
  values,
  onChange,
}: {
  field: string;
  label: string;
  options: readonly string[];
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset data-field={field} className="mt-5 rounded-xl border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
      <legend className="px-2 font-black">{label}</legend>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {options.map((option) => (
          <label className="flex items-center gap-2 text-sm font-bold" key={option}>
            <input
              type="checkbox"
              checked={values.includes(option)}
              onChange={() =>
                onChange(values.includes(option) ? values.filter((item) => item !== option) : [...values, option])
              }
            />
            {t(`largeProjects.options.${option}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
function ParentList({ parents, onRemove }: { parents: SimpleProjectParent[]; onRemove: (index: number) => void }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {parents.map((parent, index) => (
        <div
          className="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--line)] p-3"
          key={`${parent.type}-${parent.publicId || parent.identifier}-${index}`}
        >
          <span className="grid h-10 w-10 place-items-center rounded bg-[var(--panel-subtle)]">
            {parent.unresolved ? "?" : [...(parent.name || parent.identifier || "R")].slice(0, 2).join("")}
          </span>
          <span className="min-w-0 flex-1">
            <strong className="block truncate">{parent.name || parent.identifier}</strong>
            <small>{t(`largeProjects.types.${parent.type}`)}</small>
          </span>
          <button
            aria-label={`${t("common.delete")} ${parent.name || parent.identifier || ""}`}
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

function IdentityFields({
  draft,
  setDraft,
  publicId,
  selectLocale,
  token,
  iconFileId,
  iconPreviewUrl,
  iconUploading,
  setIconCropFile,
}: DraftFields & {
  publicId: string;
  selectLocale: (locale: Locale) => void;
  token: string;
  iconFileId?: string;
  iconPreviewUrl?: string;
  iconUploading: boolean;
  setIconCropFile: (file: File) => void;
}) {
  const { t } = useI18n();
  return (
    <FormSection title={t("mods.submission.sections.identity")}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("mods.submission.fields.siteId")}>
          <input
            className="field font-mono"
            data-field="siteId"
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
        <Field label={t("mods.submission.fields.abbreviation")}>
          <input
            className="field"
            maxLength={32}
            value={draft.abbreviation}
            onChange={(event) => setDraft({ ...draft, abbreviation: event.target.value })}
          />
        </Field>
        <Field label={t("mods.submission.defaultLocale")}>
          <select
            className="field"
            data-field="defaultLocale"
            value={draft.defaultLocale}
            onChange={(event) => {
              const locale = event.target.value as Locale;
              setDraft({ ...draft, defaultLocale: locale });
              selectLocale(locale);
            }}
          >
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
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
  );
}

function ClassificationFields({
  draft,
  setDraft,
  config,
  keywordsInput,
  setKeywordsInput,
}: DraftFields & {
  config: ReturnType<typeof simpleProjectConfig>;
  keywordsInput: string;
  setKeywordsInput: (keywords: string) => void;
}) {
  const { t } = useI18n();
  return (
    <FormSection field="classification" title={t("mods.submission.sections.classification")}>
      {!!draft.unmappedVersions?.length && (
        <p>
          {t("editorFlow.unmapped")} {draft.unmappedVersions.join(", ")}
        </p>
      )}
      {!!draft.suggestedLoaders?.length && (
        <p>
          {t("editorFlow.suggestions")} {draft.suggestedLoaders.join(", ")}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Field label={t("largeProjects.fields.minecraftVersions")}>
          <div data-field="versions">
            <MinecraftVersionPicker
              values={draft.minecraftVersions}
              onChange={(minecraftVersions) => setDraft({ ...draft, minecraftVersions })}
            />
          </div>
        </Field>
        {config.selector && config.selectorOptions ? (
          <SelectField
            label={t(`largeProjects.fields.${config.selector}`)}
            value={draft[config.selector]}
            options={["", ...config.selectorOptions]}
            optionLabel={(value) => (value ? t(`largeProjects.options.${value}`) : t("mods.detail.notProvided"))}
            onChange={(value) => setDraft({ ...draft, [config.selector!]: value })}
          />
        ) : null}
        <SelectField
          label={t("mods.submission.fields.officialStatus")}
          value={draft.officialStatus}
          options={maintenanceOptions}
          optionLabel={(value) => t(`largeProjects.options.${value}`)}
          onChange={(officialStatus) => setDraft({ ...draft, officialStatus })}
        />
        <SelectField
          label={t("mods.submission.fields.sourceStatus")}
          value={draft.sourceStatus}
          options={sourceOptions}
          optionLabel={(value) => t(`largeProjects.options.${value}`)}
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
      {config.loaders.length ? (
        <OptionGrid
          field="loaders"
          label={t("largeProjects.fields.loaders")}
          options={config.loaders}
          values={draft.loaders}
          onChange={(loaders) => setDraft({ ...draft, loaders })}
        />
      ) : null}
      {config.categories.length ? (
        <OptionGrid
          field="categories"
          label={t("largeProjects.fields.categories")}
          options={config.categories}
          values={draft.categories}
          onChange={(categories) => setDraft({ ...draft, categories })}
        />
      ) : null}
      {config.features.length ? (
        <OptionGrid
          field="features"
          label={t("largeProjects.fields.features")}
          options={config.features}
          values={draft.features}
          onChange={(features) => setDraft({ ...draft, features })}
        />
      ) : null}
      <Field label={t("mods.submission.fields.searchKeywords")}>
        <input className="field" value={keywordsInput} onChange={(event) => setKeywordsInput(event.target.value)} />
      </Field>
    </FormSection>
  );
}

function ParentsFields({
  draft,
  setDraft,
  parentType,
  setParentType,
  parentPickerValues,
  token,
}: DraftFields & {
  parentType: ProjectResourceType;
  setParentType: (type: ProjectResourceType) => void;
  parentPickerValues: CatalogResourceRef[];
  token: string;
}) {
  const { t } = useI18n();
  return (
    <FormSection
      field="parents"
      title={t("largeProjects.fields.parentProjects")}
      description={t("largeProjects.editor.parentProjectsHint")}
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-[240px_1fr]">
        <select
          className="field"
          value={parentType}
          onChange={(event) => setParentType(event.target.value as ProjectResourceType)}
        >
          {(
            ["mod", "modpack", "plugin", "map", "resource_pack", "shader_pack", "datapack"] as ProjectResourceType[]
          ).map((value) => (
            <option key={value} value={value}>
              {t(`largeProjects.types.${value}`)}
            </option>
          ))}
        </select>
        <ModResourceSelectionField
          projectTypes={[parentType]}
          token={token}
          value={parentPickerValues}
          onChange={(resources) =>
            setDraft((current) => ({
              ...current,
              parentProjects: [
                ...current.parentProjects.filter((item) => item.type !== parentType),
                ...resources.map((resource) => pickerResourceToParent(resource, parentType)),
              ],
            }))
          }
        />
      </div>
      <ParentList
        parents={draft.parentProjects}
        onRemove={(index) =>
          setDraft({ ...draft, parentProjects: draft.parentProjects.filter((_, itemIndex) => itemIndex !== index) })
        }
      />
    </FormSection>
  );
}

type DraftFields = {
  draft: SimpleProjectPayload;
  setDraft: React.Dispatch<React.SetStateAction<SimpleProjectPayload>>;
};
type GalleryImages = SimpleProjectPayload["galleryImages"];
function GalleryEditor({
  images,
  token,
  onChange,
}: {
  images: GalleryImages;
  token: string;
  onChange: (images: GalleryImages) => void;
}) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<GalleryImages[number]>();
  const [removed, setRemoved] = useState<{ image: GalleryImages[number]; index: number }[]>([]);
  const last = removed.at(-1);
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        {images.map((image, index) => (
          <article key={image.fileId} className="min-w-0 rounded border border-[var(--line)] p-2">
            <FilePreview
              token={token}
              alt={image.name || image.fileId}
              fileId={image.fileId}
              source={image.url}
              className="h-32 w-full object-contain"
            />
            <button
              className="focus-ring block text-left underline [overflow-wrap:anywhere]"
              type="button"
              onClick={() => setPreview(image)}
            >
              {index + 1}. {image.name || image.fileId}
            </button>
            <button
              className="button-secondary focus-ring"
              type="button"
              onClick={() => {
                setRemoved([...removed, { image, index }]);
                onChange(images.filter((item) => item !== image));
              }}
            >
              {t("common.delete")}
            </button>
          </article>
        ))}
      </div>
      {last && (
        <button
          type="button"
          className="button-secondary focus-ring"
          onClick={() => {
            const next = images.slice();
            if (!next.some((item) => item.fileId === last.image.fileId)) next.splice(last.index, 0, last.image);
            onChange(next);
            setRemoved(removed.slice(0, -1));
          }}
        >
          {t("editorFlow.undoDelete")} {last.image.name}
        </button>
      )}
      {preview && (
        <PickerDialog aria-label={preview.name || preview.fileId} onDismiss={() => setPreview(undefined)}>
          <section className="min-w-0 max-w-4xl bg-[var(--panel)] p-3">
            <button className="button-secondary focus-ring" type="button" onClick={() => setPreview(undefined)}>
              {t("common.close")}
            </button>
            <FilePreview
              token={token}
              fileId={preview.fileId}
              source={preview.url}
              alt={preview.name || preview.fileId}
              className="max-h-[75dvh] w-full object-contain"
            />
          </section>
        </PickerDialog>
      )}
    </>
  );
}
