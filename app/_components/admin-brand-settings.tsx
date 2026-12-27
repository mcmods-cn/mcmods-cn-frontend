"use client";

import { useState } from "react";
import { safeSiteLogoURL } from "../_lib/site-logo-url.mts";
import { filingDefaults, filingFields, invalidFilingField, readFilings, type FilingField } from "../_lib/site-filings.mts";
import { Input } from "./ui/controls";
import { BrandLogo } from "./ui/brand-logo";
import { useAdminDirty } from "./admin-navigation";
import { ApiError, apiRequest, backendFetch } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, cleanError, type AdminConfig } from "./admin-console-shared";

type GeneralConfig = AdminConfig["general"];

export function isGeneralConfig(value: unknown): value is GeneralConfig {
  const config = value as Partial<GeneralConfig> | null;
  return typeof config?.revision === "number" && Number.isSafeInteger(config.revision) && config.revision > 0
    && typeof config.siteName === "string" && typeof config.logoUrl === "string"
    && (filingFields.every(key => config[key] === undefined) || filingFields.every(key => typeof config[key] === "string"));
}

const examples = {
  icpNumber: "京ICP备XXXXXXXX号-1…", icpUrl: filingDefaults.icpUrl + "…",
  publicSecurityNumber: "京公网安备XXXXXXXXXXXXXX号…", publicSecurityUrl: filingDefaults.publicSecurityUrl + "…",
};

