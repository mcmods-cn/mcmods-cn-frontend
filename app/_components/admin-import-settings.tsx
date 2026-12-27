"use client";

import { SecretField } from "./ui/password-input";
import { useAdminDirty } from "./admin-navigation";
import { IconButton } from "./ui/icon-button";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { EmptyState, ModImportConfig, ModImportProviderConfig, cleanError, notifyAdminNotice } from "./admin-console-shared";

const importProviders = ["modrinth", "curseforge", "github"] as const;
const importConfigPath = "/api/v1/admin/config/mod-imports";
const validConfigRevision = (revision?: string) => typeof revision === "string" && /^[a-f0-9]{64}$/.test(revision);

function readImportConfig(value: ModImportConfig, invalidMessage: string): ModImportConfig {
  if (!value || typeof value.userAgent !== "string" || !Number.isSafeInteger(value.requestTimeoutSeconds) ||
    importProviders.some(key => !value[key] || typeof value[key].enabled !== "boolean" || typeof value[key].baseUrl !== "string")) {
    throw new Error(invalidMessage);
  }
  const clean = (provider: ModImportProviderConfig) => ({
    enabled: provider.enabled, baseUrl: provider.baseUrl, hasToken: provider.hasToken === true, hasApiKey: provider.hasApiKey === true,
  });
  return {
    revision: value.revision, userAgent: value.userAgent, requestTimeoutSeconds: value.requestTimeoutSeconds,
    modrinth: clean(value.modrinth), curseforge: clean(value.curseforge), github: clean(value.github),
  };
}

function providerUpdate(provider: ModImportProviderConfig, key: typeof importProviders[number]) {
  const { enabled, baseUrl, token, apiKey, clearToken, clearApiKey } = provider;
  return {
    enabled, baseUrl,
    ...(key === "curseforge" ? (clearApiKey ? { clearApiKey: true } : apiKey ? { apiKey } : {}) :
      (clearToken ? { clearToken: true } : token ? { token } : {})),
  };
}

