"use client";

import { IconButton } from "../ui/icon-button";
import { findLocalizationVersion } from "../../_lib/content-language";
import { recipeMutationLocalizations, useRecipeLocalizations } from "./use-recipe-localizations";
import { useEditorWrite } from "./use-editor-write";

import { useEffect, useRef, useState } from "react";
import { safeImageURL } from "../../_lib/recipe-image";
import { catalogResourceIconURL } from "../../_lib/editor-api";
import type { CatalogResourceRef, LocalizationVersion } from "../../_lib/editor-types";
import { preserveRecipeDefinition } from "../../_lib/recipe-definition-roundtrip.mts";
import {
  deleteRecipe,
  loadRecipeSourceVersions,
  loadRecipeTemplate,
  loadRecipeTemplates,
  loadRecipeTypeOptions,
  loadSelectedRecipeType,
  recipeTypeName,
  saveRecipe,
} from "../../_lib/recipe-editor-api";
import type {
  CatalogEditResult,
  RecipeBinding,
  RecipeCandidate,
  RecipeLocalizedFields,
  RecipeMutation,
  RecipeRecord,
  RecipeSlotRole,
  RecipeSourceVersionOption,
  RecipeTemplateRecord,
  RecipeTemplateSlot,
  RecipeTypeOption,
} from "../../_lib/recipe-editor-types";
import { useDraftWarning } from "../use-draft-warning";
import { type Locale, useI18n } from "../../_lib/i18n-provider";
import { MinecraftVersionPicker } from "../minecraft-version-picker";
import { ContentLanguageSwitcher } from "./content-language-switcher";
import { ResourcePickerDialog, type ResourcePickerLabels } from "./resource-picker-dialog";
import { CatalogResourceIdentity } from "./selected-resource-list";

export type RecipeEditorLabels = {
  localization: string;
  localizedName: string;
  localizedNote: string;
  invariantSettings: string;
  recipeType: string;
  selectRecipeType: string;
  loadingRecipeTypes: string;
  noRecipeTypes: string;
  sourceVersion: string;
  sourceVersionHint: string;
  noSourceVersion: string;
  loadingSourceVersions: string;
  noSourceVersions: string;
  template: string;
  selectTemplate: string;
  loadingTemplates: string;
  noTemplates: string;
  canonicalSourceId: string;
  definition: string;
  canvas: string;
  selectSlotHint: string;
  slotInput: string;
  slotOutput: string;
  slotCatalyst: string;
  selectedSlot: string;
  noSelectedSlot: string;
  candidates: string;
  chooseResources: string;
  clearResources: string;
  amount: string;
  probabilityPercent: string;
  byproduct: string;
  outputCandidateHint: string;
  removeCandidate: string;
  changeReason: string;
  cancel: string;
  save: string;
  saving: string;
  delete: string;
  deleting: string;
  deleteConfirm: string;
  deleted: string;
  saved: string;
  reviewPending: string;
  validationSummary: string;
  required: string;
  invalidDefinition: string;
  invalidAmount: string;
  invalidProbability: string;
  missingOutput: string;
  loadFailed: string;
  saveFailed: string;
  deleteFailed: string;
  resourcePicker: ResourcePickerLabels;
};

const noInitialTemplates: readonly RecipeTemplateRecord[] = [];

