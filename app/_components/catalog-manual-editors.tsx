"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  archiveCatalogRecipeType,
  archiveCatalogTag,
  type CatalogEditorLocalization,
  type CatalogLocalizationPayload,
  createCatalogRecipeType,
  createCatalogTag,
  loadCatalogRecipeTypeForEditing,
  loadCatalogTagForEditing,
  updateCatalogRecipeType,
  updateCatalogTag,
} from "../_lib/catalog-editor-api";
import { catalogResourceKindCodes, createCatalogResource } from "../_lib/catalog-resource-api";
import {
  createEmptyLocalizedContent,
  dirtyLocalizedContent,
  editableContentLanguages,
  ensureLocalizedContent,
  findLocalizationVersion,
  updateLocalizedContent,
  toEditableContentLanguage,
} from "../_lib/content-language";
import type { CatalogResourceRef, EditResult, LocalizedContentFields, ReviewStatus } from "../_lib/editor-types";
import Link from "next/link";
import { apiRequest } from "../_lib/api";
import { FilePreview } from "./editor/file-preview";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { type Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { EditorShell } from "./editor/editor-shell";
import { ResourcePickerDialog } from "./editor/resource-picker-dialog";
import { ReviewStatusPanel } from "./editor/review-status-panel";
import { SelectedResourceList } from "./editor/selected-resource-list";
import { ToolsPlayground } from "./tools-playground";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

type EditorMode = "create" | "edit";

type ManualProps = { mode: EditorMode; publicId?: string };

export function CatalogTagEditor(props: ManualProps) {
  return <CatalogSession kind="tag" {...props} />;
}
export function CatalogRecipeTypeEditor(props: ManualProps) {
  return <CatalogSession kind="recipeType" {...props} />;
}
function CatalogSession(props: ManualProps & { kind: "tag" | "recipeType" }) {
  const { generation, user } = useAuthSnapshot();
  const { t } = useI18n();
  if (user && !hasPermission(user, "content.write")) return <PageFeedback title={t("editorFlow.writeDenied")} tone="danger" />;
  return (
    <CatalogDocumentEditor
      key={JSON.stringify([generation, user?.id, props.kind, props.mode, props.publicId])}
      {...props}
    />
  );
}

function CatalogDocumentEditor({ mode, publicId = "", kind }: ManualProps & { kind: "tag" | "recipeType" }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const tag = kind === "tag";
  const path = tag ? "/mods-tag" : "/recipe-types";
  const [initialLocale] = useState<Locale>(() => toEditableContentLanguage(locale) ?? "zh-CN");
  const [loaded, setLoaded] = useState(mode === "create");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const state = useCatalogEditorState(mode, initialLocale);
  const {
    loadDocument,
    setError,
    setLoading,
    fields,
    selectedLocale,
    defaultLocale,
    reviewStatus,
    result,
    reason,
    publishedRevisionId,
  } = state;
  const [registry, setRegistry] = useState("minecraft:item");
  const [canonicalId, setCanonicalId] = useState("");
  const [definition, setDefinition] = useState<Record<string, unknown>>({});
  const [templateCount, setTemplateCount] = useState<number>();
  const [maxMembers, setMaxMembers] = useState(131072);
  const [membersBaseline, setMembersBaseline] = useState("");
  const [resources, setResources] = useState<CatalogResourceRef[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const resourceLabel = t(tag ? "catalogEditor.members" : "catalogEditor.catalysts");
  useEffect(() => {
    if (mode !== "edit" || !publicId || !token) return;
    const controller = new AbortController();
    const load = tag ? loadCatalogTagForEditing : loadCatalogRecipeTypeForEditing;
    load(publicId, token, initialLocale, controller.signal)
      .then((document) => {
        if (controller.signal.aborted) return;
        loadDocument(document, toEditableContentLanguage(document.defaultLocale) ?? initialLocale);
        setCanonicalId(document.canonicalId);
        if ("registry" in document) {
          setRegistry(document.registry);
          setMaxMembers(document.maxEditableMembers ?? 131072);
          setMembersBaseline(document.membersBaseline);
          setResources(document.members);
        } else {
          setDefinition(document.definition);
          setResources(document.catalysts);
          setTemplateCount(document.templateCount);
        }
        setLoaded(true);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorText(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [initialLocale, loadAttempt, loadDocument, mode, publicId, setError, setLoading, tag, token]);

  const valid = !!(
    token && hasPermission(user, "content.write") && (!tag || resources.length <= maxMembers) &&
    loaded &&
    canonicalId.trim() &&
    (!tag || registry.trim()) &&
    state.canSubmit &&
    !state.markdownUploading
  );
  async function save() {
    if (!valid) return;
    await state.runSave(async () => {
      const common = {
        ...(mode === "edit" ? { baseRevisionId: publishedRevisionId } : {}),
        reason: reason.trim(),
        defaultLocale,
        localizations: state.buildLocalizationPayload(),
        canonicalId: canonicalId.trim(),
      };
      const ids = resources.map((resource) => resource.publicId);
      if (tag) {
        const payload = {
          ...common,
          registry: registry.trim(),
          memberResourcePublicIds: ids,
          ...(mode === "edit" ? { membersBaseline } : {}),
        };
        return mode === "create" ? createCatalogTag(payload, token) : updateCatalogTag(publicId, payload, token);
      }
      const payload = { ...common, definition, catalystResourcePublicIds: ids };
      return mode === "create"
        ? createCatalogRecipeType(payload, token)
        : updateCatalogRecipeType(publicId, payload, token);
    });
  }
  const archive = () =>
    state.runArchive(t("catalogEditor.archiveConfirm"), () =>
      (tag ? archiveCatalogTag : archiveCatalogRecipeType)(publicId, publishedRevisionId, reason.trim(), token),
    );
  const nextPath = path + "?editor=" + mode + (publicId ? "&publicId=" + encodeURIComponent(publicId) : "");
  if (!ready || !user || state.loading)
    return <CatalogEditorGate loading={!ready || (!!user && state.loading)} nextPath={nextPath} />;
  if (!loaded)
    return (
      <PageFeedback
        title={t("catalogEditor.loadFailed")}
        description={state.error}
        tone="danger"
        action={
          <button
            className="button-secondary focus-ring"
            type="button"
            onClick={() => {
              setLoading(true);
              setLoadAttempt((n) => n + 1);
            }}
          >
            {t("common.retry")}
          </button>
        }
      />
    );
  if (state.finished || reviewStatus === "pending" || (tag && result?.reviewStatus === "approved"))
    return <CatalogReceipt state={state} path={path} editPath={nextPath} />;
  return (
    <>
      <EditorShell
        backHref={path}
        mode={mode}
        busy={state.busy}
        deleting={state.deleting}
        canDelete={mode === "edit" && !state.markdownUploading}
        canSubmit={valid}
        title={t("catalogEditor." + kind + (mode === "create" ? "Create" : "Edit"))}
        description={t("catalogEditor." + kind + "Description")}
        languageSwitcher={
          <ContentLanguageSwitcher defaultLocale={defaultLocale}
            value={selectedLocale}
            versions={state.versions}
            onChange={state.setSelectedLocale}
            labels={{ title: t("catalogEditor.editLanguage") }}
          />
        }
        reviewPanel={
          <ReviewStatusPanel
            result={result}
            status={result ? undefined : reviewStatus}
            note={result ? reviewMessage(result, t) : undefined}
          />
        }
        statusMessage={state.error ? <CatalogEditorError text={state.error} /> : null}
        aside={
          <CatalogEditorAside
            defaultLocale={defaultLocale}
            reason={reason}
            resourceCount={resources.length}
            resourceLabel={resourceLabel}
            templateCount={templateCount}
            onDefaultLocale={state.chooseDefaultLocale}
            onReason={state.setReason}
          />
        }
        labels={{
          back: t(tag ? "globalCatalog.backToTags" : "globalCatalog.backToRecipeTypes"),
          delete: t("catalogEditor.archive"),
          deleting: t("catalogEditor.archiving"),
        }}
        onDelete={archive}
        onSubmit={save}
      >
        <InvariantPanel>
          {tag && (
            <label className="grid gap-2 font-bold">
              {t("catalogEditor.registry")}
              <input
                className="field font-mono"
                disabled={mode === "edit"}
                value={registry}
                onChange={(event) => setRegistry(event.target.value)}
              />
            </label>
          )}
          <label className="grid gap-2 font-bold">
            {t("catalogEditor.canonicalId")}
            <input
              className="field font-mono"
              disabled={mode === "edit"}
              placeholder={tag ? "forge:ingots/iron" : "minecraft:crafting"}
              value={canonicalId}
              onChange={(event) => setCanonicalId(event.target.value)}
            />
            <small className="font-normal text-[var(--muted)]">{t("catalogEditor.invariantHint")}</small>
          </label>
        </InvariantPanel>
        <LocalizedFieldsPanel fields={fields} locale={selectedLocale} onChange={state.updateFields} />
        <ResourceSelectionPanel
          count={resources.length}
          items={resources}
          title={resourceLabel}
          onChoose={() => setPickerOpen(true)}
          onRemove={(resource) =>
            setResources((current) => current.filter((item) => item.publicId !== resource.publicId))
          }
        />
        <MarkdownContentPanel
          documentId={["catalog-" + (tag ? "tag" : "recipe-type"), publicId || "draft", selectedLocale, "content"].join(
            ":",
          )}
          fields={fields}
          locale={selectedLocale}
          onChange={state.updateFields}
          onBusyChange={state.setMarkdownUploading}
        />
      </EditorShell>
      <ResourcePickerDialog
        multiple
        open={pickerOpen}
        token={token}
        value={resources}
        labels={{
          title: t(tag ? "catalogEditor.memberPickerTitle" : "catalogEditor.catalystPickerTitle"),
          description: t(tag ? "catalogEditor.memberPickerDescription" : "catalogEditor.catalystPickerDescription"),
          searchPlaceholder: t("catalogEditor.resourceSearch"),
          empty: t("catalogEditor.noResources"),
          selected: t("catalogEditor.selectedResources"),
          remove: t("catalogEditor.removeResource"),
        }}
        onClose={() => setPickerOpen(false)}
        onConfirm={(items) => {
          setResources(items);
          setPickerOpen(false);
        }}
      />
    </>
  );
}

function CatalogReceipt({
  state,
  path,
  editPath,
}: {
  state: ReturnType<typeof useCatalogEditorState>;
  path: string;
  editPath: string;
}) {
  const { t } = useI18n();
  const { result, reviewStatus } = state;
  return (
    <main className="mx-auto grid max-w-3xl gap-4 p-5">
      <ReviewStatusPanel
        result={result}
        status={result ? undefined : reviewStatus}
        note={result ? reviewMessage(result, t) : t("catalogEditor.existingReviewPending")}
      />
      <Link href={path} className="button-secondary focus-ring">
        {t("common.previous")}
      </Link>
      <button type="button" className="button-primary focus-ring" onClick={() => window.location.assign(editPath)}>
        {t(editPath.includes("editor=create") ? "common.create" : "common.edit")}
      </button>
    </main>
  );
}

type PersonalFile = { id: string; originalName: string; contentType: string; canDownload: boolean };
function CatalogFileField({
  token,
  label,
  value,
  onChange,
}: {
  token: string;
  label: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<PersonalFile[]>([]);
  const [page, setPage] = useState({ cursor: "", more: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function more() {
    if (busy || !page.more) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ limit: "50", ...(page.cursor ? { cursor: page.cursor } : {}) });
      const data = await apiRequest<{ items: PersonalFile[]; hasMore: boolean; nextCursor: string }>(
        "/api/v1/users/me/files?" + query,
        { signal: controller.signal },
        token,
      );
      if (controller.signal.aborted) return;
      setFiles((current) => [
        ...current,
        ...data.items.filter((item) => item.canDownload && /^image\/(png|webp|jpeg|gif)$/i.test(item.contentType)),
      ]);
      setPage({ cursor: data.nextCursor, more: data.hasMore });
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorText(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <label className="grid gap-2 font-bold">
        {label}
        <input className="field font-mono" value={value} onChange={(event) => onChange(event.target.value)} />
      </label>
      <button
        type="button"
        className="button-secondary focus-ring"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open && !files.length) void more();
        }}
      >
        {t("editorFlow.fileSelect")}
      </button>
      {open && (
        <div className="grid max-h-48 gap-1 overflow-y-auto">
          {files.map((file) => (
            <button
              type="button"
              className="focus-ring break-all text-left underline"
              key={file.id}
              onClick={() => {
                onChange(file.id);
                setOpen(false);
              }}
            >
              {file.originalName}
            </button>
          ))}
          {error && <p role="alert">{error}</p>}
          {busy ? (
            <p role="status">{t("common.loading")}</p>
          ) : page.more ? (
            <button type="button" onClick={() => void more()}>
              {t(error ? "common.retry" : "common.next")}
            </button>
          ) : (
            !files.length && t("resourceEditor.empty")
          )}
        </div>
      )}
      {value.trim() && (
        <FilePreview token={token} fileId={value.trim()} alt={label} className="h-24 w-24 object-contain" />
      )}
    </div>
  );
}

export function CatalogResourceCreateEditor(props: { basePath: string }) {
  const { generation, user } = useAuthSnapshot();
  const { t } = useI18n();
  if (user && !hasPermission(user, "content.write")) return <PageFeedback title={t("editorFlow.writeDenied")} tone="danger" />;
  return <CatalogResourceCreateSession key={`${generation}:${user?.id || "guest"}`} {...props} />;
}

function CatalogResourceCreateSession({ basePath }: { basePath: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [initialLocale] = useState<Locale>(() => toEditableContentLanguage(locale) ?? "zh-CN");
  const state = useCatalogEditorState("create", initialLocale);
  const [kindCode, setKindCode] = useState("minecraft.item");
  const [canonicalId, setCanonicalId] = useState("");
  const [definition, setDefinition] = useState("{}");
  const [iconFileId, setIconFileId] = useState("");
  const [renderFileId, setRenderFileId] = useState("");

  const parsed = useMemo(() => {
    try {
      const data: unknown = JSON.parse(definition);
      if (data && !Array.isArray(data) && typeof data === "object") return { value: data as Record<string, unknown> };
    } catch (error) {
      const position = /position (\d+)/.exec(errorText(error));
      const offset = position ? Number(position[1]) : definition.length;
      const lines = definition.slice(0, offset).split("\n");
      return { line: lines.length, column: (lines.at(-1)?.length || 0) + 1, offset };
    }
    return {};
  }, [definition]);
  const valid = Boolean(
    token &&
    hasPermission(user, "content.write") &&
    parsed.value &&
    kindCode.trim() &&
    canonicalId.trim() &&
    state.canSubmit,
  );
  async function save() {
    if (!valid || !parsed.value) return;
    const object = parsed.value;
    await state.runSave(() =>
      createCatalogResource(
        {
          reason: state.reason.trim(),
          defaultLocale: state.defaultLocale,
          localizations: state.buildLocalizationPayload(),
          kindCode: kindCode.trim(),
          canonicalId: canonicalId.trim(),
          definition: object,
          ...(iconFileId.trim() ? { iconFileId: iconFileId.trim() } : {}),
          ...(renderFileId.trim() ? { renderFileId: renderFileId.trim() } : {}),
        },
        token,
      ),
    );
  }
  const nextPath = `${basePath}?editor=create`;
  if (!ready) return <CatalogEditorGate loading nextPath={nextPath} />;
  if (!user) return <CatalogEditorGate nextPath={nextPath} />;
  if (!hasPermission(user, "content.write"))
    return (
      <PageFeedback
        title={t("editorFlow.writeDenied")}
        tone="danger"
        action={<Link href={basePath}>{t("common.previous")}</Link>}
      />
    );
  if (state.finished || state.reviewStatus === "pending")
    return <CatalogReceipt state={state} path={basePath} editPath={nextPath} />;
  return (
    <EditorShell
      mode="create"
      title={t("catalogEditor.resourceCreate")}
      description={t("catalogEditor.resourceDescription")}
      backHref={basePath}
      busy={state.busy}
      canSubmit={valid && !state.markdownUploading}
      languageSwitcher={
        <ContentLanguageSwitcher defaultLocale={state.defaultLocale}
          value={state.selectedLocale}
          versions={state.versions}
          onChange={state.setSelectedLocale}
          labels={{ title: t("catalogEditor.editLanguage") }}
        />
      }
      reviewPanel={
        <ReviewStatusPanel
          result={state.result}
          status={state.result ? undefined : state.reviewStatus}
          note={state.result ? reviewMessage(state.result, t) : undefined}
        />
      }
      statusMessage={state.error ? <CatalogEditorError text={state.error} /> : null}
      aside={
        <CatalogEditorAside
          defaultLocale={state.defaultLocale}
          reason={state.reason}
          resourceCount={undefined}
          resourceLabel=""
          onDefaultLocale={state.chooseDefaultLocale}
          onReason={state.setReason}
        />
      }
      labels={{ back: t("resourceEditor.back") }}
      onSubmit={save}
    >
      <InvariantPanel>
        <label className="grid gap-2 font-bold">
          <span>{t("resourceEditor.kind")}</span>
          <input
            className="field font-mono"
            list="manual-resource-kinds"
            value={kindCode}
            onChange={(event) => setKindCode(event.target.value)}
          />
          <datalist id="manual-resource-kinds">
            {catalogResourceKindCodes.map((code) => (
              <option key={code} value={code} />
            ))}
          </datalist>
        </label>
        <label className="grid gap-2 font-bold">
          <span>{t("catalogEditor.canonicalId")}</span>
          <input
            className="field font-mono"
            value={canonicalId}
            onChange={(event) => setCanonicalId(event.target.value)}
          />
        </label>
      </InvariantPanel>
      <LocalizedFieldsPanel fields={state.fields} locale={state.selectedLocale} onChange={state.updateFields} />
      <section className="rounded-lg border border-[var(--line)] p-5">
        <label className="grid gap-2 font-bold">
          <span>{t("catalogEditor.resourceDefinition")}</span>
          <textarea
            aria-label={t("catalogEditor.resourceDefinition")}
            className="field min-h-40 font-mono"
            id="resource-definition"
            aria-invalid={!parsed.value}
            value={definition}
            onChange={(event) => setDefinition(event.target.value)}
          />
        </label>
        {!parsed.value && (
          <button
            type="button"
            className="focus-ring underline"
            onClick={() => {
              const area = document.querySelector<HTMLTextAreaElement>("#resource-definition");
              area?.focus();
              area?.setSelectionRange(parsed.offset || 0, (parsed.offset || 0) + 1);
            }}
          >
            {t("catalogEditor.definitionObjectRequired")}{" "}
            {parsed.line && t("editorFlow.jsonError", { line: parsed.line, column: parsed.column })}
          </button>
        )}
      </section>
      <section className="grid gap-4 rounded-lg border border-[var(--line)] p-5 md:grid-cols-2">
        <CatalogFileField
          token={token}
          label={t("catalogEditor.iconFileId")}
          value={iconFileId}
          onChange={setIconFileId}
        />
        <CatalogFileField
          token={token}
          label={t("catalogEditor.renderFileId")}
          value={renderFileId}
          onChange={setRenderFileId}
        />
      </section>
      <MarkdownContentPanel
        documentId={`catalog-resource:draft:${state.selectedLocale}:content`}
        fields={state.fields}
        locale={state.selectedLocale}
        onChange={state.updateFields}
        onBusyChange={state.setMarkdownUploading}
      />
    </EditorShell>
  );
}

function useCatalogEditorState(mode: EditorMode, initialLocale: Locale) {
  const [selectedLocale, setSelectedLocale] = useState<Locale>(initialLocale);
  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialLocale);
  const [versions, setVersions] = useState<CatalogEditorLocalization[]>(() => [
    createEmptyLocalizedContent(initialLocale),
  ]);
  const [baseline, setBaseline] = useState(versions);
  const dirtyLocales = useMemo(() => dirtyLocalizedContent(versions, baseline), [versions, baseline]);
  const [publishedRevisionId, setPublishedRevisionId] = useState<string>();
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>();
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(mode === "edit");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [markdownUploading, setMarkdownUploading] = useState(false);
  const mutationInFlight = useRef(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<EditResult>();

  const loadDocument = useCallback(
    (
      document: {
        localizations: CatalogEditorLocalization[];
        publishedRevisionId?: string;
        reviewStatus: ReviewStatus;
      },
      nextDefault: Locale,
    ) => {
      const nextVersions = document.localizations.length
        ? document.localizations
        : [createEmptyLocalizedContent(nextDefault)];
      setDefaultLocale(nextDefault);
      setSelectedLocale(findBestEditorLocale(nextVersions, initialLocale, nextDefault));
      setVersions(nextVersions);
      setBaseline(nextVersions);
      setPublishedRevisionId(document.publishedRevisionId);
      setReviewStatus(document.reviewStatus === "approved" ? undefined : document.reviewStatus);
      setError("");
    },
    [initialLocale],
  );

  const fields =
    findLocalizationVersion(versions, selectedLocale)?.fields ?? createEmptyLocalizedContent(selectedLocale).fields;
  const canSubmit = hasDefaultLocalization(versions, defaultLocale) && !finished && reviewStatus !== "pending";

  function updateFields(patch: Partial<LocalizedContentFields>) {
    setVersions((current) => updateLocalizedContent(current, selectedLocale, patch, { humanEdit: true }));
  }

  function chooseDefaultLocale(next: Locale) {
    setDefaultLocale(next);
    setSelectedLocale(next);
    setVersions((current) => ensureLocalizedContent(current, next));
  }

  function buildLocalizationPayload() {
    const locales = mode === "create" ? new Set([...dirtyLocales, defaultLocale]) : dirtyLocales;
    return localizationPayload(versions, locales);
  }

  async function runSave(operation: () => Promise<EditResult>) {
    if (finished || reviewStatus === "pending" || mutationInFlight.current || markdownUploading) return;
    mutationInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await operation();
      setResult(next);
      setReviewStatus(next.reviewStatus);
      setFinished(mode === "create" || next.reviewStatus === "pending");
      if (next.reviewStatus === "approved") {
        setBaseline(versions);
        if (next.revisionId) setPublishedRevisionId(next.revisionId);
      }
    } catch (reasonValue) {
      setError(errorText(reasonValue));
    } finally {
      mutationInFlight.current = false;
      setBusy(false);
    }
  }

  async function runArchive(confirmMessage: string, operation: () => Promise<EditResult>) {
    if (mutationInFlight.current || markdownUploading || !window.confirm(confirmMessage)) return;
    mutationInFlight.current = true;
    setDeleting(true);
    setError("");
    try {
      const next = await operation();
      setResult(next);
      setReviewStatus(next.reviewStatus);
      setFinished(true);
    } catch (reasonValue) {
      setError(errorText(reasonValue));
    } finally {
      mutationInFlight.current = false;
      setDeleting(false);
    }
  }

  return {
    selectedLocale,
    setSelectedLocale,
    defaultLocale,
    versions,
    publishedRevisionId,
    reviewStatus,
    reason,
    setReason,
    loading,
    setLoading,
    busy,
    deleting,
    markdownUploading,
    setMarkdownUploading,
    finished,
    error,
    setError,
    result,
    fields,
    canSubmit,
    loadDocument,
    updateFields,
    chooseDefaultLocale,
    buildLocalizationPayload,
    runSave,
    runArchive,
  };
}

function InvariantPanel({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <h2 className="text-xl font-bold">{t("catalogEditor.invariantFields")}</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2">{children}</div>
    </section>
  );
}

function LocalizedFieldsPanel({
  fields,
  locale,
  onChange,
}: {
  fields: LocalizedContentFields;
  locale: Locale;
  onChange: (patch: Partial<LocalizedContentFields>) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{t("catalogEditor.localizedFields")}</h2>
        <code className="rounded bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold">{locale}</code>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <label className="grid gap-2 font-bold">
          <span>{t("catalogEditor.localizedName")}</span>
          <input className="field" value={fields.name} onChange={(event) => onChange({ name: event.target.value })} />
        </label>
        <label className="grid gap-2 font-bold">
          <span>{t("catalogEditor.summary")}</span>
          <textarea
            className="field min-h-24"
            value={fields.summary}
            onChange={(event) => onChange({ summary: event.target.value })}
          />
        </label>
      </div>
    </section>
  );
}

function MarkdownContentPanel({
  documentId,
  fields,
  locale,
  onChange,
  onBusyChange,
}: {
  documentId: string;
  fields: LocalizedContentFields;
  locale: Locale;
  onChange: (patch: Partial<LocalizedContentFields>) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <h2 id="catalog-manual-editors-heading" className="mb-3 text-xl font-bold">{t("catalogEditor.contentMarkdown")} ({locale})</h2>
        <ToolsPlayground
        embedded
        documentId={documentId}
        labelledBy="catalog-manual-editors-heading"
        onBusyChange={onBusyChange}
        value={fields.contentMarkdown}
        onChange={(value) => onChange({ contentMarkdown: value })}
      />
    </section>
  );
}

function ResourceSelectionPanel({
  count,
  items,
  title,
  onChoose,
  onRemove,
}: {
  count: number;
  items: CatalogResourceRef[];
  title: string;
  onChoose: () => void;
  onRemove: (resource: CatalogResourceRef) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{title}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("catalogEditor.resourceCount", { count })}</p>
        </div>
        <button className="button-secondary focus-ring" type="button" onClick={onChoose}>
          {t("catalogEditor.chooseResources")}
        </button>
      </div>
      <div className="mt-4">
        <SelectedResourceList
          items={items}
          labels={{ empty: t("catalogEditor.noSelectedResources"), remove: t("catalogEditor.removeResource") }}
          onRemove={onRemove}
        />
      </div>
    </section>
  );
}

function CatalogEditorAside({
  defaultLocale,
  reason,
  resourceCount,
  resourceLabel,
  templateCount,
  onDefaultLocale,
  onReason,
}: {
  defaultLocale: Locale;
  reason: string;
  resourceCount: number | undefined;
  resourceLabel: string;
  templateCount?: number;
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
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-4 grid gap-2 text-sm font-bold">
          <span>{t("catalogEditor.changeReason")}</span>
          <textarea
            className="field min-h-24"
            placeholder={t("catalogEditor.changeReasonPlaceholder")}
            value={reason}
            onChange={(event) => onReason(event.target.value)}
          />
        </label>
        <p className="mt-3 text-xs leading-5 text-[var(--muted)]">{t("catalogEditor.reviewHint")}</p>
      </section>
      {typeof resourceCount === "number" ? (
        <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
          <h2 className="font-bold">{t("catalogEditor.currentScope")}</h2>
          <dl className="mt-3 grid gap-3 text-sm">
            <div>
              <dt className="text-[var(--muted)]">{resourceLabel}</dt>
              <dd className="mt-1 text-2xl font-bold">{resourceCount}</dd>
            </div>
            {typeof templateCount === "number" ? (
              <div>
                <dt className="text-[var(--muted)]">{t("catalogEditor.templates")}</dt>
                <dd className="mt-1 text-2xl font-bold">{templateCount}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      ) : null}
    </div>
  );
}

function CatalogEditorGate({ loading = false, nextPath }: { loading?: boolean; nextPath: string }) {
  const { t } = useI18n();
  return loading ? (
    <PageFeedback title={t("common.loading")} />
  ) : (
    <LoginRequiredState nextPath={nextPath} description={t("catalogEditor.loginRequired")} />
  );
}

function CatalogEditorError({ text }: { text: string }) {
  return (
    <p
      className="rounded-lg border border-[var(--red)] bg-[color-mix(in_srgb,var(--red)_7%,transparent)] p-3 font-bold text-[var(--red)]"
      role="alert"
    >
      {text}
    </p>
  );
}

function hasDefaultLocalization(versions: CatalogEditorLocalization[], defaultLocale: Locale) {
  return Boolean(findLocalizationVersion(versions, defaultLocale)?.fields.name.trim());
}

function localizationPayload(
  versions: CatalogEditorLocalization[],
  locales: ReadonlySet<string>,
): CatalogLocalizationPayload[] {
  return versions
    .filter((version) => {
      const locale = toEditableContentLanguage(version.locale);
      return Boolean(locale && editableContentLanguages.includes(locale) && locales.has(locale));
    })
    .map((version) => ({
      locale: version.locale,
      name: version.fields.name.trim(),
      summary: version.fields.summary.trim(),
      contentMarkdown: version.fields.contentMarkdown,
    }));
}

function findBestEditorLocale(versions: CatalogEditorLocalization[], preferred: Locale, defaultLocale: Locale): Locale {
  if (findLocalizationVersion(versions, preferred)) return preferred;
  if (findLocalizationVersion(versions, defaultLocale)) return defaultLocale;
  return toEditableContentLanguage(versions[0]?.locale) ?? preferred;
}

function reviewMessage(result: EditResult, t: (key: string, params?: Record<string, string | number>) => string) {
  return t(
    result.reviewStatus === "approved"
      ? "catalogEditor.savedApproved"
      : result.reviewStatus === "rejected"
        ? "catalogEditor.savedRejected"
        : "catalogEditor.savedPending",
  );
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}
