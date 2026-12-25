import { NumericResourceIcons } from "./resource-icons";
import { useEffect, useEffectEvent, useId, useMemo, useState } from "react";
import type { ModContentEntryField } from "../_lib/mod-content-api";
import { setDefinitionValue } from "../_lib/mod-definition.mts";
import { useI18n } from "../_lib/i18n-provider";
import { catalogRegistryForKind, normalizeCatalogResourceKind } from "../_lib/catalog-resource-identifiers";
import { ResourcePickerDialog } from "./editor/resource-picker-dialog";
import type { CatalogResourceRef } from "../_lib/editor-types";
import { loadTagPickerPage } from "../_lib/resource-picker-loaders";
type DefinitionFieldKind = "number" | "range" | "text" | "boolean" | "list" | "json" | "reference" | "reference-list";
type DefinitionPath = readonly string[];
type DefinitionField = {
  editable: boolean;
  label?: string;
  labelKey: string;
  kind: DefinitionFieldKind;
  format?: ModContentEntryField["format"];
  paths: readonly DefinitionPath[];
  referenceKind?: string;
  referenceRegistry?: string;
};
export type DefinitionGroup = {
  description?: string;
  descriptionKey: string;
  fields: DefinitionField[];
  title?: string;
  titleKey: string;
};
export function DefinitionGroupEditor({
  definition,
  group,
  token,
  onChange,
  onValidityChange,
}: {
  definition: Record<string, unknown>;
  group: DefinitionGroup;
  token: string;
  onChange: (value: Record<string, unknown>, key: string) => void;
  onValidityChange: (fieldId: string, valid: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <h2 className="text-xl font-black">{group.title || t(group.titleKey)}</h2>
      {group.description || group.descriptionKey ? (
        <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{group.description || t(group.descriptionKey)}</p>
      ) : null}
      <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {group.fields.map((field) => (
          <DefinitionFieldEditor
            definition={definition}
            field={field}
            fieldId={`${group.titleKey}:${field.labelKey}`}
            key={`${group.titleKey}:${field.labelKey}`}
            token={token}
            onChange={onChange}
            onValidityChange={onValidityChange}
          />
        ))}
      </div>
    </section>
  );
}

export function DefinitionJSONViewer({ definition }: { definition: Record<string, unknown> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5"
    >
      <summary className="cursor-pointer font-black">{t("modContent.sectionActions.definition")}</summary>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("catalogEditor.invariantHint")}</p>
      <textarea aria-label={t("modContent.sectionActions.definition")}
        className="field mt-4 min-h-72 font-mono text-xs"
        readOnly
        value={open ? JSON.stringify(definition, null, 2) : ""}
      />
    </details>
  );
}

