"use client";

import { projectTextOverflow } from "../_lib/project-text-limits.mts";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { API_BASE_URL, apiRequest, ApiError } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import {
  reconcileConditions,
  githubRepository,
  modErrorField,
  sitePattern,
  submissionKey,
  unsupportedConditions,
} from "../_lib/mod-editor-rules.mts";
import { useProjectImport } from "./editor/use-project-import";
import { ModCreateAccess } from "./mod-create-access";
import {
  ModIdentifierEditor,
  ReadOnlyIncomingRelationshipGroups,
  RelationshipGroupEditor,
} from "./editor/mod-relationships";
import { CompatibilityEditor, fallbackMinecraftConfig, ModLinkEditor } from "./editor/project-fields";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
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
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { SquareImageCropDialog } from "./square-image-crop-dialog";
import { FileDropZone } from "./file-drop-zone";
import { AntiAbuseChallengeDialog } from "./anti-abuse-challenge";
import {
  challengeFromDetails,
  loadAntiAbuseFormToken,
  type AntiAbuseFormToken,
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

function liveFormToken(metadata?: AntiAbuseFormToken) {
  return metadata && Date.parse(metadata.expiresAt) > Date.now() ? metadata.token : "";
}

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
  const { ready, user } = useAuthSnapshot();
  const editorKey = useProjectEditorKey("mod", siteId, importMethod, importURL);
  if (ready && user && !siteId && !hasPermission(user, "project.create"))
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
  const [issues, setIssues] = useState<Array<{ field: string; text: string; locale?: Locale }>>([]);
  const [focus, setFocus] = useState<{ field: string }>();
  const form = useRef<HTMLFormElement>(null);
  const intent = useRef<{ body: string; key: string } | undefined>(undefined);
  function jump(issue: { field: string; locale?: Locale }) {
    if (issue.locale) setSelectedLocale(issue.locale);
    setFocus({ field: issue.field });
  }
  function report(next: typeof issues) {
    setIssues(next);
    setMessage(next[0]?.text || "");
    if (next[0]) jump(next[0]);
  }
  const [challenge, setChallenge] = useState<{
    value: AntiAbuseChallenge;
    snapshot: CreateModPayload;
    reason: string;
    idempotencyKey: string;
  }>();
  const [antiAbuseFormToken, setAntiAbuseFormToken] = useState<AntiAbuseFormToken>();
  const [honeypot, setHoneypot] = useState("");
  const formTokenValue = useRef<AntiAbuseFormToken | undefined>(undefined);

  useEffect(() => {
    if (!focus || submitting || challenge) return;
    const target = Array.from(form.current?.querySelectorAll<HTMLElement>("[data-field]") ?? []).find(
      (node) => node.dataset.field === focus.field,
    );
    const control = target?.matches("input,textarea,select")
      ? target
      : (target?.querySelector<HTMLElement>(":invalid") ??
        target?.querySelector<HTMLElement>("input:not(:disabled),textarea,select,button:not(:disabled)"));
    const first = control || document.getElementById("mod-errors");
    if (control) {
      control.setAttribute("aria-invalid", "true");
      control.setAttribute("aria-errormessage", "mod-errors");
    }
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: "center", behavior: "instant" });
    return () => {
      control?.removeAttribute("aria-errormessage");
      if (control?.dataset.field !== "githubProjectPath") control?.removeAttribute("aria-invalid");
    };
  }, [focus, submitting, challenge]);
  const formTokenRequest = useRef<AbortController | undefined>(undefined);
  const pendingFormToken = useRef<Promise<void> | undefined>(undefined);
  const refreshSubmissionFormToken = useCallback(async () => {
    formTokenRequest.current?.abort();
    if (!token) return;
    const controller = new AbortController();
    formTokenRequest.current = controller;
    const object = siteId ? `/api/v1/mods/${encodeURIComponent(siteId)}/revisions` : "/api/v1/mods";
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
      const next = await loadAntiAbuseFormToken("review.submit", object, token, signal);
      if (controller.signal.aborted) return;
      formTokenValue.current = next;
      setAntiAbuseFormToken(next);
    } catch {
      // This metadata is an optional risk signal. Keep the existing server
      // challenge and rejection paths authoritative if it is unavailable.
      if (!controller.signal.aborted) {
        formTokenValue.current = undefined;
        setAntiAbuseFormToken(undefined);
      }
    }
  }, [siteId, token]);
  useEffect(() => {
    const scheduled = window.setTimeout(() => {
      pendingFormToken.current = refreshSubmissionFormToken();
    }, 0);
    return () => {
      window.clearTimeout(scheduled);
      formTokenRequest.current?.abort();
      formTokenValue.current = undefined;
    };
  }, [refreshSubmissionFormToken]);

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
  const [iconCropFile, setIconCropFile] = useState<File>();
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
      setSelectedLocale((imported.defaultLocale || locale) as Locale);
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
    title: draft.primaryName.trim() || t(siteId ? "mods.submission.editTitle" : "mods.submission.manualTitle"),
    token,
    value: { baseRevisionId, draft: stableDraft, iconFileId, changeReason },
    onRestore: (payload) => {
      restoreIcon(payload.draft.iconUrl, payload.iconFileId);
      restoreBaseline(payload.baseRevisionId);
      setDraft(payload.draft);
      setChangeReason(payload.changeReason);
      setSelectedLocale((payload.draft.defaultLocale || locale) as Locale);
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
          setSelectedLocale((importedDraft.defaultLocale || locale) as Locale);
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
    importing ||
    conflict ||
    autoDraft.recovery !== "ready" ||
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
      const label = node.labels?.[0]?.querySelector("span")?.textContent || node.getAttribute("aria-label") || field;
      next.push({ field, text: [label, node.validationMessage].join(" · ") });
    }
    if (!draft.primaryName.trim() && draft.primaryName)
      next.push({
        field: "primaryName",
        text: t("mods.submission.fields.primaryName") + " · " + t("editorFlow.invalid"),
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
    intent.current = submissionKey(intent.current, JSON.stringify([siteId, baseRevisionId, snapshot, changeReason]));
    await persistSubmission(snapshot, changeReason, "", intent.current.key);
  }

  const finishDraft = useFinishProjectDraft(autoDraft.completeDraft);

  async function persistSubmission(
    snapshot: CreateModPayload,
    reason: string,
    challengeProof: string,
    idempotencyKey: string,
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
      await pendingFormToken.current;
      if (request.signal.aborted) return;
      const metadata = formTokenValue.current;
      formTokenValue.current = undefined;
      const currentFormToken = liveFormToken(metadata);
      const headers = {
        "Idempotency-Key": idempotencyKey,
        ...(currentFormToken ? { "X-Anti-Abuse-Form": currentFormToken } : {}),
        ...(honeypot ? { "X-Anti-Abuse-Trap": honeypot } : {}),
        ...(challengeProof ? { "X-Anti-Abuse-Challenge": challengeProof } : {}),
      };
      if (siteId) {
        const revision = await apiRequest<BackendModRevision>(
          `/api/v1/mods/${encodeURIComponent(siteId)}/revisions`,
          {
            method: "POST",
            headers,
            signal: request.signal,
            body: JSON.stringify({ snapshot, changeReason: reason, baseRevisionId }),
          },
          token,
        );
        if (request.signal.aborted) return;
        setChallenge(undefined);
        intent.current = undefined;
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
        const created = await apiRequest<BackendModRecord>(
          "/api/v1/mods",
          { method: "POST", headers, signal: request.signal, body: JSON.stringify(snapshot) },
          token,
        );
        if (request.signal.aborted) return;
        setChallenge(undefined);
        intent.current = undefined;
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
          setChallenge({ value, snapshot, reason, idempotencyKey });
          setMessage(t("antiAbuse.challengeRequired"));
          return;
        }
      }
      setChallenge(undefined);
      const failure = t("mods.submission.createFailed");
      if (!(error instanceof ApiError)) {
        report([{ field: "", text: failure }]);
        return;
      }
      const details = error.details as { field?: string; index?: number } | undefined;
      if (error.status === 403) {
        autoDraft.retry();
        report([{ field: "", text: t("editorFlow.permissionChanged") }]);
        return;
      }
      const field =
        error.code === "CREATOR_ID_REQUIRED"
          ? "authors"
          : modErrorField(error.message, details?.field) || modErrorField(error.code || "");
      const fieldLabel = form.current
        ?.querySelector<HTMLElement>('[data-field="' + field + '"]')
        ?.closest("label,section")
        ?.querySelector("span,h2")?.textContent;
      const text =
        field === "siteId" && (error.status === 409 || /exists|占用/i.test(error.message))
          ? t("editorFlow.siteTaken")
          : field
            ? [fieldLabel || field, t("editorFlow.invalid")].join(" · ")
            : apiErrorMessage(error, t, error.message || failure);
      report([
        {
          field,
          text,
          locale:
            field === "secondaryName"
              ? ((snapshot.localizations[details?.index ?? -1]?.locale || snapshot.defaultLocale) as Locale)
              : undefined,
        },
      ]);
    } finally {
      // Start the single-use replacement before releasing this write. The next
      // explicit submit waits for it, while the user can still cancel the dialog.
      if (!navigating && !request.signal.aborted) pendingFormToken.current = refreshSubmissionFormToken();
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

  const editor = (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <form
        ref={form}
        noValidate
        onInputCapture={autoDraft.markEdited}
        className="mx-auto max-w-[1440px] px-4 py-6 lg:px-6"
        onSubmit={submit}
      >
        <fieldset disabled={submitting || Boolean(challenge)} className="min-w-0">
          {antiAbuseFormToken ? (
            <input
              aria-hidden="true"
              autoComplete="off"
              className="hidden"
              name={antiAbuseFormToken.fieldName}
              tabIndex={-1}
              value={honeypot}
              onChange={(event) => setHoneypot(event.target.value)}
            />
          ) : null}
          <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div>
              <Link
                className="text-sm font-bold text-[var(--accent)] hover:underline"
                href={siteId ? `/mods/${siteId}` : "/mods"}
              >
                {t("mods.detail.back")}
              </Link>
              <h1 className="mt-2 text-3xl font-black">
                {t(siteId ? "mods.submission.editTitle" : "mods.submission.manualTitle")}
              </h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">
                {t("mods.submission.reviewNotice")}
              </p>
              <ProjectImportState state={importState} />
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
              <button className="button-primary focus-ring" disabled={blocked} type="submit">
                {submitting
                  ? t("mods.submission.actions.submitting")
                  : t(siteId ? "mods.submission.actions.submitRevision" : "mods.submission.actions.submit")}
              </button>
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
                    {issue.text}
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

          <div className="mb-6 grid gap-3 lg:grid-cols-[1fr_260px]">
            <ContentLanguageSwitcher
              value={selectedLocale}
              versions={localizationVersions}
              onChange={setSelectedLocale}
            />
            <label className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-black">
              {t("mods.submission.defaultLocale")}
              <select
                className="field mt-3"
                value={draft.defaultLocale}
                onChange={(event) => {
                  const nextLocale = event.target.value as Locale;
                  setDraft((current) => setModDefaultLocale(current, nextLocale));
                  setSelectedLocale(nextLocale);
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

          <FormSection
            title={t("mods.submission.sections.identity")}
            description={t("mods.submission.sections.identityHint")}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("mods.submission.fields.siteId")} required hint={t("mods.submission.hints.siteId")}>
                <input
                  className="field font-mono"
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
                hint={t("mods.submission.hints.primaryName")}
              >
                <input
                  className="field"
                  required
                  data-field="primaryName"
                  value={draft.primaryName}
                  onChange={(event) => setDraft({ ...draft, primaryName: event.target.value })}
                />
              </Field>
              <Field
                label={`${t("mods.submission.fields.secondaryName")} (${selectedLocale})`}
                hint={t("mods.submission.hints.secondaryName")}
              >
                <input
                  data-field="secondaryName"
                  className="field"
                  value={localized.name}
                  onChange={(event) =>
                    setDraft(updateModLocalization(draft, selectedLocale, { name: event.target.value }))
                  }
                />
              </Field>
              <Field label={t("mods.submission.fields.abbreviation")} hint={t("mods.submission.hints.abbreviation")}>
                <input
                  className="field"
                  maxLength={32}
                  pattern="[\x21-\x7E]*"
                  data-field="abbreviation"
                  value={draft.abbreviation}
                  onChange={(event) => setDraft({ ...draft, abbreviation: event.target.value })}
                />
              </Field>
            </div>
            <Field
              label={`${t("mods.submission.fields.summary")} (${selectedLocale})`}
              hint={t("mods.submission.hints.summary")}
            >
              <textarea
                className="field min-h-24 resize-y"
                data-field="summary"
                value={localized.summary}
                onChange={(event) =>
                  setDraft(updateModLocalization(draft, selectedLocale, { summary: event.target.value }))
                }
              />
            </Field>
            <div className="mt-4 flex flex-wrap items-center gap-5 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
              <div className="grid h-32 w-32 shrink-0 place-items-center overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)]">
                {draft.iconUrl ? (
                  <FilePreview
                    token={token}
                    alt={t("mods.submission.fields.icon")}
                    className="h-full w-full object-contain"
                    fileId={iconFileId}
                    source={iconPreviewUrl}
                  />
                ) : (
                  <span className="text-4xl font-black text-[var(--muted)]">?</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-black">{t("mods.submission.fields.icon")}</h3>
                <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{t("mods.submission.hints.icon")}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <label
                    className={`button-secondary focus-ring inline-flex cursor-pointer ${iconUploading ? "pointer-events-none opacity-60" : ""}`}
                  >
                    {iconUploading
                      ? t("mods.submission.actions.uploadingIcon")
                      : t(draft.iconUrl ? "mods.submission.actions.replaceIcon" : "mods.submission.actions.uploadIcon")}
                    <input
                      data-field="iconUrl"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="sr-only"
                      disabled={iconUploading}
                      type="file"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (!file) return;
                        if (!file.type.startsWith("image/")) {
                          setMessage(t("mods.submission.iconUploadFailed"));
                          return;
                        }
                        setIconCropFile(file);
                      }}
                    />
                  </label>
                  {draft.iconUrl ? (
                    <button
                      className="button-secondary focus-ring text-[var(--red)]"
                      disabled={iconUploading}
                      type="button"
                      onClick={() => {
                        setDraft((current) => ({ ...current, iconUrl: "" }));
                        setIconPreviewUrl("");
                      }}
                    >
                      {t("common.delete")}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            <ModIdentifierEditor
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
                value={draft.searchKeywords}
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
              <Field
                label={t("mods.submission.fields.githubProjectPath")}
                hint={t("mods.submission.hints.githubProjectPath")}
              >
                <input
                  className="field font-mono"
                  placeholder="FortyTwo/Test"
                  data-field="githubProjectPath"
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
                {draft.githubProjectPath && !githubRepository(draft.githubProjectPath) && (
                  <small className="text-[var(--red)]">{t("editorFlow.repository")}</small>
                )}
              </Field>
            </div>
          </FormSection>

          <FormSection title={t("mods.submission.sections.body")} description={t("mods.submission.sections.bodyHint")}>
            <ToolsPlayground
              embedded
              onBusyChange={setMarkdownUploading}
              documentId={`mod:${siteId || "draft"}:${selectedLocale}:content`}
              editorTitle={`${t("mods.submission.sections.body")} (${selectedLocale})`}
              editorDescription={t("mods.submission.sections.bodyHint")}
              value={localized.contentMarkdown}
              onChange={(contentMarkdown) =>
                setDraft((current) => updateModLocalization(current, selectedLocale, { contentMarkdown }))
              }
            />
          </FormSection>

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
            <OSSUploadBatchStatus busy={galleryUploading} tasks={galleryUploadTasks} onRetry={retryGalleryUpload} />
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
                    <button
                      className="font-bold text-[var(--red)]"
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
                data-field="changeReason"
                value={changeReason}
                onChange={(event) => setChangeReason(event.target.value)}
              />
            </FormSection>
          ) : null}
          {comparison}
          {message ? (
            <p
              className="mb-5 rounded-lg border border-[var(--red)] p-3 font-bold text-[var(--red)]"
              role={issues.length ? "status" : "alert"}
            >
              {issues.length ? t("editorFlow.problems") + " · " : ""}
              {message}
            </p>
          ) : null}
          <div className="flex justify-end">
            <button className="button-primary focus-ring px-6" disabled={blocked} type="submit">
              {submitting
                ? t("mods.submission.actions.submitting")
                : t(siteId ? "mods.submission.actions.submitRevision" : "mods.submission.actions.submit")}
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
            setChallenge(undefined);
            setMessage("");
          }}
          onSubmit={(proof) =>
            void persistSubmission(challenge.snapshot, challenge.reason, proof, challenge.idempotencyKey)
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
