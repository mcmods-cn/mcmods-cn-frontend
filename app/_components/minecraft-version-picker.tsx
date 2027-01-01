"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PickerDialog } from "./picker-dialog";
import { createPortal } from "react-dom";
import { MinecraftVersionConfig } from "../_lib/mod-api";
import { getCachedMinecraftVersionConfig, subscribeMinecraftVersions } from "../_lib/minecraft-version-api";
import { useI18n } from "../_lib/i18n-provider";
import { toggleMinecraftVersionCodes } from "../_lib/minecraft-version-selection.mts";

type MinecraftVersionPickerProps = {
  values: string[];
  onChange: (values: string[]) => void;
  config?: MinecraftVersionConfig;
  optionCodes?: string[];
  disabledCodes?: string[];
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
  emptyLabelKey?: string;
  allowClear?: boolean;
  label?: string;
  extraCodes?: string[];
  errorId?: string;
};

const emptyConfig: MinecraftVersionConfig = { versions: [], loaders: [] };

export function useMinecraftVersionConfig(provided?: MinecraftVersionConfig) {
  const [config, setConfig] = useState<MinecraftVersionConfig | undefined>(getCachedMinecraftVersionConfig);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (provided) return;
    return subscribeMinecraftVersions(attempt > 0, result => {
      if (result) { setConfig(result); setError(""); }
      else setError("unavailable");
    });
  }, [attempt, provided]);
  return {
    config: provided ?? config,
    loading: !provided && !config && !error,
    error: provided ? "" : error,
    retry: () => { setError(""); setAttempt(value => value + 1); },
  };
}