function DefinitionFieldEditor({
  definition,
  field,
  fieldId,
  token,
  onChange,
  onValidityChange,
}: {
  definition: Record<string, unknown>;
  field: DefinitionField;
  fieldId: string;
  token: string;
  onChange: (value: Record<string, unknown>, key: string) => void;
  onValidityChange: (fieldId: string, valid: boolean) => void;
}) {
  const { t } = useI18n();
  const value = definitionValue(definition, field.paths);
  const path = existingDefinitionPath(definition, field.paths) || field.paths[0];
  const text = useMemo(
    () =>
      field.kind === "list"
        ? Array.isArray(value)
          ? value.join(", ")
          : typeof value === "string"
            ? value
            : ""
        : field.kind === "json"
          ? value === undefined || value === null
            ? ""
            : JSON.stringify(value, null, 2) || ""
          : value === undefined || value === null
            ? ""
            : String(value),
    [field.kind, value],
  );
  const [draftState, setDraftState] = useState({ external: text, value: text });
  const resetValidity = useEffectEvent(() => onValidityChange(fieldId, true));
  useEffect(() => resetValidity(), [fieldId, text]);
  if ((field.kind === "reference" || field.kind === "reference-list") && field.referenceKind) {
    return (
      <ReferenceListFieldEditor
        definition={definition}
        field={field}
        path={path}
        token={token}
        values={
          Array.isArray(value)
            ? value.filter((item): item is string => typeof item === "string")
            : typeof value === "string" && value
              ? [value]
              : []
        }
        readOnly={!field.editable}
        onChange={onChange}
        onValidityChange={() => onValidityChange(fieldId, true)}
      />
    );
  }
  if (field.kind === "range") {
    const values = Array.isArray(value) ? value : [];
    return (
      <RangeFieldEditor
        label={field.label || t(field.labelKey)}
        readOnly={!field.editable}
        maximum={typeof values[1] === "number" ? values[1] : undefined}
        minimum={typeof values[0] === "number" ? values[0] : undefined}
        onValidityChange={(valid) => onValidityChange(fieldId, valid)}
        onChange={(minimum, maximum, valid) => {
          onValidityChange(fieldId, valid);
          if (!valid) return;
          onChange(
            setDefinitionValue(
              definition,
              path,
              minimum === undefined || maximum === undefined ? undefined : [minimum, maximum],
            ),
            path[0],
          );
        }}
      />
    );
  }
  const draft = draftState.external === text ? draftState.value : text;
  const integerNumber = field.format === "integer" || field.format === "health" || field.format === "armor";
  const numberInvalid =
    field.kind === "number" &&
    draft.trim() !== "" &&
    (!Number.isFinite(Number(draft)) || (integerNumber && !Number.isInteger(Number(draft))));
  let jsonInvalid = false;
  if (field.kind === "json" && draft.trim() !== "") {
    try {
      JSON.parse(draft);
    } catch {
      jsonInvalid = true;
    }
  }
  if (field.kind === "boolean") {
    const normalized = typeof value === "boolean" ? String(value) : "";
    return (
      <label className="grid gap-2 text-sm font-bold">
        <span>{field.label || t(field.labelKey)}</span>
        <select
          className="field"
          value={normalized}
          onChange={(event) => {
            onValidityChange(fieldId, true);
            onChange(
              setDefinitionValue(
                definition,
                path,
                event.target.value === "" ? undefined : event.target.value === "true",
              ),
              path[0],
            );
          }}
          disabled={!field.editable}
        >
          <option value="">{t("resourceEditor.unset")}</option>
          <option value="true">{t("common.yes")}</option>
          <option value="false">{t("common.no")}</option>
        </select>
      </label>
    );
  }
  if (field.kind === "json") {
    return (
      <label className="grid gap-2 text-sm font-bold md:col-span-2 xl:col-span-3">
        <span>{field.label || t(field.labelKey)}</span>
        <textarea
          aria-invalid={jsonInvalid}
          className="field min-h-40 font-mono text-xs"
          readOnly={!field.editable}
          value={draft}
          onChange={(event) => {
            const next = event.target.value;
            const trimmed = next.trim();
            if (!trimmed) {
              setDraftState({ external: "", value: next });
              onValidityChange(fieldId, true);
              onChange(setDefinitionValue(definition, path, undefined), path[0]);
              return;
            }
            try {
              const parsed: unknown = JSON.parse(trimmed);
              const external = JSON.stringify(parsed, null, 2) || "";
              setDraftState({ external, value: next });
              onValidityChange(fieldId, true);
              onChange(setDefinitionValue(definition, path, parsed), path[0]);
            } catch {
              setDraftState({ external: text, value: next });
              onValidityChange(fieldId, false);
            }
          }}
        />
        {jsonInvalid ? (
          <small className="font-medium text-[var(--red)]">{t("resourceEditor.invalidJsonValue")}</small>
        ) : null}
      </label>
    );
  }
  return (
    <label className="grid gap-2 text-sm font-bold">
      <span>{field.label || t(field.labelKey)}</span>
      <input
        aria-invalid={numberInvalid}
        className="field"
        inputMode={field.kind === "number" ? "decimal" : undefined}
        step={field.kind === "number" && integerNumber ? 1 : undefined}
        type="text"
        readOnly={!field.editable}
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          if (field.kind === "number") {
            const trimmed = next.trim();
            if (trimmed === "") {
              setDraftState({ external: "", value: next });
              onValidityChange(fieldId, true);
              onChange(setDefinitionValue(definition, path, undefined), path[0]);
              return;
            }
            const parsed = Number(trimmed);
            if (!Number.isFinite(parsed) || (integerNumber && !Number.isInteger(parsed))) {
              setDraftState({ external: text, value: next });
              onValidityChange(fieldId, false);
              return;
            }
            setDraftState({ external: String(parsed), value: next });
            onValidityChange(fieldId, true);
            onChange(setDefinitionValue(definition, path, parsed), path[0]);
            return;
          }
          const parsed = field.kind === "list" ? uniqueList(next) : next || undefined;
          const external = field.kind === "list" ? (Array.isArray(parsed) ? parsed.join(", ") : "") : next;
          setDraftState({ external, value: next });
          onValidityChange(fieldId, true);
          onChange(setDefinitionValue(definition, path, parsed), path[0]);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      {field.kind === "number" && (field.format === "health" || field.format === "armor") ? (
        <NumericResourceIcons display="preview" kind={field.format} size={16} value={draft} />
      ) : null}
      {numberInvalid ? (
        <small className="font-medium text-[var(--red)]">{t("resourceEditor.invalidNumber")}</small>
      ) : null}
    </label>
  );
}

