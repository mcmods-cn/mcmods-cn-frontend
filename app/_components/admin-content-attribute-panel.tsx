"use client";

import { IconButton } from "./ui/icon-button";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { ApiError } from "../_lib/api";
import { AdminPanelHeading, useAdminDirty, useAdminLanguage } from "./admin-navigation";
import { use, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import {
  loadAdminContentAttributeTemplates,
  saveAdminContentAttributeTemplate,
  type AdminContentAttributeTemplate,
} from "../_lib/admin-content-attribute-api";
import { loadAttributeDictionaries } from "../_lib/admin-translation-resources.mts";
import { readMessage } from "../_lib/locale-dictionaries.mts";
import { supportedLocales, useI18n } from "../_lib/i18n-provider";
import type {
  ModContentEntryField,
  ModContentEntryFieldFormat,
  ModContentEntryFieldType,
  ModContentEntryType,
  ModContentTemplateDefinition,
} from "../_lib/mod-content-api";

type FieldInputKind =
  | "integer" | "float" | "health" | "armor" | "range" | "text" | "boolean" | "text-list"
  | "entity" | "entity-list" | "tag" | "tag-list" | "enchantment" | "enchantment-list"
  | "item" | "item-list" | "resource" | "resource-list" | "json";

type FieldTypeOption = {
  value: FieldInputKind;
  type: ModContentEntryFieldType;
  format: ModContentEntryFieldFormat;
  referenceKind?: string;
};

type PageLocalizationDraft = { name: string; description: string };
type SupportedLocale = (typeof supportedLocales)[number];

const fieldTypeOptions: FieldTypeOption[] = [
  { value: "integer", type: "number", format: "integer" },
  { value: "float", type: "number", format: "float" },
  { value: "health", type: "number", format: "health" },
  { value: "armor", type: "number", format: "armor" },
  { value: "range", type: "range", format: "range" },
  { value: "text", type: "text", format: "text" },
  { value: "boolean", type: "boolean", format: "boolean" },
  { value: "text-list", type: "list", format: "text-list" },
  { value: "entity", type: "reference", format: "entity", referenceKind: "minecraft.entity_type" },
  { value: "entity-list", type: "reference-list", format: "entity", referenceKind: "minecraft.entity_type" },
  { value: "tag", type: "reference", format: "tag", referenceKind: "tag" },
  { value: "tag-list", type: "reference-list", format: "tag", referenceKind: "tag" },
  { value: "enchantment", type: "reference", format: "enchantment", referenceKind: "enchantment" },
  { value: "enchantment-list", type: "reference-list", format: "enchantment", referenceKind: "enchantment" },
  { value: "item", type: "reference", format: "item", referenceKind: "minecraft.item" },
  { value: "item-list", type: "reference-list", format: "item", referenceKind: "minecraft.item" },
  { value: "resource", type: "reference", format: "resource", referenceKind: "minecraft.item" },
  { value: "resource-list", type: "reference-list", format: "resource", referenceKind: "minecraft.item" },
  { value: "json", type: "json", format: "json" },
];

export function AdminContentAttributePanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { locale, t } = useI18n();
  const dictionaries = use(loadAttributeDictionaries());
  const [items, setItems] = useState<AdminContentAttributeTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [selectedTypeCode, setSelectedTypeCode] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState<ModContentTemplateDefinition>();
  const [pageLocalizations, setPageLocalizations] = useState<Record<string, PageLocalizationDraft>>({});
  const [selectedEditingLocale, setSelectedEditingLocale] = useAdminLanguage(locale);
  const [persistedTypes, setPersistedTypes] = useState<Set<string>>(new Set());
  const [persistedFields, setPersistedFields] = useState<Set<string>>(new Set());
  const [newTypeCode, setNewTypeCode] = useState("");
  const [newTypeName, setNewTypeName] = useState("");
  const [newFieldCode, setNewFieldCode] = useState("");
  const [newFieldName, setNewFieldName] = useState("");
  const [newFieldType, setNewFieldType] = useState<FieldInputKind>("integer");
  const [groupCode, setGroupCode] = useState("");
  const [removed, setRemoved] = useState<{ group: string; index: number; field: ModContentEntryField }>();
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [conflicts, setConflicts] = useState<Record<string, AdminContentAttributeTemplate>>({});
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [editedLocales, setEditedLocales] = useState<Record<string, string[]>>({});
  const [raw, setRaw] = useState(() => new Map<ModContentEntryField, string>());
  const currentId = useRef("");
  useAdminDirty(Object.values(changed).some(Boolean) || !!(newFieldCode || newFieldName || newTypeCode || newTypeName));
  const editCache = useRef(new Map<string, {
    definition: ModContentTemplateDefinition;
    raw: Map<ModContentEntryField, string>;
    localizations: Record<string, PageLocalizationDraft>;
    typeCode: string;
    newTypeCode: string; newTypeName: string;
    newFieldCode: string; newFieldName: string; newFieldType: FieldInputKind;
  }>());
  const [loading, setLoading] = useState(true);
  const saveRequest = useRef<AbortController | null>(null);

  const [savingTemplate, setSavingTemplate] = useState("");
  const saving = Boolean(savingTemplate);
  const readOnly = !canWrite || savingTemplate === selectedTemplateId;
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function selectTemplate(item: AdminContentAttributeTemplate, restore = true) {
    if (restore && draft && selectedTemplateId === item.templatePublicId) return;
    if (restore && draft && selectedTemplateId) {
      editCache.current.set(selectedTemplateId, {
        definition: draft, raw, localizations: pageLocalizations, typeCode: selectedTypeCode,
        newTypeCode, newTypeName, newFieldCode, newFieldName, newFieldType,
      });
    }
    const cached = restore ? editCache.current.get(item.templatePublicId) : undefined;
    currentId.current = item.templatePublicId;
    setGroupCode("");
    setRemoved(undefined);
    const definition = structuredClone(item.definition);
    const editableTypes = (definition.entryTypes || []).filter((entryType) => entryType.code !== "default");
    const contentKey = templatePageContentKeys[item.templateI18nKey];
    setSelectedTemplateId(item.templatePublicId);
    setDraft(cached?.definition ?? definition);
    setRaw(cached?.raw ?? new Map());
    setPageLocalizations(cached?.localizations ?? Object.fromEntries(supportedLocales.map((language) => {
      const nameKey = contentKey ? `mods.detail.dataCategories.${contentKey}` : "";
      const descriptionKey = contentKey ? `mods.detail.dataDescriptions.${contentKey}` : "";
      const messages = dictionaries.get(language.code);
      const defaultName = nameKey && messages ? readMessage(messages, nameKey) ?? item.templateCode : item.templateCode;
      const defaultDescription = descriptionKey && messages ? readMessage(messages, descriptionKey) ?? "" : "";
      return [language.code, {
        name: item.pageNames[language.code] || (defaultName === nameKey ? item.templateCode : defaultName),
        description: item.pageDescriptions[language.code] || (defaultDescription === descriptionKey ? "" : defaultDescription),
      }];
    })));
    setPersistedTypes(new Set(editableTypes.map((entryType) => entryType.code)));
    setPersistedFields(new Set(editableTypes.flatMap((entryType) => entryType.groups.flatMap((group) => group.fields.map((field) => `${entryType.code}\u0000${field.code}`)))));
    setSelectedTypeCode(cached?.typeCode ?? (editableTypes.find((entryType) => entryType.code === selectedTypeCode)?.code || editableTypes[0]?.code || ""));
    setNewTypeCode(cached?.newTypeCode ?? "");
    setNewTypeName(cached?.newTypeName ?? "");
    setNewFieldCode(cached?.newFieldCode ?? "");
    setNewFieldName(cached?.newFieldName ?? "");
    setNewFieldType(cached?.newFieldType ?? "integer");
    setMessage("");
    setError("");
  }

  const selectLoadedTemplate = useEffectEvent(selectTemplate);
  useEffect(() => {
    const controller = new AbortController();
    if (currentId.current) return;
    loadAdminContentAttributeTemplates(token, "", controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setItems(next);
        if (next[0] && !currentId.current) selectLoadedTemplate(next[0]);
        setError("");
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(errorText(reason)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); saveRequest.current?.abort(); };
  }, [token, loadAttempt]);

  const selectedItem = items.find((item) => item.templatePublicId === selectedTemplateId);
  const entryTypes = (draft?.entryTypes || []).filter((entryType) => entryType.code !== "default");
  const selectedType = entryTypes.find((entryType) => entryType.code === selectedTypeCode);
  const localizationPanel = useId();
  const selectedEditingLanguage = supportedLocales.find((language) => language.code === selectedEditingLocale) || supportedLocales[0];
  const selectedPageLocalization = pageLocalizations[selectedEditingLanguage.code] || { name: "", description: "" };

  function updateSelectedType(update: (entryType: ModContentEntryType) => ModContentEntryType) {
    if (!draft || !selectedType) return;
    setChanged(current => ({ ...current, [selectedTemplateId]: true }));
    setDraft({
      ...draft,
      entryTypes: (draft.entryTypes || []).map((entryType) => entryType.code === selectedType.code ? update(entryType) : entryType),
    });
  }

  function addType() {
    if (!draft) return;
    const code = newTypeCode.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,63}$/.test(code) || (draft.entryTypes || []).some((entryType) => entryType.code === code)) {
      setError(t("admin.resourceAttributes.invalidOrDuplicateId"));
      return;
    }
    const names = localizedName(newTypeName.trim() || code, selectedEditingLanguage.code);
    const entryType: ModContentEntryType = {
      code,
      kindCodes: [...(draft.resourceKinds || [])],
      names,
      groups: [{ code, names: { ...names }, fields: [] }],
      enabled: true,
    };
    setChanged(current => ({ ...current, [selectedTemplateId]: true }));
    setDraft({ ...draft, entryTypes: [...(draft.entryTypes || []), entryType] });
    setGroupCode("");
    setRemoved(undefined);
    setSelectedTypeCode(code);
    setNewTypeCode("");
    setNewTypeName("");
    setError("");
  }

  function addField() {
    if (!selectedType) return;
    const code = newFieldCode.trim();
    const existingCodes = new Set(selectedType.groups.flatMap((group) => group.fields.map((field) => field.code)));
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(code) || existingCodes.has(code)) {
      setError(t("admin.resourceAttributes.invalidOrDuplicateId"));
      return;
    }
    const option = fieldTypeOptions.find((item) => item.value === newFieldType) || fieldTypeOptions[0];
    const field = fieldForType(code, localizedName(newFieldName.trim() || code, selectedEditingLanguage.code), option);
    updateSelectedType((entryType) => {
      const groups = entryType.groups.length ? entryType.groups : [{ code: entryType.code, names: { ...entryType.names }, fields: [] }];
      return { ...entryType, groups: groups.map(group => group.code === (groups.some(item => item.code === groupCode) ? groupCode : groups[0].code) ? { ...group, fields: [...group.fields, field] } : group) };
    });
    setNewFieldCode("");
    setNewFieldName("");
    setNewFieldType("integer");
    setError("");
  }

  function deleteSelectedType() {
    if (!draft || !selectedType || !window.confirm(t("admin.resourceAttributes.deleteTypeConfirm"))) return;
    const remaining = (draft.entryTypes || []).filter((entryType) => entryType.code !== selectedType.code);
    const nextEditable = remaining.find((entryType) => entryType.code !== "default");
    setChanged(current => ({ ...current, [selectedTemplateId]: true }));
    setDraft({ ...draft, entryTypes: remaining });
    setGroupCode("");
    setRemoved(undefined);
    setSelectedTypeCode(nextEditable?.code || "");
    setError("");
  }

  async function save() {
    if (!canWrite || !draft || !selectedItem || saveRequest.current) return;
    const id = selectedItem.templatePublicId;
    for (const entry of draft.entryTypes ?? []) {
      const fields = entry.groups.flatMap(group => group.fields);
      const invalid = fields.find(field => (field.paths?.length ?? 0) > 8 || field.paths?.some(path => path.some(segment => !segment)) || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(field.code)
        || fields.filter(other => other.code === field.code).length > 1);
      if (invalid) {
        if (selectedTypeCode !== entry.code) {
          setRemoved(undefined);
          setGroupCode("");
          setSelectedTypeCode(entry.code);
        }
        setError("");
        requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-template-field] [aria-invalid=true]")?.focus());
        return;
      }
    }
    if (conflicts[id]) return;
    setFailed(current => ({ ...current, [id]: "" }));
    const controller = new AbortController();
    saveRequest.current = controller;
    setSavingTemplate(selectedItem.templatePublicId);
    setError("");
    setMessage("");
    try {
      const result = await saveAdminContentAttributeTemplate(selectedItem.templatePublicId, {
        expectedUpdatedAt: selectedItem.updatedAt,
        definition: draft,
        localizations: supportedLocales.filter(language => editedLocales[id]?.includes(language.code)).map((language) => ({
          locale: language.code,
          name: pageLocalizations[language.code]?.name.trim() || "",
          summary: pageLocalizations[language.code]?.description.trim() || "",
        })),
      }, token, controller.signal);
      if (controller.signal.aborted) return;
      const nextItem = { ...selectedItem, ...result };
      setItems((current) => current.map((item) => item.templatePublicId === nextItem.templatePublicId ? nextItem : item));
      editCache.current.delete(nextItem.templatePublicId);
      setChanged(current => ({ ...current, [id]: false }));
      setEditedLocales(current => ({ ...current, [id]: [] }));
      if (id !== currentId.current) return;
      selectTemplate(nextItem, false);
      setMessage(t("admin.resourceAttributes.saved"));
    } catch (reason) {
      if (controller.signal.aborted) return;
      setFailed(current => ({ ...current, [id]: errorText(reason) }));
      if (reason instanceof ApiError && reason.code === "ATTRIBUTE_TEMPLATE_CHANGED") {
        const latest = { ...selectedItem, ...reason.details as Partial<AdminContentAttributeTemplate> };
        setConflicts(current => ({ ...current, [id]: latest }));
      }
    } finally {
      saveRequest.current = null;
      setSavingTemplate("");
    }
  }

  const conflict = conflicts[selectedTemplateId];
  return <section className="grid gap-5">
    <header>
      <AdminPanelHeading className="text-2xl font-semibold">{t("admin.resourceAttributes.title")}</AdminPanelHeading>
      <p className="mt-2 max-w-4xl text-sm leading-6 text-[var(--muted)]">{t("admin.resourceAttributes.description")}</p>
    </header>

    <form className="flex flex-wrap gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4" onSubmit={(event) => { event.preventDefault(); setFilter(query); if (!items.length && !loading && error) { setLoading(true); setLoadAttempt((attempt) => attempt + 1); } }}>
      <label>{t("common.search")}<input name="q" autoComplete="off" className="field" placeholder={t("admin.resourceAttributes.searchPlaceholder") + "…"} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <button className="button-secondary focus-ring" type="submit">{t("common.search")}</button>
    </form>

    {failed[selectedTemplateId] && <div role="alert" className="p-3">
      {t("admin.flow.failed")} · {failed[selectedTemplateId]}
      {conflict && <>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify(conflict, null, 2)}</pre>
        <button type="button" className="button-secondary focus-ring" onClick={() => {
          if (!window.confirm(t("admin.flow.discard"))) return;
          setItems(current => current.map(row => row.templatePublicId === selectedTemplateId ? conflict : row));
          editCache.current.delete(selectedTemplateId);
          setFailed(current => ({ ...current, [selectedTemplateId]: "" }));
          setConflicts(current => { const next = { ...current }; delete next[selectedTemplateId]; return next; });
          setChanged(current => ({ ...current, [selectedTemplateId]: false }));
          setEditedLocales(current => ({ ...current, [selectedTemplateId]: [] }));
          selectTemplate(conflict, false);
        }}>{t("admin.flow.reloadTemplate")}</button>
      </>}
    </div>}
    {error ? <p className="rounded-lg border border-[var(--red)] p-3 font-bold text-[var(--red)]" role="alert">{error}</p> : null}
    {message ? <p className="rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-3 font-bold text-[var(--accent)]">{message}</p> : null}

    <div className="grid min-h-[38rem] gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
      <aside className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)]">
        <h3 className="border-b border-[var(--line)] px-4 py-3 font-black">{t("admin.resourceAttributes.dataPages")}</h3>
        <div className="max-h-[70vh] overflow-y-auto p-2">
          {loading ? <p className="p-3 text-sm text-[var(--muted)]">{t("common.loading")}</p> : <div className="grid gap-1">
            {filterTemplates(items, filter, locale, t).map((item) => <button
              className={`focus-ring rounded-lg px-3 py-2 text-left text-sm ${selectedTemplateId === item.templatePublicId ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--panel-subtle)]"}`}
              key={item.templatePublicId}
              type="button"
              onClick={() => selectTemplate(item)}
            >
              <strong className="block truncate">{templatePageName(item, locale, t)}</strong>
              <span className="mt-0.5 block truncate font-mono text-xs opacity-75">{item.templateCode}</span>
            {savingTemplate === item.templatePublicId ? t("admin.saving") : failed[item.templatePublicId] ? t("admin.flow.failed") : changed[item.templatePublicId] ? t("admin.flow.unsaved") : null}
            </button>)}
          </div>}
        </div>
      </aside>

      {!draft || !selectedItem ? <div className="grid place-items-center rounded-xl border border-dashed border-[var(--line)] p-8 text-[var(--muted)]">{t("admin.resourceAttributes.selectPage")}</div> : <div className="min-w-0 space-y-5">
        <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-wide text-[var(--accent)]">{t("admin.resourceAttributes.globalScope")}</p>
              <h3 className="mt-1 text-xl font-black">{pageLocalizations[locale]?.name || templatePageName(selectedItem, locale, t)}</h3>
              <p className="mt-1 text-sm text-[var(--muted)]">
                <code>{selectedItem.templateCode}</code>
                <span className="mx-2">·</span>
                {t("admin.resourceAttributes.resourceKinds")}: {(draft.resourceKinds || []).join(", ")}
              </p>
            </div>
            <button className="button-primary focus-ring" disabled={!canWrite || saving || !!conflict} type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
          </div>
        </section>

        <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0 flex-1">
              <h3 className="font-black">{t("admin.resourceAttributes.pageLocalization")}</h3>
              <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{t("admin.resourceAttributes.pageLocalizationHint")}</p>
            </div>
          </div>
          <CompactLocaleTabs panelId={localizationPanel} label={t("admin.resourceAttributes.editingLanguage")}
            value={selectedEditingLanguage.code} onChange={setSelectedEditingLocale} defaultLocale="zh-CN"
            locales={supportedLocales.map(item => ({ ...item, complete: !!pageLocalizations[item.code]?.name.trim(),
              hint: editedLocales[selectedTemplateId]?.includes(item.code) ? t("interaction.unsaved") : undefined }))}>
          <fieldset disabled={readOnly} className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4" onChange={() => {
            setChanged(current => ({ ...current, [selectedTemplateId]: true }));
            setEditedLocales(current => ({ ...current, [selectedTemplateId]: Array.from(new Set([...(current[selectedTemplateId] ?? []), selectedEditingLanguage.code])) }));
          }}>
            <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">
              {t("admin.resourceAttributes.pageName")}
              <input className="field text-[var(--foreground)]" maxLength={512} value={selectedPageLocalization.name} onChange={(event) => setPageLocalizations((current) => ({ ...current, [selectedEditingLanguage.code]: { ...selectedPageLocalization, name: event.target.value } }))} />
            </label>
            <label className="mt-3 grid gap-1 text-xs font-bold text-[var(--muted)]">
              {t("admin.resourceAttributes.pageDescription")}
              <textarea className="field min-h-28 resize-y text-[var(--foreground)]" maxLength={4096} value={selectedPageLocalization.description} onChange={(event) => setPageLocalizations((current) => ({ ...current, [selectedEditingLanguage.code]: { ...selectedPageLocalization, description: event.target.value } }))} />
            </label>
          </fieldset>
          </CompactLocaleTabs>
        </section>

        <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <h3 className="font-black">{t("admin.resourceAttributes.attributeTypes")}</h3>
          <div className="focus-scroll mt-3 flex gap-2 overflow-x-auto pb-2">{entryTypes.map((entryType) => <button className={`focus-ring shrink-0 rounded-lg px-3 py-2 font-bold ${selectedTypeCode === entryType.code ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--panel-subtle)]"} ${entryType.enabled === false ? "opacity-55" : ""}`} key={entryType.code} type="button" onClick={() => { setGroupCode(""); setRemoved(undefined); setSelectedTypeCode(entryType.code); }}>{localizedValue(entryType.names, locale) || entryType.code}{entryType.enabled === false ? ` · ${t("admin.resourceAttributes.disabled")}` : ""}</button>)}</div>
          <fieldset disabled={readOnly} className="mt-4 grid grid-cols-1 items-end gap-3 border-t border-[var(--line)] pt-4 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)_auto]">
            <label>{t("admin.resourceAttributes.typeId")}<input name="typeId" autoComplete="off" spellCheck={false} className="field font-mono" maxLength={64} value={newTypeCode} onChange={(event) => setNewTypeCode(event.target.value)} /></label>
            <label>{t("admin.resourceAttributes.typeName")}<input name="typeName" autoComplete="off" className="field" maxLength={160} value={newTypeName} onChange={(event) => setNewTypeName(event.target.value)} /></label>
            <button className="button-secondary focus-ring" type="button" onClick={addType}>{t("admin.resourceAttributes.addType")}</button>
          </fieldset>
        </section>

        {selectedType ? <fieldset disabled={readOnly} className="space-y-4 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-black">{localizedValue(selectedType.names, locale) || selectedType.code}</h3><code className="text-xs text-[var(--muted)]">{selectedType.code}</code></div><div className="flex flex-wrap gap-2"><button className="button-secondary focus-ring" type="button" onClick={() => updateSelectedType((entryType) => ({ ...entryType, enabled: entryType.enabled === false }))}>{t(selectedType.enabled === false ? "admin.resourceAttributes.enableType" : "admin.resourceAttributes.disableType")}</button><button className="button-secondary focus-ring text-[var(--red)]" type="button" onClick={deleteSelectedType}>{t("admin.resourceAttributes.deleteType")}</button></div></div>
          <LocalizedNameEditor language={selectedEditingLanguage} names={selectedType.names} onChange={(names) => updateSelectedType((entryType) => ({ ...entryType, names, groups: entryType.groups.map((group, index) => index === 0 ? { ...group, names: { ...names } } : group) }))} />
          {selectedType.groups.map(group => <section key={group.code} className="grid min-w-0 gap-3">
            <h4 className="font-bold">{localizedValue(group.names, locale)} · {group.code}</h4>
            {group.fields.map((field, index) => {
              const locked = persistedFields.has(selectedType.code + "\u0000" + field.code);
              return <FieldEditor key={selectedType.code + ":" + index} field={field}
                language={selectedEditingLanguage} locked={locked}
                rawPaths={raw.get(field)}
                invalidId={!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(field.code) || selectedType.groups.flatMap(g => g.fields).some(row => row !== field && row.code === field.code)}
                remove={() => {
                  if (locked) return;
                  setRemoved({ group: group.code, index, field });
                  updateSelectedType(entry => ({ ...entry, groups: entry.groups.map(g => g === group ? { ...g, fields: g.fields.filter(row => row !== field) } : g) }));
                }}
                onChange={(next, text = raw.get(field)) => {
                  if (field.code !== next.code && (locked || persistedFields.has(selectedType.code + "\u0000" + next.code))) {
                    setError(t("admin.resourceAttributes.invalidOrDuplicateId"));
                    return;
                  }
                  // Field IDs are editable, so even duplicate or empty IDs must keep independent input.
                  if (field.code !== next.code && field.paths?.length === 1 && field.paths[0].join(".") === field.code) {
                    next.paths = [[next.code]];
                    if (text !== undefined) text = text.replace(field.code, () => next.code);
                  }
                  if (text !== undefined) {
                    const copy = new Map(raw);
                    copy.delete(field);
                    copy.set(next, text);
                    setRaw(copy);
                  }
                  updateSelectedType(entry => ({ ...entry, groups: entry.groups.map(g => g === group
                    ? { ...g, fields: g.fields.map(row => row === field ? next : row) } : g) }));
                }} />;
            })}
          </section>)}
          {removed && !selectedType.groups.some(group => group.fields.some(field => field.code === removed.field.code)) && <button type="button" className="button-secondary focus-ring" onClick={() => {
            updateSelectedType(entry => ({ ...entry, groups: entry.groups.map(g => g.code === removed.group
              ? { ...g, fields: g.fields.toSpliced(removed.index, 0, removed.field) } : g) }));
            setRemoved(undefined);
          }}>{t("admin.flow.undo")} · {removed.field.code}</button>}
          <label>{t("admin.flow.group")}<select className="field" value={groupCode || selectedType.groups[0]?.code || ""} onChange={event => setGroupCode(event.target.value)}>
            {selectedType.groups.map(group => <option key={group.code} value={group.code}>{localizedValue(group.names, locale)} · {group.code}</option>)}
          </select></label>
          <div className="grid grid-cols-1 items-end gap-3 border-t border-[var(--line)] pt-4 lg:grid-cols-[minmax(0,180px)_minmax(0,1fr)_minmax(0,220px)_auto]">
            <label>{t("admin.resourceAttributes.fieldId")}<input name="fieldId" autoComplete="off" spellCheck={false} className="field font-mono" maxLength={64} value={newFieldCode} onChange={(event) => setNewFieldCode(event.target.value)} /></label>
            <label>{t("admin.resourceAttributes.fieldName")}<input name="fieldName" autoComplete="off" className="field" maxLength={160} value={newFieldName} onChange={(event) => setNewFieldName(event.target.value)} /></label>
            <label>{t("admin.resourceAttributes.fieldType")}<select name="fieldType" className="field" value={newFieldType} onChange={(event) => setNewFieldType(event.target.value as FieldInputKind)}>{fieldTypeOptions.map((option) => <option key={option.value} value={option.value}>{t(`admin.resourceAttributes.fieldTypes.${option.value}`)}</option>)}</select></label>
            <button className="button-secondary focus-ring" type="button" onClick={addField}>{t("admin.resourceAttributes.addField")}</button>
          </div>
          {persistedTypes.has(selectedType.code) ? <p className="text-xs text-[var(--muted)]">{t("admin.resourceAttributes.immutableHint")}</p> : null}
        </fieldset> : null}
      </div>}
    </div>
  </section>;
}

