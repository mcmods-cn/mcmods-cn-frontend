"use client";

import { useAdminDirty } from "./admin-navigation";
import { IconButton } from "./ui/icon-button";
import { Badge, Input } from "./ui/controls";
import { OAuthProviderIcon } from "./ui/oauth-provider-icon";
import { SecretField } from "./ui/password-input";
import { type FormEvent, useEffect, useState } from "react";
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

  return <section className="surface min-w-0 p-4 sm:p-5 lg:col-span-2">
    <h2 className="mb-4 text-lg font-semibold">{t("admin.oauthConfig")}</h2>
    <form onSubmit={save}>
      <fieldset className="grid min-w-0 grid-cols-1 gap-4" disabled={saving}>
        {oauthProviders.map(({ key }) => {
          const label = t(`oauth.providers.${key}`);
          const value = { ...providerForm(saved[key]), ...edits[key] };
          const callback = API_BASE_URL + "/api/v1/auth/oauth/" + key + "/callback";
          const configured = value.clientId.trim() && value.redirectUri.trim() && (saved[key].hasClientSecret || value.clientSecret.trim());
          return <section key={key} className="min-w-0 rounded-xl border border-[var(--line)] p-4" aria-labelledby={key + "-title"}>
            <header className="mb-4 flex items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <OAuthProviderIcon provider={key} />
                <h3 className="text-base font-semibold" translate="no" id={key + "-title"}>{label}</h3>
                <Badge tone={!configured && value.enabled ? "warning" : configured && value.enabled ? "accent" : undefined}>
                  {t(configured ? "admin.configured" : "admin.notConfigured")}
                </Badge>
              </div>
              <label className="flex min-h-9 min-w-11 shrink-0 cursor-pointer items-center justify-end gap-2 text-sm font-medium">
                <input className="oauth-switch" checked={value.enabled} name={`${key}.enabled`} type="checkbox" role="switch"
                  aria-label={label + " · " + t("common.enabled")}
                  onChange={event => edit(key, "enabled", event.target.checked)} />
                <span className="max-sm:sr-only">{t("common.enabled")}</span>
              </label>
            </header>
            <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-medium">Client ID
                <Input name={`${key}.clientId`} value={value.clientId} placeholder="AppID / Client ID…" aria-label={`${label} Client ID`}
                  autoComplete="off" spellCheck={false} onChange={event => edit(key, "clientId", event.target.value)} />
              </label>
              <SecretField label="Client Secret" name={`${key}.clientSecret`} value={value.clientSecret} aria-label={`${label} Client Secret`}
                placeholder={saved[key].hasClientSecret ? t("admin.clientSecretSaved") : "AppSecret / Client Secret…"}
                onChange={event => edit(key, "clientSecret", event.target.value)} />
            </div>
            <div className="mt-4 grid min-w-0 gap-1.5 text-sm font-medium">
              <label htmlFor={key + "-redirect"}>redirect_uri</label>
              <div className="flex min-w-0 items-center gap-2">
                <div className="focus-group relative min-w-0 flex-1">
                  <Input id={key + "-redirect"} name={`${key}.redirectUri`} className="pr-[calc(var(--target)+0.75rem)]"
                    autoComplete="off" inputMode="url" spellCheck={false} value={value.redirectUri} aria-label={`${label} redirect_uri`}
                    placeholder={callback} onChange={event => edit(key, "redirectUri", event.target.value)} />
                  <CopyURL url={value.redirectUri.trim() || callback} />
                </div>
                {value.redirectUri.trim() && value.redirectUri.trim() !== callback && <CopyURL url={callback} fallback />}
              </div>
            </div>
          </section>;
        })}
        <div className="flex justify-end"><button className="button-primary" type="submit" disabled={!Object.keys(edits).length}>{t("admin.saveOauth")}</button></div>
      </fieldset>
    </form>
  </section>;
}

function CopyURL({ url, fallback }: { url: string; fallback?: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const done = copied === url;
  return <>
    <IconButton icon={done ? "check" : fallback ? "link" : "copy"} tone={done ? "accent" : undefined}
      className={fallback ? "" : "absolute top-1/2 right-1 -translate-y-1/2"}
      label={t(done ? "adminUI.copied" : fallback ? "adminUI.copyDefaultCallback" : "adminUI.copy")}
      tooltip={url} onClick={async () => {
        try { await navigator.clipboard.writeText(url); setCopied(url); }
        catch { window.prompt(t("adminUI.copy"), url); }
      }} />
    <span className="sr-only" role="status">{done && t("adminUI.copied")}</span>
  </>;
}