function RangeFieldEditor({
  label,
  minimum,
  maximum,
  readOnly,
  onChange,
  onValidityChange,
}: {
  label: string;
  minimum?: number;
  maximum?: number;
  readOnly: boolean;
  onChange: (minimum: number | undefined, maximum: number | undefined, valid: boolean) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const { t } = useI18n();
  const errorId = useId();
  const external = JSON.stringify([minimum, maximum]);
  const fromExternal = {
    minimum: minimum === undefined ? "" : String(minimum),
    maximum: maximum === undefined ? "" : String(maximum),
  };
  const [draftState, setDraft] = useState({ external, value: fromExternal });
  const draft = draftState.external === external ? draftState.value : fromExternal;
  const missing = Boolean(draft.minimum) !== Boolean(draft.maximum);
  const reversed = !missing && Number(draft.minimum) > Number(draft.maximum);
  const resetValidity = useEffectEvent(() => onValidityChange(!missing && !reversed));
  useEffect(() => resetValidity(), [external, missing, reversed]);
  function update(next: { minimum: string; maximum: string }) {
    setDraft({ external, value: next });
    const parsedMinimum = next.minimum.trim() === "" ? undefined : Number(next.minimum);
    const parsedMaximum = next.maximum.trim() === "" ? undefined : Number(next.maximum);
    const valid =
      (parsedMinimum === undefined && parsedMaximum === undefined) ||
      (typeof parsedMinimum === "number" &&
        Number.isFinite(parsedMinimum) &&
        typeof parsedMaximum === "number" &&
        Number.isFinite(parsedMaximum) &&
        parsedMinimum <= parsedMaximum);
    onChange(parsedMinimum, parsedMaximum, valid);
  }
  return (
    <fieldset className="grid gap-2 text-sm font-bold md:col-span-2">
      <legend>{label}</legend>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <input
          aria-invalid={reversed || (missing && !draft.minimum)}
          aria-describedby={missing || reversed ? errorId : undefined}
          aria-label={label + " " + t("editorFlow.min")}
          className="field"
          inputMode="decimal"
          readOnly={readOnly}
          type="number"
          step="any"
          value={draft.minimum}
          onChange={(event) => update({ ...draft, minimum: event.target.value })}
        />
        <span aria-hidden="true">–</span>
        <input
          aria-invalid={reversed || (missing && !draft.maximum)}
          aria-describedby={missing || reversed ? errorId : undefined}
          aria-label={label + " " + t("editorFlow.max")}
          className="field"
          inputMode="decimal"
          readOnly={readOnly}
          type="number"
          step="any"
          value={draft.maximum}
          onChange={(event) => update({ ...draft, maximum: event.target.value })}
        />
      </div>
      {(missing || reversed) && (
        <p id={errorId} role="alert" className="text-[var(--red)]">
          {t(missing ? "editorFlow.paired" : "editorFlow.order")}
        </p>
      )}
    </fieldset>
  );
}

function ReferenceListFieldEditor({
  definition,
  field,
  path,
  token,
  values,
  readOnly,
  onChange,
  onValidityChange,
}: {
  definition: Record<string, unknown>;
  field: DefinitionField;
  path: DefinitionPath;
  token: string;
  values: string[];
  readOnly: boolean;
  onChange: (value: Record<string, unknown>, key: string) => void;
  onValidityChange: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const tagPicker = field.referenceKind === "tag";
  const kind = normalizeCatalogResourceKind(field.referenceKind || "resource");
  const registry = field.referenceRegistry || (tagPicker ? "minecraft:item" : catalogRegistryForKind(kind) || "");
  const pickerValue = values.map((identifier): CatalogResourceRef => ({
    publicId: `unresolved:${kind}:${identifier.toLowerCase()}`,
    id: identifier,
    registry,
    kind,
    names: {},
    unresolved: true,
    rawIdentifier: identifier,
  }));
  const label = field.label || t(field.labelKey);

  function confirm(resources: CatalogResourceRef[]) {
    const identifiers = [
      ...new Set(
        resources
          .map((resource) => resource.rawIdentifier || resource.id)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ];
    onValidityChange();
    const nextValue = field.kind === "reference" ? identifiers[0] : identifiers;
    onChange(setDefinitionValue(definition, path, identifiers.length ? nextValue : undefined), path[0]);
    setOpen(false);
  }

  return (
    <div className="grid gap-2 text-sm font-bold">
      <span>{label}</span>
      <button
        className="field focus-ring flex min-h-11 items-center justify-between gap-3 text-left disabled:cursor-default disabled:opacity-75"
        disabled={readOnly}
        type="button"
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{values.length ? values.join(", ") : t("resourceEditor.unset")}</span>
        {!readOnly ? <span className="shrink-0 text-[var(--accent)]">{t("common.select")}</span> : null}
      </button>
      <ResourcePickerDialog
        allowUnresolved
        initialKind={tagPicker ? "" : kind}
        initialRegistry={tagPicker ? registry : ""}
        loadPage={tagPicker ? loadTagPickerPage : undefined}
        multiple={field.kind === "reference-list"}
        open={open}
        token={token}
        unresolvedKind={kind}
        unresolvedRegistry={registry}
        value={pickerValue}
        labels={{
          title: label,
          description: t(
            tagPicker
              ? "resourceEditor.referencePicker.tagDescription"
              : kind === "minecraft.enchantment"
                ? "resourceEditor.referencePicker.enchantmentDescription"
                : "resourceEditor.referencePicker.resourceDescription",
          ),
          searchPlaceholder: t("common.search"),
          empty: t("resourceEditor.referencePicker.empty"),
          selected: t("resourceEditor.referencePicker.selected"),
          notFound: t(
            tagPicker
              ? "resourceEditor.referencePicker.tagNotFound"
              : kind === "minecraft.enchantment"
                ? "resourceEditor.referencePicker.enchantmentNotFound"
                : "resourceEditor.referencePicker.resourceNotFound",
          ),
          manualPrompt: t(
            tagPicker
              ? "resourceEditor.referencePicker.tagPrompt"
              : kind === "minecraft.enchantment"
                ? "resourceEditor.referencePicker.enchantmentPrompt"
                : "resourceEditor.referencePicker.resourcePrompt",
          ),
          manualPlaceholder: tagPicker ? "minecraft:tag_name" : "namespace:resource_id",
          insert: t("resourceEditor.referencePicker.insert"),
        }}
        onClose={() => setOpen(false)}
        onConfirm={confirm}
      />
    </div>
  );
}

function definitionValue(source: Record<string, unknown>, paths: readonly DefinitionPath[]) {
  for (const path of paths) {
    const value = valueAtPath(source, path);
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function existingDefinitionPath(source: Record<string, unknown>, paths: readonly DefinitionPath[]) {
  return paths.find((path) => valueAtPath(source, path) !== undefined);
}

function valueAtPath(source: Record<string, unknown>, path: DefinitionPath): unknown {
  let current: unknown = source;
  for (const key of path) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function uniqueList(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}
