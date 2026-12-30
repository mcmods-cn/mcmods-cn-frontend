"use client";

import { projectTextOverflow } from "../_lib/project-text-limits.mts";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { API_BASE_URL, apiRequest, ApiError } from "../_lib/api";
import { projectFieldLabel, projectIssue, type ProjectIssue } from "../_lib/project-submission.mts";
import { useReviewSubmit } from "./editor/use-review-submit";
import {
  reconcileConditions,
  githubRepository,
  sitePattern,
  unsupportedConditions,
} from "../_lib/mod-editor-rules.mts";
import { useProjectImport } from "./editor/use-project-import";
import { ModCreateAccess, ProjectReviewNotice } from "./mod-create-access";
import {
  ModIdentifierEditor,
  ReadOnlyIncomingRelationshipGroups,
  RelationshipGroupEditor,
} from "./editor/mod-relationships";
import { CompatibilityEditor, fallbackMinecraftConfig, ModLinkEditor } from "./editor/project-fields";
import { canCreateMod, retryAuthentication, useAuthSnapshot } from "../_lib/auth";
import {
  BackendModAuthor,
  BackendModLocalization,
  BackendModRecord,
  BackendModRevision,
  CreateModPayload,
  MinecraftVersionConfig,
} from "../_lib/mod-api";
import { loadMinecraftVersionConfig } from "../_lib/minecraft-version-api";
import {
  environmentOptions,
  licenseOptions,
  maintenanceOptions,
  primaryCategoryOptions,
  sourceOptions,
  tagOptions,
} from "../_lib/mod-catalog-data";
import { supportedLocales, useI18n } from "../_lib/i18n-provider";
import type { Locale } from "../_lib/i18n-provider";
import { CreatorPicker } from "./creator-picker";
import { ToolsPlayground } from "./tools-playground";
import { ContentLanguageSwitcher, contentLanguageTabId, requestedEditorLocale, selectEditorLocale } from "./editor/content-language-switcher";
import { ProjectIconField } from "./editor/project-icon-field";
import { Button } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { FileDropZone } from "./file-drop-zone";
import { AntiAbuseChallengeDialog } from "./anti-abuse-challenge";
import {
  challengeFromDetails,
  type AntiAbuseChallenge,
} from "../_lib/anti-abuse-api";
import { ReviewLockGate } from "./review-edit-lock";
import { modDraftProject } from "../_lib/draft-project-link.mts";
import { useAutoDraft } from "../_lib/use-auto-draft";
import { mergeImported } from "../_lib/editor-merge.mts";
import {hasProjectTranslation} from "../_lib/project-form.mts";
import { ProjectImportState } from "./editor/project-import-state";
import { FilePreview } from "./editor/file-preview";
import { useProjectImages } from "./editor/use-project-images";
import { useProjectEditorKey, useFinishProjectDraft } from "./editor/use-project-submission";
import { useEditorWrite } from "./editor/use-editor-write";
import { DraftAutosaveStatus, useDraftRevisionBaseline } from "./draft-autosave-status";
import { Field, FormSection, SelectField } from "./project-editor-fields";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { OSSUploadBatchStatus } from "./oss-upload-batch-status";

type ModDraft = Omit<CreateModPayload, "searchKeywords"> & { searchKeywords: string };

const emptyDraft = (): ModDraft => ({
  siteId: "",
  primaryName: "",
  secondaryName: "",
  abbreviation: "",
  summary: "",
  modIds: [{ identifier: "", primary: true, minecraftVersionMin: "", minecraftVersionMax: "", minecraftVersions: [] }],
  defaultLocale: "zh-CN",
  localizations: [{ locale: "zh-CN", name: "", summary: "", contentMarkdown: "" }],
  environment: "bothRequired",
  primaryCategory: "utility",
  tags: [],
  searchKeywords: "",
  authors: [],
  officialStatus: "development",
  sourceStatus: "unknown",
  license: "Custom",
  curseforgeProjectId: "",
  modrinthProjectId: "",
  githubProjectPath: "",
  iconUrl: "",
  bodyMarkdown: "",
  submissionMethod: "manual",
  links: [],
  relationshipGroups: [],
  compatibilities: [],
  galleryImages: [],
});

export function ModEditor({
  siteId,
  importMethod = "manual",
  importURL = "",
}: {
  siteId?: string;
  importMethod?: string;
  importURL?: string;
}) {
  const { ready, user, permissionsStale } = useAuthSnapshot();
  const editorKey = useProjectEditorKey("mod", siteId, importMethod, importURL);
  if (ready && !permissionsStale && user && !siteId && !canCreateMod(user))
    return (
      <main className="mx-auto max-w-3xl py-8">
        <ModCreateAccess />
      </main>
    );
  return <ModEditorForm key={editorKey} siteId={siteId} importMethod={importMethod} importURL={importURL} />;
}

