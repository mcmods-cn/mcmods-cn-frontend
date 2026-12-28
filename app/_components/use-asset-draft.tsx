"use client";

import { useEffect, useRef, useState } from "react";
import { type Locale, useI18n } from "../_lib/i18n-provider";
import type { LocalizationVersion, LocalizedContentFields } from "../_lib/editor-types";
import { useDraftWarning } from "./use-draft-warning";

type Version = LocalizationVersion<LocalizedContentFields>;
type Copy = { versions: Pick<Version, "locale" | "fields">[]; defaultLocale: Locale; file: boolean };

function validCopy(value: Copy) {
  return typeof value?.defaultLocale === "string" && Array.isArray(value.versions) &&
    value.versions.every(v => typeof v?.locale === "string" && typeof v.fields?.name === "string" &&
      typeof v.fields?.summary === "string" && typeof v.fields?.contentMarkdown === "string");
}

// Only user-entered, editable text goes into the per-tab recovery copy.
// Never serialize the asset response, file handles, credentials or signed media URLs.
export function useAssetDraft(scope: string, ready: boolean, versions: Version[], defaultLocale: Locale,
  settings: unknown, file: boolean, busy: boolean, restore: (versions: Version[], locale: Locale) => void) {
  const { t } = useI18n();
  const key = "mcmods.asset-draft:" + scope;
  const [copy, setCopy] = useState<Copy>();
  const [restoredFile, setRestoredFile] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [baseline, setBaseline] = useState<string>();
  const acknowledged = useRef(false);
  const text = versions.filter(v => v.editable !== false)
    .map(({ locale, fields: { name, summary, contentMarkdown } }) => ({ locale, fields: { name, summary, contentMarkdown } }));
  const normalized = JSON.stringify([defaultLocale, settings, text.filter(v => Object.values(v.fields).some(s => s.trim()))]);
  if (ready && baseline === undefined) setBaseline(normalized);
  const dirty = ready && baseline !== undefined && (file || normalized !== baseline);
  const release = useDraftWarning(ready && (dirty || busy));
  useEffect(() => {
    if (!ready) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem(key) || "null");
        if (validCopy(saved)) setCopy(saved);
      } catch { setUnavailable(true); }
    });
    return () => { active = false; };
  }, [ready, key]);
  const serialized = JSON.stringify({ defaultLocale, versions: text, file });
  const written = useRef(false);
  useEffect(() => {
    if (!ready || copy || acknowledged.current) return;
    try {
      if (dirty) {
        sessionStorage.setItem(key, serialized);
        written.current = true;
      } else if (written.current) {
        sessionStorage.removeItem(key);
        written.current = false;
      }
    } catch { queueMicrotask(() => setUnavailable(true)); }
  }, [copy, dirty, ready, serialized, key]);
  function clear() {
    setCopy(undefined);
    try { sessionStorage.removeItem(key); } catch { setUnavailable(true); }
  }
  function accept(leaving = false) {
    acknowledged.current = leaving;
    release();
    setBaseline(normalized);
    clear();
  }
  function recover(saved: Copy) {
    if (dirty && !window.confirm(t("common.discardChangesConfirm"))) return;
    const next = versions.slice();
    for (const item of saved.versions) {
      const index = next.findIndex(v => v.locale === item.locale);
      if (index < 0) next.push({ locale: item.locale, fields: item.fields, editable: true, provenance: "human", reviewStatus: "draft" });
      else if (next[index].editable !== false) next[index] = { ...next[index], fields: item.fields };
    }
    restore(next, saved.defaultLocale);
    setRestoredFile(saved.file);
    setCopy(undefined);
    written.current = true;
  }
  const notice = <>
    {copy && <div role="status" className="flex flex-wrap items-center gap-3 text-sm">
      {t("drafts.localRecovery")}
      <button type="button" className="button-secondary" onClick={() => recover(copy)}>{t("drafts.restoreCopy")}</button>
      <button type="button" className="button-secondary" onClick={clear}>{t("drafts.discardLocal")}</button>
    </div>}
    {restoredFile && !file && <p role="status">{t("editorFlow.reselectFile")}</p>}
    {unavailable && dirty && <p role="alert">{t("common.storageBlocked")}</p>}
  </>;
  return { notice, accept, pending: !!copy };
}