export function MinecraftVersionPicker({
  values,
  onChange,
  config,
  optionCodes,
  disabledCodes = [],
  multiple = true,
  disabled = false,
  className = "",
  emptyLabelKey = "minecraftVersionPicker.select",
  allowClear = false,
  label,
  extraCodes,
  errorId,
}: MinecraftVersionPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const remote = useMinecraftVersionConfig(config);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [showAprilFools, setShowAprilFools] = useState(false);
  const [search, setSearch] = useState("");
  const [pendingValues, setPendingValues] = useState<string[]>([]);

  const effectiveConfig = remote.config ?? emptyConfig;
  const disabledSet = useMemo(() => new Set(disabledCodes), [disabledCodes]);

  const available = useMemo(() => {
    const allowed = optionCodes ? new Set(optionCodes) : null;
    const configured = effectiveConfig.versions.filter((version) => !allowed || allowed.has(version.code));
    const known = new Set(configured.map((version) => version.code));
    const missing = [...new Set([...(optionCodes ?? []), ...(extraCodes ?? []), ...values])]
      .filter((code) => code && !known.has(code))
      .map((code) => ({ code, type: "release" as const }));
    return [...configured, ...missing];
  }, [effectiveConfig.versions, optionCodes, extraCodes, values]);

  const selectableGroups = useMemo(() => {
    const grouped = new Map<string, typeof available>();
    for (const version of available) {
      if (["snapshot", "pre_release", "release_candidate"].includes(version.type) && !showSnapshots) continue;
      if (version.type === "april_fools" && !showAprilFools) continue;
      const key = versionGroup(version.code, version.type);
      const items = grouped.get(key) ?? [];
      items.push(version);
      grouped.set(key, items);
    }
    return [...grouped.entries()];
  }, [available, showAprilFools, showSnapshots]);

  const groups = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return selectableGroups;
    return selectableGroups
      .map(([key, versions]) => {
        const matches = versions.filter(version => version.code.toLowerCase().includes(query));
        // A patch such as 1.21.1 should precede 1.21.10 in single-select searches.
        if (!multiple) matches.sort((a, b) => Number(b.code.toLowerCase() === query) - Number(a.code.toLowerCase() === query));
        return [key, matches] as const;
      })
      .filter(([, versions]) => versions.length > 0);
  }, [multiple, search, selectableGroups]);

  function choose(code: string) {
    if (disabledSet.has(code)) return;
    if (!multiple) {
      onChange([code]);
      setOpen(false);
      return;
    }
    setPendingValues((current) => toggleMinecraftVersionCodes(
      current,
      [code],
      available.map((version) => version.code),
      disabledSet,
    ));
  }

  function chooseGroup(codes: readonly string[]) {
    if (!multiple) return;
    setPendingValues((current) => toggleMinecraftVersionCodes(
      current,
      codes,
      available.map((version) => version.code),
      disabledSet,
    ));
  }

  function openPicker() {
    setSearch("");
    setPendingValues(values);
    setOpen(true);
  }

  function confirmSelection() {
    onChange(pendingValues);
    setOpen(false);
  }

  const compressedValues = compressMinecraftVersionSelection(values, selectableGroups, t);
  const fullSummary = values.length ? compressedValues.map((item) => item.label).join(" / ") : t(emptyLabelKey);
  const summary = values.length ? summarizeMinecraftVersions(compressedValues.map((item) => item.label)) : fullSummary;
  const selectedValues = multiple ? pendingValues : values;
  const compressedSelected = compressMinecraftVersionSelection(selectedValues, selectableGroups.filter(([, items]) => !items.some(item => disabledSet.has(item.code))), t);

  return (
    <>
      <button aria-label={label ? `${label} · ${fullSummary}` : undefined} aria-describedby={errorId} aria-expanded={open} aria-haspopup="dialog" className={`field focus-ring flex min-h-[var(--field-height)] min-w-0 max-w-full items-center justify-between gap-3 overflow-hidden text-left ${className}`} disabled={disabled} title={fullSummary} type="button" onClick={openPicker}>
        <span className={`min-w-0 flex-1 ${values.length ? "truncate" : "wrap-anywhere"}`}>{summary}</span>
        <span aria-hidden="true" className="shrink-0 text-[var(--muted)]">…</span>
      </button>
      {open && typeof document !== "undefined" ? createPortal(
        <PickerDialog aria-label={t("minecraftVersionPicker.title")} className="p-3 sm:p-6 backdrop:bg-black/55" onDismiss={() => setOpen(false)}>
      <section className="surface flex max-h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[var(--line)] shadow-2xl" >
            <header className="border-b border-[var(--line)] p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 wrap-anywhere">
                  <h2 className="text-xl font-black">{t("minecraftVersionPicker.title")}</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">{t(multiple ? "minecraftVersionPicker.multipleHint" : "minecraftVersionPicker.singleHint")}</p>
                </div>
                <button className="button-secondary focus-ring shrink-0" type="button" onClick={() => setOpen(false)}>{t("common.close")}</button>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1fr)_auto_auto]">
                <input name="versionSearch" autoComplete="off" spellCheck={false} aria-label={t("minecraftVersionPicker.search")}
                  className="field col-span-full min-w-0 md:col-span-1" value={search} placeholder={t("minecraftVersionPicker.search")}
                  onChange={event => setSearch(event.target.value)}
                  onKeyDown={event => {
                    if (multiple || event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    const query = search.trim().toLowerCase();
                    const exact = groups.flatMap(([, items]) => items).find(item => item.code.toLowerCase() === query);
                    if (exact) choose(exact.code);
                  }} />
                <button aria-pressed={showSnapshots} className={`button-secondary focus-ring ${showSnapshots ? "border-[var(--accent)] text-[var(--accent)]" : ""}`} type="button" onClick={() => setShowSnapshots((current) => !current)}>{t("minecraftVersionPicker.showSnapshots")}</button>
                <button aria-pressed={showAprilFools} className={`button-secondary focus-ring ${showAprilFools ? "border-[var(--accent)] text-[var(--accent)]" : ""}`} type="button" onClick={() => setShowAprilFools((current) => !current)}>{t("minecraftVersionPicker.showAprilFools")}</button>
              </div>
              {!multiple && allowClear && <button className="button-secondary focus-ring mt-2" type="button"
                aria-pressed={!values.length} onClick={() => { onChange([]); setOpen(false); }}>{t(emptyLabelKey)}</button>}
              {multiple && selectedValues.length ? <div className="mt-3 flex max-h-28 flex-wrap gap-2 overflow-y-auto overscroll-contain pr-1">{compressedSelected.map((item) => <button key={`${item.group}:${item.label}`} className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-1 text-sm font-bold" disabled={disabledSet.has(item.codes[0])} type="button" onClick={() => item.codes.length > 1 ? chooseGroup(item.codes) : choose(item.codes[0])}>{item.label} {disabledSet.has(item.codes[0]) ? t("interaction.locked") : "×"}</button>)}</div> : null}
            </header>
            <div className="focus-scroll min-h-0 flex-1 scroll-pt-32 overflow-y-auto overscroll-contain px-4 pt-0 pb-4 sm:scroll-pt-20 sm:px-5 sm:pb-5">
              <div className="grid grid-cols-1">
                {groups.map(([group, versions]) => {
                  const all = selectableGroups.find(([key]) => key === group)?.[1] ?? versions;
                  const mutable = (items: typeof versions) => items.map(item => item.code).filter(code => !disabledSet.has(code));
                  return (
                  <section key={group} className="min-w-0 pb-6 last:pb-0">
                    <div className="sticky top-0 z-10 flex min-h-11 flex-wrap items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] py-2 text-sm font-black text-[var(--muted)]">
                      <span>{groupLabel(group, t)} ({versions.length}/{all.length})</span>
                      {multiple && <>
                        {versions.length < all.length && <VersionGroupCheckbox codes={mutable(versions)}
                          label={t("interaction.matching", { count: versions.length })} selectedValues={selectedValues} onToggle={chooseGroup} />}
                        <VersionGroupCheckbox codes={mutable(all)} label={t("interaction.allGroup", { count: all.length })}
                          selectedValues={selectedValues} onToggle={chooseGroup} />
                      </>}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                      {versions.map((version) => {
                        const selected = selectedValues.includes(version.code);
                        const optionDisabled = disabledSet.has(version.code);
                        return <button key={version.code} data-version={version.code} aria-pressed={selected} className={`focus-ring min-h-11 rounded-md border px-3 py-2 text-left text-sm font-bold ${optionDisabled ? "cursor-not-allowed opacity-50" : selected ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)] hover:border-[var(--accent)]"}`} disabled={optionDisabled} type="button" onClick={() => choose(version.code)}><span className="block truncate">{selected && <span aria-hidden="true">✓ </span>}{version.code}{optionDisabled && " · " + t("common.lockedValue")}</span><small className="mt-0.5 block text-[var(--muted)]">{t(`admin.minecraftVersions.types.${version.type}`)}</small></button>;
                      })}
                    </div>
                  </section>
                ); })}
                {remote.error ? <div role="alert"><p>{t("common.loadFailed")}</p><button className="button-secondary focus-ring mt-2" type="button" onClick={remote.retry}>{t("common.retry")}</button></div> : remote.loading ? <p role="status">{t("common.loading")}</p> : null}
                {!remote.loading && !remote.error && groups.length === 0 ? <p className="py-12 text-center font-bold text-[var(--muted)]">{t("minecraftVersionPicker.empty")}</p> : null}
              </div>
            </div>
            {multiple ? <footer className="flex items-center justify-between gap-3 border-t border-[var(--line)] p-4"><span className="text-sm font-bold text-[var(--muted)]">{t("minecraftVersionPicker.selected", { count: selectedValues.length })}</span><button className="button-primary focus-ring" type="button" onClick={confirmSelection}>{t("common.confirm")}</button></footer> : null}
          </section>
        </PickerDialog>,
        document.body,
      ) : null}
    </>
  );
}

export function summarizeMinecraftVersions(values: readonly string[], visibleCount = 3) {
  if (values.length <= visibleCount) return values.join(", ");
  return `${values.slice(0, visibleCount).join(", ")} +${values.length - visibleCount}`;
}

export type CompressedMinecraftVersionSelection = {
  group: string;
  label: string;
  codes: string[];
};

export function compressMinecraftVersionSelection(
  values: readonly string[],
  groups: readonly (readonly [string, readonly { code: string }[]])[],
  t: (key: string, params?: Record<string, string | number>) => string,
): CompressedMinecraftVersionSelection[] {
  const selected = new Set(values);
  const consumed = new Set<string>();
  const result: CompressedMinecraftVersionSelection[] = [];
  for (const [group, versions] of groups) {
    const codes = versions.map((version) => version.code);
    if (codes.length > 1 && codes.every((code) => selected.has(code))) {
      codes.forEach((code) => consumed.add(code));
      result.push({ group, label: group.startsWith("release:") ? `${group.slice("release:".length)}.X` : groupLabel(group, t), codes });
    }
  }
  for (const value of values) {
    if (!consumed.has(value)) result.push({ group: `version:${value}`, label: value, codes: [value] });
  }
  return result;
}

function VersionGroupCheckbox({
  codes,
  label,
  selectedValues,
  onToggle,
}: {
  codes: readonly string[];
  label: string;
  selectedValues: readonly string[];
  onToggle: (codes: readonly string[]) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const selected = new Set(selectedValues);
  const selectedCount = codes.filter((code) => selected.has(code)).length;
  const checked = codes.length > 0 && selectedCount === codes.length;
  const indeterminate = selectedCount > 0 && selectedCount < codes.length;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <label className="focus-group flex cursor-pointer items-center gap-2 rounded-sm px-1">
    <input
      ref={ref}
      aria-checked={indeterminate ? "mixed" : checked}
      checked={checked}
      className="size-4 accent-[var(--accent)]"
      disabled={codes.length === 0}
      type="checkbox"
      onChange={() => onToggle(codes)}
    />
    <span>{label}</span>
  </label>;
}

function versionGroup(code: string, type: MinecraftVersionConfig["versions"][number]["type"]) {
  if (type === "april_fools") return "april_fools";
  if (type === "pre_release") return "pre_release";
  if (type === "release_candidate") return "release_candidate";
  if (type === "snapshot") {
    const match = code.match(/^(\d{2})w/i);
    return match ? `snapshot:20${match[1]}` : "snapshot";
  }
  if (type === "legacy") return "legacy";
  const release = code.match(/^(\d+\.\d+)/);
  return release ? `release:${release[1]}` : "other";
}

function groupLabel(group: string, t: (key: string, params?: Record<string, string | number>) => string) {
  if (group === "april_fools") return t("minecraftVersionPicker.aprilFoolsGroup");
  if (group === "pre_release") return t("minecraftVersionPicker.preReleaseGroup");
  if (group === "release_candidate") return t("minecraftVersionPicker.releaseCandidateGroup");
  if (group === "legacy") return t("minecraftVersionPicker.legacyGroup");
  if (group === "snapshot") return t("minecraftVersionPicker.snapshotGroup");
  if (group === "other") return t("minecraftVersionPicker.otherGroup");
  if (group.startsWith("snapshot:")) return t("minecraftVersionPicker.snapshotYearGroup", { year: group.slice("snapshot:".length) });
  return t("minecraftVersionPicker.releaseGroup", { version: group.slice("release:".length) });
}
