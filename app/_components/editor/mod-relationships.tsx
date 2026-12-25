import { IconButton } from "../ui/icon-button";
import { useState } from "react";
import type {
  BackendModCompatibility,
  BackendModIdentifier,
  BackendModRelationship,
  BackendModRelationshipGroup,
  MinecraftVersionConfig,
} from "../../_lib/mod-api";
import { identifierPattern } from "../../_lib/mod-editor-rules.mts";
import { minecraftLoaderCodeKey } from "../../_lib/minecraft-version-selection.mts";
import { useI18n } from "../../_lib/i18n-provider";
import type { CatalogResourceRef } from "../../_lib/editor-types";
import { ModResourcePickerDialog } from "./mod-resource-picker";
import { MinecraftVersionPicker } from "../minecraft-version-picker";
import { Field } from "../project-editor-fields";
import { replaceAt } from "./project-fields";

const emptyRelationship = (): BackendModRelationship => ({ type: "dependency", relatedModName: "" });
const emptyRelationshipGroup = (): BackendModRelationshipGroup => ({
  label: "",
  loader: "",
  minecraftVersions: [],
  modVersion: "",
  direction: "outgoing",
  relationships: [emptyRelationship()],
});

export function ModIdentifierEditor({
  values,
  config,
  optionCodes,
  issue,
  onChange,
}: {
  values: BackendModIdentifier[];
  config: MinecraftVersionConfig;
  optionCodes: string[];
  issue?: { field: string; text: string };
  onChange: (values: BackendModIdentifier[]) => void;
}) {
  const { t } = useI18n();
  const rows = values.length
    ? values
    : [{ identifier: "", primary: true, minecraftVersionMin: "", minecraftVersionMax: "", minecraftVersions: [] }];
  const update = (index: number, value: BackendModIdentifier) =>
    onChange(rows.map((item, itemIndex) => (itemIndex === index ? value : item)));
  return (
    <div data-field="modIds" className="mt-2 border-t border-[var(--line)] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold">{t("editorFlow.identifiers")}</h3>
          <p className="mt-1 text-xs text-[var(--muted)]">{t("mods.submission.modIds.hint")}</p>
        </div>
        <button
          className="button-secondary focus-ring"
          type="button"
          onClick={() =>
            onChange([
              ...rows,
              {
                identifier: "",
                primary: false,
                minecraftVersionMin: "",
                minecraftVersionMax: "",
                minecraftVersions: [],
              },
            ])
          }
        >
          {t("mods.submission.modIds.add")}
        </button>
      </div>
      {issue?.field === "modIds" && <p tabIndex={-1} id="mod-ids-error" className="editor-error">{issue.text}</p>}
      <div className="mt-3 grid gap-3">
        {rows.map((item, index) => (
          <div
            className="grid gap-2 rounded-md border border-[var(--line)] bg-[var(--panel)] p-3 md:grid-cols-[minmax(180px,1fr)_minmax(240px,1.4fr)_auto_auto] md:items-end"
            key={index}
          >
            <Field label={t("mods.submission.modIds.identifier")} error={issue?.field === `modIds[${index}]` ? issue.text : undefined}>
              <input
                className="field font-mono"
                maxLength={128}
                data-field={"modIds[" + index + "]"}
                name={`modIds[${index}]`} spellCheck={false} autoComplete="off"
                aria-describedby={issue?.field === "modIds" ? "mod-ids-error" : undefined}
                pattern={identifierPattern}
                required={item.primary}
                value={item.identifier}
                onChange={(event) => update(index, { ...item, identifier: event.target.value })}
              />
            </Field>
            <Field label={t("mods.submission.modIds.minecraftVersions")}>
              <MinecraftVersionPicker
                config={config}
                emptyLabelKey="mods.submission.modIds.allSupportedVersions"
                optionCodes={optionCodes}
                values={item.minecraftVersions ?? []}
                onChange={(minecraftVersions) => update(index, { ...item, minecraftVersions })}
              />
            </Field>
            <label className="flex h-11 items-center gap-2 text-sm font-bold">
              <input
                checked={item.primary}
                name="primary-mod-id"
                type="radio"
                onChange={() => onChange(rows.map((row, rowIndex) => ({ ...row, primary: rowIndex === index })))}
              />
              {t("mods.submission.modIds.primary")}
            </label>
            <IconButton icon="trash" tone="danger" label={t("common.delete")} disabled={rows.length === 1}
              onClick={() => {
                if (!window.confirm(t("editorFlow.confirmDelete"))) return;
                const next = rows.filter((_, rowIndex) => rowIndex !== index);
                if (item.primary && next[0]) next[0] = { ...next[0], primary: true };
                onChange(next);
              }} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function RelationshipGroupEditor({
  groups,
  config,
  compatibilities,
  currentSiteId = "",
  token = "",
  onChange,
}: {
  groups: BackendModRelationshipGroup[];
  config: MinecraftVersionConfig;
  compatibilities: BackendModCompatibility[];
  currentSiteId?: string;
  token?: string;
  onChange: (groups: BackendModRelationshipGroup[]) => void;
}) {
  const { locale, t } = useI18n();
  const [pickerTarget, setPickerTarget] = useState<{ groupIndex: number; relationshipIndex: number }>();
  const allowedLoaders = compatibilities.length
    ? compatibilities.map((item) => item.loader)
    : config.loaders.map((item) => item.code);
  const selectedRelationship = pickerTarget
    ? groups[pickerTarget.groupIndex]?.relationships[pickerTarget.relationshipIndex]
    : undefined;
  const pickerValue =
    selectedRelationship &&
    (selectedRelationship.relatedModId ||
      selectedRelationship.relatedModIdentifier ||
      selectedRelationship.relatedModName)
      ? [relationshipPickerResource(selectedRelationship, locale)]
      : [];

  function insertRelationships(resources: CatalogResourceRef[]) {
    if (!pickerTarget) return;
    const group = groups[pickerTarget.groupIndex];
    const previous = group.relationships[pickerTarget.relationshipIndex];
    const inserted = resources.map((resource): BackendModRelationship =>
      resource.unresolved
        ? { type: previous.type, relatedModName: "", relatedModIdentifier: resource.rawIdentifier || resource.id }
        : {
            type: previous.type,
            relatedModId: resource.publicId,
            relatedModName: localizedModPickerName(resource, locale),
          },
    );
    const relationships = [...group.relationships];
    relationships.splice(pickerTarget.relationshipIndex, 1, ...inserted);
    onChange(replaceAt(groups, pickerTarget.groupIndex, { ...group, relationships }));
    setPickerTarget(undefined);
  }

  return (
    <div className="grid gap-4">
      {groups.map((group, groupIndex) => {
        const allowedVersions = relationshipVersionOptions(group.loader, compatibilities, config);
        const relationshipLabelNamespace =
          group.direction === "incoming" ? "incomingRelationshipTypes" : "relationshipTypes";
        return (
          <section
            data-field={"relationshipGroups[" + groupIndex + "]"}
            key={groupIndex}
            className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h4 className="font-bold">{t("mods.submission.relationshipCondition", { number: groupIndex + 1 })}</h4>
              <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => window.confirm(t("editorFlow.confirmDelete")) && onChange(groups.filter((_, index) => index !== groupIndex))} />
            </div>
            <div className="mt-3 grid gap-2 md:grid-cols-2 lg:grid-cols-4">
              <input aria-label={t("mods.submission.placeholders.conditionLabel")}
                className="field"
                value={group.label}
                placeholder={t("mods.submission.placeholders.conditionLabel")}
                onChange={(event) => onChange(replaceAt(groups, groupIndex, { ...group, label: event.target.value }))}
              />
              <select aria-label={t("mods.card.loaders")}
                className="field"
                value={group.loader}
                onChange={(event) => {
                  const loader = event.target.value;
                  const nextAllowed = relationshipVersionOptions(loader, compatibilities, config);
                  onChange(
                    replaceAt(groups, groupIndex, {
                      ...group,
                      loader,
                      minecraftVersions: group.minecraftVersions.filter((version) => nextAllowed.includes(version)),
                    }),
                  );
                }}
              >
                <option value="">{t("mods.submission.allSupportedLoaders")}</option>
                {allowedLoaders.map((loader) => (
                  <option key={loader} value={loader}>
                    {config.loaders.find((item) => minecraftLoaderCodeKey(item.code) === minecraftLoaderCodeKey(loader))
                      ?.name ?? loader}
                  </option>
                ))}
              </select>
              <MinecraftVersionPicker
                config={config}
                emptyLabelKey="mods.submission.allSupportedMinecraftVersions"
                optionCodes={allowedVersions}
                values={group.minecraftVersions}
                onChange={(minecraftVersions) =>
                  onChange(replaceAt(groups, groupIndex, { ...group, minecraftVersions }))
                }
              />
              <input aria-label={t("mods.submission.placeholders.modVersion")}
                className="field"
                value={group.modVersion}
                placeholder={t("mods.submission.placeholders.modVersion")}
                onChange={(event) =>
                  onChange(replaceAt(groups, groupIndex, { ...group, modVersion: event.target.value }))
                }
              />
            </div>
            <div className="mt-4 grid gap-2">
              {group.relationships.map((relationship, relationshipIndex) => (
                <div key={relationshipIndex} className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 gap-2 md:grid-cols-[180px_1fr]">
                    <select aria-label={t("mods.submission.sections.relationships") + " " + (relationshipIndex + 1)}
                      className="field"
                      value={relationship.type}
                      onChange={(event) =>
                        updateRelationship(
                          groups,
                          groupIndex,
                          relationshipIndex,
                          { ...relationship, type: event.target.value as BackendModRelationship["type"] },
                          onChange,
                        )
                      }
                    >
                      {(["dependency", "integration", "conflict"] as const).map((type) => (
                        <option key={type} value={type}>
                          {t(`mods.submission.${relationshipLabelNamespace}.${type}`)}
                        </option>
                      ))}
                    </select>
                    <button
                      className="field focus-ring flex items-center gap-2 text-left"
                      type="button"
                      onClick={() => setPickerTarget({ groupIndex, relationshipIndex })}
                    >
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-[var(--panel-subtle)] font-bold">
                        {relationship.relatedModIdentifier ? "?" : "M"}
                      </span>
                      <span className="truncate">
                        {relationship.relatedModName ||
                          relationship.relatedModIdentifier ||
                          t("mods.submission.placeholders.selectRelatedMod")}
                      </span>
                    </button>
                  </div>
                  <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => window.confirm(t("editorFlow.confirmDelete")) &&
                      onChange(
                        replaceAt(groups, groupIndex, {
                          ...group,
                          relationships: group.relationships.filter((_, index) => index !== relationshipIndex),
                        }),
                      )
                    } />
                </div>
              ))}
              <button
                className="button-secondary focus-ring justify-self-start"
                type="button"
                onClick={() =>
                  onChange(
                    replaceAt(groups, groupIndex, {
                      ...group,
                      relationships: [...group.relationships, emptyRelationship()],
                    }),
                  )
                }
              >
                + {t("mods.submission.actions.addRelationship")}
              </button>
            </div>
          </section>
        );
      })}
      <button
        className="button-secondary focus-ring justify-self-start"
        type="button"
        onClick={() => onChange([...groups, emptyRelationshipGroup()])}
      >
        + {t("mods.submission.actions.addCondition")}
      </button>
      <ModResourcePickerDialog
        allowUnresolved={pickerTarget ? groups[pickerTarget.groupIndex]?.direction !== "incoming" : true}
        excludeSiteId={currentSiteId}
        multiple
        open={Boolean(pickerTarget)}
        token={token}
        value={pickerValue}
        onClose={() => setPickerTarget(undefined)}
        onConfirm={insertRelationships}
      />
    </div>
  );
}

export function ReadOnlyIncomingRelationshipGroups({ groups }: { groups: BackendModRelationshipGroup[] }) {
  const { t } = useI18n();
  if (!groups.length) return null;
  return (
    <div className="grid gap-3">
      {groups.map((group, groupIndex) => (
        <section
          className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4"
          key={`incoming-${groupIndex}`}
        >
          <h4 className="font-bold">
            {group.label ||
              [group.loader, group.minecraftVersions.join(", "), group.modVersion].filter(Boolean).join(" / ") ||
              t("mods.submission.relationshipCondition", { number: groupIndex + 1 })}
          </h4>
          <div className="mt-3 grid gap-2">
            {group.relationships.map((relationship, relationshipIndex) => (
              <div
                className="flex items-center justify-between gap-3 rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm"
                key={`${relationship.type}-${relationshipIndex}`}
              >
                <span className="font-bold">{t(`mods.submission.incomingRelationshipTypes.${relationship.type}`)}</span>
                <span>{relationship.relatedModName || relationship.relatedModIdentifier}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function relationshipPickerResource(relationship: BackendModRelationship, locale: string): CatalogResourceRef {
  const identifier = relationship.relatedModIdentifier || relationship.relatedModName;
  if (!relationship.relatedModId) {
    return {
      publicId: `unresolved:mod:${identifier.toLowerCase()}`,
      id: identifier,
      registry: "mods",
      kind: "mod",
      names: {},
      unresolved: true,
      rawIdentifier: identifier,
    };
  }
  return {
    publicId: relationship.relatedModId,
    id: identifier || relationship.relatedModId,
    registry: "mods",
    kind: "mod",
    names: { [locale]: relationship.relatedModName },
    resolvedName: relationship.relatedModName,
  };
}

function localizedModPickerName(resource: CatalogResourceRef, locale: string) {
  return resource.names[locale] || resource.resolvedName || Object.values(resource.names).find(Boolean) || resource.id;
}

function updateRelationship(
  groups: BackendModRelationshipGroup[],
  groupIndex: number,
  relationshipIndex: number,
  relationship: BackendModRelationship,
  onChange: (groups: BackendModRelationshipGroup[]) => void,
) {
  const group = groups[groupIndex];
  onChange(
    replaceAt(groups, groupIndex, {
      ...group,
      relationships: replaceAt(group.relationships, relationshipIndex, relationship),
    }),
  );
}

function relationshipVersionOptions(
  loader: string,
  compatibilities: BackendModCompatibility[],
  config: MinecraftVersionConfig,
) {
  if (compatibilities.length) {
    const selected = loader
      ? (compatibilities.find((item) => minecraftLoaderCodeKey(item.loader) === minecraftLoaderCodeKey(loader))
          ?.versions ?? [])
      : [...new Set(compatibilities.flatMap((item) => item.versions))];
    return selected;
  }
  if (loader)
    return (
      config.loaders.find((item) => minecraftLoaderCodeKey(item.code) === minecraftLoaderCodeKey(loader))?.versions ??
      config.versions.map((item) => item.code)
    );
  return config.versions.map((item) => item.code);
}