function FieldEditor({ field, language, locked, onChange, remove, rawPaths, invalidId }: {
  field: ModContentEntryField; language: SupportedLocale; locked: boolean; onChange: (field: ModContentEntryField, text?: string) => void;
  remove: () => void; rawPaths?: string; invalidId: boolean;
}) {
  const { t } = useI18n();
  const text = rawPaths ?? formatImportPaths(field);
  const rows = importPathRows(text);
  const feedbackId = useId();
  const idErrorId = useId();
  const pathError = rows.length > 8 ? t("admin.flow.extra", { rows: rows.slice(8).join(", ") })
    : field.paths?.some(path => path.some(segment => !segment)) ? t("admin.flow.pathSegment") : "";
  const inputKind = inputKindForField(field);
  const storageSignature = fieldStorageSignature(field);
  return <article data-template-field className="rounded-xl border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
    <div className="grid gap-3 lg:grid-cols-[minmax(0,180px)_minmax(0,220px)_minmax(0,1fr)]">
      <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">{t("admin.resourceAttributes.fieldId")}<input className="field font-mono text-[var(--foreground)]" disabled={locked} aria-invalid={invalidId} aria-describedby={invalidId ? idErrorId : undefined} value={field.code} onChange={event => onChange({ ...field, code: event.target.value })} />{invalidId && <span id={idErrorId} role="alert">{t("admin.resourceAttributes.invalidOrDuplicateId")}</span>}</label>
      {!locked && <IconButton icon="trash" tone="danger" label={t("common.delete") + " · " + (field.code)} onClick={() => { if (window.confirm(t("editorFlow.confirmDelete"))) remove(); }} />}
      <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">{t("admin.resourceAttributes.fieldType")}<select className="field text-[var(--foreground)]" value={inputKind} onChange={(event) => onChange(applyFieldType(field, fieldTypeOptions.find((option) => option.value === event.target.value) || fieldTypeOptions[0]))}>
        {fieldTypeOptions.map((option) => <option disabled={locked && fieldStorageSignature(option) !== storageSignature} key={option.value} value={option.value}>{t(`admin.resourceAttributes.fieldTypes.${option.value}`)}</option>)}
      </select></label>
      {(field.type === "reference" || field.type === "reference-list") && field.format === "resource" ? <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">{t("admin.resourceAttributes.resourceKind")}<input className="field font-mono text-[var(--foreground)]" disabled={locked} value={field.referenceKind || ""} onChange={(event) => onChange({ ...field, referenceKind: event.target.value.trim().toLowerCase() })} /></label> : null}
      {(field.type === "reference" || field.type === "reference-list") && field.format === "tag" ? <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">{t("admin.resourceAttributes.tagRegistry")}<input className="field font-mono text-[var(--foreground)]" disabled={locked} placeholder="minecraft:item" value={field.referenceRegistry || ""} onChange={(event) => onChange({ ...field, referenceRegistry: event.target.value.trim().toLowerCase() })} /></label> : null}
    </div>
    <label className="mt-4 flex items-start gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
      <input
        checked={field.editable !== false}
        className="mt-1 h-4 w-4"
        type="checkbox"
        onChange={(event) => {
          const next = { ...field };
          if (event.target.checked) delete next.editable;
          else next.editable = false;
          onChange(next);
        }}
      />
      <span>
        <strong className="block text-sm text-[var(--foreground)]">{t("admin.resourceAttributes.fieldEditable")}</strong>
        <span className="mt-1 block text-xs font-normal leading-5 text-[var(--muted)]">{t("admin.resourceAttributes.fieldEditableHint")}</span>
      </span>
    </label>
    <div className="mt-4"><LocalizedNameEditor language={language} names={field.names} onChange={(names) => onChange({ ...field, names })} /></div>
    <label className="mt-4 grid gap-1 text-xs font-bold text-[var(--muted)]">{t("admin.resourceAttributes.importPaths")}<textarea className="field min-h-24 font-mono text-xs text-[var(--foreground)]" value={text} aria-invalid={!!pathError} aria-describedby={feedbackId} onChange={(event) => {
      onChange({ ...field, paths: parseImportPaths(event.target.value, field.code) }, event.target.value);
    }} /></label>
    {pathError ? <p id={feedbackId} role="alert">{pathError}</p>
      : <p id={feedbackId} className="text-sm">{t("admin.flow.paths", { count: 8 - rows.length })}</p>}
  </article>;
}

function LocalizedNameEditor({ language, names, onChange }: { language: SupportedLocale; names: Record<string, string>; onChange: (names: Record<string, string>) => void }) {
  return <label className="grid gap-1 text-xs font-bold text-[var(--muted)]">{language.label}<input className="field text-[var(--foreground)]" name="localizedName" lang={language.code} maxLength={160} value={names[language.code] || ""} onChange={(event) => onChange({ ...names, [language.code]: event.target.value })} /></label>;
}

function fieldForType(code: string, names: Record<string, string>, option: FieldTypeOption): ModContentEntryField {
  return applyFieldType({ code, names, type: option.type, paths: [[code]] }, option);
}

function applyFieldType(field: ModContentEntryField, option: FieldTypeOption): ModContentEntryField {
  const next: ModContentEntryField = { ...field, type: option.type, format: option.format };
  if (option.referenceKind) next.referenceKind = option.referenceKind;
  else {
    delete next.referenceKind;
    delete next.referenceRegistry;
  }
  if (option.format !== "tag") delete next.referenceRegistry;
  if (option.format === "tag" && !next.referenceRegistry) next.referenceRegistry = "minecraft:item";
  return next;
}

function inputKindForField(field: ModContentEntryField): FieldInputKind {
  const suffix = field.type === "reference-list" ? "-list" : "";
  if (field.type === "reference" || field.type === "reference-list") {
    const format = field.format || (field.referenceKind === "tag" ? "tag" : field.referenceKind === "enchantment" ? "enchantment" : field.referenceKind === "minecraft.entity_type" ? "entity" : field.referenceKind === "minecraft.item" ? "item" : "resource");
    return `${format}${suffix}` as FieldInputKind;
  }
  if (field.type === "number") return (field.format || "float") as FieldInputKind;
  if (field.type === "list") return "text-list";
  return (field.format || field.type) as FieldInputKind;
}

function fieldStorageSignature(field: Pick<ModContentEntryField, "type" | "referenceKind" | "referenceRegistry"> | FieldTypeOption) {
  return [field.type, field.referenceKind || ""].join("\u0000");
}

function formatImportPaths(field: ModContentEntryField) {
  return (field.paths || []).map(path => path.join(".")).join("\n");
}

function importPathRows(text: string) {
  return text.split("\n").flatMap((line, index) => line.trim() ? [index + 1] : []);
}

function parseImportPaths(value: string, fieldCode: string) {
  const paths = value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => line.split(".").map((segment) => segment.trim()));
  return paths.length ? paths : [[fieldCode]];
}

function localizedName(value: string, locale: string) {
  return { [locale]: value };
}

function localizedValue(values: Record<string, string>, locale: string) {
  return values[locale] || values[locale.split("-")[0]] || values["zh-CN"] || values["en-US"] || Object.values(values).find(Boolean) || "";
}

const templatePageContentKeys: Record<string, string> = {
  itemBlock: "itemsBlocks",
  fluid: "fluids",
  dimension: "dimensions",
  biome: "biomes",
  entity: "entities",
  enchantment: "enchantments",
  mobEffect: "buffs",
  multiblock: "multiblocks",
  naturalGeneration: "naturalGeneration",
  worldStructure: "worldStructures",
  keyMapping: "keybinds",
  command: "commands",
  advancement: "achievements",
  lootTable: "lootTables",
  gameSetting: "gameSettings",
  skill: "skills",
  element: "elements",
  chemical: "industrialMedia",
};

function templatePageName(
  template: AdminContentAttributeTemplate,
  locale: string,
  t: (key: string) => string,
) {
  const localized = localizedValue(template.pageNames, locale);
  if (localized) return localized;
  const contentKey = templatePageContentKeys[template.templateI18nKey];
  return contentKey ? t(`mods.detail.dataCategories.${contentKey}`) : template.templateCode;
}

function filterTemplates(
  templates: AdminContentAttributeTemplate[],
  query: string,
  locale: string,
  t: (key: string) => string,
) {
  const normalizedQuery = query.trim().toLocaleLowerCase(locale);
  if (!normalizedQuery) return templates;
  return templates.filter((template) => [
    templatePageName(template, locale, t),
    template.templateCode,
    template.templateI18nKey,
    ...(template.definition.resourceKinds || []),
  ].some((value) => value.toLocaleLowerCase(locale).includes(normalizedQuery)));
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}
