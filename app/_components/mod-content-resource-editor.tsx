"use client";

import { IconButton } from "./ui/icon-button";
import Link from "next/link";

const imageLimits = { small: 32, large: 128, max: 1024 };

import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { catalogResourceIconURL } from "../_lib/editor-api";
import { useAuthSnapshot } from "../_lib/auth";
import { humanEditProvenance, normalizeContentLanguage, toEditableContentLanguage } from "../_lib/content-language";
import {
  archiveModContentResource,
  createModContentResource,
  loadModContentResource,
  loadModContentSections,
  loadModContentTemplates,
  modContentResourceAssetURL,
  type ModContentEntryField,
  type ModContentEntryType,
  type ModContentLocalization,
  type ModContentSection,
  type ModContentTemplate,
  updateModContentResource,
} from "../_lib/mod-content-api";
import { modExportAssetURL } from "../_lib/mod-export-api";
import { uploadUserFileToOSS, type OSSFileRecord } from "../_lib/oss-upload";
import {
  createOSSUploadBatchTasks,
  hasUnfinishedOSSUploadTasks,
  type OSSUploadBatchTask,
} from "../_lib/oss-upload-batch.mts";
import { changeDefinition, initialDefinition, projectDefinition, visibleEntryGroups } from "../_lib/mod-definition.mts";
import {
  matchesResourceDraft,
  resourceConflict,
  restoreResource,
  resolveRootSection,
  sectionsForRoot,
  resourceEditorEditURL,
  type EditorMode,
  type EditorLocalization,
  type LocalizedFields,
  type ModResourceAutoDraft,
  type ResourceFields,
} from "../_lib/mod-resource-draft.mts";
import { saveUserDraft } from "../_lib/draft-api";
import { newDraftStorageKey } from "../_lib/auto-draft-save-state";
import { DefinitionGroupEditor, DefinitionJSONViewer, type DefinitionGroup } from "./mod-resource-fields";
import { useAutoDraft } from "../_lib/use-auto-draft";
import { supportedLocales, type Locale, useI18n } from "../_lib/i18n-provider";
import { ContentLanguageSwitcher, contentLanguageTabId } from "./editor/content-language-switcher";
import { EditorShell } from "./editor/editor-shell";
import { useEditorWrite } from "./editor/use-editor-write";
import { LootTableVisualEditor } from "./editor/loot-table-visual-editor";
import { ToolsPlayground } from "./tools-playground";
import { SquareImageCropDialog, type SquareCropOutput } from "./square-image-crop-dialog";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { DraftAutosaveStatus, DraftRevisionComparison, OriginalDraftLink } from "./draft-autosave-status";
import { completedIconPair, uploadIconPair } from "./editor/resource-icon-upload";
import { OSSUploadBatchStatus } from "./oss-upload-batch-status";

export function ModContentResourceEditor(props: Parameters<typeof ModContentResourceEditorSession>[0]) {
  const { token, user } = useAuthSnapshot();
  const draft = useSearchParams().get("draft");
  return (
    <ModContentResourceEditorSession
      key={`${draft}:${user?.id || "guest"}:${token || "guest"}:${props.siteId}:${props.mode}:${props.resourceId || ""}:${props.versionId || ""}:${props.sectionId || ""}`}
      {...props}
    />
  );
}

