"use client";

import { useAdminDirty } from "./admin-navigation";
import { IconButton } from "./ui/icon-button";
import { type FormEvent, useState } from "react";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { oauthProviders } from "../_lib/oauth-navigation.mts";
import { hasCompleteOAuthConfig, type OAuthConfig, type OAuthProviderConfig } from "../_lib/oauth-settings.mts";
import { cleanError, notifyAdminNotice } from "./admin-console-shared";

function providerForm({ enabled, clientId, redirectUri }: OAuthProviderConfig) {
  return { enabled, clientId, redirectUri, clientSecret: "" };
}
type ProviderForm = ReturnType<typeof providerForm>;

export function OAuthSettingsPanel({ config, token }: { config: OAuthConfig; token: string }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState(config.providers);
  const [edits, setEdits] = useState<Record<string, Partial<ProviderForm>>>({});
  useAdminDirty(Object.keys(edits).length > 0);
  const [saving, setSaving] = useState(false);

  function edit<K extends keyof ProviderForm>(key: string, field: K, value: ProviderForm[K]) {
    setEdits(current => {
      const changed = { ...current[key] };
      const blankSecret = field === "clientSecret" && typeof value === "string" && !value.trim();
      if (blankSecret || value === providerForm(saved[key])[field]) delete changed[field];
      else changed[field] = value;
      const next = { ...current };
      if (Object.keys(changed).length) next[key] = changed;
      else delete next[key];
      return next;
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || Object.keys(edits).length === 0) return;
    setSaving(true);
    try {
      const updated = await apiRequest<OAuthConfig>("/api/v1/admin/config/oauth", {
        method: "PATCH", body: JSON.stringify({ providers: edits }),
      }, token);
      if (!hasCompleteOAuthConfig(updated)) throw new Error(t("common.loadFailed"));
      setSaved(updated.providers);
      setEdits({});
      notifyAdminNotice(t("admin.saveSuccess"));
    } catch (error) {
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  return <section className="surface rounded-lg p-4 lg:col-span-2">
    <h2 className="mb-3 text-lg font-bold">{t("admin.oauthConfig")}</h2>
    <form onSubmit={save}>
      <fieldset className="grid min-w-0 gap-4" disabled={saving}>
        {oauthProviders.map(({ key, label }) => {
          const value = { ...providerForm(saved[key]), ...edits[key] };
          const callback = API_BASE_URL + "/api/v1/auth/oauth/" + key + "/callback";
          return <div key={key} className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-[var(--line)] p-3 lg:grid-cols-2 [&_label]:min-w-0">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input checked={value.enabled} name={`${key}.enabled`} type="checkbox" onChange={event => edit(key, "enabled", event.target.checked)} />
              {label}
            </label>
            <label>Client ID<input className="field" name={`${key}.clientId`} value={value.clientId} placeholder="AppID / Client ID" aria-label={`${label} Client ID`} onChange={event => edit(key, "clientId", event.target.value)} /></label>
            <label>Client Secret<input className="field" name={`${key}.clientSecret`} type="password" autoComplete="new-password" value={value.clientSecret} aria-label={`${label} Client Secret`}
              placeholder={saved[key].hasClientSecret ? t("admin.clientSecretSaved") : "AppSecret / Client Secret"} onChange={event => edit(key, "clientSecret", event.target.value)} /></label>
            <label className="lg:col-span-2">redirect_uri<input className="field" name={`${key}.redirectUri`} value={value.redirectUri} aria-label={`${label} redirect_uri`}
              placeholder={`${API_BASE_URL}/api/v1/auth/oauth/${key}/callback`} onChange={event => edit(key, "redirectUri", event.target.value)} /></label>
            {Array.from(new Set([value.redirectUri, callback].filter(Boolean))).map(url =>
              <div key={url} className="wrap-anywhere lg:col-span-2">
                <code className="select-all">{url}</code>
                <IconButton icon="copy" label={t("admin.oss.copy")} onClick={async () => {
                  try { await navigator.clipboard.writeText(url); } catch { window.prompt(t("admin.oss.copy"), url); }
                }} />
              </div>)}
          </div>;
        })}
        <div><button className="button-primary focus-ring" type="submit" disabled={!Object.keys(edits).length}>{t("admin.saveOauth")}</button></div>
      </fieldset>
    </form>
  </section>;
}
