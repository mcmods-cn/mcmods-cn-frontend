"use client";
import { Button } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { saveReceipt } from "./submission-receipt";

import { CreatorIdentityAvatar } from "./creator-identity";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { ApiError, apiRequest } from "../_lib/api";
import { ModCreateAccess } from "./mod-create-access";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import {
  CreatorDetail,
  CreatorImportResult,
  CreatorKind,
  CreatorLink,
  CreatorLocalization,
  CreatorSnapshot,
  creatorHref,
} from "../_lib/community-api";
import {
  creatorAvatarVerificationMessage,
  initialCreatorAvatarReferences,
  restoredCreatorAvatarNeedsVerification,
  restoredCreatorAvatarReference,
  uploadedCreatorAvatarReference,
} from "../_lib/creator-avatar-references.mts";
import { creatorProfilePayload, profileFields, creatorLinkKey, incompleteLink } from "../_lib/creator-capabilities.mts";
import { Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { uploadUserFileToOSS } from "../_lib/oss-upload";
import { notifySite } from "../_lib/site-notice";
import { useAutoDraft } from "../_lib/use-auto-draft";
import { useEditorWrite } from "./editor/use-editor-write";
import { DraftAutosaveStatus, DraftRevisionComparison } from "./draft-autosave-status";
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { ToolsPlayground } from "./tools-playground";
import { SquareImageCropDialog } from "./square-image-crop-dialog";
import { ReviewLockGate } from "./review-edit-lock";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

const creatorNameMaxBytes = 160;
const nameEncoder = new TextEncoder();

export function CreatorEditorPage({ initialKind, publicId = "" }: { initialKind: CreatorKind; publicId?: string }) {
  const { token, user, ready } = useAuthSnapshot();
  if (ready && user && !publicId && !hasPermission(user, "creator.create"))
    return <main className="mx-auto max-w-3xl"><ModCreateAccess permission="creator.create" /></main>;
  return (
    <CreatorEditorPageContent
      key={`${user?.id || "guest"}:${initialKind}:${publicId}:${token}`}
      initialKind={initialKind}
      publicId={publicId}
    />
  );
}

function CreatorEditorPageContent({ initialKind, publicId }: { initialKind: CreatorKind; publicId: string }) {
  const { t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [detail, setDetail] = useState<CreatorDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const initialized = useRef(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!token || initialized.current) return;
      setLoading(true);
      setError("");
      try {
        const creatorDetail = publicId
          ? await apiRequest<CreatorDetail>(
              `/api/v1/creators/${encodeURIComponent(publicId)}?limit=1`,
              { signal },
              token,
            )
          : null;
        if (signal?.aborted) return;
        if (creatorDetail && creatorDetail.creator.kind !== initialKind) throw new Error(t("creators.kindMismatch"));
        if (creatorDetail && !creatorDetail.canEditProfile) throw new Error(t("creators.editDenied"));
        setDetail(creatorDetail);
        initialized.current = true;
      } catch (loadError) {
        if (!signal?.aborted) setError(loadError instanceof Error ? loadError.message : t("creators.loadFailed"));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [initialKind, publicId, t, token],
  );

  useEffect(() => {
    if (!ready || !token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load, ready, token]);

  if (!ready || (token && loading)) return <PageFeedback title={t("common.loading")} />;
  if (!token)
    return (
      <LoginRequiredState
        nextPath={
          publicId
            ? `${creatorBaseHref(initialKind)}/${publicId}/edit`
            : initialKind === "team"
              ? "/teams/new"
              : "/authors/new"
        }
        description={t("creators.editLoginRequired")}
      />
    );
  if (error || (publicId && !detail))
    return (
      <PageFeedback
        title={error || t("creators.notFound")}
        tone="danger"
        action={
          <button className="button-secondary focus-ring" type="button" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        }
      />
    );

  const editor = <CreatorEditorForm detail={detail} initialKind={initialKind} token={token} />;
  return publicId ? (
    <ReviewLockGate entityType="creator" publicId={publicId} returnHref={`${creatorBaseHref(initialKind)}/${publicId}`}>
      {editor}
    </ReviewLockGate>
  ) : (
    editor
  );
}

function CreatorEditorForm({
  detail,
  initialKind,
  token,
}: {
  detail: CreatorDetail | null;
  initialKind: CreatorKind;
  token: string;
}) {
  const { user } = useAuthSnapshot();
  const { locale, t } = useI18n();
  const router = useRouter();
  const editing = Boolean(detail);
  const writes = useEditorWrite();
  const [baseRevisionId, setBaseRevisionId] = useState<string | null>(detail?.publishedRevisionId ?? "");
  const [revisionConflict, setRevisionConflict] = useState(false);
  const [comparison, setComparison] = useState<CreatorDetail>();
  const [baseline, setBaseline] = useState(() => (detail ? publishedFields(detail) : undefined));
  const [linkError, setLinkError] = useState(-1);
  const [receipt, setReceipt] = useState("");
  const [projectUrl, setProjectUrl] = useState("");
  const [proposal, setProposal] = useState<CreatorImportResult>();
  const [undo, setUndo] = useState<{ name: string; links: CreatorLink[] }>();
  const [kind, setKind] = useState<CreatorKind>(detail?.creator.kind ?? initialKind);
  const [name, setName] = useState(detail?.creator.name ?? "");
  const initialDefaultLocale = (detail?.defaultLocale || "zh-CN") as Locale;
  const [defaultLocale, setDefaultLocale] = useState<Locale>(initialDefaultLocale);
  const [selectedLocale, setSelectedLocale] = useState<Locale>(initialDefaultLocale);
  const [localizations, setLocalizations] = useState<CreatorLocalization[]>(() =>
    creatorEditorLocalizations(detail, initialDefaultLocale),
  );
  const initialAvatar = initialCreatorAvatarReferences(detail);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState(initialAvatar.previewUrl);
  const [avatarPreviewObjectKey, setAvatarPreviewObjectKey] = useState("");
  const avatarPreviewRecovery = useRef(false);
  const avatarPreviewGeneration = useRef(0);
  const [avatarPreviewError, setAvatarPreviewError] = useState(false);
  const [avatarReferenceNeedsVerification, setAvatarReferenceNeedsVerification] = useState(
    initialAvatar.needsVerification,
  );
  const [avatarUrl, setAvatarUrl] = useState(initialAvatar.stableUrl);
  const [avatarFileId, setAvatarFileId] = useState<string | undefined>(detail?.avatarFileId);
  const [links, setLinks] = useState<CreatorLink[]>(detail?.links ?? []);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarCropFile, setAvatarCropFile] = useState<File>();
  const avatarPicker = useRef<HTMLInputElement>(null);
  const [avatarFailure, setAvatarFailure] = useState<{ message: string; file: File }>();
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [importedAvatarPreviewUrl, setImportedAvatarPreviewUrl] = useState("");
  const [importedMemberPreviews, setImportedMemberPreviews] = useState<CreatorImportResult["members"]>([]);
  const [saving, setSaving] = useState(false);
  const [markdownUploading, setMarkdownUploading] = useState(false);
  const mutationInFlight = useRef(false);
  const busy = Boolean(receipt) || saving || importing || uploadingAvatar || markdownUploading;

  const autoDraft = useAutoDraft({
    token,
    draftKey: `creator:${detail?.creator.publicId || `new:${initialKind}`}`,
    projectKey: `creator:${detail?.creator.publicId || `new:${initialKind}`}`,
    kind: "creator",
    title: name.trim() || t(kind === "team" ? "creators.kinds.team" : "creators.kinds.author"),
    editUrl: detail
      ? `${creatorBaseHref(detail.creator.kind)}/${detail.creator.publicId}/edit`
      : `${creatorBaseHref(initialKind)}/new`,
    enabled: true,
    value: {
      baseRevisionId,
      baseline,
      kind,
      name,
      defaultLocale,
      selectedLocale,
      localizations,
      avatarUrl,
      avatarFileId,
      avatarReferenceNeedsVerification,
      links,
    },
    onRestore: (restored) => {
      if (detail) {
        const restoredBase = typeof restored.baseRevisionId === "string" ? restored.baseRevisionId : null;
        setBaseRevisionId(restoredBase);
        setBaseline(
          restored.baseline ?? (restoredBase === detail.publishedRevisionId ? publishedFields(detail) : undefined),
        );
        setComparison(undefined);
        setRevisionConflict(restoredBase !== (detail.publishedRevisionId ?? ""));
      }
      setKind(restored.kind);
      setName(restored.name);
      setDefaultLocale(restored.defaultLocale);
      setSelectedLocale(restored.selectedLocale);
      setLocalizations(restored.localizations);
      avatarPreviewGeneration.current++;
      avatarPreviewRecovery.current = false;
      setAvatarUrl(restoredCreatorAvatarReference(restored, detail));
      setAvatarFileId(restored.avatarFileId);
      setAvatarReferenceNeedsVerification(restoredCreatorAvatarNeedsVerification(restored, detail));
      setAvatarPreviewObjectKey("");
      setAvatarPreviewUrl(restored.avatarFileId === detail?.avatarFileId ? initialAvatar.previewUrl : "");
      setAvatarPreviewError(Boolean(restored.avatarFileId && restored.avatarFileId !== detail?.avatarFileId));
      setLinks(restored.links);
    },
  });

  const localized = creatorLocalization(localizations, selectedLocale);
  const localizationVersions = localizations.map((item) => ({
    locale: item.locale,
    fields: item,
    provenance: "human" as const,
    reviewStatus: "approved" as const,
    editable: true,
  }));

  const returnHref = detail ? creatorHref(detail.creator) : "/authors";
  const nameTooLong = nameEncoder.encode(name.trim()).length > creatorNameMaxBytes;
  const snapshot = useMemo<CreatorSnapshot>(
    () => ({
      kind,
      name: name.trim(),
      descriptionMarkdown: creatorLocalization(localizations, defaultLocale).contentMarkdown,
      defaultLocale,
      localizations,
      avatarUrl,
      avatarFileId,
      links: links
        .filter((link) => !("newRow" in link) || link.type.trim() || link.url.trim() || link.label.trim())
        .map((link) => ({ type: link.type.trim(), url: link.url.trim(), label: link.label.trim() })),
      members: [],
    }),
    [avatarFileId, avatarUrl, defaultLocale, kind, links, localizations, name],
  );

  async function uploadAvatar(file: File) {
    if (mutationInFlight.current || busy) return;
    mutationInFlight.current = true;
    setUploadingAvatar(true);
    setAvatarFailure(undefined);
    avatarPreviewGeneration.current++;
    try {
      const uploaded = await uploadUserFileToOSS(
        file,
        token,
        `creator_avatar:${kind}:${detail?.creator.publicId || "new"}`,
      );
      setAvatarFileId(uploaded.id);
      setAvatarReferenceNeedsVerification(false);
      setAvatarUrl(uploadedCreatorAvatarReference(uploaded));
      setAvatarPreviewUrl(uploaded.accessUrl || uploaded.url || "");
      setAvatarPreviewObjectKey(uploaded.objectKey);
      avatarPreviewRecovery.current = false;
      setAvatarPreviewError(false);
      setImportedAvatarPreviewUrl("");
    } catch (uploadError) {
      setAvatarFailure({ file, message: apiErrorMessage(uploadError, t, t("creators.avatarUploadFailed")) });
    } finally {
      mutationInFlight.current = false;
      setUploadingAvatar(false);
    }
  }

  async function refreshAvatarPreview(manual = false) {
    if ((!avatarPreviewObjectKey && !avatarFileId && !detail) || (!manual && avatarPreviewRecovery.current)) return;
    const generation = avatarPreviewGeneration.current;
    const selectedFileId = avatarFileId;
    avatarPreviewRecovery.current = true;
    setAvatarPreviewError(true);
    try {
      let previewUrl: string;
      let verifiedCurrentReference: ReturnType<typeof initialCreatorAvatarReferences> | undefined;
      if (!avatarPreviewObjectKey && detail && selectedFileId === detail.avatarFileId) {
        const refreshed = await apiRequest<CreatorDetail>(
          `/api/v1/creators/${encodeURIComponent(detail.creator.publicId)}?limit=1`,
          {},
          token,
        );
        if (refreshed.avatarFileId !== selectedFileId) throw new Error(t("creators.loadFailed"));
        previewUrl = refreshed.creator.avatarUrl;
        verifiedCurrentReference = initialCreatorAvatarReferences(refreshed);
      } else {
        const result = await apiRequest<{ url: string }>(
          "/api/v1/users/me/files/presign",
          {
            method: "POST",
            body: JSON.stringify({ objectKey: avatarPreviewObjectKey || undefined, fileId: selectedFileId }),
          },
          token,
        );
        previewUrl = result.url;
      }
      if (generation !== avatarPreviewGeneration.current) return;
      setAvatarPreviewUrl(previewUrl);
      if (verifiedCurrentReference && !verifiedCurrentReference.needsVerification) {
        setAvatarUrl(verifiedCurrentReference.stableUrl);
        setAvatarReferenceNeedsVerification(false);
      }
    } catch (error) {
      if (generation !== avatarPreviewGeneration.current) return;
      notifySite(
        error instanceof Error ? error.message : t("creators.avatarUploadFailed"),
        t("creators.avatar"),
        "danger",
      );
    }
  }

  async function importCreatorProfile() {
    if (!importUrl.trim() || busy || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setImporting(true);
    setProposal(undefined);
    setImportedAvatarPreviewUrl("");
    setImportedMemberPreviews([]);
    try {
      const imported = await apiRequest<CreatorImportResult>(
        "/api/v1/creator-imports",
        {
          method: "POST",
          body: JSON.stringify({ kind, url: importUrl.trim(), projectUrl: projectUrl.trim() || undefined }),
        },
        token,
      );
      setProposal(imported);
      setImportedAvatarPreviewUrl(imported.avatarUrl);
      setImportedMemberPreviews(imported.members);
    } catch (importError) {
      notifySite(
        importError instanceof Error ? importError.message : t("creators.importFailed"),
        t("creators.importProfile"),
        "danger",
      );
    } finally {
      mutationInFlight.current = false;
      setImporting(false);
    }
  }

  async function comparePublished() {
    if (!detail || busy) return;
    const request = writes.beginWrite();
    if (!request) return;
    setSaving(true);
    try {
      const latest = await apiRequest<CreatorDetail>(
        `/api/v1/creators/${encodeURIComponent(detail.creator.publicId)}?limit=1`,
        { signal: request.signal },
        token,
      );
      if (!request.signal.aborted && latest.canEditProfile) setComparison(latest);
      else if (!request.signal.aborted) notifySite(t("creators.editDenied"), t("creators.title"), "danger");
    } catch (error) {
      if (!request.signal.aborted)
        notifySite(error instanceof Error ? error.message : t("creators.loadFailed"), t("creators.title"), "danger");
    } finally {
      if (writes.finishWrite(request)) setSaving(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!autoDraft.canSubmit || snapshot.links.length > 64) return;
    if (!snapshot.name || nameTooLong) {
      document.getElementById("creator-name")?.focus();
      return;
    }
    if (
      busy ||
      mutationInFlight.current ||
      (editing && (baseRevisionId === null || revisionConflict))
    )
      return;
    const row = incompleteLink(snapshot.links);
    if (row >= 0) {
      const index = links
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !("newRow" in item) || item.type.trim() || item.url.trim() || item.label.trim())[
        row
      ].index;
      setLinkError(index);
      document.getElementById("creator-link-" + index + (links[index].type.trim() ? "-url" : "-type"))?.focus();
      return;
    }
    if (avatarReferenceNeedsVerification) {
      notifySite(creatorAvatarVerificationMessage(locale), t("creators.avatar"), "danger");
      return;
    }
    const request = writes.beginWrite();
    if (!request) return;
    mutationInFlight.current = true;
    setSaving(true);
    try {
      const profilePayload = creatorProfilePayload(snapshot);
      const result = editing
        ? await apiRequest<{ reviewStatus: "pending" | "approved"; changeRequestId: string }>(
            `/api/v1/creators/${encodeURIComponent(detail!.creator.publicId)}`,
            { method: "PUT", body: JSON.stringify({ ...profilePayload, baseRevisionId }), signal: request.signal },
            token,
          )
        : await apiRequest<{ publicId: string; reviewStatus: "pending" | "approved"; changeRequestId: string }>(
            "/api/v1/creators",
            { method: "POST", body: JSON.stringify(profilePayload), signal: request.signal },
            token,
          );
      if (request.signal.aborted) return;
      const publicId = editing ? detail!.creator.publicId : "publicId" in result ? result.publicId : "";
      const targetUrl = `${creatorBaseHref(kind)}/${publicId}`;
      if (!editing) {
        const picker = new URLSearchParams(location.hash.slice(1)).get("picker");
        if (picker && /^[a-f0-9-]{36}$/.test(picker) && "BroadcastChannel" in window) {
          const channel = new BroadcastChannel("creator-picker:" + picker);
          channel.postMessage({ publicId, status: result.reviewStatus });
          channel.close();
        }
      }
      const hasReceipt = saveReceipt(user?.id, "creator:" + publicId, result);
      setReceipt(result.changeRequestId || String(publicId));
      let draftCompletionFailed = false;
      try {
        await autoDraft.completeDraft({
          projectKey: `creator:${publicId}`,
          projectTitle: snapshot.name,
          targetUrl,
          changeRequestId: result.changeRequestId,
        });
      } catch {
        draftCompletionFailed = true;
      }
      if (request.signal.aborted) return;
      if (!hasReceipt || draftCompletionFailed)
        notifySite(
          draftCompletionFailed
            ? t("drafts.completionFailed")
            : result.reviewStatus === "pending"
              ? t(editing ? "creators.editSubmitted" : "creators.createSubmitted")
              : t(editing ? "creators.editSaved" : "creators.createSaved"),
          t("creators.title"),
          draftCompletionFailed ? "info" : "success",
        );
      router.push(targetUrl);
    } catch (saveError) {
      if (request.signal.aborted) return;
      if (
        saveError instanceof ApiError &&
        ["CREATOR_EDIT_CONFLICT", "CREATOR_REVISION_REQUIRED"].includes(saveError.code ?? "")
      ) {
        setRevisionConflict(true);
        setComparison(undefined);
        return;
      }
      notifySite(
        saveError instanceof Error ? saveError.message : t(editing ? "creators.editFailed" : "creators.createFailed"),
        t("creators.title"),
        "danger",
      );
    } finally {
      mutationInFlight.current = false;
      if (writes.finishWrite(request)) setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <form
        id="creator-import"
        onSubmit={(event) => {
          event.preventDefault();
          void importCreatorProfile();
        }}
      />
      <form
        onInputCapture={autoDraft.markEdited}
        className="mx-auto max-w-7xl px-4 py-7"
        aria-busy={busy}
        onSubmit={submit}
      >
        <fieldset className="min-w-0" disabled={busy}>
          <Link
            className="focus-ring inline-flex rounded-sm text-sm font-bold text-[var(--accent)] hover:underline"
            aria-disabled={busy}
            tabIndex={busy ? -1 : undefined}
            onClick={(event) => {
              if (busy) event.preventDefault();
            }}
            href={returnHref}
          >
            ← {t(editing ? "creators.backToDetail" : "creators.backToList")}
          </Link>
          <header className="mt-4 flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
            <div>
              <h1 className="text-3xl font-bold">
                {editing ? t("creators.editTitle", { name: detail!.creator.name }) : t("creators.createTitle")}
              </h1>
              <p className="mt-2 text-sm text-[var(--muted)]">{t("creators.editReviewHint")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <DraftAutosaveStatus
                delay={autoDraft.delay} retry={autoDraft.retry}
                error={autoDraft.error}
                savedAt={autoDraft.savedAt}
                status={autoDraft.status}
                restoreChoice={autoDraft.restoreChoice}
              />
              {autoDraft.recovery === "failed" && <button type="button" className="button-secondary focus-ring" onClick={autoDraft.continuePublished}>
                {t("editorFlow.continuePublished")}
              </button>}
              <Link
                className="button-secondary focus-ring"
                aria-disabled={busy}
                tabIndex={busy ? -1 : undefined}
                onClick={(event) => {
                  if (busy) event.preventDefault();
                }}
                href={returnHref}
              >
                {t("common.cancel")}
              </Link>
            </div>
          </header>

          {receipt && (
            <p role="status" className="break-all">
              {t("editorFlow.receipt")} {receipt}
            </p>
          )}
          {revisionConflict ? (
            <section className="mt-4 grid gap-3 rounded-lg border border-[var(--warning)] p-3" aria-live="polite">
              <p>{t("creators.revisionConflict")}</p>
              <button
                className="button-secondary focus-ring justify-self-start"
                type="button"
                onClick={() => void comparePublished()}
              >
                {t("creators.comparePublished")}
              </button>
              {comparison && (
                <DraftRevisionComparison
                  key={comparison.publishedRevisionId}
                  draft={profileFields(snapshot)}
                  snapshot={publishedFields(comparison)}
                  original={baseline}
                  requireResolution
                  onConfirm={(merged) => {
                    const latest = publishedFields(comparison);
                    setName(merged.name);
                    setLocalizations(merged.localizations);
                    setDefaultLocale(merged.defaultLocale as Locale);
                    setSelectedLocale(merged.defaultLocale as Locale);
                    setLinks(merged.links);
                    setUndo(undefined);
                    if (merged.avatar[0] === latest.avatar[0] && merged.avatar[1] === latest.avatar[1]) {
                      const avatar = initialCreatorAvatarReferences(comparison);
                      avatarPreviewGeneration.current++;
                      setAvatarFileId(avatar.fileId);
                      setAvatarUrl(avatar.stableUrl);
                      setAvatarPreviewUrl(avatar.previewUrl);
                      setAvatarPreviewObjectKey("");
                      setAvatarReferenceNeedsVerification(avatar.needsVerification);
                      setAvatarPreviewError(false);
                      setImportedAvatarPreviewUrl("");
                    }
                    setBaseline(latest);
                    setBaseRevisionId(comparison.publishedRevisionId ?? "");
                    setRevisionConflict(false);
                    setComparison(undefined);
                    autoDraft.markEdited();
                  }}
                />
              )}
              {comparison && (
                <button className="button-secondary focus-ring" type="button" onClick={() => setComparison(undefined)}>
                  {t("common.cancel")}
                </button>
              )}
            </section>
          ) : null}
          <fieldset className="min-w-0" disabled={!!comparison}>
            <section className="mt-6 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
              <h2 className="font-bold">{t("creators.importProfile")}</h2>
              <p className="mt-1 text-sm leading-6 text-[var(--muted)]">
                {t(kind === "team" ? "creators.importTeamHint" : "creators.importAuthorHint")}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                <input
                  className="field"
                  placeholder={
                    kind === "team" ? "https://modrinth.com/organization/…" : "https://modrinth.com/user/…"
                  }
                  form="creator-import"
                  type="url" name="importUrl" autoComplete="off" spellCheck={false}
                  aria-label={t("creators.importProfile")}
                  value={importUrl}
                  onChange={(event) => setImportUrl(event.target.value)}
                />
                {kind === "author" && (
                  <input
                    className="field"
                    form="creator-import"
                    type="url" name="projectUrl" autoComplete="off" spellCheck={false}
                    aria-label={t("editorFlow.creatorProject")}
                    placeholder="https://modrinth.com/mod/…"
                    value={projectUrl}
                    onChange={(e) => setProjectUrl(e.target.value)}
                  />
                )}
                <button
                  className="button-secondary focus-ring"
                  disabled={busy || !importUrl.trim()}
                  type="submit"
                  form="creator-import"
                >
                  {importing ? t("common.loading") : t("creators.importAction")}
                </button>
              </div>
              {proposal && (
                <ImportPreview
                  key={JSON.stringify([name, links])}
                  current={links}
                  name={name}
                  proposal={proposal}
                  onCancel={() => {
                    setProposal(undefined);
                    setImportedAvatarPreviewUrl("");
                    setImportedMemberPreviews([]);
                  }}
                  onApply={(nextName, nextLinks) => {
                    setUndo({ name, links });
                    setLinkError(-1);
                    setName(nextName);
                    setLinks(nextLinks);
                    setProposal(undefined);
                    autoDraft.markEdited();
                  }}
                />
              )}
              {undo && (
                <button
                  type="button"
                  className="button-secondary focus-ring"
                  onClick={() => {
                    setLinkError(-1);
                    setName(undo.name);
                    setLinks(undo.links);
                    setUndo(undefined);
                    setImportedAvatarPreviewUrl("");
                    setImportedMemberPreviews([]);
                  }}
                >
                  {t("editorFlow.undoImport")}
                </button>
              )}
              {importedMemberPreviews.length ? (
                <div className="mt-4 rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] p-3">
                  <p className="text-sm font-bold">
                    {t("creators.importMemberPreview", { count: importedMemberPreviews.length })}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{t("creators.importMemberPreviewHint")}</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {importedMemberPreviews.map((member, index) => (
                      <article
                        className="flex min-w-0 items-center gap-3 rounded-md border border-[var(--line)] bg-[var(--panel)] p-3"
                        key={`${member.profileUrl || member.name}:${index}`}
                      >
                        <CreatorIdentityAvatar size="large" creator={member} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold">{member.name}</span>
                          <span className="block truncate text-xs text-[var(--muted)]">
                            {member.externalRole || t("creators.importRoleUnknown")} → {member.suggestedRole}
                          </span>
                          <span
                            className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-bold ${(member.permissionGranting || member.inheritsTeamAccess) ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--accent-soft)] text-[var(--accent)]"}`}
                          >
                            {t(
                              member.inheritsTeamAccess ? "creators.inheritsTeamAccess" : member.permissionGranting
                                ? "creators.importRoleGrantsAccess"
                                : "creators.importRoleDisplayOnly",
                            )}
                          </span>
                        </span>
                      </article>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>

            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              {!editing ? (
                <label className="block">
                  <span className="mb-1 block text-sm font-bold">{t("creators.kind")}</span>
                  <select
                    className="field"
                    value={kind}
                    onChange={(event) => {
                      setKind(event.target.value as CreatorKind);
                      setProposal(undefined);
                      setProjectUrl("");
                      setUndo(undefined);
                      setImportedAvatarPreviewUrl("");
                      setImportedMemberPreviews([]);
                    }}
                  >
                    <option value="author">{t("creators.kinds.author")}</option>
                    <option value="team">{t("creators.kinds.team")}</option>
                  </select>
                </label>
              ) : null}
              <label className={`block ${editing ? "lg:col-span-2" : ""}`}>
                <span className="mb-1 block text-sm font-bold">{t("creators.name")}</span>
                <input
                  className="field"
                  autoFocus={!editing} name="creatorName" id="creator-name"
                  maxLength={creatorNameMaxBytes}
                  aria-invalid={nameTooLong || undefined}
                  aria-describedby={nameTooLong ? "creator-name-limit" : undefined}
                  required
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setUndo(undefined);
                  }}
                />
                {nameTooLong && (
                  <small id="creator-name-limit" role="status" className="text-[var(--danger)]">
                    {t("creators.nameByteLimit", { count: creatorNameMaxBytes })}
                  </small>
                )}
              </label>
            </div>

            <div className="mt-6 grid gap-3 lg:grid-cols-[1fr_260px]">
              <ContentLanguageSwitcher defaultLocale={defaultLocale}
                value={selectedLocale}
                versions={localizationVersions}
                onChange={setSelectedLocale}
              />
              <label className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-bold">
                {t("mods.submission.defaultLocale")}
                <select
                  className="field mt-3"
                  value={defaultLocale}
                  onChange={(event) => {
                    const nextLocale = event.target.value as Locale;
                    setDefaultLocale(nextLocale);
                    setSelectedLocale(nextLocale);
                    setLocalizations((current) => ensureCreatorLocalization(current, nextLocale));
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

            <div className="mt-6 grid gap-5 xl:grid-cols-2">
              <section className="rounded-lg border border-[var(--line)] p-4">
                <h2 className="font-bold">{t("creators.avatar")}</h2>
                <div className="mt-3 flex items-center gap-3">
                  <CreatorIdentityAvatar
                    size="large"
                    creator={{ avatarUrl: importedAvatarPreviewUrl || avatarPreviewUrl || avatarUrl, name }}
                    onLoad={() => setAvatarPreviewError(false)}
                    onError={() => {
                      setAvatarPreviewError(true);
                      void refreshAvatarPreview();
                    }}
                  />
                  <Button busy={uploadingAvatar} onClick={() => avatarPicker.current?.click()}>
                    {t("creators.chooseAvatar")}
                  </Button>
                  <input ref={avatarPicker} hidden aria-label={t("creators.chooseAvatar")}
                      accept="image/png,image/jpeg,image/webp,image/gif,image/apng,.apng"
                      disabled={uploadingAvatar}
                      type="file"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) setAvatarCropFile(file);
                      }}
                    />
                </div>
                {avatarFailure && <div role="alert" className="editor-error mt-2 flex items-center gap-2">
                  {avatarFailure.message}
                  <IconButton icon="refresh" label={t("common.retry")} disabled={busy} onClick={() => void uploadAvatar(avatarFailure.file)} />
                  <IconButton icon="close" label={t("editorFlow.discardUpload")} onClick={() => setAvatarFailure(undefined)} />
                </div>}
                {avatarPreviewError || avatarReferenceNeedsVerification ? (
                  <button
                    className="button-secondary focus-ring mt-2"
                    type="button"
                    onClick={() => void refreshAvatarPreview(true)}
                  >
                    {t("common.retry")}
                  </button>
                ) : null}
                {importedAvatarPreviewUrl ? (
                  <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{t("creators.importAvatarPreviewOnly")}</p>
                ) : null}
              </section>
              <LinkEditor
                links={links}
                error={linkError}
                onChange={(next) => {
                  setLinks(next);
                  setUndo(undefined);
                  setLinkError(-1);
                }}
              />
            </div>
            <section className="mt-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 id="creator-editor-heading" className="font-bold">
                  {t("creators.introduction")} ({selectedLocale})
                </h2>
                <span className="text-xs text-[var(--muted)]">Markdown</span>
              </div>
              <ToolsPlayground
                embedded
                documentId={`creator:${detail?.creator.publicId || `new:${initialKind}`}:${selectedLocale}:content`}
                labelledBy="creator-editor-heading"
                value={localized.contentMarkdown}
                onBusyChange={setMarkdownUploading}
                onChange={(contentMarkdown) =>
                  setLocalizations((current) => updateCreatorLocalization(current, selectedLocale, { contentMarkdown }))
                }
              />
            </section>
          </fieldset>
          <div className="editor-actions">
            {snapshot.links.length > 64 && <p role="alert" className="text-sm text-[var(--danger)]">{t("mods.submission.sections.links")} · {snapshot.links.length} / 64</p>}
            <Button variant="primary" disabled={!autoDraft.canSubmit || busy || revisionConflict || snapshot.links.length > 64} busy={saving} type="submit">
              {t(editing ? "common.save" : "common.create")}
            </Button>
          </div>
        </fieldset>
      </form>
      <SquareImageCropDialog
        allowGif
        file={avatarCropFile}
        minimumSize={1}
        outputSizes={[256]}
        onCancel={() => setAvatarCropFile(undefined)}
        onConfirm={(output) => {
          URL.revokeObjectURL(output.previewUrl);
          const avatar = output.files.get(256);
          setAvatarCropFile(undefined);
          if (avatar) void uploadAvatar(avatar);
        }}
      />
    </main>
  );
}

function LinkEditor({
  links,
  onChange,
  error,
}: {
  error: number;
  links: CreatorLink[];
  onChange: (links: CreatorLink[]) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-bold">{t("creators.relatedLinks")}</h2>
        <button
          className="button-secondary focus-ring px-3 py-1.5 text-sm"
          type="button"
          onClick={() => onChange([...links, { type: "", url: "", label: "", newRow: true } as CreatorLink])}
        >
          + {t("common.add")}
        </button>
      </div>
      <div className="mt-3 grid gap-3">
        {links.map((link, index) => (
          <div className="grid gap-2 rounded-md bg-[var(--panel-subtle)] p-3" key={index}>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                className="field"
                id={"creator-link-" + index + "-type"}
                aria-invalid={error === index}
                placeholder={t("creators.linkType")}
                value={link.type}
                onChange={(event) =>
                  onChange(
                    links.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, type: event.target.value } : item,
                    ),
                  )
                }
              />
              <input aria-label={t("creators.linkLabel")}
                className="field"
                placeholder={t("creators.linkLabel")}
                value={link.label}
                onChange={(event) =>
                  onChange(
                    links.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, label: event.target.value } : item,
                    ),
                  )
                }
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <input
                className="field"
                id={"creator-link-" + index + "-url"} aria-label={"URL " + (index + 1)}
                name="linkUrl" inputMode="url" spellCheck={false} autoComplete="off"
                aria-invalid={error === index}
                placeholder="https://…"
                type="url"
                value={link.url}
                onChange={(event) =>
                  onChange(
                    links.map((item, itemIndex) => (itemIndex === index ? { ...item, url: event.target.value } : item)),
                  )
                }
              />
              <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => window.confirm(t("editorFlow.confirmDelete")) && onChange(links.filter((_, itemIndex) => itemIndex !== index))} />
            </div>
            {error === index && <p role="alert">{t("editorFlow.incompleteLink")}</p>}
          </div>
        ))}
        {!links.length ? <p className="text-sm text-[var(--muted)]">{t("creators.noLinks")}</p> : null}
      </div>
    </section>
  );
}

function creatorBaseHref(kind: CreatorKind) {
  return kind === "team" ? "/teams" : "/authors";
}

function creatorEditorLocalizations(detail: CreatorDetail | null, defaultLocale: Locale): CreatorLocalization[] {
  if (detail?.localizations?.length) return detail.localizations.map((item) => ({ ...item }));
  return [
    {
      locale: defaultLocale,
      contentMarkdown: detail?.descriptionMarkdown ?? "",
    },
  ];
}

function creatorLocalization(localizations: CreatorLocalization[], locale: Locale): CreatorLocalization {
  return localizations.find((item) => item.locale === locale) ?? { locale, contentMarkdown: "" };
}

function ensureCreatorLocalization(localizations: CreatorLocalization[], locale: Locale) {
  return localizations.some((item) => item.locale === locale)
    ? localizations
    : [...localizations, { locale, contentMarkdown: "" }];
}

function updateCreatorLocalization(
  localizations: CreatorLocalization[],
  locale: Locale,
  patch: Partial<Pick<CreatorLocalization, "contentMarkdown">>,
) {
  const current = creatorLocalization(localizations, locale);
  const next = { ...current, ...patch };
  return localizations.some((item) => item.locale === locale)
    ? localizations.map((item) => (item.locale === locale ? next : item))
    : [...localizations, next];
}

function publishedFields(detail: CreatorDetail) {
  const defaultLocale = detail.defaultLocale || "zh-CN";
  return profileFields({
    kind: detail.creator.kind,
    name: detail.creator.name,
    defaultLocale,
    localizations: creatorEditorLocalizations(detail, defaultLocale as Locale),
    descriptionMarkdown: detail.descriptionMarkdown,
    avatarUrl: initialCreatorAvatarReferences(detail).stableUrl,
    avatarFileId: detail.avatarFileId,
    links: detail.links,
  });
}

function ImportPreview({
  current,
  name,
  proposal,
  onCancel,
  onApply,
}: {
  current: CreatorLink[];
  name: string;
  proposal: CreatorImportResult;
  onCancel: () => void;
  onApply: (name: string, links: CreatorLink[]) => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const candidates = new Map(proposal.links.map((link) => [creatorLinkKey(link), link]));
  function toggle(id: string, label: string) {
    return (
      <label key={id} className="block [overflow-wrap:anywhere]">
        <input
          type="checkbox"
          checked={selected.has(id)}
          onChange={() => {
            const next = new Set(selected);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            setSelected(next);
          }}
        />{" "}
        {label}
      </label>
    );
  }
  const existing = new Map(current.map((link) => [creatorLinkKey(link), link]));
  return (
    <fieldset className="my-3 min-w-0 space-y-2">
      <legend>{t("creators.importProfile")}</legend>
      {name !== proposal.name && toggle("name", name + " → " + proposal.name)}
      {current.map(
        (link, i) =>
          !candidates.has(creatorLinkKey(link)) &&
          toggle("remove" + i, "− " + link.type + " " + link.url + " " + link.label),
      )}
      {Array.from(candidates, ([key, link]) => {
        const previous = existing.get(key);
        return previous?.label === link.label
          ? null
          : toggle(key, (previous ? previous.label + " → " : "+ ") + link.type + " " + link.url + " " + link.label);
      })}
      <button
        className="button-primary focus-ring"
        type="button"
        onClick={() => {
          const next = current
            .filter((_, i) => !selected.has("remove" + i))
            .map((link) => (selected.has(creatorLinkKey(link)) ? candidates.get(creatorLinkKey(link))! : link));
          for (const [key, link] of candidates) if (!existing.has(key) && selected.has(key)) next.push(link);
          onApply(selected.has("name") ? proposal.name : name, next);
        }}
      >
        {t("editorFlow.applyImport")}
      </button>
      <button className="button-secondary focus-ring" type="button" onClick={onCancel}>
        {t("common.cancel")}
      </button>
    </fieldset>
  );
}
