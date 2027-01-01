"use client";
import { useAssetDraft } from "./use-asset-draft";

import { Button } from "./ui/controls";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { normalizeResolvedContent } from "../_lib/editor-api";
import type { LocalizedContentFields, LocalizationVersion } from "../_lib/editor-types";
import { useI18n, type Locale } from "../_lib/i18n-provider";
import { loadSkin, type SkinModel, type SkinTexture, type SkinVisibility, updateSkin } from "../_lib/skin-api";
import type { BlueprintDetailRecord } from "../_lib/blueprint-api";
import { blueprintUploadError, uploadBlueprintAsset } from "../_lib/blueprint-upload";
import { BlueprintCoverField, type CoverDraft } from "./blueprint-cover-field";
import { ProgressBar } from "./ui/progress-bar";
import {
  assetReceiptMessage,
  localizedAssetContentPayload,
  assetNameProblems,
} from "../_lib/localized-asset-update.mts";
import { ContentLanguageSwitcher } from "./editor/content-language-switcher";
import { ToolsPlayground } from "./tools-playground";
import { ReviewLockGate } from "./review-edit-lock";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

type AssetKind = "skin" | "blueprint";

export function LocalizedAssetEditor({ kind, publicId }: { kind: AssetKind; publicId: string }) {
  const { token, user } = useAuthSnapshot();
  return (
    <LocalizedAssetEditorForm
      key={`${user?.id || "guest"}:${token || "guest"}:${kind}:${publicId}`}
      kind={kind}
      publicId={publicId}
    />
  );
}

