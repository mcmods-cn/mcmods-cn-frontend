"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { catalogReturnURL } from "../_lib/global-catalog-route.mts";
import { CatalogFrame, ErrorBox, Loading } from "./global-catalog-frame";
import type { RecipeEditorLabels } from "./editor/recipe-editor";
import type { RecipeTemplateEditorLabels } from "./editor/recipe-template-editor";
import { LoginRequiredState } from "./page-feedback";
import { RecipeEditor } from "./editor/recipe-editor";
import { RecipeTemplateEditor } from "./editor/recipe-template-editor";
import { loadRecipe, loadRecipeTemplate } from "../_lib/recipe-editor-api";

export function CatalogRecipeTemplateEditorRoute({ recipeTypePublicId, templatePublicId = "" }: { recipeTypePublicId: string; templatePublicId?: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const router = useRouter();
  const nextPath = catalogReturnURL(useSearchParams());
  const { initialValue, loading, error, retry } = useScopedRecipeEditorRecord(templatePublicId, recipeTypePublicId, ready && hasPermission(user, "content.write") ? token : "", loadRecipeTemplate, t("catalogEditor.loadFailed"));
  const title = t(templatePublicId ? "catalogEditor.templateEdit" : "catalogEditor.templateCreate");
  if (!ready) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><Loading /></CatalogFrame>;
  if (!user) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><LoginRequiredState compact nextPath={nextPath} description={t("catalogEditor.loginRequired")} /></CatalogFrame>;
  if (!hasPermission(user, "content.write")) return <CatalogFrame active="recipes" title={title} description={recipeTypePublicId}><ErrorBox text={t("editorFlow.writeDenied")} /></CatalogFrame>;
  if (loading) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><Loading /></CatalogFrame>;
  if (error || templatePublicId && !initialValue) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><ErrorBox text={error || t("catalogEditor.loadFailed")} /><button className="button-secondary focus-ring" type="button" onClick={retry}>{t("common.retry")}</button></CatalogFrame>;
  return <CatalogFrame active="recipes" description={t("catalogEditor.templateDescription")} title={title}>
    <div className="mb-5 border-b border-[var(--line)] pb-3"><Link className="font-bold text-[var(--accent)] hover:underline" href={`/recipe-types?publicId=${encodeURIComponent(recipeTypePublicId)}`}>{t("globalCatalog.backToRecipeTypes")}</Link></div>
    <RecipeTemplateEditor
      defaultLocale={locale}
      initialValue={initialValue}
      labels={recipeTemplateLabels(t)}
      recipeTypePublicId={recipeTypePublicId}
      token={token}
      onDeleted={(result) => { if (result.reviewStatus === "approved") router.replace(`/recipe-types?publicId=${encodeURIComponent(recipeTypePublicId)}`); }}
      onSaved={(result) => {
        if (!templatePublicId && result.reviewStatus === "approved" && result.objectPublicId) router.replace(`/recipe-types?editor=template-edit&publicId=${encodeURIComponent(recipeTypePublicId)}&templatePublicId=${encodeURIComponent(result.objectPublicId)}`);
      }}
    />
  </CatalogFrame>;
}

export function CatalogRecipeEditorRoute({ recipeTypePublicId: requestedType, recipePublicId = "" }: { recipeTypePublicId: string; recipePublicId?: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const router = useRouter();
  const closeOnComplete = useSearchParams().get("closeOnComplete") === "1";
  const nextPath = catalogReturnURL(useSearchParams());
  const { initialValue, loading, error, retry } = useScopedRecipeEditorRecord(recipePublicId, requestedType, ready && hasPermission(user, "content.write") ? token : "", loadRecipe, t("catalogEditor.loadFailed"));
  const recipeTypePublicId = initialValue?.recipeTypePublicId || requestedType;
  const title = t(recipePublicId ? "catalogEditor.recipeEdit" : "catalogEditor.recipeCreate");
  if (!ready) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><Loading /></CatalogFrame>;
  if (!user) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><LoginRequiredState compact nextPath={nextPath} description={t("catalogEditor.loginRequired")} /></CatalogFrame>;
  if (!hasPermission(user, "content.write")) return <CatalogFrame active="recipes" title={title} description={recipeTypePublicId}><ErrorBox text={t("editorFlow.writeDenied")} /></CatalogFrame>;
  if (loading) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><Loading /></CatalogFrame>;
  if (error || recipePublicId && !initialValue) return <CatalogFrame active="recipes" description={recipeTypePublicId} title={title}><ErrorBox text={error || t("catalogEditor.loadFailed")} /><button className="button-secondary focus-ring" type="button" onClick={retry}>{t("common.retry")}</button></CatalogFrame>;
  const seed = initialValue ?? { recipeTypePublicId, templatePublicId: "", applicableVersionIds: [], canonicalSourceId: "", definition: {}, bindings: {}, defaultLocale: locale };
  const returnHref = `/recipe-types?publicId=${encodeURIComponent(recipeTypePublicId)}`;
  const finishEditing = () => {
    if (!closeOnComplete) {
      router.replace(returnHref);
      return;
    }
    window.close();
    window.setTimeout(() => {
      if (!window.closed) router.replace(returnHref);
    }, 100);
  };
  return <CatalogFrame active="recipes" description={t("catalogEditor.recipeDescription")} title={title}>
    <div className="mb-5 border-b border-[var(--line)] pb-3">{closeOnComplete ? <button className="font-bold text-[var(--accent)] hover:underline" type="button" onClick={finishEditing}>{t("globalCatalog.backToRecipeTypes")}</button> : <Link className="font-bold text-[var(--accent)] hover:underline" href={returnHref}>{t("globalCatalog.backToRecipeTypes")}</Link>}</div>
    <RecipeEditor
      defaultLocale={locale}
      initialValue={seed}
      labels={recipeEditorLabels(t)}
      token={token}
      onCancel={finishEditing}
      onDeleted={(result) => {
        if (closeOnComplete || result.reviewStatus === "approved") finishEditing();
      }}
      onSaved={(result) => {
        if (closeOnComplete) {
          finishEditing();
          return;
        }
        if (!recipePublicId && result.reviewStatus === "approved" && result.objectPublicId) router.replace(`/recipe-types?editor=recipe-edit&publicId=${encodeURIComponent(recipeTypePublicId)}&recipePublicId=${encodeURIComponent(result.objectPublicId)}`);
      }}
    />
  </CatalogFrame>;
}

function useScopedRecipeEditorRecord<T extends { recipeTypePublicId: string }>(
  publicId: string,
  recipeTypePublicId: string,
  token: string,
  load: (publicId: string, token: string, signal?: AbortSignal) => Promise<T | undefined>,
  loadFailed: string,
) {
  const [initialValue, setInitialValue] = useState<T>();
  const [loading, setLoading] = useState(Boolean(publicId));
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const failureMessage = useEffectEvent(() => loadFailed);
  useEffect(() => {
    if (!publicId || !token) return;
    let cancelled = false;
    const controller = new AbortController();
    load(publicId, token, controller.signal).then((value) => {
      if (cancelled) return;
      const valid = value?.recipeTypePublicId && (!recipeTypePublicId || value.recipeTypePublicId === recipeTypePublicId);
      setInitialValue(valid ? value : undefined);
      setError(valid ? "" : failureMessage());
    }).catch((reason: unknown) => {
      if (!cancelled && !(reason instanceof DOMException && reason.name === "AbortError")) setError(failureMessage());
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; controller.abort(); };
  }, [attempt, load, publicId, recipeTypePublicId, token]);
  return { initialValue, loading, error, retry: () => { setLoading(true); setError(""); setAttempt(n => n + 1); } };
}

type CatalogTranslator = (key: string, params?: Record<string, string | number>) => string;

function recipeTemplateLabels(t: CatalogTranslator): RecipeTemplateEditorLabels {
  return {
    ...sharedLabels(t),
    localizedSummary: t("catalogEditor.summary"),
    localizedDescription: t("catalogEditor.contentMarkdown"),
    templateKey: t("catalogEditor.templateKey"),
    background: t("catalogEditor.background"),
    uploadBackground: t("catalogEditor.uploadBackground"),
    uploadingBackground: t("catalogEditor.uploadingBackground"),
    removeBackground: t("catalogEditor.removeBackground"),
    canvasWidth: t("catalogEditor.canvasWidth"),
    canvasHeight: t("catalogEditor.canvasHeight"),
    imageScale: t("catalogEditor.imageScale"),
    slotPalette: t("catalogEditor.slotPalette"),
    roleInput: t("catalogEditor.roleInput"),
    roleOutput: t("catalogEditor.roleOutput"),
    roleCatalyst: t("catalogEditor.roleCatalyst"),
    addSlotHint: t("catalogEditor.addSlotHint"),
    slots: t("catalogEditor.slots"),
    emptySlots: t("catalogEditor.emptySlots"),
    slotKey: t("catalogEditor.slotKey"),
    slotRole: t("catalogEditor.slotRole"),
    outputIndex: t("catalogEditor.outputIndex"),
    x: t("catalogEditor.x"),
    y: t("catalogEditor.y"),
    width: t("catalogEditor.width"),
    height: t("catalogEditor.height"),
    removeSlot: t("catalogEditor.removeSlot"),
    duplicateSlotKey: t("catalogEditor.duplicateSlotKey"),
    invalidCanvas: t("catalogEditor.invalidCanvas"),
    slotOutsideCanvas: t("catalogEditor.slotOutsideCanvas"),
    invalidSlotSize: t("catalogEditor.invalidSlotSize"),
    invalidOutputIndex: t("catalogEditor.invalidOutputIndex"),
    outputIndexOnly: t("catalogEditor.outputIndexOnly"),
    uploadFailed: t("catalogEditor.uploadFailed"),
  };
}

function recipeEditorLabels(t: CatalogTranslator): RecipeEditorLabels {
  return {
    ...sharedLabels(t),
    localizedNote: t("globalCatalog.recipeNote"),
    recipeType: t("globalCatalog.recipeTypes.title"),
    selectRecipeType: t("catalogEditor.selectRecipeType"),
    loadingRecipeTypes: t("catalogEditor.loadingRecipeTypes"),
    noRecipeTypes: t("catalogEditor.noRecipeTypes"),
    sourceVersion: t("catalogEditor.sourceVersion"),
    sourceVersionHint: t("catalogEditor.sourceVersionHint"),
    noSourceVersion: t("catalogEditor.noSourceVersion"),
    loadingSourceVersions: t("catalogEditor.loadingSourceVersions"),
    noSourceVersions: t("catalogEditor.noSourceVersions"),
    template: t("catalogEditor.templates"),
    selectTemplate: t("catalogEditor.selectTemplate"),
    loadingTemplates: t("catalogEditor.loadingTemplates"),
    noTemplates: t("catalogEditor.noTemplates"),
    canonicalSourceId: t("catalogEditor.canonicalSourceId"),
    definition: t("catalogEditor.definition"),
    selectSlotHint: t("catalogEditor.selectSlotHint"),
    slotInput: t("catalogEditor.roleInput"),
    slotOutput: t("catalogEditor.roleOutput"),
    slotCatalyst: t("catalogEditor.roleCatalyst"),
    selectedSlot: t("catalogEditor.selectedSlot"),
    noSelectedSlot: t("catalogEditor.noSelectedSlot"),
    candidates: t("catalogEditor.candidates"),
    chooseResources: t("catalogEditor.chooseResources"),
    clearResources: t("common.clear"),
    amount: t("catalogEditor.amount"),
    probabilityPercent: t("catalogEditor.probabilityPercent"),
    byproduct: t("catalogEditor.byproduct"),
    outputCandidateHint: t("catalogEditor.outputCandidateHint"),
    removeCandidate: t("catalogEditor.removeResource"),
    cancel: t("common.cancel"),
    invalidDefinition: t("catalogEditor.invalidDefinition"),
    invalidAmount: t("catalogEditor.invalidAmount"),
    invalidProbability: t("catalogEditor.invalidProbability"),
    missingOutput: t("catalogEditor.missingOutput"),
    loadFailed: t("catalogEditor.loadFailed"),
    resourcePicker: {
      title: t("catalogEditor.recipeResourcePickerTitle"),
      description: t("catalogEditor.recipeResourcePickerDescription"),
      searchPlaceholder: t("catalogEditor.resourceSearch"),
      empty: t("catalogEditor.noResources"),
      selected: t("catalogEditor.selectedResources"),
      remove: t("catalogEditor.removeResource"),
    },
  };
}


function sharedLabels(t: CatalogTranslator) {
  return {
    localization: t("catalogEditor.editLanguage"),
    localizedName: t("catalogEditor.localizedName"),
    invariantSettings: t("catalogEditor.invariantFields"),
    canvas: t("catalogEditor.canvas"),
    changeReason: t("catalogEditor.changeReason"),
    save: t("common.save"),
    saving: t("common.saving"),
    delete: t("catalogEditor.archive"),
    deleting: t("catalogEditor.archiving"),
    deleteConfirm: t("catalogEditor.archiveConfirm"),
    deleted: t("catalogEditor.savedApproved"),
    saved: t("catalogEditor.savedApproved"),
    reviewPending: t("catalogEditor.savedPending"),
    validationSummary: t("catalogEditor.validationSummary"),
    required: t("catalogEditor.required"),
    saveFailed: t("catalogEditor.saveFailed"),
    deleteFailed: t("catalogEditor.deleteFailed"),
  };
}