function ModEditorForm({
  siteId,
  importMethod,
  importURL,
}: {
  siteId?: string;
  importMethod: string;
  importURL: string;
}) {
  const { t, locale } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [draft, setDraft] = useState<ModDraft>(emptyDraft);
  const [loading, setLoading] = useState(Boolean(siteId));
  const [uniqueId, setUniqueId] = useState("");
  const { baseRevisionId, loadPublished, restoreBaseline, conflict, comparison } = useDraftRevisionBaseline(
    draft,
    setDraft,
  );
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [issues, setIssues] = useState<Array<ProjectIssue & { locale?: Locale }>>([]);
  const [focus, setFocus] = useState<{ field: string }>();
  const form = useRef<HTMLFormElement>(null);
  const review = useReviewSubmit(token, siteId ? "/api/v1/mods/" + encodeURIComponent(siteId) + "/revisions" : "/api/v1/mods");
  const imported = !siteId && Boolean(draft.submissionMethod && draft.submissionMethod !== "manual");
  const title = t(siteId ? "mods.submission.editTitle" : imported ? "editorFlow.importTitle" : "mods.submission.manualTitle");
  function jump(issue: { field: string; locale?: Locale }) {
    if (issue.locale && issue.locale !== selectedLocale) selectEditorLocale(issue.locale, setSelectedLocale);
    setFocus({ field: issue.field });
  }
  function report(next: typeof issues) {
    setIssues(next);
    setMessage("");
    if (next[0]) jump(next[0]);
  }
  const [challenge, setChallenge] = useState<{
    value: AntiAbuseChallenge;
    snapshot: CreateModPayload;
    reason: string;
  }>();

  useEffect(() => {
    if (!focus || submitting || challenge || !issues.length) return;
    const target = Array.from(form.current?.querySelectorAll<HTMLElement>("[data-field]") ?? []).find(
      (node) => node.dataset.field === focus.field,
    );
    const control = focus.field === "modIds" ? document.getElementById("mod-ids-error") : focus.field === "iconUrl" ? target?.querySelector<HTMLElement>("button:not(:disabled)") : target?.matches("input,textarea,select")
      ? target
      : (target?.querySelector<HTMLElement>(":invalid") ??
        target?.querySelector<HTMLElement>("input:not(:disabled,[type=hidden],[type=file]),textarea,select,button:not(:disabled)"));
    const first = control || document.getElementById("mod-errors");
    if (control && control.matches("input,textarea,select")) {
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-errormessage", "mod-errors");
    }
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: "center", behavior: "instant" });
    return () => {
      if (!control?.matches("input,textarea,select")) return;
      control.removeAttribute("aria-errormessage");
      if (control?.dataset.field !== "githubProjectPath") control?.removeAttribute("aria-invalid");
    };
  }, [focus, submitting, challenge, issues.length]);
  const importAttemptRef = useRef("");
  const loadedEditorKey = useRef("");
  const [recordLoaded, setRecordLoaded] = useState(!siteId);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [markdownUploading, setMarkdownUploading] = useState(false);
  const submission = useEditorWrite();
  const {
    stableDraft,
    iconFileId,
    restoreIcon,
    iconField,
    setIconPreviewUrl,
    iconUploading,
    uploadGallery,
    galleryUploading,
    galleryUploadTasks,
    retryGalleryUpload, removeGalleryUpload,
  } = useProjectImages({
    token,
    iconSource: `mod_icon:${siteId || draft.siteId || "draft"}`,
    gallerySource: `mod_gallery:${siteId || "draft"}`,
    draft,
    gallerySize: draft.galleryImages.length,
    setDraft,
    setMessage,
  });
  const [changeReason, setChangeReason] = useState("");
  const [minecraftConfig, setMinecraftConfig] = useState<MinecraftVersionConfig>(() => fallbackMinecraftConfig());
  const [selectedLocale, setSelectedLocale] = useState<Locale>(locale);
  const [editedLocales, setEditedLocales] = useState<ReadonlySet<Locale>>(new Set());
  function editTranslation(patch: Partial<Pick<ModDraft["localizations"][number], "name" | "summary" | "contentMarkdown">>) {
    setEditedLocales(edited => edited.has(selectedLocale) ? edited : new Set(edited).add(selectedLocale));
    setDraft(current => updateModLocalization(current, selectedLocale, patch));
  }
  const [configAttempt, setConfigAttempt] = useState(0);
  const [configStatus, setConfigStatus] = useState<"loading" | "failed" | "ready">("loading");
  const { importing, importProgress, importFromProvider, importState } = useProjectImport<CreateModPayload>({
    endpoint: "/api/v1/mod-imports",
    token,
    failure: t("mods.submission.importFailed"),
    onMessage: setMessage,
    applyResult(source) {
      const imported = draftFromSource(source);
      setDraft((current) => mergeImported(current, emptyDraft(), imported));
      setSelectedLocale(requestedEditorLocale((imported.defaultLocale || locale) as Locale));
    },
  });
  const unsupported = unsupportedConditions(draft);

  const localized = modLocalization(draft, selectedLocale);
  const localizationVersions = draft.localizations.map((item) => ({
    locale: item.locale,
    fields: item,
    provenance: "human" as const,
    reviewStatus: "approved" as const,
    editable: true,
  }));
  const autoDraft = useAutoDraft({
    draftKey: `mod:${siteId || "new"}`,
    projectKey: `mod:${uniqueId || siteId || "new"}`,
    editUrl: siteId ? `/mods/${encodeURIComponent(siteId)}/edit` : "/mods/new",
    enabled: ready && Boolean(token) && !loading && !importing && recordLoaded,
    kind: "mod",
    title: draft.primaryName.trim() || title,
    token,
    value: { baseRevisionId, draft: stableDraft, iconFileId, changeReason },
    onRestore: (payload) => {
      restoreIcon(payload.draft.iconUrl, payload.iconFileId);
      restoreBaseline(payload.baseRevisionId);
      setDraft(payload.draft);
      setChangeReason(payload.changeReason);
      setSelectedLocale(requestedEditorLocale((payload.draft.defaultLocale || locale) as Locale));
    },
  });

  useEffect(() => {
    let cancelled = false;
    loadMinecraftVersionConfig({ refresh: configAttempt > 0 })
      .then((config) => {
        if (!cancelled) {
          setMinecraftConfig(config);
          setConfigStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled) setConfigStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [configAttempt]);

  useEffect(() => {
    if (!ready || !siteId || !token) return;
    const editorKey = `${siteId}:${token}`;
    if (loadedEditorKey.current === editorKey) return;
    let cancelled = false;
    apiRequest<BackendModRecord>(`/api/v1/mods/${encodeURIComponent(siteId)}/editor`, {}, token)
      .then((record) => {
        if (!cancelled) {
          const importedDraft = draftFromSource(record);
          loadedEditorKey.current = editorKey;
          setRecordLoaded(true);
          setDraft(importedDraft);
          setIconPreviewUrl(
            record.iconUrl ? `${API_BASE_URL}/api/v1/mods/${encodeURIComponent(record.siteId)}/icon` : "",
            record.iconUrl,
          );
          setSelectedLocale(requestedEditorLocale((importedDraft.defaultLocale || locale) as Locale));
          setUniqueId(record.uniqueId);
          loadPublished(record.publishedRevisionId, importedDraft);
        }
      })
      .catch((error) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : t("mods.submission.loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt, loadPublished, locale, ready, setIconPreviewUrl, siteId, t, token]);

  useEffect(() => {
    const provider =
      importMethod === "modrinth" || importMethod === "curseforge" || importMethod === "github" ? importMethod : "";
    const attemptKey = `${provider}:${importURL}`;
    if (!ready || !token || siteId || !provider || !importURL || importAttemptRef.current === attemptKey) return;
    const timer = window.setTimeout(() => {
      importAttemptRef.current = attemptKey;
      void importFromProvider(provider, importURL);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [importMethod, importURL, importFromProvider, ready, siteId, token]);

  const blocked =
    submitting ||
    review.waiting ||
    importing ||
    conflict ||
    !autoDraft.canSubmit ||
    !recordLoaded ||
    iconUploading ||
    galleryUploading ||
    markdownUploading;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || challenge) return;
    const githubProjectPath = githubRepository(draft.githubProjectPath);
    const snapshot = payloadFromDraft({ ...draft, githubProjectPath });
    const next: typeof issues = [];
    for (const node of event.currentTarget.querySelectorAll<HTMLInputElement>(
      "input:invalid,select:invalid,textarea:invalid",
    )) {
      const field = node.closest<HTMLElement>("[data-field]")?.dataset.field || "";
      const label = node.labels?.[0]?.querySelector("span")?.textContent || node.getAttribute("aria-label");
      next.push({ field, text: !field && label ? label + " · " + node.validationMessage : node.validationMessage });
    }
    if (!draft.primaryName.trim() && draft.primaryName)
      next.push({
        field: "primaryName",
        text: t("editorFlow.invalid"),
      });
    if (
      snapshot.localizations.length &&
      !snapshot.localizations.find((item) => item.locale === snapshot.defaultLocale)?.name.trim()
    ) {
      next.push({
        field: "secondaryName",
        locale: snapshot.defaultLocale as Locale,
        text: t("mods.submission.defaultLocaleNameRequired"),
      });
    }
    const limit = projectTextOverflow(snapshot, snapshot.secondaryName);
    if (limit)
      next.push({
        field: limit.field,
        locale: snapshot.defaultLocale as Locale,
        text: t("projectSubmission.characterLimit", {
          field: t("mods.submission.fields." + limit.field),
          count: limit.limit,
        }),
      });
    if (unsupported.length)
      next.push({ field: "compatibilities", text: t("editorFlow.incompatible") + " " + unsupported.join(" / ") });
    if (draft.githubProjectPath.trim() && !githubProjectPath)
      next.push({ field: "githubProjectPath", text: t("editorFlow.repository") });
    if (next.length) {
      report(next);
      return;
    }
    await persistSubmission(snapshot, changeReason, "");
  }

  const finishDraft = useFinishProjectDraft(autoDraft.completeDraft);

  async function persistSubmission(
    snapshot: CreateModPayload,
    reason: string,
    challengeProof: string,
  ) {
    if (blocked) return;
    if (!token) {
      setMessage(t("mods.submission.loginRequired"));
      return;
    }
    const request = submission.beginWrite();
    if (!request) return;
    let navigating = false;
    setSubmitting(true);
    setIssues([]);
    setFocus(undefined);
    setMessage("");
    try {
      if (siteId) {
        const revision = await review.post<BackendModRevision>(
          JSON.stringify({ snapshot, changeReason: reason, baseRevisionId }), request.signal, challengeProof,
        );
        if (request.signal.aborted) return;
        setChallenge(undefined);
        navigating = await finishDraft(
          request.signal,
          {
            ...modDraftProject(uniqueId, revision.status === "approved" ? snapshot.siteId : siteId),
            projectTitle: snapshot.primaryName,
            changeRequestId: revision.changeRequestId,
          },
          `/mods/${revision.status === "approved" ? snapshot.siteId : siteId}/history`,
        );
      } else {
        const created = await review.post<BackendModRecord>(JSON.stringify(snapshot), request.signal, challengeProof);
        if (request.signal.aborted) return;
        setChallenge(undefined);
        navigating = await finishDraft(
          request.signal,
          {
            ...modDraftProject(created.uniqueId, created.siteId),
            projectTitle: created.primaryName,
            changeRequestId: created.changeRequestId,
          },
          `/mods/${created.siteId}`,
        );
      }
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.code === "challenge_required") {
        const value = challengeFromDetails(error.details);
        if (value) {
          setChallenge({ value, snapshot, reason });
          setMessage(t("antiAbuse.challengeRequired"));
          return;
        }
      }
      setChallenge(undefined);
      const issue = projectIssue(error, t, t("mods.submission.createFailed"), snapshot.modIds.length);
      if (error instanceof ApiError && error.code === "PROJECT_CREATE_FORBIDDEN") {
        autoDraft.retry();
        void retryAuthentication();
      }
      const details = error instanceof ApiError ? error.details as { index?: number } | undefined : undefined;
      report([{
        ...issue,
        locale: issue.field === "secondaryName"
          ? ((snapshot.localizations[details?.index ?? -1]?.locale || snapshot.defaultLocale) as Locale)
          : undefined,
      }]);
    } finally {
      if (!navigating && submission.finishWrite(request)) setSubmitting(false);
    }
  }

  if (!ready || (Boolean(token) && (loading || importing))) {
    return (
      <PageFeedback
        title={importing ? t("mods.submission.importProgress", { progress: importProgress }) : t("common.loading")}
        progress={importing ? importProgress : undefined}
        action={importing?<ProjectImportState state={importState}/>:undefined}
      />
    );
  }
  if (!token)
    return (
      <LoginRequiredState
        nextPath={siteId ? `/mods/${siteId}/edit` : "/mods/new"}
        description={t("mods.submission.loginRequired")}
      />
    );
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

  const submitButton = <Button variant="primary" type="submit" busy={submitting} disabled={blocked}>
    {t(siteId ? "mods.submission.actions.submitRevision" : "mods.submission.actions.submit")}
  </Button>;
  const editor = (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <form
        ref={form}
        noValidate
        onInputCapture={autoDraft.markEdited}
        onChange={event => {
          const field = (event.target as HTMLElement).closest<HTMLElement>("[data-field]")?.dataset.field;
          if (field && issues.length) {
            setFocus(undefined);
            setIssues(current => current.filter(item => item.field !== field && !(field.startsWith("modIds[") && item.field === "modIds")));
          }
        }}
        className="editor-form mx-auto max-w-7xl px-4 py-6 lg:px-6"
        onSubmit={submit}
      >
        <fieldset disabled={submitting || Boolean(challenge)} className="min-w-0">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div>
              <Link
                className="target-link text-sm font-bold text-[var(--accent)] hover:underline"
                href={siteId ? `/mods/${siteId}` : "/mods"}
              >
                {t("mods.detail.back")}
              </Link>
              <h1 className="mt-2">
                {title}
              </h1>
              {siteId ? <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">
                {t("mods.submission.reviewNotice")}
              </p> : <ProjectReviewNotice />}
              <ProjectImportState state={importState} origin={imported ? draft.submissionMethod : undefined} />
            </div>
            <div className="grid justify-items-end gap-2">
              <DraftAutosaveStatus
                delay={autoDraft.delay} retry={autoDraft.retry}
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
            </div>
          </header>
          {issues.length > 0 && (
            <section
              className="mb-4 grid gap-2 rounded-lg border border-[var(--red)] p-4 [overflow-wrap:anywhere]"
              id="mod-errors"
              role="alert"
              tabIndex={-1}
            >
              <h2 className="font-bold">{t("editorFlow.problems")}</h2>
              {issues.map((issue, i) =>
                issue.field ? (
                  <button key={i} type="button" className="focus-ring text-left underline" onClick={() => jump(issue)}>
                    {projectFieldLabel(issue.field, t)}
                    {issue.locale && ` (${issue.locale})`}
                    {issue.field !== "iconUrl" && " · " + issue.text}
                  </button>
                ) : (
                  <p key={i}>{issue.text}</p>
                ),
              )}
              {autoDraft.recovery !== "ready" && (
                <button type="button" onClick={autoDraft.retry}>
                  {t("common.retry")}
                </button>
              )}
            </section>
          )}
          {configStatus !== "ready" && (
            <div role="status" className="mb-4 rounded border border-[var(--line)] p-3">
              {configStatus === "loading" ? (
                t("common.loading")
              ) : (
                <>
                  {t("editorFlow.versionsUnavailable")}{" "}
                  <button
                    type="button"
                    className="focus-ring underline"
                    onClick={() => {
                      setConfigStatus("loading");
                      setConfigAttempt((i) => i + 1);
                    }}
                  >
                    {t("common.retry")}
                  </button>
                </>
              )}
            </div>
          )}

          <div className="mb-5 grid grid-cols-1 items-center gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
            <ContentLanguageSwitcher panelId="mod-locale-panel" dirtyLocales={editedLocales} defaultLocale={draft.defaultLocale} disabled={markdownUploading}
              errorIds={Object.fromEntries(issues.filter(issue => issue.locale).map(issue => [issue.locale, "mod-errors"]))}
              value={selectedLocale}
              versions={localizationVersions}
              onChange={setSelectedLocale}
            />
            <label className="grid min-w-0 gap-2 text-sm font-semibold">
              {t("mods.submission.defaultLocale")}
              <select
                className="field"
                value={draft.defaultLocale}
                onChange={(event) => {
                  const nextLocale = event.target.value as Locale;
                  setDraft((current) => setModDefaultLocale(current, nextLocale));
                  selectEditorLocale(nextLocale, setSelectedLocale);
                }}
              >
                {supportedLocales.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div id="mod-locale-panel" role="tabpanel" aria-labelledby={contentLanguageTabId("mod-locale-panel", selectedLocale)}>
          <FormSection
            title={t("mods.submission.sections.identity")}
            description={t("mods.submission.sections.identityHint")}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("mods.submission.fields.siteId")} required error={issues.find(item => item.field === "siteId")?.text} hint={t("mods.submission.hints.siteId")}>
                <input
                  className="field font-mono" name="siteId" autoComplete="off" spellCheck={false}
                  required
                  maxLength={100}
                  pattern={sitePattern}
                  data-field="siteId"
                  value={draft.siteId}
                  onChange={(event) => setDraft({ ...draft, siteId: event.target.value.toLowerCase() })}
                />
              </Field>
              {uniqueId ? (
                <Field label={t("mods.submission.fields.uniqueId")} hint={t("mods.submission.hints.uniqueId")}>
                  <input className="field font-mono" readOnly value={uniqueId} />
                </Field>
              ) : null}
              <Field
                label={t("mods.submission.fields.primaryName")}
                required
                error={issues.find(item => item.field === "primaryName")?.text}
              >
                <input
                  className="field"
                  required
                  data-field="primaryName" name="primaryName"
                  value={draft.primaryName}
                  onChange={(event) => setDraft({ ...draft, primaryName: event.target.value })}
                />
              </Field>
              <Field
                label={`${t("editorFlow.localizedName")} (${selectedLocale})`}
                error={issues.find(item => item.field === "secondaryName" && (!item.locale || item.locale === selectedLocale))?.text}
                hint={t("editorFlow.nameRule")}
              >
                <input
                  data-field="secondaryName" name="localizedName"
                  className="field"
                  value={localized.name}
                  onChange={(event) =>
                    editTranslation({ name: event.target.value })
                  }
                />
              </Field>
              <Field label={t("mods.submission.fields.abbreviation")} error={issues.find(item => item.field === "abbreviation")?.text} hint={t("mods.submission.hints.abbreviation")}>
                <input
                  className="field"
                  maxLength={32}
                  pattern="[\x21-\x7E]*"
                  data-field="abbreviation" name="abbreviation" spellCheck={false} autoComplete="off"
                  value={draft.abbreviation}
                  onChange={(event) => setDraft({ ...draft, abbreviation: event.target.value })}
                />
              </Field>
            </div>
            <Field
              label={`${t("mods.submission.fields.summary")} (${selectedLocale})`}
              error={issues.find(item => item.field === "summary")?.text} hint={t("mods.submission.hints.summary")}
            >
              <textarea
                className="field min-h-24 resize-y"
                data-field="summary" name="summary"
                value={localized.summary}
                onChange={(event) =>
                  editTranslation({ summary: event.target.value })
                }
              />
            </Field>
            <ProjectIconField {...iconField} external={imported} blocked={blocked}
              issue={issues.find(issue => issue.field === "iconUrl")}
              onClear={() => setIssues(current => current.filter(item => item.field !== "iconUrl"))} />
            <ModIdentifierEditor
              issue={issues.find(item => item.field.startsWith("modIds"))}
              config={minecraftConfig}
              optionCodes={modSupportedVersionOptions(draft, minecraftConfig)}
              values={draft.modIds}
              onChange={(modIds) => setDraft({ ...draft, modIds })}
            />
          </FormSection>

          <FormSection title={t("mods.submission.sections.classification")}>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <SelectField
                label={t("mods.submission.fields.environment")}
                value={draft.environment}
                options={environmentOptions}
                optionLabel={(value) => t(`mods.environments.${value}`)}
                onChange={(value) => setDraft({ ...draft, environment: value })}
              />
              <SelectField
                label={t("mods.submission.fields.primaryCategory")}
                value={draft.primaryCategory}
                options={primaryCategoryOptions}
                optionLabel={(value) => t(`mods.categories.${value}`)}
                onChange={(value) => setDraft({ ...draft, primaryCategory: value })}
              />
              <SelectField
                label={t("mods.submission.fields.officialStatus")}
                value={draft.officialStatus}
                options={maintenanceOptions}
                optionLabel={(value) => t(`mods.statuses.${value}`)}
                onChange={(value) => setDraft({ ...draft, officialStatus: value })}
              />
              <SelectField
                label={t("mods.submission.fields.sourceStatus")}
                value={draft.sourceStatus}
                options={sourceOptions}
                optionLabel={(value) => t(`mods.sources.${value}`)}
                onChange={(value) => setDraft({ ...draft, sourceStatus: value })}
              />
              <SelectField
                label={t("mods.submission.fields.license")}
                value={draft.license}
                options={licenseOptions}
                optionLabel={(value) => value}
                onChange={(value) => setDraft({ ...draft, license: value })}
              />
            </div>
            <Field label={t("mods.submission.fields.tags")} hint={t("mods.submission.hints.tags")}>
              <div className="grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 sm:grid-cols-2 lg:grid-cols-4">
                {tagOptions.map((tag) => (
                  <label key={tag} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      className="h-4 w-4 accent-[var(--accent)]"
                      type="checkbox"
                      checked={draft.tags.includes(tag)}
                      onChange={() => setDraft({ ...draft, tags: toggleArray(draft.tags, tag) })}
                    />
                    {t(`mods.tags.${tag}`)}
                  </label>
                ))}
              </div>
            </Field>
            <Field label={t("mods.submission.fields.searchKeywords")} hint={t("mods.submission.hints.searchKeywords")}>
              <textarea
                className="field min-h-20 resize-y"
                name="searchKeywords" value={draft.searchKeywords}
                placeholder={t("mods.submission.placeholders.keywords")}
                onChange={(event) => setDraft({ ...draft, searchKeywords: event.target.value })}
              />
            </Field>
          </FormSection>

          <FormSection field="compatibilities" title={t("mods.detail.compatibility")}>
            {unsupported.length > 0 && (
              <div role="alert">
                <p>
                  {t("editorFlow.incompatible")} {unsupported.join(" / ")}
                </p>
                <button
                  type="button"
                  className="focus-ring underline"
                  onClick={() => {
                    if (window.confirm(t("editorFlow.scopeWarning") + "\n" + unsupported.join("\n")))
                      setDraft((current) => ({ ...current, ...reconcileConditions(current) }));
                  }}
                >
                  {t("editorFlow.reconcileScope")}
                </button>
              </div>
            )}
            <CompatibilityEditor
              config={minecraftConfig}
              value={draft.compatibilities}
              onChange={(compatibilities) => setDraft((current) => ({ ...current, compatibilities }))}
            />
          </FormSection>

          <FormSection field="authors" title={t("mods.submission.sections.authors")}>
            <CreatorPicker
              value={draft.authors}
              onChange={(authors: BackendModAuthor[]) => setDraft({ ...draft, authors })}
            />
          </FormSection>

          <FormSection
            field="links"
            title={t("mods.submission.sections.links")}
            description={t("mods.submission.sections.linksHint")}
          >
            <ModLinkEditor links={draft.links} onChange={(links) => setDraft((current) => ({ ...current, links }))} />
          </FormSection>

          <FormSection
            field="relationshipGroups"
            title={t("mods.submission.sections.relationships")}
            description={t("mods.submission.sections.relationshipsHint")}
          >
            <ReadOnlyIncomingRelationshipGroups
              groups={draft.relationshipGroups.filter((group) => group.direction === "incoming")}
            />
            <RelationshipGroupEditor
              groups={draft.relationshipGroups.filter((group) => group.direction !== "incoming")}
              config={minecraftConfig}
              compatibilities={draft.compatibilities}
              currentSiteId={siteId}
              token={token}
              onChange={(relationshipGroups) =>
                setDraft({
                  ...draft,
                  relationshipGroups: [
                    ...relationshipGroups,
                    ...draft.relationshipGroups.filter((group) => group.direction === "incoming"),
                  ],
                })
              }
            />
          </FormSection>

          <FormSection title={t("mods.submission.sections.platformIDs")}>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <Field label={t("mods.submission.fields.curseforgeProjectId")}>
                <input
                  className="field font-mono"
                  name="curseforgeProjectId" autoComplete="off" spellCheck={false} inputMode="numeric"
                  value={draft.curseforgeProjectId}
                  onChange={(event) => setDraft({ ...draft, curseforgeProjectId: event.target.value })}
                />
              </Field>
              <Field label={t("mods.submission.fields.modrinthProjectId")}>
                <input
                  className="field font-mono"
                  name="modrinthProjectId" autoComplete="off" spellCheck={false}
                  value={draft.modrinthProjectId}
                  onChange={(event) => setDraft({ ...draft, modrinthProjectId: event.target.value })}
                />
              </Field>
              <Field
                label={t("mods.submission.fields.githubProjectPath")}
                error={draft.githubProjectPath && !githubRepository(draft.githubProjectPath) ? t("editorFlow.repository") :
                  issues.find(issue => issue.field === "githubProjectPath")?.text}
                hint={t("mods.submission.hints.githubProjectPath")}
              >
                <input
                  className="field font-mono"
                  placeholder="FortyTwo/Test…"
                  data-field="githubProjectPath" autoComplete="off" name="githubProjectPath" spellCheck={false}
                  value={draft.githubProjectPath}
                  onChange={(event) => setDraft({ ...draft, githubProjectPath: event.target.value })}
                  aria-invalid={Boolean(draft.githubProjectPath && !githubRepository(draft.githubProjectPath))}
                  onBlur={() =>
                    setDraft({
                      ...draft,
                      githubProjectPath: githubRepository(draft.githubProjectPath) || draft.githubProjectPath,
                    })
                  }
                />
              </Field>
            </div>
          </FormSection>

          <FormSection field="bodyMarkdown" headingId="mod-editor-heading" title={`${t("mods.submission.sections.body")} (${selectedLocale})`} description={t("mods.submission.sections.bodyHint")}>
            <ToolsPlayground
              embedded
              onBusyChange={setMarkdownUploading}
              documentId={`mod:${siteId || "draft"}:${selectedLocale}:content`}
              labelledBy="mod-editor-heading" describedBy="mod-editor-heading-hint"
              value={localized.contentMarkdown}
              onChange={(contentMarkdown) =>
                editTranslation({ contentMarkdown })
              }
            />
          </FormSection>

          </div>
          <FormSection
            field="galleryImages"
            title={t("mods.submission.sections.gallery")}
            description={t("mods.submission.sections.galleryHint")}
          >
            <FileDropZone
              accept="image/png,image/jpeg,image/webp,image/gif,image/apng"
              className="min-h-36 p-5"
              disabled={galleryUploading}
              hint={t("mods.submission.hints.galleryDrop")}
              multiple
              title={
                galleryUploading
                  ? t("mods.submission.actions.uploadingGallery")
                  : t("mods.submission.actions.uploadGallery")
              }
              onFiles={(files) => void uploadGallery(files)}
            />
            <OSSUploadBatchStatus busy={galleryUploading} tasks={galleryUploadTasks} onRetry={retryGalleryUpload} onRemove={removeGalleryUpload} />
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {draft.galleryImages.map((image, index) => (
                <figure
                  className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)]"
                  key={`${image.publicId ?? "new"}-${image.fileId}`}
                >
                  <FilePreview
                    token={token}
                    fileId={image.fileId}
                    source={image.url}
                    alt={image.name || "Gallery " + (index + 1)}
                    className="aspect-video w-full object-cover"
                  />
                  <figcaption className="flex items-center justify-between gap-2 p-2 text-xs">
                    <span className="truncate">{image.name}</span>
                    <IconButton icon="trash" tone="danger" label={t("common.delete") + " · " + (image.name || index + 1)} onClick={() => window.confirm(t("editorFlow.confirmDelete")) &&
                        setDraft((current) => ({
                          ...current,
                          galleryImages: current.galleryImages.filter((_, itemIndex) => itemIndex !== index),
                        }))
                      } />
                  </figcaption>
                </figure>
              ))}
            </div>
          </FormSection>

          {siteId ? (
            <FormSection title={t("mods.submission.changeReason")}>
              <textarea
                className="field min-h-24 resize-y"
                maxLength={500}
                data-field="changeReason" name="changeReason" aria-label={t("mods.submission.changeReason")}
                value={changeReason}
                onChange={(event) => setChangeReason(event.target.value)}
              />
            </FormSection>
          ) : null}
          {comparison}
          {message && <p className="editor-error" role="alert">{message}</p>}
          <div className="editor-actions">
            {review.controls}
            {issues.length > 0 && <button className="text-sm underline" type="button"
              onClick={() => document.getElementById("mod-errors")?.focus()}>{t("editorFlow.backToIssues")}</button>}
            {submitButton}
          </div>
        </fieldset>
      </form>
      {challenge ? (
        <AntiAbuseChallengeDialog
          key={challenge.value.id}
          challenge={challenge.value}
          busy={submitting}
          onCancel={() => {
            setChallenge(undefined);
            setMessage("");
          }}
          onSubmit={(proof) =>
            void persistSubmission(challenge.snapshot, challenge.reason, proof)
          }
        />
      ) : null}
    </main>
  );
  return siteId && uniqueId ? (
    <ReviewLockGate entityType="mod" publicId={uniqueId} returnHref={`/mods/${siteId}`}>
      {editor}
    </ReviewLockGate>
  ) : (
    editor
  );
}

function draftFromSource(source: BackendModRecord | CreateModPayload): ModDraft {
  return normalizeModDraft({
    ...source,
    compatibilities: source.compatibilities ?? [],
    searchKeywords: source.searchKeywords.join("\n"),
  });
}

function payloadFromDraft(draft: ModDraft): CreateModPayload {
  return {
    siteId: draft.siteId,
    primaryName: draft.primaryName,
    secondaryName: draft.secondaryName,
    abbreviation: draft.abbreviation,
    summary: draft.summary,
    modIds: draft.modIds,
    defaultLocale: draft.defaultLocale,
    localizations: draft.localizations.filter(hasProjectTranslation),
    environment: draft.environment,
    primaryCategory: draft.primaryCategory,
    compatibilities: draft.compatibilities,
    officialStatus: draft.officialStatus,
    sourceStatus: draft.sourceStatus,
    license: draft.license,
    curseforgeProjectId: draft.curseforgeProjectId,
    modrinthProjectId: draft.modrinthProjectId,
    githubProjectPath: draft.githubProjectPath,
    iconUrl: draft.iconUrl,
    bodyMarkdown: draft.bodyMarkdown,
    searchKeywords: [
      ...new Set(
        draft.searchKeywords
          .split(/[,，\n]/)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ],
    submissionMethod: draft.submissionMethod,
    tags: draft.tags,
    authors: draft.authors,
    links: draft.links,
    relationshipGroups: draft.relationshipGroups.filter((group) => group.direction !== "incoming"),
    galleryImages: draft.galleryImages.map(({ publicId, fileId }) => ({ publicId, fileId })),
  };
}

function normalizeModDraft(draft: ModDraft): ModDraft {
  const importedLocale = draft.localizations?.find(
    (item) => item.name.trim() || item.summary.trim() || item.contentMarkdown.trim(),
  )?.locale;
  const defaultLocale = draft.defaultLocale || importedLocale || "zh-CN";
  const sourceLocalizations = draft.localizations?.length
    ? draft.localizations
    : [
        {
          locale: defaultLocale,
          name: draft.secondaryName || draft.primaryName,
          summary: draft.summary,
          contentMarkdown: draft.bodyMarkdown,
        },
      ];
  const localizations = sourceLocalizations.map((item) =>
    item.locale === defaultLocale
      ? {
          ...item,
          name: item.name || draft.secondaryName || draft.primaryName,
          summary: item.summary || draft.summary,
          contentMarkdown: item.contentMarkdown || draft.bodyMarkdown,
        }
      : item,
  );
  const modIds = (
    draft.modIds?.length
      ? draft.modIds
      : [{ identifier: "", primary: true, minecraftVersionMin: "", minecraftVersionMax: "", minecraftVersions: [] }]
  ).map((item) => ({ ...item, minecraftVersions: item.minecraftVersions ?? [] }));
  return {
    ...draft,
    defaultLocale,
    localizations,
    modIds,
    links: (draft.links ?? []).map((link) => ({ ...link, note: link.note ?? "" })),
    githubProjectPath: draft.githubProjectPath ?? "",
    galleryImages: draft.galleryImages ?? [],
  };
}

function modLocalization(draft: ModDraft, locale: Locale): BackendModLocalization {
  return (
    draft.localizations.find((item) => item.locale === locale) ?? { locale, name: "", summary: "", contentMarkdown: "" }
  );
}

function updateModLocalization(
  draft: ModDraft,
  locale: Locale,
  update: Partial<Omit<BackendModLocalization, "locale">>,
): ModDraft {
  const existing = modLocalization(draft, locale);
  const next = { ...existing, ...update };
  const localizations = draft.localizations.some((item) => item.locale === locale)
    ? draft.localizations.map((item) => (item.locale === locale ? next : item))
    : [...draft.localizations, next];
  const defaultLocale = draft.localizations.length ? draft.defaultLocale : locale;
  const defaultVersion = localizations.find((item) => item.locale === defaultLocale) ?? next;
  return {
    ...draft,
    defaultLocale,
    localizations,
    secondaryName: defaultVersion.name,
    summary: defaultVersion.summary,
    bodyMarkdown: defaultVersion.contentMarkdown,
  };
}

function setModDefaultLocale(draft: ModDraft, locale: Locale): ModDraft {
  const existing = modLocalization(draft, locale);
  const localizations = draft.localizations.some((item) => item.locale === locale)
    ? draft.localizations
    : [...draft.localizations, existing];
  return {
    ...draft,
    defaultLocale: locale,
    localizations,
    secondaryName: existing.name,
    summary: existing.summary,
    bodyMarkdown: existing.contentMarkdown,
  };
}

function toggleArray(values: string[], value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function modSupportedVersionOptions(draft: ModDraft, config: MinecraftVersionConfig) {
  const selected = [...new Set(draft.compatibilities.flatMap((item) => item.versions))];
  return draft.compatibilities.length ? selected : config.versions.map((item) => item.code);
}
