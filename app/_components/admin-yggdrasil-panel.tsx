"use client";

import { AdminPanelHeading, useAdminDirty } from "./admin-navigation";

import { useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";

export type AdminYggdrasilConfig = {
  revision?: string;
  enabled: boolean;
  publicBaseUrl: string;
  textureBaseUrl: string;
  serverName: string;
  trustedProxyCidrs: string[];
  tokenTtlHours: number;
  maxTokens: number;
  joinTtlSeconds: number;
  textureMaxBytes: number;
  hasPrivateKey: boolean;
  persistentPrivateKey: boolean;
  available: boolean;
  disabledReason?: string;
};

export const defaultAdminYggdrasilConfig: AdminYggdrasilConfig = {
  enabled: true,
  publicBaseUrl: "http://127.0.0.1:8080/api/yggdrasil/",
  textureBaseUrl: "http://127.0.0.1:8080/api/yggdrasil/textures/",
  serverName: "Mcmods-cn",
  trustedProxyCidrs: [],
  tokenTtlHours: 360,
  maxTokens: 10,
  joinTtlSeconds: 30,
  textureMaxBytes: 2 * 1024 * 1024,
  hasPrivateKey: false,
  persistentPrivateKey: false,
  available: false,
};

const writableFields = ["enabled", "publicBaseUrl", "textureBaseUrl", "serverName", "trustedProxyCidrs",
  "tokenTtlHours", "maxTokens", "joinTtlSeconds", "textureMaxBytes"] as const;
const revisionIsValid = (revision?: string) => typeof revision === "string" && /^[a-f0-9]{64}$/.test(revision);

export function readYggdrasilSettings(value: AdminYggdrasilConfig): AdminYggdrasilConfig {
  if (!value || !Array.isArray(value.trustedProxyCidrs) || !value.trustedProxyCidrs.every(item => typeof item === "string") ||
    !(Object.keys(defaultAdminYggdrasilConfig) as (keyof AdminYggdrasilConfig)[]).every(key => typeof value[key] === typeof defaultAdminYggdrasilConfig[key])) {
    throw new Error("Incomplete Yggdrasil settings");
  }
  return value;
}

export function AdminYggdrasilPanel({ initialConfig, token }: { initialConfig: AdminYggdrasilConfig; token: string }) {
  const { t } = useI18n();
  const [base, setBase] = useState(initialConfig);
  const [draft, setDraft] = useState(initialConfig);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<AdminYggdrasilConfig>();
  const [proxyList, setProxyList] = useState(() => initialConfig.trustedProxyCidrs.join("\n"));
  const inFlight = useRef(false);
  const [privateKeyBase64, setPrivateKeyBase64] = useState("");
  const [rotatePrivateKey, setRotatePrivateKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const writable = revisionIsValid(base.revision) && !conflict;
  useAdminDirty(!!privateKeyBase64 || rotatePrivateKey || proxyList !== base.trustedProxyCidrs.join("\n") ||
    writableFields.some(field => JSON.stringify(draft[field]) !== JSON.stringify(base[field])));
  function accept(next: AdminYggdrasilConfig, edited = next) {
    setBase(next); setDraft(edited); setProxyList(edited.trustedProxyCidrs.join("\n"));
    setLatest(undefined); setConflict(false); setMessage("");
    if (edited !== next && (privateKeyBase64 || rotatePrivateKey)) setMessage(t("admin.yggdrasil.reconfirm"));
    setPrivateKeyBase64(""); setRotatePrivateKey(false);
  }

  async function compare() {
    if (inFlight.current) return;
    inFlight.current = true; setSaving(true); setMessage("");
    try {
      setLatest(readYggdrasilSettings(await apiRequest<AdminYggdrasilConfig>("/api/v1/admin/config/yggdrasil", { cache: "no-store" }, token)));
    } catch (error) { setMessage(error instanceof Error ? error.message : t("common.loadFailed")); }
    finally { inFlight.current = false; setSaving(false); }
  }

  function applyEdits(current: AdminYggdrasilConfig) {
    const local = { ...draft, trustedProxyCidrs: splitLines(proxyList) };
    const changed = writableFields.filter(field => JSON.stringify(local[field]) !== JSON.stringify(base[field]));
    accept(current, { ...current, ...Object.fromEntries(changed.map(field => [field, local[field]])) });
  }

  async function save() {
    if (inFlight.current || !writable) return;
    inFlight.current = true;
    setSaving(true);
    setMessage("");
    try {
      const saved = await apiRequest<AdminYggdrasilConfig>("/api/v1/admin/config/yggdrasil", {
        method: "PUT",
        body: JSON.stringify({
          ...Object.fromEntries(writableFields.map(field => [field, draft[field]])),
          revision: base.revision,
          trustedProxyCidrs: splitLines(proxyList),
          privateKeyBase64: privateKeyBase64.trim(),
          rotatePrivateKey,
        }),
      }, token);
      // The write has committed. A malformed acknowledgement must never enable another rotation.
      setConflict(true);
      setPrivateKeyBase64(""); setRotatePrivateKey(false);
      const snapshot = readYggdrasilSettings(saved);
      if (!revisionIsValid(snapshot.revision)) { setLatest(snapshot); return; }
      accept(snapshot);
      setMessage(t("admin.yggdrasil.saved"));
    } catch (error) {
      if (error instanceof ApiError && error.status >= 200 && error.status < 300 && error.code === "API_RESPONSE_EMPTY") {
        setPrivateKeyBase64(""); setRotatePrivateKey(false); setLatest(undefined); setConflict(true);
        setMessage(t("admin.yggdrasil.reconfirm"));
      } else if (error instanceof ApiError && (error.status === 409 && error.code === "YGGDRASIL_CONFIG_CONFLICT" ||
        error.status === 428 && error.code === "YGGDRASIL_CONFIG_REVISION_REQUIRED")) {
        setConflict(true); setLatest(undefined);
      } else setMessage(error instanceof Error ? error.message : t("admin.yggdrasil.saveFailed"));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="surface overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] p-5">
        <div>
          <AdminPanelHeading className="text-xl font-bold">{t("admin.yggdrasil.title")}</AdminPanelHeading>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("admin.yggdrasil.description")}</p>
        </div>
        <button className="button-primary focus-ring" disabled={saving || !writable} type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
      </header>

      {!revisionIsValid(base.revision) ? <p className="p-5" role="status">{t("admin.ai.noRevision")}</p> : null}
      {conflict ? <section className="grid gap-3 p-5" role="alert">
        <strong>{t("admin.ai.configConflict")}</strong>
        <button className="button-secondary focus-ring w-fit" disabled={saving} type="button" onClick={() => void compare()}>{t("admin.ai.compareLatest")}</button>
        {latest && <><h3 className="font-bold">{t("admin.ai.serverVersion")}</h3><dl className="grid gap-2 sm:grid-cols-2">{writableFields.map(field => <div key={field}>
          <dt>{t(`admin.yggdrasil.${field}`)}</dt><dd className="whitespace-pre-wrap break-words font-mono text-sm">{Array.isArray(latest[field]) ? latest[field].join("\n") : String(latest[field])}</dd>
        </div>)}</dl>
          <p className="text-sm text-[var(--muted)]">{t("admin.ai.discardHelp")}</p>
          {revisionIsValid(latest.revision) && <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button className="button-secondary focus-ring" type="button" onClick={() => applyEdits(latest)}>{t("admin.ai.applyEdits")}</button>
            <button className="button-secondary focus-ring text-[var(--red)]" type="button" onClick={() => accept(latest)}>{t("admin.ai.discardEdits")}</button>
          </div>}
        </>}
      </section> : null}
      {message ? <p role="status" className="mx-5 mt-3 rounded-lg border border-[var(--line)] px-4 py-3 text-sm">{message}</p> : null}
      <fieldset className="grid min-w-0 gap-5 p-5" disabled={saving || !writable}>
        {conflict ? <legend>{t("admin.ai.localDraft")}</legend> : null}
        <section className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
          <span className={`rounded-full px-3 py-1 text-sm font-bold ${draft.available ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
            {draft.available ? t("admin.yggdrasil.available") : t("admin.yggdrasil.unavailable")}
          </span>
          <span className="text-sm text-[var(--muted)]">{draft.disabledReason || (!draft.enabled ? t("admin.yggdrasil.disabledStatus") : draft.persistentPrivateKey ? t("admin.yggdrasil.persistentKey") : t("admin.yggdrasil.ephemeralKey"))}</span>
        </section>

        <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--line)] p-4">
          <span><strong className="block">{t("admin.yggdrasil.enabled")}</strong><span className="mt-1 block text-sm text-[var(--muted)]">{t("admin.yggdrasil.enabledDescription")}</span></span>
          <input checked={draft.enabled} className="h-5 w-5" type="checkbox" onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))} />
        </label>

        <div className="grid gap-4 lg:grid-cols-2">
          <TextField label={t("admin.yggdrasil.serverName")} value={draft.serverName} onChange={(serverName) => setDraft((current) => ({ ...current, serverName }))} />
          <NumberField label={t("admin.yggdrasil.tokenTtlHours")} min={1} max={720} value={draft.tokenTtlHours} onChange={(tokenTtlHours) => setDraft((current) => ({ ...current, tokenTtlHours }))} />
          <TextField label={t("admin.yggdrasil.publicBaseUrl")} value={draft.publicBaseUrl} onChange={(publicBaseUrl) => setDraft((current) => ({ ...current, publicBaseUrl }))} />
          <TextField label={t("admin.yggdrasil.textureBaseUrl")} value={draft.textureBaseUrl} onChange={(textureBaseUrl) => setDraft((current) => ({ ...current, textureBaseUrl }))} />
          <NumberField label={t("admin.yggdrasil.maxTokens")} min={1} max={100} value={draft.maxTokens} onChange={(maxTokens) => setDraft((current) => ({ ...current, maxTokens }))} />
          <NumberField label={t("admin.yggdrasil.joinTtlSeconds")} min={5} max={300} value={draft.joinTtlSeconds} onChange={(joinTtlSeconds) => setDraft((current) => ({ ...current, joinTtlSeconds }))} />
          <NumberField label={t("admin.yggdrasil.textureMaxBytes")} min={1024} max={2 * 1024 * 1024} value={draft.textureMaxBytes} onChange={(textureMaxBytes) => setDraft((current) => ({ ...current, textureMaxBytes }))} />
        </div>

        <label className="text-sm font-semibold">{t("admin.yggdrasil.trustedProxyCidrs")}
          <textarea className="field mt-2 min-h-28 resize-y font-mono" value={proxyList} placeholder={t("admin.yggdrasil.trustedProxyPlaceholder")} onChange={(event) => setProxyList(event.target.value)} />
          <span className="mt-1 block font-normal text-[var(--muted)]">{t("admin.yggdrasil.trustedProxyDescription")}</span>
        </label>

        <section className="rounded-lg border border-[var(--line)] p-4">
          <h3 className="font-bold"><label htmlFor="signing-key">{t("admin.yggdrasil.signingKey")}</label></h3>
          <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{t("admin.yggdrasil.signingKeyDescription")}</p>
          <textarea id="signing-key" name="signingKey" spellCheck={false} autoComplete="off" className="field mt-3 min-h-24 resize-y font-mono" disabled={rotatePrivateKey} placeholder={draft.hasPrivateKey ? t("admin.yggdrasil.keepExistingKey") : t("admin.yggdrasil.privateKeyPlaceholder")} value={privateKeyBase64} onChange={(event) => { setPrivateKeyBase64(event.target.value); setRotatePrivateKey(false); }} />
          <label className="mt-3 flex items-start gap-3 rounded-lg bg-[var(--panel-subtle)] p-3 text-sm">
            <input checked={rotatePrivateKey} className="mt-0.5 h-4 w-4" type="checkbox" onChange={(event) => { setRotatePrivateKey(event.target.checked); if (event.target.checked) setPrivateKeyBase64(""); }} />
            <span><strong className="block">{t("admin.yggdrasil.rotateKey")}</strong><span className="mt-1 block text-[var(--muted)]">{t("admin.yggdrasil.rotateKeyWarning")}</span></span>
          </label>
        </section>

      </fieldset>
    </section>
  );
}

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="text-sm font-semibold">{label}<input className="field mt-2" value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

function NumberField({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange: (value: number) => void }) {
  return <label className="text-sm font-semibold">{label}<input className="field mt-2" min={min} max={max} type="number" value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}

function splitLines(value: string) {
  return value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
}