function LocalizedAssetEditorForm({ kind, publicId }: { kind: AssetKind; publicId: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [selectedLocale, setSelectedLocale] = useState<Locale>(locale);
  const [defaultLocale, setDefaultLocale] = useState<Locale>(locale);
  const [versions, setVersions] = useState<LocalizationVersion<LocalizedContentFields>[]>([]);
  const [skin, setSkin] = useState<SkinTexture | null>(null);
  const [blueprint, setBlueprint] = useState<BlueprintDetailRecord | null>(null);
  const [cover, setCover] = useState<CoverDraft | null>();
  const [savedCover, setSavedCover] = useState<File | null>();
  const [coverDirty, setCoverDirty] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const upload = useRef<AbortController | null>(null);
  const stagedCover = useRef<{ file: File; id: string } | null>(null);
  useEffect(() => () => upload.current?.abort(), []);
  const [tags, setTags] = useState("");
  const [visibility, setVisibility] = useState<SkinVisibility>("public");
  const [model, setModel] = useState<SkinModel>("default");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [markdownBusy, setMarkdownBusy] = useState(false);
  const markdownBusyRef = useRef(false);
  const savingRef = useRef(false);
  const loadedEditorKey = useRef("");

  useEffect(() => {
    if (!ready || !token) return;
    const editorKey = `${kind}:${publicId}:${token}`;
    if (loadedEditorKey.current === editorKey) return;
    let cancelled = false;
    const controller = new AbortController();
    const { signal } = controller;
    queueMicrotask(() => {
      if (!cancelled) {
        setLoading(true);
        setMessage("");
      }
    });
    void (async () => {
      try {
        const [base, rawContent] = await Promise.all([
          kind === "skin"
            ? loadSkin(publicId, token, signal)
            : apiRequest<BlueprintDetailRecord>(
                "/api/v1/blueprints/" + encodeURIComponent(publicId),
                { signal },
                token,
              ),
          apiRequest<unknown>(
            "/api/v1/" +
              (kind === "skin" ? "skins" : "blueprints") +
              "/" +
              encodeURIComponent(publicId) +
              "/content?locale=" +
              encodeURIComponent(locale),
            { signal },
            token,
          ),
        ]);
        const content = normalizeResolvedContent(rawContent);
        if (cancelled) return;
        loadedEditorKey.current = editorKey;
        if (kind === "skin") {
          const value = base as SkinTexture;
          setSkin(value);
          setTags(value.tags.join(", "));
          setVisibility(value.visibility);
          setModel(value.model);
        } else setBlueprint(base as BlueprintDetailRecord);
        setVersions(content.available);
        setDefaultLocale((content?.defaultLocale || locale) as Locale);
        setSelectedLocale((content?.resolvedLocale || content?.defaultLocale || locale) as Locale);
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : t("assetEditor.loadFailed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [kind, loadAttempt, locale, publicId, ready, t, token]);

  const recovery = useAssetDraft(`${user?.id}:${kind}:${publicId}`, !!user && !loading && !!(skin || blueprint),
    versions, defaultLocale, { tags: parseTags(tags), visibility, model, reason: reason.trim() }, coverDirty, saving || markdownBusy,
    (items, language) => { setVersions(items); setDefaultLocale(language); setSelectedLocale(language); });
  const selected = versions.find((item) => item.locale === selectedLocale) ?? {
    locale: selectedLocale,
    fields: { name: "", summary: "", contentMarkdown: "" },
    provenance: "human" as const,
    reviewStatus: "draft" as const,
    editable: true,
  };
  const updateFields = (fields: Partial<LocalizedContentFields>) =>
    setVersions((current) => {
      const next = { ...selected, fields: { ...selected.fields, ...fields } };
      return current.some((item) => item.locale === selectedLocale)
        ? current.map((item) => (item.locale === selectedLocale ? next : item))
        : [...current, next];
    });
  const defaultVersion = versions.find((item) => item.locale === defaultLocale);
  const problems = assetNameProblems(kind, defaultLocale, versions);
  const namesValid = !problems.length;
  const errorIds = Object.fromEntries(problems.map(({ locale }) => [locale, "asset-name-error-" + locale]));

  async function save() {
    if (
      !token ||
      recovery.pending || conflict || savingRef.current ||
      markdownBusyRef.current ||
      (!skin && !blueprint) ||
      !defaultVersion ||
      !namesValid
    )
      return;
    savingRef.current = true;
    setSaving(true);
    setMessage("");
    const controller = new AbortController();
    upload.current = controller;
    let coverFileId = blueprint?.coverFileId;
    let transferring = false;
    try {
      let receipt: unknown;
      const content = localizedAssetContentPayload(defaultLocale, versions);
      if (kind === "skin" && skin) {
        receipt = await updateSkin(
          publicId,
          {
            name: defaultVersion.fields.name.trim(),
            description: defaultVersion.fields.summary,
            tags: parseTags(tags),
            visibility,
            model: skin.kind === "cape" ? "default" : model,
            reason: reason.trim() || t("assetEditor.defaultReason"),
            ...content,
          },
          token,
        );
      } else if (kind === "blueprint" && blueprint) {
        if (coverDirty && cover) {
          if (stagedCover.current?.file !== cover.file) {
            transferring = true;
            setUploadingCover(true);
            const result = await uploadBlueprintAsset(cover.file, token, controller.signal, undefined, publicId);
            controller.signal.throwIfAborted();
            stagedCover.current = { file: cover.file, id: result.id };
            transferring = false;
            setUploadingCover(false);
          }
          coverFileId = stagedCover.current.id;
        } else if (cover === null) coverFileId = "";
        receipt = await apiRequest(
          `/api/v1/blueprints/${encodeURIComponent(publicId)}`,
          {
            method: "PUT", signal: controller.signal,
            body: JSON.stringify({
              baseRevisionId: blueprint.publishedRevisionId ?? "",
              title: defaultVersion.fields.name.trim(),
              description: defaultVersion.fields.contentMarkdown,
              reason: reason.trim() || t("assetEditor.defaultReason"),
              ...content,
              ...(coverDirty ? { coverFileId, expectedCoverFileId: blueprint.coverFileId ?? "" } : {}),
            }),
          },
          token,
        );
      }
      if (blueprint && receipt && typeof receipt === "object" && "revisionId" in receipt &&
          typeof receipt.revisionId === "string" && "updated" in receipt && receipt.updated) {
        setBlueprint({ ...blueprint, coverFileId, publishedRevisionId: receipt.revisionId });
        if (coverDirty) {
          // The same editor can submit a second revision without remounting.
          setSavedCover(cover?.file ?? null);
          setCover(undefined);
          stagedCover.current = null;
        }
      }
      setCoverDirty(false);
      recovery.accept();
      setMessage(t(assetReceiptMessage(receipt, kind, publicId)));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (transferring) setMessage(blueprintUploadError(error, t));
      else if (error instanceof ApiError && error.code === "BLUEPRINT_METADATA_CHANGED") {
        setConflict(true);
        setMessage(t("drafts.revisionConflict"));
      } else setMessage(error instanceof Error ? error.message : t("assetEditor.saveFailed"));
    } finally {
      upload.current = null;
      setUploadingCover(false);
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!token)
    return (
      <LoginRequiredState
        nextPath={`/${kind === "skin" ? "skins" : "blueprints"}/${publicId}/edit`}
        description={t("assetEditor.loginRequired")}
      />
    );
  if (loading) return <PageFeedback title={t("common.loading")} />;
  if (!skin && !blueprint)
    return (
      <PageFeedback
        title={t("assetEditor.loadFailed")}
        description={message}
        tone="danger"
        action={
          <button
            className="button-secondary focus-ring"
            type="button"
            onClick={() => setLoadAttempt((value) => value + 1)}
          >
            {t("common.retry")}
          </button>
        }
      />
    );
  const back = `/${kind === "skin" ? "skins" : "blueprints"}/${publicId}`;
  const editor = (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <div className="mx-auto max-w-6xl px-4 py-7">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
          <div>
            <Link className="target-link text-sm font-bold text-[var(--accent)]" href={back}>
              {t("assetEditor.back")}
            </Link>
            <h1 className="mt-2 text-3xl font-semibold">
              {t(kind === "skin" ? "assetEditor.skinTitle" : "assetEditor.blueprintTitle")}
            </h1>
            <code className="mt-2 block text-xs text-[var(--muted)]">{publicId}</code>
          </div>
        </header>
        {!namesValid && (
          <div role="alert">
            {problems.map((problem) => (
              <button
                type="button"
                className="focus-ring block text-left underline"
                key={problem.locale}
                id={errorIds[problem.locale]}
                onClick={() => {
                  setSelectedLocale(problem.locale as Locale);
                  requestAnimationFrame(() => document.getElementById("asset-name")?.focus());
                }}
              >
                {problem.locale} ·{" "}
                {problem.bytes ? t("editorFlow.nameBytes") : t("assetEditor.nameLimit", { count: problem.limit })}
              </button>
            ))}
          </div>
        )}
        {conflict && <button type="button" className="button-secondary" onClick={() => window.location.reload()}>{t("common.refresh")}</button>}
        {recovery.notice}
        <fieldset className="min-w-0" disabled={saving || recovery.pending}>
          <div className="mt-6">
            <ContentLanguageSwitcher defaultLocale={defaultLocale}
              errorIds={errorIds}
              value={selectedLocale}
              versions={versions}
              onChange={setSelectedLocale}
            />
          </div>
          {blueprint && <div className="mt-5">
            <BlueprintCoverField token={token} disabled={saving || recovery.pending || conflict}
              existing={savedCover === undefined ? blueprint.coverUrl : savedCover ?? undefined} draft={cover} onChange={next => {
                setCover(next);
                setCoverDirty(next !== undefined);
                stagedCover.current = null;
              }} />
            {uploadingCover && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--line)]">
              <ProgressBar label={t("blueprints.uploadPage.cover")} />
            </div>}
          </div>}
          <section className="mt-5 grid grid-cols-1 gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
            <label className="text-sm font-bold">
              {t("assetEditor.name")} ({selectedLocale})
              <input
                className="field mt-1"
                id="asset-name"
                aria-invalid={Boolean(errorIds[selectedLocale])}
                aria-describedby={errorIds[selectedLocale]}
                value={selected.fields.name}
                onChange={(event) => updateFields({ name: event.target.value })}
              />
            </label>
            {kind === "skin" ? (
              <label className="text-sm font-bold">
                {t("assetEditor.introduction")} ({selectedLocale})
                <textarea
                  className="field mt-1 min-h-32"
                  maxLength={1000}
                  value={selected.fields.summary}
                  onChange={(event) => updateFields({ summary: event.target.value })}
                />
              </label>
            ) : (
              <div>
                <h2 id="localized-asset-editor-heading" className="mb-3 text-xl font-bold">{t("assetEditor.introduction")} ({selectedLocale})</h2>
        <ToolsPlayground
                embedded
                documentId={`${kind}:${publicId}:${selectedLocale}:content`}
                labelledBy="localized-asset-editor-heading"
                value={selected.fields.contentMarkdown}
                onChange={(contentMarkdown) => updateFields({ contentMarkdown })}
                onBusyChange={(value) => {
                  markdownBusyRef.current = value;
                  setMarkdownBusy(value);
                }}
              />
              </div>
            )}
          </section>
          {kind === "skin" && skin ? (
            <section className="mt-5 grid gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5 sm:grid-cols-3">
              <label className="text-sm font-bold">
                {t("assetEditor.tags")}
                <input className="field mt-1" value={tags} onChange={(event) => setTags(event.target.value)} />
              </label>
              <label className="text-sm font-bold">
                {t("assetEditor.visibility")}
                <select
                  className="field mt-1"
                  value={visibility}
                  onChange={(event) => setVisibility(event.target.value as SkinVisibility)}
                >
                  <option value="public">{t("assetEditor.visibilityPublic")}</option>
                  <option value="unlisted">{t("assetEditor.visibilityUnlisted")}</option>
                  <option value="private">{t("assetEditor.visibilityPrivate")}</option>
                </select>
              </label>
              {skin.kind === "skin" ? (
                <label className="text-sm font-bold">
                  {t("assetEditor.armModel")}
                  <select
                    className="field mt-1"
                    value={model}
                    onChange={(event) => setModel(event.target.value as SkinModel)}
                  >
                    <option value="default">{t("assetEditor.modelClassic")}</option>
                    <option value="slim">{t("assetEditor.modelSlim")}</option>
                  </select>
                </label>
              ) : null}
            </section>
          ) : null}
          <label className="mt-5 block text-sm font-bold">
            {t("assetEditor.reason")}
            <textarea
              className="field mt-1 min-h-24"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </fieldset>
        <div className="editor-actions">
          <Button variant="primary" busy={saving} disabled={conflict || markdownBusy || !namesValid}
            onClick={() => void save()}>{t("assetEditor.submit")}</Button>
        </div>
        {message ? (
          <p role="status" className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-bold">
            {message}
          </p>
        ) : null}
      </div>
    </main>
  );
  return (
    <ReviewLockGate entityType={kind} publicId={publicId} returnHref={back}>
      {editor}
    </ReviewLockGate>
  );
}

function parseTags(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}