export function ModImportConfigPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [base, setBase] = useState<ModImportConfig>();
  const [draft, setDraft] = useState<ModImportConfig>();
  useAdminDirty(!!base && !!draft && JSON.stringify(draft) !== JSON.stringify(base));
  const [latest, setLatest] = useState<ModImportConfig>();
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);
  const readFailure = useEffectEvent(() => t("common.loadFailed"));

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<ModImportConfig>(importConfigPath, { signal: controller.signal, cache: "no-store" }, token)
      .then(value => {
        if (controller.signal.aborted) return;
        const config = readImportConfig(value, readFailure());
        setBase(config); setDraft(config); setMessage("");
      }).catch(error => { if (!controller.signal.aborted) setMessage(cleanError(error) || readFailure()); });
    return () => controller.abort();
  }, [attempt, token]);

  function updateProvider(provider: typeof importProviders[number], patch: Partial<ModImportProviderConfig>) {
    if (draft) setDraft({ ...draft, [provider]: { ...draft[provider], ...patch } });
  }

  async function compare() {
    if (inFlight.current) return;
    inFlight.current = true; setSaving(true); setLatest(undefined); setMessage("");
    try {
      const config = readImportConfig(await apiRequest<ModImportConfig>(importConfigPath, { cache: "no-store" }, token), t("common.loadFailed"));
      if (!validConfigRevision(config.revision)) { setMessage(t("admin.ai.noRevision")); return; }
      setLatest(config);
    } catch (error) { setMessage(cleanError(error) || t("common.loadFailed")); }
    finally { inFlight.current = false; setSaving(false); }
  }

  function acceptLatest(keepChanges: boolean) {
    if (!latest || !base || !draft) return;
    const merged = { ...latest };
    let targetChanged = false;
    if (keepChanges) {
      if (draft.userAgent !== base.userAgent) merged.userAgent = draft.userAgent;
      if (draft.requestTimeoutSeconds !== base.requestTimeoutSeconds) merged.requestTimeoutSeconds = draft.requestTimeoutSeconds;
      for (const key of importProviders) {
        const edited = draft[key], previous = base[key], current = latest[key];
        const baseUrl = edited.baseUrl === previous.baseUrl ? current.baseUrl : edited.baseUrl;
        const enabled = edited.enabled === previous.enabled ? current.enabled : edited.enabled;
        const next = { ...current, baseUrl, enabled };
        // Explicit credential changes belong to the endpoint the administrator saw.
        if (baseUrl === edited.baseUrl) Object.assign(next, providerUpdate({ ...edited, baseUrl, enabled }, key));
        else if (edited.token || edited.apiKey || edited.clearToken || edited.clearApiKey) targetChanged = true;
        merged[key] = next;
      }
    }
    setBase(latest); setDraft(merged); setLatest(undefined); setConflict(false);
    setMessage(targetChanged ? t("admin.modImport.reviewCredential") : "");
  }

  const writable = canWrite && validConfigRevision(base?.revision) && !conflict;
  async function save() {
    if (!base || !draft || !writable || inFlight.current) return;
    inFlight.current = true; setSaving(true); setMessage("");
    function consumeWrite(committed: ModImportConfig) {
      const cleared = readImportConfig({ ...committed, revision: undefined }, t("common.loadFailed"));
      setBase(cleared); setDraft(cleared); setLatest(undefined);
      notifyAdminNotice(t("admin.modImport.saved"));
    }
    try {
      const saved = await apiRequest<ModImportConfig>(importConfigPath, {
        method: "PUT",
        body: JSON.stringify({
          revision: base.revision, userAgent: draft.userAgent, requestTimeoutSeconds: draft.requestTimeoutSeconds,
          modrinth: providerUpdate(draft.modrinth, "modrinth"), curseforge: providerUpdate(draft.curseforge, "curseforge"), github: providerUpdate(draft.github, "github"),
        }),
      }, token);
      // A successful write consumes the credential changes even if its receipt is incomplete.
      consumeWrite(draft);
      const snapshot = readImportConfig(saved, t("common.loadFailed"));
      setBase(snapshot); setDraft(snapshot);
    } catch (error) {
      if (error instanceof ApiError && ((error.status === 409 && error.code === "MOD_IMPORT_CONFIG_CONFLICT") ||
          (error.status === 428 && error.code === "MOD_IMPORT_CONFIG_REVISION_REQUIRED"))) {
        setConflict(true); setLatest(undefined);
      } else if (error instanceof ApiError && error.status >= 200 && error.status < 300 && error.code === "API_RESPONSE_EMPTY") {
        consumeWrite(draft);
        setMessage(t("admin.ai.noRevision"));
      } else { setMessage(cleanError(error) || t("common.loadFailed")); }
    } finally { inFlight.current = false; setSaving(false); }
  }

  if (!draft) return <div><EmptyState text={message || t("common.loading")} />{message ? <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setMessage(""); setAttempt(value => value + 1); }} /> : null}</div>;

  return (
    <div className="grid gap-4">
      {!canWrite && <p className="surface p-4" role="status">{t("admin.ai.readOnly")}</p>}
      {message && <p className="surface p-4" role="status">{message}</p>}
      {canWrite && !validConfigRevision(base?.revision) && <section className="surface p-4">
        <p>{t("admin.ai.noRevision")}</p><IconButton icon="refresh" label={t("common.retry")} disabled={saving} onClick={() => setAttempt(value => value + 1)} />
      </section>}
      {conflict && <section className="surface grid gap-3 p-5" role="alert">
        <strong>{t("admin.ai.configConflict")}</strong>
        <button className="button-secondary focus-ring w-fit" type="button" disabled={saving} onClick={() => void compare()}>{t("admin.ai.compareLatest")}</button>
        {latest && <><h3 className="font-bold">{t("admin.ai.serverVersion")}</h3>
          <dl className="grid gap-3"><div><dt>{t("admin.modImport.userAgent")}</dt><dd>{latest.userAgent}</dd></div>
            <div><dt>{t("admin.modImport.timeout")}</dt><dd>{latest.requestTimeoutSeconds}</dd></div>
            {importProviders.map(key => <div key={key}><dt>{t(`admin.modImport.providers.${key}`)}</dt>
              <dd>{latest[key].baseUrl} · {t(latest[key].enabled ? "common.enabled" : "common.disabled")} · {t("admin.modImport." + (latest[key].hasToken || latest[key].hasApiKey ? "credentialPresent" : "credentialAbsent"))}</dd></div>)}
          <p className="text-sm text-[var(--muted)]">{t("admin.ai.discardHelp")}</p>
          </dl><div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button className="button-primary focus-ring" type="button" disabled={saving} onClick={() => acceptLatest(true)}>{t("admin.ai.applyEdits")}</button>
            <button className="button-secondary focus-ring text-[var(--red)]" type="button" disabled={saving} onClick={() => acceptLatest(false)}>{t("admin.ai.discardEdits")}</button>
          </div></>}
      </section>}
      <fieldset className="grid min-w-0 gap-4" aria-label={t("admin.modImport.title")} disabled={!writable || saving}>
      <section className="surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{t("admin.modImport.title")}</h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("admin.modImport.description")}</p>
          </div>
          <button className="button-primary focus-ring" disabled={!writable || saving} type="button" onClick={() => void save()}>
            {saving ? t("admin.saving") : t("admin.modImport.save")}
          </button>
        </div>
        <div className="mt-5 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
          <label className="text-sm font-semibold">
            {t("admin.modImport.userAgent")}
            <input className="field" value={draft.userAgent} onChange={(event) => setDraft({ ...draft, userAgent: event.target.value })} />
          </label>
          <label className="text-sm font-semibold">
            {t("admin.modImport.timeout")}
            <input className="field" min={5} max={120} type="number" value={draft.requestTimeoutSeconds} onChange={(event) => setDraft({ ...draft, requestTimeoutSeconds: Number(event.target.value) })} />
          </label>
        </div>
      </section>
      <section className="surface min-w-0">
        {importProviders.map((provider) => {
          const config = draft[provider];
          const secretKind = provider === "curseforge" ? "apiKey" : "token";
          const hasSecret = provider === "curseforge" ? config.hasApiKey : config.hasToken;
          return (
            <div key={provider} className="grid min-w-0 grid-cols-1 gap-4 border-b border-[var(--line)] p-4 last:border-b-0 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-semibold">{t(`admin.modImport.providers.${provider}`)}</h3>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input checked={config.enabled} type="checkbox" onChange={event => updateProvider(provider, { enabled: event.target.checked })}
                    aria-label={t(`admin.modImport.providers.${provider}`) + " · " + t("common.enabled")} />
                  {t("common.enabled")}
                </label>
              </div>
              <p className="text-sm leading-5 text-[var(--muted)]">{t(`admin.modImport.providerDescriptions.${provider}`)}</p>
              <div className="grid min-w-0 grid-cols-1 items-end gap-4 md:grid-cols-2">
                <label className="text-sm font-semibold">
                  {t("admin.modImport.baseUrl")}
                  <input className="field" spellCheck={false} autoComplete="off" inputMode="url" value={config.baseUrl} onChange={(event) => updateProvider(provider, { baseUrl: event.target.value })} />
                </label>
                <SecretField label={t(`admin.modImport.${secretKind}`)} name={provider + "." + secretKind}
                  value={secretKind === "apiKey" ? config.apiKey ?? "" : config.token ?? ""}
                  placeholder={hasSecret ? t("admin.modImport.secretSaved") : t(`admin.modImport.secretHints.${provider}`)}
                  onChange={(event) => updateProvider(provider, secretKind === "apiKey" ? { apiKey: event.target.value, clearApiKey: false } : { token: event.target.value, clearToken: false })}
                />
                <label className="col-span-full flex items-center gap-2 text-sm font-medium">
                  <input checked={secretKind === "apiKey" ? config.clearApiKey ?? false : config.clearToken ?? false} type="checkbox" onChange={(event) => updateProvider(provider, secretKind === "apiKey" ? { clearApiKey: event.target.checked, apiKey: "" } : { clearToken: event.target.checked, token: "" })} />
                  {t("admin.modImport.clearSecret")}
                </label>
                {provider === "github" ? <p className="text-sm leading-6 text-[var(--muted)] md:col-span-2">{t("admin.modImport.githubPermissions")}</p> : null}
              </div>
            </div>
          );
        })}
      </section>
      </fieldset>
    </div>
  );
}