export function GeneralSettingsPanel({ initialConfig, token }: { initialConfig: GeneralConfig; token: string }) {
  const { t } = useI18n();
  const [siteName, setSiteName] = useState(initialConfig.siteName || "Mcmods-cn");
  const [logoUrl, setLogoUrl] = useState(initialConfig.logoUrl || "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [filings, setFilings] = useState(() => readFilings(initialConfig));
  const [invalid, setInvalid] = useState<FilingField>();

  const [saved, setSaved] = useState({ ...initialConfig, siteName: siteName.trim() });
  const [latest, setLatest] = useState<GeneralConfig>();
  const original = readFilings(saved);
  const filingChanged = (key: FilingField) => filings[key].trim() !== original[key];
  useAdminDirty(siteName.trim() !== saved.siteName || logoUrl !== saved.logoUrl || filingFields.some(filingChanged) || uploading || saving);

  function accept(snapshot: GeneralConfig, keepEdits = false) {
    if (!keepEdits || siteName.trim() === saved.siteName) setSiteName(snapshot.siteName);
    if (!keepEdits || logoUrl === saved.logoUrl) setLogoUrl(snapshot.logoUrl);
    const next = readFilings(snapshot);
    if (keepEdits) for (const key of filingFields) {
      if (filingChanged(key)) next[key] = filings[key];
    }
    setInvalid(undefined);
    setFilings(next);
    setSaved(snapshot);
    setLatest(undefined);
  }

  async function uploadLogo(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setMessage(t("admin.generalSettings.imageOnly"));
      return;
    }
    setUploading(true);
    setMessage("");
    try {
      const form = new FormData();
      form.set("file", file);
      const delegation = await apiRequest<{ authorization: string }>("/api/v1/admin/config/general/logo-upload-authorization", { method: "POST" }, token);
      if (!/^SiteLogo [A-Za-z0-9_-]+$/.test(delegation.authorization)) throw new Error(t("tools.playground.uploadMissingUrl"));
      // A SiteLogo delegation has its own lifetime. Only its version headers describe the main session.
      const response = await backendFetch("/api/site-logo", {
        method: "POST",
        headers: { Authorization: delegation.authorization },
        body: form,
      });
      const result = await response.json().catch(() => ({})) as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || t("tools.playground.uploadMissingUrl"));
      setLogoUrl(result.url);
    } catch (error) {
      setMessage(cleanError(error));
      // A lost upload acknowledgement must never cause a second write.
      try {
        const current = await apiRequest<GeneralConfig>("/api/v1/admin/config/general", {}, token);
        if (isGeneralConfig(current) && current.revision > saved.revision) setLatest(current);
      } catch { /* Keep the user's unsaved values and the original error. */ }
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!siteName.trim() || saving || uploading || latest) return;
    const problem = invalidFilingField(filings);
    setInvalid(problem);
    if (problem) {
      document.getElementById(problem)?.focus();
      return;
    }
    // Legacy snapshots may omit the whole section. Don't overwrite unseen fields.
    const fields = filingFields.some(key => saved[key] !== undefined || filingChanged(key)) ? readFilings(filings) : {};
    setSaving(true);
    setMessage("");
    try {
      const result = await apiRequest<GeneralConfig>("/api/v1/admin/config/general", {
        method: "PUT",
        body: JSON.stringify({ revision: saved.revision, siteName: siteName.trim(), logoUrl, ...fields }),
      }, token);
      if (!isGeneralConfig(result) || result.revision <= saved.revision ||
          (Object.keys(fields).length > 0 && result.icpNumber === undefined)) {
        setMessage(t("common.loadFailed"));
        return;
      }
      accept(result);
      window.dispatchEvent(new CustomEvent("mcmods-site-brand-change", { detail: result }));
      setMessage(t("admin.generalSettings.saved"));
    } catch (error) {
      if (error instanceof ApiError && error.code === "SITE_GENERAL_CONFLICT" && isGeneralConfig(error.details)) {
        setLatest(error.details);
      } else if (error instanceof ApiError && error.code === "SITE_FILING_INVALID") {
        setMessage(t("admin.generalSettings.filingInvalid"));
      } else setMessage(cleanError(error));
    } finally {
      setSaving(false);
    }
  }

  return <PanelShell title={t("admin.generalSettings.title")}>
    <div className="grid grid-cols-1 gap-5">
      <label className="text-sm font-semibold">
        {t("admin.generalSettings.siteName")}
        <input className="field" name="siteName" autoComplete="off" maxLength={80} disabled={saving} value={siteName}
          onChange={event => { setMessage(""); setSiteName(event.target.value); }} />
      </label>
      <section>
        <h2 className="text-sm font-semibold">{t("admin.generalSettings.siteLogo")}</h2>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <BrandLogo src={safeSiteLogoURL(logoUrl)} size={80} />
          <div className="flex flex-wrap items-end gap-2">
            <label className="button-secondary cursor-pointer">
              <span>{uploading ? t("tools.playground.uploading") : t("admin.generalSettings.uploadLogo")}</span>
              <input className="sr-only" disabled={uploading || saving} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  void uploadLogo(file);
                }} />
            </label>
            {logoUrl && <button className="button-secondary focus-ring text-[var(--red)]" disabled={uploading || saving}
              type="button" onClick={() => { setMessage(""); setLogoUrl(""); }}>{t("admin.generalSettings.removeLogo")}</button>}
          </div>
        </div>
      </section>
      <section className="border-t border-[var(--line)] pt-5">
        <h2 className="text-lg font-semibold">{t("admin.generalSettings.filings")}</h2>
        <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
          {filingFields.map(key => <label key={key} className="grid min-w-0 gap-2 text-sm font-medium">
            {t(`admin.generalSettings.${key}`)}
            <Input name={key} id={key} type={key.endsWith("Url") ? "url" : "text"} value={filings[key]}
              autoComplete="off" spellCheck={false} placeholder={examples[key]} disabled={saving}
              aria-invalid={invalid === key || undefined} aria-describedby={invalid === key ? "filing-error" : "filing-hint"}
              onChange={event => {
                setMessage("");
                if (invalid === key) setInvalid(undefined);
                setFilings({ ...filings, [key]: event.target.value });
              }} />
          </label>)}
        </div>
        <p id="filing-hint" className="mt-3 text-sm text-[var(--muted)]">{t("admin.generalSettings.filingHint")}</p>
        {invalid && <p role="alert" id="filing-error" className="mt-2 text-sm text-[var(--danger)]">
          {t("admin.generalSettings.filingInvalid")}
        </p>}
      </section>
      {latest && <section role="alert" className="grid gap-3 rounded-lg bg-[var(--panel-subtle)] p-4 text-sm">
        <p>{t("admin.ai.configConflict")}</p>
        <div className="flex min-w-0 items-center gap-2 wrap-anywhere">
          <BrandLogo src={safeSiteLogoURL(latest.logoUrl)} size={36} />
          <span>{t("admin.ai.serverVersion")} · {latest.siteName}</span>
        </div>
        <dl className="grid grid-cols-1 gap-2 wrap-anywhere md:grid-cols-2">
          {filingFields.map(key => <div key={key}>
            <dt className="text-[var(--muted)]">{t(`admin.generalSettings.${key}`)}</dt>
            <dd>{latest[key] || "—"}</dd>
          </div>)}
        </dl>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="button-secondary" disabled={uploading} onClick={() => accept(latest, true)}>{t("admin.ai.applyEdits")}</button>
          <button type="button" className="button-secondary" disabled={uploading} onClick={() => {
            if (window.confirm(t("admin.flow.discard"))) accept(latest);
          }}>{t("admin.ai.discardEdits")}</button>
        </div>
      </section>}
      {message && <p role="status" className="text-sm font-bold text-[var(--muted)]">{message}</p>}
      <div className="flex justify-end border-t border-[var(--line)] pt-4">
        <button className="button-primary focus-ring" disabled={!siteName.trim() || saving || uploading || !!latest}
          type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
      </div>
    </div>
  </PanelShell>;
}
