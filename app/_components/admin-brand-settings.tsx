"use client";
/* eslint-disable @next/next/no-img-element */
import { useAdminDirty } from "./admin-navigation";
import { useState } from "react";
import { apiRequest, backendFetch } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, cleanError } from "./admin-console-shared";

export function GeneralSettingsPanel({ initialConfig, token }: { initialConfig: { siteName: string; logoUrl: string }; token: string }) {
  const { t } = useI18n();
  const [siteName, setSiteName] = useState(initialConfig.siteName || "Mcmods-cn");
  const [logoUrl, setLogoUrl] = useState(initialConfig.logoUrl || "");
  const [logoPreviewUrl, setLogoPreviewUrl] = useState(initialConfig.logoUrl || "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");

  const [saved, setSaved] = useState({ siteName: siteName.trim(), logoUrl });
  useAdminDirty(siteName.trim() !== saved.siteName || logoUrl !== saved.logoUrl || uploading);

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
    setLogoPreviewUrl(result.url);
    } catch (error) {
      setMessage(cleanError(error));
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!siteName.trim() || saving || uploading) return;
    setSaving(true);
    setMessage("");
    try {
      await apiRequest("/api/v1/admin/config/general", {
        method: "PUT",
        body: JSON.stringify({ siteName: siteName.trim(), logoUrl }),
      }, token);
      setSaved({ siteName: siteName.trim(), logoUrl });
      window.dispatchEvent(new Event("mcmods-site-brand-change"));
      setMessage(t("admin.generalSettings.saved"));
    } catch (error) {
      setMessage(cleanError(error));
    } finally {
      setSaving(false);
    }
  }

  return <PanelShell title={t("admin.generalSettings.title")}>
      <div className="grid gap-5 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <label className="text-sm font-semibold">{t("admin.generalSettings.siteName")}<input className="field mt-2" maxLength={80} value={siteName} onChange={(event) => setSiteName(event.target.value)} />
      </label>
      <section>
      <h3 className="text-sm font-semibold">{t("admin.generalSettings.siteLogo")}</h3>
      <div className="mt-3 flex flex-wrap items-center gap-4">{logoUrl ? <img width={80} height={80} alt="" className="h-20 w-20 rounded-lg border border-[var(--line)] object-contain" src={logoPreviewUrl || logoUrl} /> : <span className="grid h-20 w-20 place-items-center rounded-lg bg-[var(--accent)] text-2xl font-black text-[var(--on-accent)]">M</span>}<div className="flex flex-wrap gap-2">
      <label className="button-secondary focus-ring cursor-pointer">
      <span>{uploading ? t("tools.playground.uploading") : t("admin.generalSettings.uploadLogo")}</span>
      <input className="hidden" disabled={uploading || saving} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void uploadLogo(file); }} />
      </label>{logoUrl ? <button className="button-secondary focus-ring text-[var(--red)]" disabled={uploading || saving} type="button" onClick={() => { setLogoUrl(""); setLogoPreviewUrl(""); }}>{t("admin.generalSettings.removeLogo")}</button> : null}</div>
      </div>
      </section>{message ? <p className="text-sm font-bold text-[var(--muted)]">{message}</p> : null}<div className="flex justify-end">
      <button className="button-primary focus-ring" disabled={!siteName.trim() || saving || uploading} type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
      </div>
      </div>
      </PanelShell>;
}