export function RecipeEditor({
  token,
  initialValue,
  recipeTypes: providedRecipeTypes,
  initialTemplates = noInitialTemplates,
  defaultLocale,
  labels,
  onSaved,
  onDeleted,
  onCancel,
}: {
  token: string;
  initialValue?: RecipeRecord;
  recipeTypes?: readonly RecipeTypeOption[];
  initialTemplates?: readonly RecipeTemplateRecord[];
  defaultLocale?: Locale;
  labels: RecipeEditorLabels;
  onSaved?: (result: CatalogEditResult, value: RecipeRecord) => void;
  onDeleted?: (result: CatalogEditResult) => void;
  onCancel?: () => void;
}) {
  const { locale: uiLocale, t } = useI18n();
  const {
    contentDefaultLocale,
    versions,
    currentVersion,
    activeLocale,
    dirtyLocales,
    selectLocale,
    changeLocalizedField,
    markApproved,
  } = useRecipeLocalizations(initialValue?.localizations, initialValue?.defaultLocale, defaultLocale ?? uiLocale);
  const [draft, setDraft] = useState<RecipeRecord>(() => initialRecipe(initialValue));
  const [loadedRecipeTypes, setLoadedRecipeTypes] = useState<RecipeTypeOption[]>([]);
  const [sourceQuery, setSourceQuery] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [sourceCursor, setSourceCursor] = useState("");
  const [sourceNext, setSourceNext] = useState("");
  const [sourceAttempt, setSourceAttempt] = useState(0);
  const [sourceVersions, setSourceVersions] = useState<RecipeSourceVersionOption[]>(() =>
    initialValue?.sourceVersion ? [initialValue.sourceVersion] : [],
  );
  const [loadedTemplates, setLoadedTemplates] = useState<RecipeTemplateRecord[]>([]);
  type Copy = Pick<RecipeRecord, "recipeTypePublicId" | "templatePublicId" | "bindings"> & {
    template?: RecipeTemplateRecord;
    selected: string;
  };
  const copies = useRef(new Map<string, Copy>());
  const [previous, setPrevious] = useState<Copy>();
  const [detailError, setDetailError] = useState("");
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const [loadedTemplateDetail, setLoadedTemplateDetail] = useState<RecipeTemplateRecord>();
  const [selectedSlotKey, setSelectedSlotKey] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [loadingTypes, setLoadingTypes] = useState(!providedRecipeTypes);
  const [loadingSourceVersions, setLoadingSourceVersions] = useState(true);
  const [loadingTemplates, setLoadingTemplates] = useState(
    Boolean(
      initialValue?.recipeTypePublicId &&
      !initialTemplates.some((item) => item.recipeTypePublicId === initialValue.recipeTypePublicId),
    ),
  );
  const [loadingTemplateDetail, setLoadingTemplateDetail] = useState(
    Boolean(
      initialValue?.templatePublicId &&
      !initialTemplates.some(
        (item) => item.publicId === initialValue.templatePublicId && (item.detailLoaded || item.slots.length > 0),
      ),
    ),
  );
  const [saving, setSaving] = useState(false);
  const { beginWrite, finishWrite } = useEditorWrite();
  const [deleting, setDeleting] = useState(false);
  const [pendingReview, setPendingReview] = useState(initialValue?.reviewStatus === "pending");
  const [accepted, setAccepted] = useState(draft);
  const changed = dirtyLocales.size > 0 || !!reason.trim() || JSON.stringify(draft) !== JSON.stringify(accepted);
  const release = useDraftWarning(!pendingReview && (changed || saving || deleting));

  const [failure, setFailure] = useState("");
  const [message, setMessage] = useState("");
  const [typeQuery, setTypeQuery] = useState("");
  const [typeCursor, setTypeCursor] = useState("");
  const [typeNext, setTypeNext] = useState("");
  const [selectedType, setSelectedType] = useState<RecipeTypeOption>();
  const selectedId = draft.recipeTypePublicId;
  const needsSelected =
    !!selectedId &&
    !providedRecipeTypes &&
    !loadingTypes &&
    !loadedRecipeTypes.some((item) => item.publicId === selectedId);
  const recipeTypes =
    providedRecipeTypes ??
    (needsSelected && selectedType?.publicId === selectedId ? [selectedType, ...loadedRecipeTypes] : loadedRecipeTypes);
  const recipeTypesLoading = providedRecipeTypes ? false : loadingTypes;
  const matchingInitialTemplates = initialTemplates.filter(
    (item) => item.recipeTypePublicId === draft.recipeTypePublicId,
  );
  const templates = matchingInitialTemplates.length ? matchingInitialTemplates : loadedTemplates;
  const selectedTemplateSummary = templates.find((template) => template.publicId === draft.templatePublicId);
  const selectedInitialTemplate = matchingInitialTemplates.find(
    (template) => template.publicId === draft.templatePublicId && (template.detailLoaded || template.slots.length > 0),
  );
  const selectedTemplate =
    selectedInitialTemplate ??
    (loadedTemplateDetail?.publicId === draft.templatePublicId ? loadedTemplateDetail : undefined);
  const effectiveSelectedSlotKey = selectedTemplate?.slots.some((slot) => slot.slotKey === selectedSlotKey)
    ? selectedSlotKey
    : (selectedTemplate?.slots[0]?.slotKey ?? "");
  const selectedSlot = selectedTemplate?.slots.find((slot) => slot.slotKey === effectiveSelectedSlotKey);
  const selectedBinding = selectedSlot ? draft.bindings[selectedSlot.slotKey] : undefined;
  const validation = validateRecipe(
    draft,
    selectedTemplate,
    versions,
    contentDefaultLocale,
    labels,
    t("catalogEditor.applicableVersionRequired"),
  );

  useEffect(() => {
    if (providedRecipeTypes) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        setLoadingTypes(true);
        loadRecipeTypeOptions(uiLocale, typeQuery, typeCursor, token, controller.signal)
          .then(({ items, next }) => {
            if (controller.signal.aborted) return;
            setLoadedRecipeTypes((current) => [
              ...new Map([...(typeCursor ? current : []), ...items].map((item) => [item.publicId, item])).values(),
            ]);
            setTypeNext(next);
            setFailure("");
          })
          .catch((reason: unknown) => {
            if (!controller.signal.aborted) setFailure(reason instanceof Error ? reason.message : labels.loadFailed);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoadingTypes(false);
          });
      },
      typeQuery && !typeCursor ? 250 : 0,
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [labels.loadFailed, providedRecipeTypes, token, typeQuery, typeCursor, uiLocale]);

  useEffect(() => {
    if (!needsSelected) return;
    const controller = new AbortController();
    void loadSelectedRecipeType(selectedId, uiLocale, token, controller.signal)
      .then((item) => {
        if (!controller.signal.aborted) setSelectedType(item);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailure(labels.loadFailed);
      });
    return () => controller.abort();
  }, [labels.loadFailed, needsSelected, selectedId, token, uiLocale]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        setLoadingSourceVersions(true);
        setSourceError("");
        void loadRecipeSourceVersions(token, controller.signal, sourceQuery, sourceCursor)
          .then(({ items, next }) => {
            if (!controller.signal.aborted) {
              setSourceVersions((current) => (sourceCursor ? [...current, ...items] : items));
              setSourceNext(next);
            }
          })
          .catch((reason: unknown) => {
            if (!controller.signal.aborted) {
              if (!sourceCursor) setSourceVersions([]);
              setSourceError(reason instanceof Error ? reason.message : labels.loadFailed);
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoadingSourceVersions(false);
          });
      },
      sourceQuery ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [labels.loadFailed, sourceAttempt, sourceQuery, sourceCursor, token]);

  useEffect(() => {
    const recipeTypePublicId = draft.recipeTypePublicId;
    if (!recipeTypePublicId || matchingInitialTemplates.length) return;
    const controller = new AbortController();
    loadRecipeTemplates(recipeTypePublicId, token, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setLoadedTemplates(items);
        setListError("");
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || (reason instanceof DOMException && reason.name === "AbortError")) return;
        setListError(reason instanceof Error ? reason.message : labels.loadFailed);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingTemplates(false);
      });
    return () => controller.abort();
  }, [draft.recipeTypePublicId, labels.loadFailed, matchingInitialTemplates.length, listAttempt, token]);

  useEffect(() => {
    const publicId = draft.templatePublicId;
    if (!publicId || selectedInitialTemplate || loadedTemplateDetail?.publicId === publicId) return;
    const controller = new AbortController();
    loadRecipeTemplate(publicId, token, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        if (!value || value.publicId !== publicId || value.recipeTypePublicId !== draft.recipeTypePublicId) {
          setDetailError(labels.loadFailed);
          return;
        }
        setLoadedTemplateDetail(value);
        setDetailError("");
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setDetailError(reason instanceof Error ? reason.message : labels.loadFailed);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingTemplateDetail(false);
      });
    return () => controller.abort();
  }, [
    draft.templatePublicId,
    draft.recipeTypePublicId,
    detailAttempt,
    labels.loadFailed,
    loadedTemplateDetail?.publicId,
    selectedInitialTemplate,
    token,
  ]);

  function switchTemplate(recipeTypePublicId: string, templatePublicId: string) {
    const key = (type: string, id: string) => JSON.stringify([type, id]);
    if (draft.templatePublicId) {
      const copy = {
        recipeTypePublicId: draft.recipeTypePublicId,
        templatePublicId: draft.templatePublicId,
        bindings: draft.bindings,
        template: selectedTemplate,
        selected: effectiveSelectedSlotKey,
      };
      copies.current.set(key(copy.recipeTypePublicId, copy.templatePublicId), copy);
      setPrevious(copy);
    }
    const stored = copies.current.get(key(recipeTypePublicId, templatePublicId));
    const initial = initialTemplates.filter((item) => item.recipeTypePublicId === recipeTypePublicId);
    if (recipeTypePublicId !== draft.recipeTypePublicId) {
      setLoadedTemplates([]);
      setListError("");
      setLoadingTemplates(Boolean(recipeTypePublicId && !initial.length));
    }
    setDetailError("");
    setSelectedSlotKey(stored?.selected || "");
    setLoadedTemplateDetail(stored?.template);
    setLoadingTemplateDetail(
      Boolean(
        templatePublicId &&
        !stored?.template &&
        !initial.some((item) => item.publicId === templatePublicId && (item.detailLoaded || item.slots.length)),
      ),
    );
    setDraft((current) => ({ ...current, recipeTypePublicId, templatePublicId, bindings: stored?.bindings ?? {} }));
  }
  const compatible =
    selectedTemplate?.slots.filter(
      (slot) =>
        !draft.bindings[slot.slotKey]?.candidates.length &&
        previous?.bindings[slot.slotKey]?.candidates.length &&
        previous.template?.slots.some((old) => old.slotKey === slot.slotKey && old.role === slot.role),
    ) ?? [];

  function setResources(slot: RecipeTemplateSlot, resources: CatalogResourceRef[]) {
    if (resources.length > 256) return;
    setDraft((current) => {
      const previous = new Map(
        (current.bindings[slot.slotKey]?.candidates ?? []).map((candidate) => [candidate.resource.publicId, candidate]),
      );
      const candidates = resources.map((resource) => {
        const existing = previous.get(resource.publicId);
        if (existing) return normalizeCandidateForRole(existing, slot.role);
        return normalizeCandidateForRole(
          {
            resource,
            amount: 1,
            probability: slot.role === "output" ? 1 : undefined,
            byproduct: false,
            definition: {},
          },
          slot.role,
        );
      });
      return {
        ...current,
        bindings: { ...current.bindings, [slot.slotKey]: { ...current.bindings[slot.slotKey], candidates } },
      };
    });
    setPickerOpen(false);
  }

  function updateCandidate(slot: RecipeTemplateSlot, candidateIndex: number, patch: Partial<RecipeCandidate>) {
    setDraft((current) => {
      const binding = current.bindings[slot.slotKey] ?? { candidates: [] };
      return {
        ...current,
        bindings: {
          ...current.bindings,
          [slot.slotKey]: {
            ...binding,
            candidates: binding.candidates.map((candidate, index) =>
              index === candidateIndex ? normalizeCandidateForRole({ ...candidate, ...patch }, slot.role) : candidate,
            ),
          },
        },
      };
    });
  }

  function removeCandidate(slot: RecipeTemplateSlot, candidateIndex: number) {
    setDraft((current) => {
      const binding = current.bindings[slot.slotKey];
      if (!binding) return current;
      const candidates = binding.candidates.filter((_, index) => index !== candidateIndex);
      const bindings = { ...current.bindings };
      if (candidates.length) bindings[slot.slotKey] = { ...binding, candidates };
      else delete bindings[slot.slotKey];
      return { ...current, bindings };
    });
  }

  async function submit() {
    if (saving || deleting || validation.length || !selectedTemplate) return;
    const request = beginWrite();
    if (!request) return;
    setSaving(true);
    setFailure("");
    setMessage("");
    try {
      const definition = preserveRecipeDefinition(draft.definition);
      const payload = recipeMutation(
        draft,
        selectedTemplate,
        versions,
        dirtyLocales,
        contentDefaultLocale,
        reason,
        definition,
        labels.invalidAmount,
      );
      const result = await saveRecipe(draft.recipeTypePublicId, draft.publicId, payload, token, request.signal);
      if (request.signal.aborted) return;
      const next = {
        ...draft,
        publicId: result.objectPublicId || draft.publicId,
        definition,
        publishedRevisionId: result.reviewStatus === "approved" ? result.revisionId : draft.publishedRevisionId,
      };
      release();
      setAccepted(next);
      setReason("");
      setDraft(next);
      setPendingReview(result.reviewStatus === "pending");
      if (result.reviewStatus === "approved") {
        markApproved();
      }
      setMessage(result.reviewStatus === "pending" ? labels.reviewPending : labels.saved);
      onSaved?.(result, next);
    } catch (reason) {
      if (!request.signal.aborted) setFailure(reason instanceof Error ? reason.message : labels.saveFailed);
    } finally {
      if (finishWrite(request)) setSaving(false);
    }
  }

  async function removeRecipe() {
    if (!draft.publicId || saving || deleting || !window.confirm(labels.deleteConfirm)) return;
    const request = beginWrite();
    if (!request) return;
    setDeleting(true);
    setFailure("");
    setMessage("");
    try {
      const result = await deleteRecipe(draft.publicId, draft.publishedRevisionId, reason, token, request.signal);
      if (request.signal.aborted) return;
      release();
      setPendingReview(true);
      setMessage(result.reviewStatus === "pending" ? labels.reviewPending : labels.deleted);
      onDeleted?.(result);
    } catch (reason) {
      if (!request.signal.aborted) setFailure(reason instanceof Error ? reason.message : labels.deleteFailed);
    } finally {
      if (finishWrite(request)) setDeleting(false);
    }
  }

  const pickerValue =
    selectedBinding?.candidates.map((candidate) => candidate.resource).filter((resource) => resource.publicId) ?? [];

  if (pendingReview) return <section className="surface grid justify-items-start gap-3 p-5">
    <p role="status" className="font-semibold">{message || labels.reviewPending}</p>
    <button type="button" className="button-secondary focus-ring" onClick={() => window.location.reload()}>{t("common.refresh")}</button>
  </section>;

  return (
    <fieldset disabled={saving || deleting} className="grid min-w-0 gap-5">
      <ContentLanguageSwitcher defaultLocale={contentDefaultLocale} dirtyLocales={dirtyLocales}
        labels={{ title: labels.localization }}
        value={activeLocale}
        versions={versions}
        onChange={selectLocale}
      />
      <section className="surface grid gap-4 rounded-lg border border-[var(--line)] p-4">
        <h2 className="text-lg font-bold">{labels.localization}</h2>
        <label className="grid gap-2 text-sm font-bold">
          {labels.localizedName}
          <input
            className="field"
            value={currentVersion?.fields.name ?? ""}
            onChange={(event) => changeLocalizedField("name", event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm font-bold">
          {labels.localizedNote}
          <textarea
            className="field min-h-24"
            value={currentVersion?.fields.contentMarkdown ?? ""}
            onChange={(event) => changeLocalizedField("contentMarkdown", event.target.value)}
          />
        </label>
      </section>

      <section className="surface grid gap-4 rounded-lg border border-[var(--line)] p-4">
        <h2 className="text-lg font-bold">{labels.invariantSettings}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {!providedRecipeTypes && !draft.publicId && (
            <div className="grid gap-2">
              <label>
                {t("common.search")} · {labels.recipeType}
                <input
                  className="field"
                  type="search"
                  value={typeQuery}
                  onChange={(event) => {
                    setTypeQuery(event.target.value);
                    setTypeCursor("");
                    setTypeNext("");
                    setLoadingTypes(true);
                  }}
                />
              </label>
              {typeNext && (
                <button
                  type="button"
                  className="button-secondary focus-ring"
                  disabled={loadingTypes}
                  onClick={() => setTypeCursor(typeNext)}
                >
                  {t("common.next")}
                </button>
              )}
            </div>
          )}
          <label className="grid gap-2 text-sm font-bold">
            {labels.recipeType}
            <select
              className="field"
              disabled={recipeTypesLoading || Boolean(draft.publicId)}
              value={draft.recipeTypePublicId}
              onChange={(event) => switchTemplate(event.target.value, "")}
            >
              <option value="">{recipeTypesLoading ? labels.loadingRecipeTypes : labels.selectRecipeType}</option>
              {recipeTypes.map((item) => (
                <option key={item.publicId} value={item.publicId}>
                  {recipeTypeName(item, uiLocale)} ({item.canonicalId})
                </option>
              ))}
            </select>
            {!recipeTypesLoading && !recipeTypes.length ? (
              <small className="text-[var(--muted)]">{labels.noRecipeTypes}</small>
            ) : null}
          </label>
          <label className="grid gap-2 text-sm font-bold">
            {labels.template}
            <select
              className="field"
              disabled={!draft.recipeTypePublicId || loadingTemplates}
              value={draft.templatePublicId}
              onChange={(event) => switchTemplate(draft.recipeTypePublicId, event.target.value)}
            >
              <option value="">{loadingTemplates ? labels.loadingTemplates : labels.selectTemplate}</option>
              {templates.map((item) => (
                <option key={item.publicId || item.templateKey} value={item.publicId}>
                  {item.templateKey}
                </option>
              ))}
            </select>
            {draft.recipeTypePublicId && !loadingTemplates && !templates.length ? (
              <small className="text-[var(--muted)]">{labels.noTemplates}</small>
            ) : null}
          </label>
        </div>
        {listError && (
          <div role="alert">
            {listError}{" "}
            <button
              type="button"
              onClick={() => {
                setListError("");
                setLoadingTemplates(true);
                setListAttempt((v) => v + 1);
              }}
            >
              {t("common.retry")}
            </button>
          </div>
        )}
        {previous && previous.templatePublicId !== draft.templatePublicId && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="button-secondary focus-ring"
              onClick={() => switchTemplate(previous.recipeTypePublicId, previous.templatePublicId)}
            >
              {t("editorFlow.undoSwitch")}
            </button>
            {compatible.length > 0 && (
              <button
                type="button"
                className="button-secondary focus-ring"
                onClick={() =>
                  setDraft({
                    ...draft,
                    bindings: {
                      ...draft.bindings,
                      ...Object.fromEntries(compatible.map((slot) => [slot.slotKey, previous.bindings[slot.slotKey]])),
                    },
                  })
                }
              >
                {t("editorFlow.compatibleSlots", { count: compatible.length })}
              </button>
            )}
          </div>
        )}
        <label className="grid gap-2 text-sm font-bold">
          {t("catalogEditor.searchSourceVersions")}
          <input
            type="search"
            className="field"
            value={sourceQuery}
            onChange={(event) => {
              setSourceCursor("");
              setSourceNext("");
              setSourceQuery(event.target.value);
              setLoadingSourceVersions(true);
            }}
          />
        </label>
        <label className="grid gap-2 text-sm font-bold">
          {labels.sourceVersion}
          <select
            className="field"
            disabled={loadingSourceVersions}
            value={draft.sourceVersionPublicId ?? ""}
            onChange={(event) => {
              const id = event.target.value;
              setDraft((current) => ({
                ...current,
                sourceVersionPublicId: id || undefined,
                sourceVersion: sourceVersions.find((item) => item.publicId === id),
              }));
            }}
          >
            <option value="">{loadingSourceVersions ? labels.loadingSourceVersions : labels.noSourceVersion}</option>
            {draft.sourceVersionPublicId &&
            !sourceVersions.some((item) => item.publicId === draft.sourceVersionPublicId) ? (
              <option value={draft.sourceVersionPublicId}>
                {draft.sourceVersion ? sourceVersionOptionLabel(draft.sourceVersion) : draft.sourceVersionPublicId}
              </option>
            ) : null}
            {sourceVersionGroups(sourceVersions).map((group) => (
              <optgroup key={group.key} label={group.label}>
                {group.items.map((item) => (
                  <option key={item.publicId} value={item.publicId}>
                    {sourceVersionOptionLabel(item)}
                  </option>
                ))}
              </optgroup>
            ))}
            {/^[a-z0-9]{9}$/.test(sourceQuery.trim()) &&
            draft.sourceVersionPublicId !== sourceQuery.trim() &&
            !sourceVersions.some((item) => item.publicId === sourceQuery.trim()) ? (
              <option value={sourceQuery.trim()}>
                {t("catalogEditor.useSourceVersionId", { id: sourceQuery.trim() })}
              </option>
            ) : null}
          </select>
          <small className="text-[var(--muted)]">
            {!loadingSourceVersions && !sourceVersions.length && !sourceError
              ? labels.noSourceVersions
              : labels.sourceVersionHint}
          </small>
        </label>
        {sourceNext && !sourceError && (
          <button
            type="button"
            className="button-secondary focus-ring"
            disabled={loadingSourceVersions}
            onClick={() => setSourceCursor(sourceNext)}
          >
            {t("common.next")} · {labels.sourceVersion}
          </button>
        )}
        {sourceError ? (
          <div role="alert">
            {sourceError}{" "}
            <button
              type="button"
              className="button-secondary focus-ring"
              onClick={() => setSourceAttempt((value) => value + 1)}
            >
              {t("common.retry")}
            </button>
          </div>
        ) : null}
        <label className="grid gap-2 text-sm font-bold">
          <span>{t("catalogEditor.applicableVersions")}</span>
          <MinecraftVersionPicker
            values={draft.applicableVersionIds}
            onChange={(applicableVersionIds) => setDraft((current) => ({ ...current, applicableVersionIds }))}
          />
          <small className="text-[var(--muted)]">{t("catalogEditor.applicableVersionsHint")}</small>
        </label>
        {draft.applicableVersionIds.length > 1 ? (
          <p className="rounded-lg border border-amber-500/50 bg-amber-50 p-3 text-sm font-bold text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            {t("catalogEditor.multipleVersionsWarning")}
          </p>
        ) : null}
        <label className="grid gap-2 text-sm font-bold">
          {labels.canonicalSourceId}
          <input
            className="field font-mono"
            required
            value={draft.canonicalSourceId}
            onChange={(event) => setDraft((current) => ({ ...current, canonicalSourceId: event.target.value }))}
          />
        </label>
      </section>

      <section className="surface rounded-lg border border-[var(--line)] p-4">
        <div>
          <h2 className="text-lg font-bold">{labels.canvas}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{labels.selectSlotHint}</p>
        </div>
        {detailError ? (
          <div role="alert">
            {detailError}{" "}
            <button
              className="button-secondary focus-ring"
              type="button"
              onClick={() => {
                setDetailError("");
                setLoadingTemplateDetail(true);
                setDetailAttempt((i) => i + 1);
              }}
            >
              {t("common.retry")}
            </button>
          </div>
        ) : selectedTemplate ? (
          <div className="mt-4 overflow-auto rounded-lg border border-[var(--line)] bg-[#c6c6c6] p-4">
            <div
              aria-label={labels.canvas}
              className="relative mx-auto w-full max-w-4xl overflow-hidden border border-black/20 bg-[#8b8b8b] bg-contain bg-center bg-no-repeat shadow-inner [image-rendering:pixelated]"
              role="group"
              style={{
                aspectRatio: `${Math.max(1, selectedTemplate.canvas.width)} / ${Math.max(1, selectedTemplate.canvas.height)}`,
                backgroundImage: safeImageURL(selectedTemplate.backgroundUrl)
                  ? `url(${JSON.stringify(safeImageURL(selectedTemplate.backgroundUrl))})`
                  : undefined,
              }}
            >
              {selectedTemplate.slots.map((slot) => (
                <RecipeCanvasSlot
                  binding={draft.bindings[slot.slotKey]}
                  canvas={selectedTemplate}
                  key={slot.slotKey}
                  labels={labels}
                  selected={slot.slotKey === effectiveSelectedSlotKey}
                  slot={slot}
                  onSelect={() => setSelectedSlotKey(slot.slotKey)}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">
            {loadingTemplates || loadingTemplateDetail
              ? labels.loadingTemplates
              : selectedTemplateSummary
                ? labels.selectTemplate
                : labels.noTemplates}
          </p>
        )}
      </section>

      <section className="surface rounded-lg border border-[var(--line)] p-4">
        <h2 className="text-lg font-bold">{labels.selectedSlot}</h2>
        {!selectedSlot ? (
          <p className="mt-4 rounded-lg border border-dashed border-[var(--line)] p-6 text-center text-sm text-[var(--muted)]">
            {labels.noSelectedSlot}
          </p>
        ) : (
          <div className="mt-4 grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <strong className="font-mono">{selectedSlot.slotKey}</strong>
                <span className="ml-2 rounded bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold">
                  {slotRoleLabel(selectedSlot.role, labels)}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="button-primary focus-ring" type="button" onClick={() => setPickerOpen(true)}>
                  {labels.chooseResources}
                </button>
                {selectedBinding?.candidates.length ? (
                  <button
                    className="button-secondary focus-ring text-[var(--red)]"
                    type="button"
                    onClick={() => setResources(selectedSlot, [])}
                  >
                    {labels.clearResources}
                  </button>
                ) : null}
              </div>
            </div>
            <span role="status">
              {t("editorFlow.remaining", {
                count: selectedBinding?.candidates.length ?? 0,
                remaining: Math.max(0, 256 - (selectedBinding?.candidates.length ?? 0)),
              })}
            </span>
            {selectedSlot.role === "output" ? (
              <p className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm text-[var(--muted)]">
                {labels.outputCandidateHint}
              </p>
            ) : null}
            {!selectedBinding?.candidates.length ? (
              <p className="rounded-lg border border-dashed border-[var(--line)] p-6 text-center text-sm text-[var(--muted)]">
                {labels.candidates}: 0
              </p>
            ) : (
              <div className="grid gap-3">
                {selectedBinding.candidates.map((candidate, candidateIndex) => (
                  <CandidateEditor
                    candidate={candidate}
                    index={candidateIndex}
                    key={`${candidate.resource.publicId}:${candidate.resource.id}:${candidateIndex}`}
                    labels={labels}
                    role={selectedSlot.role}
                    onChange={(patch) => updateCandidate(selectedSlot, candidateIndex, patch)}
                    onRemove={() => removeCandidate(selectedSlot, candidateIndex)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <label className="grid gap-2 text-sm font-bold">
        {labels.changeReason}
        <textarea className="field min-h-20" value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      {validation.length ? (
        <div className="rounded-lg border border-[var(--red)] bg-red-50 p-3 text-sm text-[var(--red)]" role="alert">
          <strong>{labels.validationSummary}</strong>
          <ul className="mt-2 list-disc pl-5">
            {validation.map((item, index) => (
              <li key={`${item}:${index}`}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {failure ? (
        <p className="rounded-lg border border-[var(--red)] p-3 text-sm font-bold text-[var(--red)]" role="alert">
          {failure}
        </p>
      ) : null}
      {message ? (
        <p className="rounded-lg border border-[var(--line)] p-3 text-sm font-bold" role="status">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel ? (
          <button
            className="button-secondary focus-ring"
            disabled={saving || deleting}
            type="button"
            onClick={() => { if (!changed || window.confirm(t("common.discardChangesConfirm"))) { release(); onCancel(); } }}
          >
            {labels.cancel}
          </button>
        ) : null}
        {draft.publicId ? (
          <button
            className="button-secondary focus-ring text-[var(--red)]"
            disabled={saving || deleting || pendingReview}
            type="button"
            onClick={() => void removeRecipe()}
          >
            {deleting ? labels.deleting : labels.delete}
          </button>
        ) : null}
        <button
          className="button-primary focus-ring"
          disabled={saving || deleting || pendingReview || validation.length > 0}
          type="button"
          onClick={() => void submit()}
        >
          {saving ? labels.saving : labels.save}
        </button>
      </div>

      {selectedSlot ? (
        <ResourcePickerDialog
          allowUnresolved
          initialKind="minecraft.item"
          labels={{
            ...labels.resourcePicker,
            notFound: labels.resourcePicker.notFound ?? t("catalogEditor.resourceNotFound"),
            manualPrompt: labels.resourcePicker.manualPrompt ?? t("catalogEditor.manualResourcePrompt"),
            manualPlaceholder: labels.resourcePicker.manualPlaceholder ?? "namespace:item_id",
            insert: labels.resourcePicker.insert ?? labels.chooseResources,
          }}
          multiple
          maxSelected={256}
          open={pickerOpen}
          token={token}
          unresolvedKind="minecraft.item"
          unresolvedRegistry="items"
          value={pickerValue}
          onClose={() => setPickerOpen(false)}
          onConfirm={(resources) => setResources(selectedSlot, resources)}
        />
      ) : null}
    </fieldset>
  );
}

function RecipeCanvasSlot({
  slot,
  binding,
  canvas,
  selected,
  labels,
  onSelect,
}: {
  slot: RecipeTemplateSlot;
  binding?: RecipeBinding;
  canvas: RecipeTemplateRecord;
  selected: boolean;
  labels: RecipeEditorLabels;
  onSelect: () => void;
}) {
  const first = binding?.candidates[0]?.resource;
  const icon = catalogResourceIconURL(first?.iconUrl);
  const count = binding?.candidates.length ?? 0;
  return (
    <button
      aria-label={`${slotRoleLabel(slot.role, labels)} ${slot.slotKey}`}
      className={`absolute overflow-visible border-2 bg-black/10 ${slotVisualClass(slot.role, selected)}`}
      style={{
        left: `${(slot.rect.x / canvas.canvas.width) * 100}%`,
        top: `${(slot.rect.y / canvas.canvas.height) * 100}%`,
        width: `${(slot.rect.width / canvas.canvas.width) * 100}%`,
        height: `${(slot.rect.height / canvas.canvas.height) * 100}%`,
        backgroundImage: icon ? `url(${JSON.stringify(icon)})` : undefined,
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
        backgroundSize: "contain",
      }}
      title={slot.slotKey}
      type="button"
      onClick={onSelect}
    >
      {first?.unresolved ? (
        <span className="grid h-full w-full place-items-center text-lg font-bold text-black/60">?</span>
      ) : null}
      {count > 1 ? (
        <span className="absolute -right-2 -top-2 z-20 rounded-full bg-black px-1.5 py-0.5 text-[9px] font-bold leading-none text-white">
          +{count - 1}
        </span>
      ) : null}
    </button>
  );
}

function CandidateEditor({
  candidate,
  role,
  index,
  labels,
  onChange,
  onRemove,
}: {
  candidate: RecipeCandidate;
  role: RecipeSlotRole;
  index: number;
  labels: RecipeEditorLabels;
  onChange: (patch: Partial<RecipeCandidate>) => void;
  onRemove: () => void;
}) {
  const percent = candidate.probability === undefined ? "" : round(candidate.probability * 100);
  return (
    <article className="grid gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 lg:grid-cols-[minmax(0,1fr)_140px_150px_130px_auto] lg:items-end">
      <div className="min-w-0">
        <CatalogResourceIdentity labels={labels.resourcePicker} resource={candidate.resource} />
        <span className="sr-only">{index + 1}</span>
      </div>
      <label className="grid gap-2 text-sm font-bold">
        {labels.amount}
        <input
          className="field"
          min="0"
          step="any"
          type="number"
          value={candidate.amount ?? ""}
          onChange={(event) => onChange({ amount: event.target.value === "" ? undefined : event.target.valueAsNumber })}
        />
      </label>
      {role === "output" ? (
        <label className="grid gap-2 text-sm font-bold">
          {labels.probabilityPercent}
          <input
            className="field"
            max={100}
            min={0}
            step="any"
            type="number"
            value={percent}
            onChange={(event) => onChange({ probability: probabilityFromPercent(event.target.value) })}
          />
        </label>
      ) : (
        <span />
      )}
      {role === "output" ? (
        <label className="flex min-h-11 items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 text-sm font-bold">
          <input
            checked={candidate.byproduct === true}
            type="checkbox"
            onChange={(event) => onChange({ byproduct: event.target.checked })}
          />
          {labels.byproduct}
        </label>
      ) : (
        <span />
      )}
      <IconButton icon="trash" tone="danger" label={labels.removeCandidate}
        onClick={onRemove} />
    </article>
  );
}

function initialRecipe(value?: RecipeRecord): RecipeRecord {
  if (value)
    return {
      ...value,
      applicableVersionIds: [...value.applicableVersionIds],
      sourceVersion: value.sourceVersion ? { ...value.sourceVersion } : undefined,
      definition: { ...value.definition },
      bindings: Object.fromEntries(
        Object.entries(value.bindings).map(([key, binding]) => [
          key,
          {
            ...binding,
            candidates: binding.candidates.map((candidate) => ({
              ...candidate,
              resource: { ...candidate.resource },
              definition: { ...candidate.definition },
            })),
          },
        ]),
      ),
    };
  return {
    recipeTypePublicId: "",
    templatePublicId: "",
    applicableVersionIds: [],
    canonicalSourceId: "",
    definition: {},
    bindings: {},
  };
}

function normalizeCandidateForRole(candidate: RecipeCandidate, role: RecipeSlotRole): RecipeCandidate {
  if (role === "output") return { ...candidate, byproduct: candidate.byproduct === true };
  return { resource: candidate.resource, amount: candidate.amount, definition: candidate.definition };
}

function recipeMutation(
  draft: RecipeRecord,
  template: RecipeTemplateRecord,
  versions: LocalizationVersion<RecipeLocalizedFields>[],
  dirtyLocales: ReadonlySet<string>,
  defaultLocale: Locale,
  reason: string,
  definition: Record<string, unknown>,
  invalidAmount: string,
): RecipeMutation {
  const roles = new Map(template.slots.map((slot) => [slot.slotKey, slot.role]));
  return {
    baseRevisionId: draft.publishedRevisionId,
    reason,
    defaultLocale,
    localizations: recipeMutationLocalizations(versions, dirtyLocales, defaultLocale, Boolean(draft.publicId)),
    recipeTypePublicId: draft.recipeTypePublicId,
    templatePublicId: draft.templatePublicId,
    sourceVersionPublicId: draft.sourceVersionPublicId || undefined,
    applicableVersionIds: draft.applicableVersionIds,
    canonicalSourceId: draft.canonicalSourceId.trim(),
    definition,
    bindings: Object.fromEntries(
      Object.entries(draft.bindings)
        .filter(([, binding]) => binding.candidates.length > 0)
        .map(([slotKey, binding]) => {
          const output = roles.get(slotKey) === "output";
          return [
            slotKey,
            {
              definition: binding.definition,
              candidates: binding.candidates.map((candidate) => {
                if (!validCandidateAmount(candidate.amount)) throw new Error(invalidAmount);
                return {
                  ...(candidate.resource.unresolved
                    ? {
                        rawResourceId: candidate.resource.rawIdentifier || candidate.resource.id,
                        kindCode: candidate.resource.kind || "minecraft.item",
                      }
                    : { resourcePublicId: candidate.resource.publicId }),
                  amount: candidate.amount,
                  ...(output && candidate.probability !== undefined ? { probability: candidate.probability } : {}),
                  ...(output ? { byproduct: candidate.byproduct === true } : {}),
                  definition: candidate.definition,
                };
              }),
            },
          ];
        }),
    ),
  };
}

function sourceVersionGroups(items: RecipeSourceVersionOption[]) {
  const groups = new Map<string, { key: string; label: string; items: RecipeSourceVersionOption[] }>();
  for (const item of items) {
    const key = item.modPublicId || item.modSiteId || item.modName;
    const group = groups.get(key) ?? { key, label: item.modName || item.modSiteId || item.modPublicId, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function sourceVersionOptionLabel(item: RecipeSourceVersionOption) {
  const context = [item.minecraftVersions.join(", "), item.loaders.join(", ")].filter(Boolean).join(" / ");
  const modVersion = item.modVersion ? ` · ${item.modVersion}` : "";
  return `${item.label || context || item.publicId}${modVersion}`;
}

function validCandidateAmount(amount: number | undefined): amount is number {
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0;
}

function validateRecipe(
  draft: RecipeRecord,
  template: RecipeTemplateRecord | undefined,
  versions: LocalizationVersion<RecipeLocalizedFields>[],
  defaultLocale: Locale,
  labels: RecipeEditorLabels,
  versionRequired: string,
) {
  const errors: string[] = [];
  const defaultName = findLocalizationVersion(versions, defaultLocale)?.fields.name.trim();
  if (!defaultName) errors.push(`${labels.localizedName}: ${labels.required}`);
  if (!draft.recipeTypePublicId) errors.push(`${labels.recipeType}: ${labels.required}`);
  if (!draft.templatePublicId || !template) errors.push(`${labels.template}: ${labels.required}`);
  if (!draft.applicableVersionIds.length) errors.push(versionRequired);
  if (!draft.canonicalSourceId.trim()) errors.push(`${labels.canonicalSourceId}: ${labels.required}`);
  if (!template) return [...new Set(errors)];
  for (const key of Object.keys(draft.bindings)) {
    if (!template.slots.some((slot) => slot.slotKey === key)) errors.push(labels.template + " · " + key);
  }
  const outputCandidates = template.slots
    .filter((slot) => slot.role === "output")
    .flatMap((slot) => draft.bindings[slot.slotKey]?.candidates ?? []);
  if (!outputCandidates.length) errors.push(labels.missingOutput);
  for (const slot of template.slots) {
    const candidates = draft.bindings[slot.slotKey]?.candidates ?? [];
    if (candidates.length > 256) errors.push(slot.slotKey + " · " + labels.candidates + " ≤ 256");
    for (const candidate of candidates) {
      if (!candidate.resource.publicId) errors.push(`${slot.slotKey}: ${labels.required}`);
      if (!validCandidateAmount(candidate.amount)) errors.push(`${slot.slotKey}: ${labels.invalidAmount}`);
      if (
        slot.role === "output" &&
        candidate.probability !== undefined &&
        (!Number.isFinite(candidate.probability) || candidate.probability < 0 || candidate.probability > 1)
      )
        errors.push(`${slot.slotKey}: ${labels.invalidProbability}`);
    }
  }
  return [...new Set(errors)];
}

function slotRoleLabel(role: RecipeSlotRole, labels: RecipeEditorLabels) {
  return role === "output" ? labels.slotOutput : role === "catalyst" ? labels.slotCatalyst : labels.slotInput;
}

function slotVisualClass(role: RecipeSlotRole, selected: boolean) {
  const color = role === "output" ? "border-emerald-500" : role === "catalyst" ? "border-amber-500" : "border-sky-600";
  return `${color} ${selected ? "z-20 ring-2 ring-white ring-offset-2 ring-offset-black/40" : "z-10 hover:ring-2 hover:ring-white"}`;
}

function probabilityFromPercent(value: string) {
  if (!value.trim()) return undefined;
  const percent = Number(value);
  return Number.isFinite(percent) ? percent / 100 : Number.NaN;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
