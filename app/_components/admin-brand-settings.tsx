"use client";

import { useState } from "react";
import { safeSiteLogoURL } from "../_lib/site-logo-url.mts";
import { BrandLogo } from "./ui/brand-logo";
import { useAdminDirty } from "./admin-navigation";
import { ApiError, apiRequest, backendFetch } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, cleanError, type AdminConfig } from "./admin-console-shared";

type GeneralConfig = AdminConfig["general"];

export function isGeneralConfig(value: unknown): value is GeneralConfig {
  const config = value as Partial<GeneralConfig> | null;
  return typeof config?.revision === "number" && Number.isSafeInteger(config.revision) && config.revision > 0
    && typeof config.siteName === "string" && typeof config.logoUrl === "string";
}

export function GeneralSettingsPanel({ initialConfig, token }: { initialConfig: GeneralConfig; token: string }) {
  const { t } = useI18n();
  const [siteName, setSiteName] = useState(initialConfig.siteName || "Mcmods-cn");
  const [logoUrl, setLogoUrl] = useState(initialConfig.logoUrl || "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");

  const [saved, setSaved] = useState({ ...initialConfig, siteName: siteName.trim() });
  const [latest, setLatest] = useState<GeneralConfig>();
  useAdminDirty(siteName.trim() !== saved.siteName || logoUrl !== saved.logoUrl || uploading || saving);

  function accept(snapshot: GeneralConfig, keepEdits = false) {
    if (!keepEdits || siteName.trim() === saved.siteName) setSiteName(snapshot.siteName);
    if (!keepEdits || logoUrl === saved.logoUrl) setLogoUrl(snapshot.logoUrl);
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
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!siteName.trim() || saving || uploading || latest) return;
    setSaving(true);
    setMessage("");
    try {
      const result = await apiRequest<GeneralConfig>("/api/v1/admin/config/general", {
        method: "PUT",
        body: JSON.stringify({ revision: saved.revision, siteName: siteName.trim(), logoUrl }),
      }, token);
      if (!isGeneralConfig(result) || result.revision <= saved.revision) {
        setMessage(t("common.loadFailed"));
        return;
      }
      accept(result);
      window.dispatchEvent(new Event("mcmods-site-brand-change"));
      setMessage(t("admin.generalSettings.saved"));
    } catch (error) {
      if (error instanceof ApiError && error.code === "SITE_GENERAL_CONFLICT" && isGeneralConfig(error.details)) {
        setLatest(error.details);
      } else setMessage(cleanError(error));
    } finally {
      setSaving(false);
    }
  }

  return <PanelShell title={t("admin.generalSettings.title")}>
    <div className="grid gap-5 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <label className="text-sm font-semibold">
        {t("admin.generalSettings.siteName")}
        <input className="field mt-2" name="siteName" autoComplete="off" maxLength={80} disabled={saving} value={siteName}
          onChange={event => { setMessage(""); setSiteName(event.target.value); }} />
      </label>
      <section>
        <h3 className="text-sm font-semibold">{t("admin.generalSettings.siteLogo")}</h3>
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
      {latest && <section role="alert" className="grid gap-3 rounded-lg bg-[var(--panel-subtle)] p-4 text-sm">
        <p>{t("admin.ai.configConflict")}</p>
        <div className="flex min-w-0 items-center gap-2 wrap-anywhere">
          <BrandLogo src={safeSiteLogoURL(latest.logoUrl)} size={36} />
          <span>{t("admin.ai.serverVersion")} · {latest.siteName}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="button-secondary" disabled={uploading} onClick={() => accept(latest, true)}>{t("admin.ai.applyEdits")}</button>
          <button type="button" className="button-secondary" disabled={uploading} onClick={() => {
            if (window.confirm(t("admin.flow.discard"))) accept(latest);
          }}>{t("admin.ai.discardEdits")}</button>
        </div>
      </section>}
      {message && <p role="status" className="text-sm font-bold text-[var(--muted)]">{message}</p>}
      <div className="flex justify-end">
        <button className="button-primary focus-ring" disabled={!siteName.trim() || saving || uploading || !!latest}
          type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
      </div>
    </div>
  </PanelShell>;
}