function ModContentResourceEditorSession({
  mode,
  siteId,
  resourceId = "",
  versionId = "",
  sectionId = "",
}: {
  mode: EditorMode;
  siteId: string;
  resourceId?: string;
  versionId?: string;
  sectionId?: string;
}) {
  const router = useRouter();
  const { beginWrite, finishWrite } = useEditorWrite();
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const authenticated = Boolean(token);
  const tokenRef = useRef(token);
  const [initialLocale] = useState<Locale>(() => toEditableContentLanguage(locale) ?? "zh-CN");
  const [selectedLocale, setSelectedLocale] = useState<Locale>(initialLocale);
  const [defaultLocale, setDefaultLocale] = useState<string>(initialLocale);
  const localizationPanelId = useId();
  const [localizations, setLocalizations] = useState<EditorLocalization[]>([emptyLocalization(initialLocale)]);
  const [kindCode, setKindCode] = useState("");
  const [template, setTemplate] = useState<ModContentTemplate>();
  const [entryTypeCode, setEntryTypeCode] = useState("default");
  const [canonicalId, setCanonicalId] = useState("");
  const [{ patch, base: baselineDefinition, effective }, setDefinitionState] =
    useState(() => initialDefinition({}));
  const [activeVersionId, setActiveVersionId] = useState(versionId);
  const [rootSection, setRootSection] = useState<ModContentSection>();
  const [categories, setCategories] = useState<ModContentSection[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState(sectionId);
  const [importGeneration, setImportGeneration] = useState<string>();
  const [publishedRevisionId, setPublishedRevisionId] = useState<string>();
  const [iconSmallFilePublicId, setIconSmallFilePublicId] = useState("");
  const [iconFilePublicId, setIconFilePublicId] = useState("");
  const [renderFilePublicId, setRenderFilePublicId] = useState("");
  const [iconPreview, setIconPreview] = useState("");
  const [renderPreview, setRenderPreview] = useState("");
  const publishedAssets = useRef({ icon: { id: "", url: "" }, render: { id: "", url: "" } });
  const previewRequests = useRef<Partial<Record<"icon" | "render", AbortController>>>({});
  useEffect(() => {
    const requests = previewRequests.current;
    return () => {
      requests.icon?.abort();
      requests.render?.abort();
    };
  }, []);
  const [importedIconPreview, setImportedIconPreview] = useState("");
  const [importedRenderPreview, setImportedRenderPreview] = useState("");
  const [uploadingAsset, setUploadingAsset] = useState<"icon" | "render" | "">("");
  const [iconUploadTasks, setIconUploadTasks] = useState<OSSUploadBatchTask<File, OSSFileRecord>[]>([]);
  const [cropRequest, setCropRequest] = useState<{ file: File }>();
  const [uploadingMarkdownAsset, setUploadingMarkdownAsset] = useState(false);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [invalidDefinitionFields, setInvalidDefinitionFields] = useState<Set<string>>(() => new Set());
  const [submittedPending, setSubmittedPending] = useState<{ id: string }>();
  const [published, setPublished] = useState<ResourceFields>();
  const [originalDraft, setOriginalDraft] = useState<ModResourceAutoDraft>();
  const [comparison, setComparison] = useState<{ payload: ModResourceAutoDraft; fields: ResourceFields }>();
  const byType = useRef(new Map<string, Record<string, unknown>>());
  const [availableRoots, setAvailableRoots] = useState<ModContentSection[]>([]);
  const missingCreateTarget = mode === "create" && (!versionId || !sectionId);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const missingTargetError = useEffectEvent(() => t("modContent.resourceEdit.missingTarget"));
  useEffect(() => {
    if (!ready || missingCreateTarget) return;
    const requestToken = tokenRef.current;
    if (!requestToken) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const [sections, templates, resource] = await Promise.all([
          loadModContentSections(siteId, requestToken, controller.signal),
          loadModContentTemplates(siteId, requestToken, controller.signal),
          mode === "edit"
            ? loadModContentResource(siteId, resourceId, requestToken, controller.signal, versionId)
            : Promise.resolve(undefined),
        ]);
        if (cancelled) return;

        const requestedVersionId = versionId || (resource?.versions.find((item) => item.hasDetail)?.publicId ?? "");
        const resourceVersion =
          resource?.versions.find((item) => item.publicId === requestedVersionId) ||
          resource?.versions.find((item) => item.hasDetail);
        const resourceDetail = resource?.details.find((item) => item.versionPublicId === resourceVersion?.publicId);
        const resolvedVersionId = resourceVersion?.publicId || requestedVersionId;
        setAvailableRoots(
          sections.filter(
            (section) =>
              !section.parentPublicId &&
              section.versionPublicId === resolvedVersionId &&
              (!section.status || section.status === "active"),
          ),
        );
        const resolvedRoot = resolveRootSection(
          sections,
          resourceDetail?.sectionPublicId || sectionId,
          resolvedVersionId,
        );
        const resolvedCategories = resolvedRoot ? sectionsForRoot(sections, resolvedRoot) : [];
        if (
          (sectionId && !resolvedCategories.some((section) => section.publicId === sectionId)) ||
          !resolvedRoot ||
          !resolvedVersionId ||
          (resource && versionId && !resource.versions.some((item) => item.publicId === versionId))
        ) {
          throw new Error(missingTargetError());
        }

        setActiveVersionId(resolvedVersionId || resolvedRoot?.versionPublicId || "");
        setRootSection(resolvedRoot);
        setCategories(resolvedCategories);
        setSelectedSectionId(resourceDetail?.sectionPublicId || sectionId || resolvedRoot?.publicId || "");

        const resolvedTemplate = templates.find((item) => item.publicId === resolvedRoot?.templatePublicId);
        const effectiveTemplate = resolvedTemplate
          ? { ...resolvedTemplate, definition: resolvedRoot?.definition || resolvedTemplate.definition }
          : undefined;
        setTemplate(effectiveTemplate);
        const suggestedKinds = Array.isArray(effectiveTemplate?.definition.resourceKinds)
          ? effectiveTemplate.definition.resourceKinds.filter(
              (item): item is string => typeof item === "string" && Boolean(item.trim()),
            )
          : [];
        if (resource && resourceDetail && resourceVersion) {
          const types = effectiveTemplate?.definition.entryTypes ?? resourceDetail.schemaDefinition?.entryTypes;
          const retainedCode = resourceDetail.entryTypeCode || inferredEntryTypeCode(types, resource.kindCode);
          const storedDefinition = projectDefinition(resourceDetail.definition || {}, types?.find(type => type.code === retainedCode), "display");
          setKindCode(resource.kindCode);
          setEntryTypeCode(retainedCode);
          setCanonicalId(resource.canonicalId);
          setDefinitionState(initialDefinition(storedDefinition));
          setDefaultLocale(normalizeContentLanguage(resourceDetail.defaultLocale) || initialLocale);
          setSelectedLocale(
            bestLocalizationLocale(resourceDetail.localizations, initialLocale, resourceDetail.defaultLocale),
          );
          setLocalizations(
            resourceDetail.localizations.length
              ? resourceDetail.localizations.map(editorLocalization)
              : [emptyLocalization(asEditableLocale(resourceDetail.defaultLocale, initialLocale))],
          );
          setImportGeneration(resourceDetail.importGeneration);
          setPublishedRevisionId(resourceDetail.publishedRevisionId);
          setIconSmallFilePublicId(resourceDetail.iconSmallFilePublicId || "");
          const manualIconId = resourceDetail.iconFilePublicId || resourceVersion.iconFileId || "";
          const manualRenderId = resourceDetail.renderFilePublicId || resourceVersion.renderFileId || "";
          const importedIcon =
            resourceVersion.revisionId && resourceVersion.iconPath
              ? modExportAssetURL(resourceVersion.revisionId, resourceVersion.iconPath)
              : resourceVersion.iconUrl || "";
          const importedRender =
            resourceVersion.revisionId && resourceVersion.previewPath
              ? modExportAssetURL(resourceVersion.revisionId, resourceVersion.previewPath)
              : "";
          setIconFilePublicId(manualIconId);
          setRenderFilePublicId(manualRenderId);
          setImportedIconPreview(importedIcon);
          setImportedRenderPreview(importedRender);
          publishedAssets.current = {
            icon: {
              id: manualIconId,
              url: manualIconId
                ? modContentResourceAssetURL(resourceId, resourceVersion.publicId, "icon")
                : importedIcon,
            },
            render: {
              id: manualRenderId,
              url: manualRenderId
                ? modContentResourceAssetURL(resourceId, resourceVersion.publicId, "render")
                : importedRender,
            },
          };
          setPublished({
            canonicalId: resource.canonicalId,
            kindCode: resource.kindCode,
            entryTypeCode: retainedCode,
            definition: storedDefinition,
            defaultLocale: normalizeContentLanguage(resourceDetail.defaultLocale) || initialLocale,
            iconPair: { small: resourceDetail.iconSmallFilePublicId || "", large: manualIconId },
            renderFilePublicId: manualRenderId,
            localizations: resourceDetail.localizations.length
              ? resourceDetail.localizations.map(editorLocalization)
              : [emptyLocalization(asEditableLocale(resourceDetail.defaultLocale, initialLocale))],
            selectedSectionId: resourceDetail.sectionPublicId || sectionId || resolvedRoot.publicId,
          });
          setIconPreview(publishedAssets.current.icon.url);
          setRenderPreview(publishedAssets.current.render.url);
        } else {
          const initialKind = resource?.kindCode || suggestedKinds[0] || "";
          setPublished({
            canonicalId: resource?.canonicalId || "",
            kindCode: initialKind,
            entryTypeCode: inferredEntryTypeCode(effectiveTemplate?.definition.entryTypes, initialKind),
            definition: {},
            defaultLocale: initialLocale,
            localizations: [emptyLocalization(initialLocale)],
            iconPair: { small: "", large: "" },
            renderFilePublicId: "",
            selectedSectionId: sectionId || resolvedRoot.publicId,
          });
          setCanonicalId(resource?.canonicalId || "");
          setKindCode(initialKind);
          setEntryTypeCode(inferredEntryTypeCode(effectiveTemplate?.definition.entryTypes, initialKind));
          setDefaultLocale(initialLocale);
          setSelectedLocale(initialLocale);
          setLocalizations([emptyLocalization(initialLocale)]);
          setDefinitionState(initialDefinition({}));
        }
        setLoaded(true);
      } catch (cause) {
        if (!cancelled) setError(errorText(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    authenticated,
    initialLocale,
    loadAttempt,
    missingCreateTarget,
    mode,
    ready,
    resourceId,
    sectionId,
    siteId,
    versionId,
  ]);

  useEffect(
    () => () => {
      if (iconPreview.startsWith("blob:")) URL.revokeObjectURL(iconPreview);
    },
    [iconPreview],
  );
  useEffect(
    () => () => {
      if (renderPreview.startsWith("blob:")) URL.revokeObjectURL(renderPreview);
    },
    [renderPreview],
  );

  const fields = localizationFields(localizations, selectedLocale);
  const entryTypes = useMemo(() => {
    const types = compatibleEntryTypes(template?.definition.entryTypes);
    const retained = mode === "edit" ? published?.entryTypeCode : "";
    if (!retained || types.some((type) => type.code === retained)) return types;
    const original = template?.definition.entryTypes?.find((type) => type.code === retained);
    return [...types, original || { code: retained, names: {}, groups: [], enabled: false }];
  }, [template, mode, published]);
  const selectedEntryType = entryTypes.find((item) => item.code === entryTypeCode);
  const effectiveEntryTypeCode = entryTypeCode;
  const definition = useMemo(() => projectDefinition(patch, selectedEntryType, "write"), [patch, selectedEntryType]);
  const effectiveDefinition = useMemo(() => projectDefinition(effective, selectedEntryType, "display"), [effective, selectedEntryType]);
  const protectedFields = useMemo(() => selectedEntryType?.groups.flatMap(group => group.fields)
    .filter(field => field.enabled === false || field.editable === false).map(field => field.code) ?? [], [selectedEntryType]);
  const templateKindCodes = template?.definition.resourceKinds || [];
  const definitionGroups = useMemo(
    () => (selectedEntryType ? groupsForEntryType(selectedEntryType, locale) : []),
    [locale, selectedEntryType],
  );
  const handleStructuredDefinitionChange = useCallback((value: Record<string, unknown>, key?: string) => {
    setDefinitionState((current) => changeDefinition(current, value, key));
  }, []);
  const handleDefinitionFieldValidity = useCallback((fieldId: string, valid: boolean) => {
    setInvalidDefinitionFields((current) => {
      const invalid = !valid;
      if (current.has(fieldId) === invalid) return current;
      const next = new Set(current);
      if (valid) next.delete(fieldId);
      else next.add(fieldId);
      return next;
    });
  }, []);
  const handleLootTableValidity = useCallback(
    (editorID: string, valid: boolean) => {
      handleDefinitionFieldValidity(`loot:${editorID}`, valid);
    },
    [handleDefinitionFieldValidity],
  );
  const backHref = rootSection
    ? `/mods/${encodeURIComponent(siteId)}/data/sections/${encodeURIComponent(rootSection.publicId)}`
    : `/mods/${encodeURIComponent(siteId)}`;
  const detailHref = resourceId
    ? `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}?version=${encodeURIComponent(activeVersionId)}&section=${encodeURIComponent(rootSection?.publicId || sectionId)}`
    : backHref;
  const draftValue: ModResourceAutoDraft = {
    baseline: mode === "edit" ? published : undefined,
    publishedRevisionId,
    importGeneration,
    activeVersionId,
    canonicalId,
    defaultLocale,
    definition,
    entryTypeCode,
    iconFilePublicId,
    iconSmallFilePublicId,
    kindCode,
    localizations,
    reason,
    renderFilePublicId,
    selectedSectionId,
  };
  function restoreAssetPreview(kind: "icon" | "render", id: string) {
    previewRequests.current[kind]?.abort();
    const setPreview = kind === "icon" ? setIconPreview : setRenderPreview;
    const original = publishedAssets.current[kind];
    if (!id) {
      setPreview(kind === "icon" ? importedIconPreview : importedRenderPreview);
      return;
    }
    if (id === original.id) {
      setPreview(original.url);
      return;
    }
    setPreview("");
    const controller = new AbortController();
    previewRequests.current[kind] = controller;
    void apiRequest<{ url: string }>(
      "/api/v1/users/me/files/presign",
      {
        method: "POST",
        body: JSON.stringify({ fileId: id }),
        signal: controller.signal,
      },
      token,
    )
      .then((result) => {
        if (!controller.signal.aborted) setPreview(catalogResourceIconURL(result.url));
      })
      .catch(() => {
        /* The card identifies the selected file when the owner cannot preview it. */
      });
  }
  const resourceDraftKey = `mod-resource:${siteId}:${mode}:${resourceId || `${versionId}:${sectionId}`}`;
  const draftKey = mode === "edit" ? `${resourceDraftKey}:${activeVersionId}` : resourceDraftKey;
  function applyFields(fields: ResourceFields) {
    byType.current.clear();
    setCanonicalId(fields.canonicalId);
    setKindCode(fields.kindCode);
    setDefaultLocale(fields.defaultLocale);
    setEntryTypeCode(fields.entryTypeCode);
    setDefinitionState(initialDefinition(baselineDefinition, fields.definition));
    setLocalizations(fields.localizations);
    setSelectedLocale(asEditableLocale(fields.defaultLocale, initialLocale));
    setSelectedSectionId(
      categories.some((section) => section.publicId === fields.selectedSectionId) ? fields.selectedSectionId : "",
    );
    setIconSmallFilePublicId(fields.iconPair.small);
    setIconFilePublicId(fields.iconPair.large);
    setRenderFilePublicId(fields.renderFilePublicId);
    restoreAssetPreview("icon", fields.iconPair.large);
    restoreAssetPreview("render", fields.renderFilePublicId);
    setComparison(undefined);
  }
  const editUrl = resourceEditorEditURL(
    mode,
    siteId,
    resourceId,
    activeVersionId,
    sectionId || rootSection?.publicId || "",
  );
  const autoDraft = useAutoDraft({
    draftKey,
    matchesStoredDraft: (storedKey, payload) =>
      matchesResourceDraft(storedKey, payload, mode, siteId, activeVersionId, resourceId, categories) &&
      (mode === "create" ||
        (payload.canonicalId === published?.canonicalId && payload.kindCode === published.kindCode)),
    projectKey: `mod:${siteId}`,
    editUrl,
    enabled: ready && Boolean(token) && loaded && !loading && !missingCreateTarget,
    kind: "mod_resource",
    title:
      fields.name.trim() ||
      canonicalId.trim() ||
      t(mode === "create" ? "modContent.sectionActions.addTitle" : "modContent.resourceEdit.title"),
    token,
    value: comparison?.payload ?? draftValue,
    onRestore: (stored) => {
      if (!published) return;
      const typeFor = (code: string) => template?.definition.entryTypes?.find(type => type.code === code);
      const payload = {
        ...stored,
        definition: projectDefinition(stored.definition, typeFor(stored.entryTypeCode), "write"),
        baseline: stored.baseline && {
          ...stored.baseline,
          definition: projectDefinition(stored.baseline.definition, typeFor(stored.baseline.entryTypeCode), "display"),
        },
      };
      const restored = restoreResource(payload, published);
      if (restored.incomplete) setError(t("editorFlow.iconPair"));
      setReason(payload.reason);
      if (mode === "edit" && resourceConflict(payload, publishedRevisionId, importGeneration)) {
        setComparison({ payload, fields: restored.fields });
      } else applyFields(restored.fields);
    },
  });
  const recovering = autoDraft.recovery !== "ready" || Boolean(autoDraft.restoreChoice || comparison);
  const canSubmit = Boolean(
    token &&
    loaded &&
    kindCode.trim() &&
    !recovering &&
    selectedEntryType &&
    effectiveEntryTypeCode.trim() &&
    canonicalId.trim() &&
    activeVersionId &&
    categories.some((section) => section.publicId === selectedSectionId) &&
    !uploadingAsset &&
    !hasUnfinishedOSSUploadTasks(iconUploadTasks) &&
    !uploadingMarkdownAsset &&
    !busy &&
    !deleting &&
    !submittedPending &&
    invalidDefinitionFields.size === 0 &&
    localizationFields(localizations, defaultLocale).name.trim(),
  );

  function updateLocalization(patch: Partial<LocalizedFields>) {
    setLocalizations((current) => upsertLocalization(current, selectedLocale, patch));
  }

  function chooseDefaultLocale(next: Locale) {
    setDefaultLocale(next);
    setSelectedLocale(next);
    setLocalizations((current) => (findLocalization(current, next) ? current : [...current, emptyLocalization(next)]));
  }

  function requestAssetUpload(assetKind: "icon" | "render", file: File) {
    if (uploadingAsset || busy) return;
    if (!file.type.startsWith("image/")) {
      setError(t("resourceEditor.imageOnly"));
      return;
    }
    if (file.size > 16 * 1024 * 1024) {
      setError(t("resourceEditor.imageTooLarge"));
      return;
    }
    setError("");
    if (assetKind === "render") {
      if (file.type !== "image/png") {
        setError(t("resourceEditor.renderPNGOnly"));
        return;
      }
      void uploadRenderAsset(file);
      return;
    }
    setCropRequest({ file });
  }

  async function uploadCroppedIcon(output: SquareCropOutput) {
    if (!token || uploadingAsset || busy) {
      URL.revokeObjectURL(output.previewUrl);
      return;
    }
    setError("");
    const icon32 = output.files.get(imageLimits.small);
    const icon128 = output.files.get(imageLimits.large);
    if (!icon32 || !icon128) {
      URL.revokeObjectURL(output.previewUrl);
      setError(t("resourceEditor.cropFailed"));
      return;
    }
    const request = beginWrite();
    if (!request) {
      URL.revokeObjectURL(output.previewUrl);
      return;
    }
    URL.revokeObjectURL(output.previewUrl);
    const tasks = createOSSUploadBatchTasks<File, OSSFileRecord>([icon32, icon128], {
      capacity: 2,
      capacityError: t("resourceEditor.cropFailed"),
      identity: (_file, index) => (index === 0 ? "icon-32" : "icon-128"),
      validate: () => "",
    });
    await processIconUploadTasks(tasks, undefined, request);
  }

  async function processIconUploadTasks(
    tasks: OSSUploadBatchTask<File, OSSFileRecord>[],
    retryKey?: string,
    request = beginWrite(),
  ) {
    if (!request) return;
    setUploadingAsset("icon");
    setError("");
    try {
      const result = await uploadIconPair(tasks, siteId, kindCode, token, request.signal, setIconUploadTasks, retryKey);
      const pair = completedIconPair(result);
      if (pair && !request.signal.aborted) {
        previewRequests.current.icon?.abort();
        setIconSmallFilePublicId(pair.small);
        setIconFilePublicId(pair.large);
        setIconPreview(URL.createObjectURL(pair.file));
      }
      const failed = result.find((task) => task.stage === "failed");
      if (failed && !request.signal.aborted) setError(failed.error || t("resourceEditor.uploadFailed"));
    } finally {
      if (finishWrite(request)) setUploadingAsset("");
    }
  }

  async function uploadRenderAsset(file: File) {
    if (!token || uploadingAsset || busy) return;
    const request = beginWrite();
    if (!request) return;
    setUploadingAsset("render");
    setError("");
    const previewURL = URL.createObjectURL(file);
    try {
      const uploaded = await uploadUserFileToOSS(
        file,
        token,
        `mod_resource:${siteId}:${kindCode.trim() || "resource"}:render`,
        undefined,
        request.signal,
      );
      request.signal.throwIfAborted();
      setRenderFilePublicId(uploaded.id);
      previewRequests.current.render?.abort();
      setRenderPreview(previewURL);
    } catch (cause) {
      URL.revokeObjectURL(previewURL);
      if (!request.signal.aborted) setError(errorText(cause));
    } finally {
      if (finishWrite(request)) setUploadingAsset("");
    }
  }

  async function save() {
    if (!canSubmit || !token) {
      setError(t("resourceEditor.validationRequired"));
      return;
    }
    const request = beginWrite();
    if (!request) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = {
        kindCode: kindCode.trim(),
        canonicalId: canonicalId.trim(),
        versionPublicId: activeVersionId,
        ...(selectedSectionId ? { sectionPublicId: selectedSectionId } : {}),
        entryTypeCode: effectiveEntryTypeCode,
        defaultLocale,
        definition,
        iconSmallFilePublicId,
        iconFilePublicId,
        renderFilePublicId,
        localizations: localizationPayload(localizations),
        reason:
          reason.trim() ||
          t(mode === "create" ? "modContent.sectionActions.addReason" : "modContent.resourceEdit.reason"),
      };
      const result =
        mode === "create"
          ? await createModContentResource(siteId, payload, token, request.signal)
          : await updateModContentResource(
              siteId,
              resourceId,
              {
                ...payload,
                resourcePublicId: resourceId,
                baseRevisionId: publishedRevisionId,
                baseImportGeneration: importGeneration,
              },
              token,
              request.signal,
            );
      if (request.signal.aborted) return;
      const nextResourceId = mode === "create" ? result.publicId : resourceId;
      const targetUrl = `/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(nextResourceId)}?version=${encodeURIComponent(activeVersionId)}&section=${encodeURIComponent(rootSection?.publicId || sectionId)}`;
      await autoDraft
        .completeDraft({
          projectKey: `mod:${siteId}`,
          projectTitle: siteId,
          targetUrl,
          changeRequestId: result.changeRequestId,
        })
        .catch(() => {
          if (!request.signal.aborted) window.alert(t("drafts.completionFailed"));
        });
      if (request.signal.aborted) return;
      setMessage(t(result.reviewStatus === "pending" ? "modContent.reviewPending" : "modContent.saved"));
      if (result.reviewStatus === "pending") setSubmittedPending({ id: result.changeRequestId });
      if (result.reviewStatus === "approved") {
        router.push(targetUrl);
        router.refresh();
      }
    } catch (cause) {
      if (!request.signal.aborted) setError(errorText(cause));
    } finally {
      if (finishWrite(request)) setBusy(false);
    }
  }

  async function archive() {
    if (
      recovering ||
      mode !== "edit" ||
      !token ||
      !resourceId ||
      !activeVersionId ||
      busy ||
      deleting ||
      submittedPending
    )
      return;
    if (!window.confirm(t("resourceEditor.archiveConfirm"))) return;
    const request = beginWrite();
    if (!request) return;
    setDeleting(true);
    setError("");
    setMessage("");
    try {
      const result = await archiveModContentResource(siteId, resourceId, activeVersionId, token, request.signal);
      if (request.signal.aborted) return;
      await autoDraft
        .completeDraft({
          projectKey: `mod:${siteId}`,
          projectTitle: siteId,
          targetUrl: backHref,
          changeRequestId: result.changeRequestId,
        })
        .catch(() => {
          if (!request.signal.aborted) window.alert(t("drafts.completionFailed"));
        });
      if (request.signal.aborted) return;
      setMessage(t(result.reviewStatus === "pending" ? "modContent.reviewPending" : "modContent.saved"));
      if (result.reviewStatus === "pending") setSubmittedPending({ id: result.changeRequestId });
      else {
        router.push(backHref);
        router.refresh();
      }
    } catch (cause) {
      if (!request.signal.aborted) setError(errorText(cause));
    } finally {
      if (finishWrite(request)) setDeleting(false);
    }
  }

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!user || !token)
    return (
      <LoginRequiredState
        nextPath={mode === "edit" ? `/mods/${siteId}/resources/${resourceId}/edit` : `/mods/${siteId}/resources/new`}
        description={t("catalogEditor.loginRequired")}
      />
    );
  if (missingCreateTarget) return <PageFeedback title={t("modContent.resourceEdit.missingTarget")} />;
  if (loading) return <PageFeedback title={t("common.loading")} />;
  if (submittedPending)
    return (
      <PageFeedback
        title={t("modContent.reviewPending")}
        description={t("editorFlow.reviewId") + " " + submittedPending.id}
        action={
          <div className="grid gap-3">
            <Link className="button-secondary focus-ring" href="/user?section=drafts">
              {t("interaction.backDrafts")}
            </Link>
            <button
              type="button"
              className="button-secondary focus-ring"
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                const request = beginWrite();
                if (!request) return;
                setBusy(true);
                try {
                  const copy = await saveUserDraft(
                    {
                      draftKey: newDraftStorageKey(draftKey),
                      projectKey: "mod:" + siteId,
                      editUrl,
                      kind: "mod_resource",
                      title: fields.name || canonicalId,
                      payload: draftValue,
                      generation: 1,
                      baseRevision: 0,
                      clientSequence: 1,
                    },
                    token,
                  );
                  if (!request.signal.aborted) router.push(editUrl + "&draft=" + encodeURIComponent(copy.id));
                } catch (cause) {
                  if (!request.signal.aborted) {
                    setError(errorText(cause));
                    setBusy(false);
                  }
                } finally {
                  finishWrite(request);
                }
              }}
            >
              {t("editorFlow.copyDraft")}
            </button>
            {error && <p role="alert">{error}</p>}
          </div>
        }
      />
    );
  if (comparison && published)
    return (
      <main className="mx-auto max-w-5xl px-4">
        <DraftRevisionComparison
          draft={comparison.fields}
          snapshot={published}
          original={comparison.payload.baseline}
          onConfirm={(fields) => {
            setOriginalDraft(comparison.payload);
            applyFields(fields);
          }}
        />
      </main>
    );
  if (!loaded)
    return (
      <PageFeedback
        title={t("modContent.resourceEdit.title")}
        description={error}
        tone="danger"
        action={
          <div className="grid gap-2">
            <button
              className="button-secondary focus-ring"
              type="button"
              onClick={() => setLoadAttempt((attempt) => attempt + 1)}
            >
              {t("common.retry")}
            </button>
            {availableRoots.map((root) => (
              <a
                key={root.publicId}
                className="focus-ring underline"
                href={resourceEditorEditURL(mode, siteId, resourceId, root.versionPublicId, root.publicId)}
              >
                {t("editorFlow.selectSection")} · {localizedSectionName(root, locale)}
              </a>
            ))}
          </div>
        }
      />
    );

  return (
    <EditorShell
      onInputCapture={autoDraft.markEdited}
      aside={
        <EditorAside
          activeVersionId={activeVersionId}
          defaultLocale={defaultLocale}
          reason={reason}
          onDefaultLocale={chooseDefaultLocale}
          onReason={setReason}
        />
      }
      backHref={backHref}
      busy={busy || Boolean(uploadingAsset) || uploadingMarkdownAsset}
      canDelete={mode === "edit" && !recovering && !submittedPending}
      canSubmit={canSubmit}
      cancelHref={mode === "edit" ? detailHref : backHref}
      deleting={deleting}
      description={t(mode === "create" ? "modContent.sectionActions.addHint" : "modContent.resourceEdit.hint")}
      languageSwitcher={
        <ContentLanguageSwitcher defaultLocale={defaultLocale}
          disabled={busy || deleting || Boolean(uploadingAsset) || uploadingMarkdownAsset}
          panelId={localizationPanelId}
          value={selectedLocale}
          versions={localizations}
          onChange={setSelectedLocale}
        />
      }
      mode={mode}
      statusMessage={
        <>
          {originalDraft && <OriginalDraftLink draft={originalDraft} />}
          <DraftAutosaveStatus
            delay={autoDraft.delay} retry={autoDraft.retry}
            error={autoDraft.error}
            savedAt={autoDraft.savedAt}
            status={autoDraft.status}
            restoreChoice={autoDraft.restoreChoice}
          />
          {autoDraft.recovery === "failed" && (
            <button type="button" className="button-secondary focus-ring" onClick={autoDraft.continuePublished}>
              {t("editorFlow.continuePublished")}
            </button>
          )}
          {invalidDefinitionFields.size > 0 && (
            <button
              type="button"
              className="focus-ring underline"
              onClick={() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()}
            >
              {t("editorFlow.invalidFields", { count: invalidDefinitionFields.size })}
            </button>
          )}
          {error ? (
            <p className="rounded-lg border border-[var(--red)] p-3 font-bold text-[var(--red)]" role="alert">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 font-bold">{message}</p>
          ) : null}
        </>
      }
      title={t(mode === "create" ? "modContent.sectionActions.addTitle" : "modContent.resourceEdit.title")}
      onDelete={archive}
      onSubmit={save}
    >
      <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
        <h2 className="text-xl font-bold">{t("catalogEditor.invariantFields")}</h2>
        <div className="mt-4 grid gap-4">
          <label className="grid gap-2 font-bold">
            <span>{t("resourceEditor.entryType")}</span>
            <select
              className="field"
              value={selectedEntryType?.code || entryTypeCode}
              onChange={(event) => {
                const nextCode = event.target.value;
                const nextType = entryTypes.find((item) => item.code === nextCode);
                if (selectedEntryType && nextType) {
                  const migrated =
                    byType.current.get(nextCode) ??
                    migrateEntryTypeDefinition(effectiveDefinition, selectedEntryType, nextType);
                  const removed = Object.keys(effectiveDefinition).filter(
                    (key) =>
                      !Object.hasOwn(migrated, key) ||
                      JSON.stringify(effectiveDefinition[key]) !== JSON.stringify(migrated[key]),
                  );
                  if (
                    removed.length &&
                    !window.confirm(
                      t("editorFlow.migration") +
                        "\n" +
                        removed.map((key) => key + " = " + JSON.stringify(effectiveDefinition[key])).join("\n"),
                    )
                  )
                    return;
                  byType.current.set(entryTypeCode, effectiveDefinition);
                  setDefinitionState(initialDefinition(baselineDefinition, migrated));
                }
                setEntryTypeCode(nextCode);
                // Template fields change with the entry type. The loot editor stays mounted.
                setInvalidDefinitionFields((current) => new Set([...current].filter((id) => id.startsWith("loot:"))));
              }}
            >
              {!selectedEntryType && (
                <option value={entryTypeCode} disabled>
                  {entryTypeCode} · {t("editorFlow.invalid")}
                </option>
              )}
              {entryTypes.map((item) => (
                <option key={item.code} value={item.code}>
                  {localizedSchemaName(item.names, locale, item.code)}
                  {item.enabled === false ? " · " + t("editorFlow.retired") : ""}
                </option>
              ))}
            </select>
            <small className="font-normal text-[var(--muted)]">
              {t("resourceEditor.identityKind")}: {localizedResourceKind(kindCode, locale)}
            </small>
            {mode === "create" && templateKindCodes.length > 1 ? (
              <select
                aria-label={t("resourceEditor.identityKind")}
                className="field"
                value={kindCode}
                onChange={(event) => {
                  if (
                    (iconFilePublicId || renderFilePublicId || iconUploadTasks.length) &&
                    !window.confirm(t("common.discardChangesConfirm"))
                  )
                    return;
                  setIconFilePublicId("");
                  setIconSmallFilePublicId("");
                  setRenderFilePublicId("");
                  setIconUploadTasks([]);
                  restoreAssetPreview("icon", "");
                  restoreAssetPreview("render", "");
                  setKindCode(event.target.value);
                }}
              >
                {templateKindCodes.map((item) => (
                  <option key={item} value={item}>
                    {localizedResourceKind(item, locale)}
                  </option>
                ))}
              </select>
            ) : null}
          </label>
          <label className="grid gap-2 font-bold">
            <span>{t("modContent.sectionActions.resourceId")}</span>
            <input
              className="field font-mono"
              disabled={mode === "edit"}
              placeholder="examplemod:resource_id"
              value={canonicalId}
              onChange={(event) => setCanonicalId(event.target.value)}
            />
          </label>
          <label className="grid gap-2 font-bold md:col-span-2">
            <span>{t("modContent.sectionActions.category")}</span>
            <select
              className="field"
              disabled={!categories.length}
              value={selectedSectionId}
              onChange={(event) => setSelectedSectionId(event.target.value)}
            >
              {!selectedSectionId && <option value="">{t("editorFlow.selectSection")}</option>}
              {categories.map((category, index) => (
                <option key={category.publicId} value={category.publicId}>
                  {index === 0 ? t("modContent.sectionActions.rootCategory") : localizedSectionName(category, locale)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section
        aria-labelledby={contentLanguageTabId(localizationPanelId, selectedLocale)}
        className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5"
        id={localizationPanelId}
        role="tabpanel"
        tabIndex={0}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">{t("catalogEditor.localizedFields")}</h2>
          <code className="rounded bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold">{selectedLocale}</code>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="grid gap-2 font-bold">
            <span>{t("modContent.sectionActions.name")}</span>
            <input
              className="field"
              value={fields.name}
              onChange={(event) => updateLocalization({ name: event.target.value })}
            />
          </label>
        </div>
      </section>

      <ResourceAssetPanel
        iconPreview={iconPreview}
        iconFileId={iconFilePublicId}
        renderPreview={renderPreview}
        renderFileId={renderFilePublicId}
        uploading={uploadingAsset}
        onClear={(assetKind) => {
          previewRequests.current[assetKind]?.abort();
          if (assetKind === "icon") {
            setIconUploadTasks([]);
            setIconSmallFilePublicId("");
            setIconFilePublicId("");
            setIconPreview(importedIconPreview);
          } else {
            setRenderFilePublicId("");
            setRenderPreview(importedRenderPreview);
          }
        }}
        onUpload={requestAssetUpload}
      />
      {hasUnfinishedOSSUploadTasks(iconUploadTasks) && !uploadingAsset && (
        <button
          className="button-secondary focus-ring"
          type="button"
          onClick={() => {
            setIconUploadTasks([]);
            setError("");
          }}
        >
          {t("editorFlow.keepIcon")}
        </button>
      )}
      <OSSUploadBatchStatus
        busy={uploadingAsset === "icon"}
        tasks={iconUploadTasks}
        onRetry={(key) => void processIconUploadTasks(iconUploadTasks, key)}
      />

      {kindCode === "minecraft.loot_table" ? (
        <LootTableVisualEditor
          protectedFields={protectedFields}
          definition={effectiveDefinition}
          token={token}
          onChange={handleStructuredDefinitionChange}
          onValidityChange={handleLootTableValidity}
        />
      ) : null}

      {definitionGroups.map((group) => (
        <DefinitionGroupEditor
          definition={effectiveDefinition}
          group={group}
          key={entryTypeCode + group.titleKey}
          token={token}
          onChange={handleStructuredDefinitionChange}
          onValidityChange={handleDefinitionFieldValidity}
        />
      ))}

      {kindCode !== "minecraft.loot_table" ? <DefinitionJSONViewer definition={effectiveDefinition} /> : null}

      <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
        <h2 id="mod-content-resource-editor-heading" className="mb-3 text-xl font-bold">{t("modContent.sectionActions.content")} ({selectedLocale})</h2>
        <ToolsPlayground
          embedded
          documentId={`mod-content:${siteId}:${resourceId || "staging"}:${selectedLocale}:content`}
          labelledBy="mod-content-resource-editor-heading"
          uploadSource={`mod_text:${siteId}:${resourceId || "staging"}`}
          value={fields.contentMarkdown}
          onBusyChange={setUploadingMarkdownAsset}
          onChange={(contentMarkdown) => updateLocalization({ contentMarkdown })}
        />
      </section>
      <SquareImageCropDialog
        file={cropRequest?.file}
        minimumSize={imageLimits.large}
        outputSizes={[imageLimits.small, imageLimits.large]}
        onCancel={() => setCropRequest(undefined)}
        onConfirm={(output) => {
          setCropRequest(undefined);
          void uploadCroppedIcon(output);
        }}
      />
    </EditorShell>
  );
}

function ResourceAssetPanel({
  iconFileId,
  iconPreview,
  renderFileId,
  renderPreview,
  uploading,
  onClear,
  onUpload,
}: {
  iconFileId: string;
  iconPreview: string;
  renderFileId: string;
  renderPreview: string;
  uploading: "icon" | "render" | "";
  onClear: (kind: "icon" | "render") => void;
  onUpload: (kind: "icon" | "render", file: File) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <h2 className="text-xl font-bold">{t("resourceEditor.assetsTitle")}</h2>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("resourceEditor.assetsDescription", imageLimits)}</p>
      <p className="text-sm leading-6 text-[var(--muted)]">{t("resourceEditor.renderHint", imageLimits)}</p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <AssetUploadCard
          emptyText={
            iconFileId ? t("resourceEditor.assetUnavailable", { id: iconFileId }) : t("resourceEditor.iconEmpty")
          }
          canClear={Boolean(iconFileId)}
          disabled={Boolean(uploading)}
          kind="icon"
          label={t("resourceEditor.icon")}
          preview={iconPreview}
          uploading={uploading === "icon"}
          onClear={onClear}
          onUpload={onUpload}
        />
        <AssetUploadCard
          emptyText={
            renderFileId ? t("resourceEditor.assetUnavailable", { id: renderFileId }) : t("resourceEditor.renderEmpty")
          }
          canClear={Boolean(renderFileId)}
          disabled={Boolean(uploading)}
          kind="render"
          label={t("resourceEditor.render")}
          preview={renderPreview}
          uploading={uploading === "render"}
          onClear={onClear}
          onUpload={onUpload}
        />
      </div>
    </section>
  );
}

function AssetUploadCard({
  canClear,
  disabled,
  emptyText,
  kind,
  label,
  preview,
  uploading,
  onClear,
  onUpload,
}: {
  canClear: boolean;
  disabled: boolean;
  emptyText: string;
  kind: "icon" | "render";
  label: string;
  preview: string;
  uploading: boolean;
  onClear: (kind: "icon" | "render") => void;
  onUpload: (kind: "icon" | "render", file: File) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-36 items-center gap-4 rounded-lg border border-dashed border-[var(--line)] bg-[var(--panel-subtle)] p-4">
      {preview ? (
        <Image
          unoptimized
          alt=""
          className="h-24 w-24 shrink-0 object-contain [image-rendering:pixelated]"
          height={96}
          src={preview}
          width={96}
        />
      ) : (
        <span className="grid h-24 w-24 shrink-0 place-items-center rounded bg-[var(--panel)] px-2 text-center text-xs font-bold text-[var(--muted)]">
          {emptyText}
        </span>
      )}
      <div className="min-w-0">
        <strong className="block">{label}</strong>
        <div className="mt-3 flex flex-wrap gap-2">
          <label
            className={`button-secondary focus-ring cursor-pointer ${disabled ? "pointer-events-none opacity-60" : ""}`}
          >
            <span>{uploading ? t("resourceEditor.uploading") : t("resourceEditor.upload")}</span>
            <input
              accept={kind === "render" ? "image/png" : "image/png,image/webp,image/jpeg"}
              className="sr-only"
              disabled={disabled}
              type="file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void onUpload(kind, file);
              }}
            />
          </label>
          {canClear ? (
            <IconButton icon="trash" tone="danger" label={t("common.delete")} disabled={disabled}
              onClick={() => window.confirm(t("editorFlow.confirmDelete")) && onClear(kind)} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function EditorAside({
  activeVersionId,
  defaultLocale,
  reason,
  onDefaultLocale,
  onReason,
}: {
  activeVersionId: string;
  defaultLocale: string;
  reason: string;
  onDefaultLocale: (locale: Locale) => void;
  onReason: (reason: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
        <h2 className="font-bold">{t("catalogEditor.publishSettings")}</h2>
        <label className="mt-4 grid gap-2 text-sm font-bold">
          <span>{t("catalogEditor.defaultLocale")}</span>
          <select
            className="field"
            value={defaultLocale}
            onChange={(event) => onDefaultLocale(event.target.value as Locale)}
          >
            {!supportedLocales.some(
              (item) => normalizeContentLanguage(item.code) === normalizeContentLanguage(defaultLocale),
            ) ? (
              <option value={defaultLocale}>{defaultLocale}</option>
            ) : null}
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-4 grid gap-2 text-sm font-bold">
          <span>{t("modContent.reason")}</span>
          <textarea className="field min-h-24" value={reason} onChange={(event) => onReason(event.target.value)} />
        </label>
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">{t("catalogEditor.reviewHint")}</p>
      </section>
      <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
        <h2 className="font-bold">{t("mods.detail.dataVersion")}</h2>
        <code className="mt-3 block break-all rounded bg-[var(--panel-subtle)] p-2 text-xs">{activeVersionId}</code>
      </section>
    </div>
  );
}

function compatibleEntryTypes(entryTypes: ModContentEntryType[] | undefined) {
  const values =
    Array.isArray(entryTypes) && entryTypes.length
      ? entryTypes.filter((entryType) => entryType.enabled !== false)
      : [{ code: "default", names: { "en-US": "Default", "zh-CN": "默认", "zh-TW": "預設" }, groups: [] }];
  return values;
}

function inferredEntryTypeCode(entryTypes: ModContentEntryType[] | undefined, kindCode: string) {
  const compatible = compatibleEntryTypes(entryTypes);
  const explicit = compatible.find(
    (item) => item.code !== "default" && item.kindCodes?.some((kind) => kind.toLowerCase() === kindCode.toLowerCase()),
  );
  const specific = compatible.filter((item) => item.code !== "default");
  return (
    explicit?.code ||
    (specific.length === 1 ? specific[0].code : "") ||
    compatible.find((item) => item.code === "default")?.code ||
    compatible[0]?.code ||
    "default"
  );
}

function migrateEntryTypeDefinition(
  source: Record<string, unknown>,
  currentType: ModContentEntryType,
  nextType: ModContentEntryType,
) {
  const currentFields = new Map(
    visibleEntryGroups(currentType).flatMap((group) => group.fields).map((field) => [field.code, field]),
  );
  const result: Record<string, unknown> = {};
  for (const nextField of visibleEntryGroups(nextType).flatMap((group) => group.fields)) {
    const currentField = currentFields.get(nextField.code);
    if (!currentField || nextField.editable === false || entryFieldStorageSignature(currentField) !== entryFieldStorageSignature(nextField)) continue;
    if (
      Object.prototype.hasOwnProperty.call(source, nextField.code) &&
      source[nextField.code] !== null &&
      source[nextField.code] !== undefined
    ) {
      Object.defineProperty(result, nextField.code, { value: source[nextField.code], enumerable: true });
    }
  }
  return result;
}

function entryFieldStorageSignature(field: ModContentEntryField) {
  return [field.type, field.referenceKind || "", field.referenceRegistry || ""].join("\u0000");
}

function groupsForEntryType(entryType: ModContentEntryType, locale: string): DefinitionGroup[] {
  return visibleEntryGroups(entryType).map((group) => ({
    title: localizedSchemaName(group.names, locale, group.code),
    titleKey: `entry-type:${entryType.code}:${group.code}`,
    description: localizedSchemaName(group.descriptions || {}, locale, ""),
    descriptionKey: "",
    fields: group.fields.map((field) => ({
      editable: field.editable !== false,
      label: localizedSchemaName(field.names, locale, field.code),
      labelKey: `entry-field:${entryType.code}:${group.code}:${field.code}`,
      kind: field.type,
      format: field.format,
      // Database documents use stable field codes. paths are importer aliases.
      paths: [[field.code]],
      referenceKind: field.referenceKind,
      referenceRegistry: field.referenceRegistry,
    })),
  }));
}

function localizedSchemaName(names: Record<string, string>, locale: string, fallback: string) {
  const normalized = normalizeContentLanguage(locale);
  return (
    names[locale] ||
    names[normalized] ||
    names[normalized === "zh-CN" ? "zh-TW" : normalized === "zh-TW" ? "zh-CN" : ""] ||
    names["en-US"] ||
    Object.values(names).find(Boolean) ||
    fallback
  );
}

function localizedResourceKind(kindCode: string, locale: string) {
  const chineseTraditional = normalizeContentLanguage(locale) === "zh-TW";
  const labels: Record<string, [string, string, string]> = {
    "minecraft.block": ["Block resource", "方块资源", "方塊資源"],
    "minecraft.item": ["Item resource", "物品资源", "物品資源"],
    "minecraft.fluid": ["Fluid resource", "流体资源", "流體資源"],
    "minecraft.entity_type": ["Entity resource", "生物资源", "生物資源"],
    "minecraft.enchantment": ["Enchantment resource", "附魔资源", "附魔資源"],
    "minecraft.mob_effect": ["Potion-effect resource", "药水效果资源", "藥水效果資源"],
    "minecraft.potion": ["Potion resource", "药水资源", "藥水資源"],
    "mod.skill": ["Skill resource", "技能资源", "技能資源"],
  };
  const label = labels[kindCode];
  if (!label) return kindCode;
  if (normalizeContentLanguage(locale).startsWith("zh")) return label[chineseTraditional ? 2 : 1];
  return label[0];
}

function editorLocalization(value: ModContentLocalization & { provenance?: string }): EditorLocalization {
  const provenance =
    value.provenance === "ai" || value.provenance === "human_corrected" || value.provenance === "import"
      ? value.provenance
      : "human";
  return {
    locale: normalizeContentLanguage(value.locale),
    fields: { name: value.name, summary: value.summary, contentMarkdown: value.contentMarkdown },
    provenance,
    reviewStatus: "approved",
    editable: true,
  };
}

function emptyLocalization(locale: Locale): EditorLocalization {
  return {
    locale,
    fields: { name: "", contentMarkdown: "" },
    provenance: "human",
    reviewStatus: "draft",
    editable: true,
  };
}

function findLocalization(values: EditorLocalization[], locale: string) {
  const normalized = normalizeContentLanguage(locale);
  return values.find((item) => normalizeContentLanguage(item.locale) === normalized);
}

function localizationFields(values: EditorLocalization[], locale: string): LocalizedFields {
  return findLocalization(values, locale)?.fields || { name: "", contentMarkdown: "" };
}

function upsertLocalization(values: EditorLocalization[], locale: Locale, patch: Partial<LocalizedFields>) {
  const current = findLocalization(values, locale);
  const next: EditorLocalization = {
    ...(current || emptyLocalization(locale)),
    locale,
    fields: { ...(current?.fields || emptyLocalization(locale).fields), ...patch },
    provenance: humanEditProvenance(current?.provenance),
    reviewStatus: "draft",
    editable: true,
  };
  return current ? values.map((item) => (item === current ? next : item)) : [...values, next];
}

function localizationPayload(values: EditorLocalization[]): ModContentLocalization[] {
  return values
    .filter((item) => item.fields.name.trim() || item.fields.summary || item.fields.contentMarkdown.trim())
    .map((item) => ({
      locale: normalizeContentLanguage(item.locale),
      name: item.fields.name.trim(),
      summary: item.fields.summary ?? "",
      contentMarkdown: item.fields.contentMarkdown,
    }));
}

function bestLocalizationLocale(values: ModContentLocalization[], preferred: string, defaultLocale: string): Locale {
  const candidates = [preferred, defaultLocale, values[0]?.locale];
  for (const candidate of candidates) {
    const editable = candidate ? toEditableContentLanguage(candidate) : undefined;
    if (editable && values.some((item) => normalizeContentLanguage(item.locale) === editable)) return editable;
  }
  return asEditableLocale(defaultLocale, "zh-CN");
}

function asEditableLocale(value: string, fallback: Locale): Locale {
  return toEditableContentLanguage(value) ?? fallback;
}

function localizedSectionName(section: ModContentSection, locale: string) {
  const normalized = normalizeContentLanguage(locale);
  return (
    section.localizations.find((item) => normalizeContentLanguage(item.locale) === normalized)?.name ||
    section.localizations.find(
      (item) => normalizeContentLanguage(item.locale) === normalizeContentLanguage(section.defaultLocale),
    )?.name ||
    section.localizations[0]?.name ||
    section.publicId
  );
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}
