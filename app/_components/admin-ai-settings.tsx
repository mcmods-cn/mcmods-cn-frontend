"use client";

import { SecretField } from "./ui/password-input";

import { IconButton } from "./ui/icon-button";
import { useAdminDirty } from "./admin-navigation";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { ApiError, apiErrorMessage } from "../_lib/api-error.mts";
import { aiProviderProtocols, type AIConfig, type AIProviderProtocol, type AIProviderConfig, type AIModelConfig, type AITaskModelConfig, type AISection, aiConfigSnapshot, aiConfigWrite, changedCredentialDestination, mergeAIDraft } from "../_lib/admin-ai-config.mts";
import { aiTaskTypeLabel } from "../_lib/admin-ai-tasks";
import { useI18n } from "../_lib/i18n-provider";
import { notifyAdminNotice } from "./admin-console-shared";

type FormProps = { draft: AIConfig; setDraft: (config: AIConfig) => void };
function AIEntryHeader({ title, enabled, onToggle, onDelete }: {
  title: string; enabled: boolean; onToggle: (enabled: boolean) => void; onDelete: () => void;
}) {
  const { t } = useI18n();
  return <header className="col-span-full flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
    <h3 className="min-w-0 wrap-anywhere text-base font-semibold">{title}</h3>
    <div className="flex shrink-0 items-center gap-3">
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input checked={enabled} type="checkbox" onChange={event => onToggle(event.target.checked)} />
        {t("common.enabled")}
      </label>
      <IconButton icon="trash" tone="danger" label={t("common.delete") + " · " + title}
        onClick={() => { if (window.confirm(t("editorFlow.confirmDelete") + " " + title)) onDelete(); }} />
    </div>
  </header>;
}

function AIProvidersForm({ draft, setDraft }: FormProps) {
  const { t } = useI18n();
  return (
    <div className="grid gap-4">
      <div className="surface min-w-0 rounded-lg p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg">{t("admin.ai.providerList")}</h2>
          <button className="button-secondary focus-ring" type="button" onClick={() => setDraft({ ...draft, providers: [...draft.providers, { code: "", name: "", enabled: false, baseUrl: "", apiKey: "", protocol: "openai-compatible", notes: "" }] })}>
            {t("admin.ai.addProvider")}
          </button>
        </div>
        <div className="grid gap-3">
          {draft.providers.map((provider, index) => (
            <div key={`ai-provider-${index}`} className="grid min-w-0 grid-cols-1 items-end gap-4 rounded-xl border border-[var(--line)] p-4 md:grid-cols-2">
              <AIEntryHeader title={provider.name || provider.code || t("admin.ai.provider") + " " + (index + 1)} enabled={provider.enabled}
                onToggle={enabled => setAIProvider(draft, setDraft, index, { enabled })}
                onDelete={() => setDraft({ ...draft, providers: draft.providers.filter((_, row) => row !== index) })} />
              <label className="grid min-w-0 gap-1 text-sm">{t("admin.name")}
                <input className="field" name="name" autoComplete="off" value={provider.name} onChange={event => setAIProvider(draft, setDraft, index, { name: event.target.value })} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm">{t("admin.ai.providerCode")}
                <input className="field" name="code" autoComplete="off" spellCheck={false} value={provider.code} onChange={event => setAIProvider(draft, setDraft, index, { code: event.target.value, clearApiKey: false })} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm">Base URL
                <input className="field" value={provider.baseUrl} type="url" inputMode="url" name="baseUrl" autoComplete="off" spellCheck={false} onChange={event => setAIProvider(draft, setDraft, index, { baseUrl: event.target.value })} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm">{t("admin.ai.protocol")}
                <select className="field" value={provider.protocol || "openai-compatible"} onChange={event => setAIProvider(draft, setDraft, index, { protocol: event.target.value as AIProviderProtocol })}>
                  {provider.protocol && !aiProviderProtocols.some(entry => entry.value === provider.protocol) && <option value={provider.protocol}>{provider.protocol}</option>}
                  {aiProviderProtocols.map(protocol => <option key={protocol.value} value={protocol.value}>{protocol.label}</option>)}
                </select>
              </label>
              <SecretField label="API Key" name="apiKey" value={provider.apiKey ?? ""} placeholder={provider.hasApiKey ? t("admin.clientSecretSaved") : undefined} disabled={provider.clearApiKey} onChange={event => setAIProvider(draft, setDraft, index, { apiKey: event.target.value })} />
              <label className="grid min-w-0 gap-1 text-sm">{t("admin.description")}
                <input className="field" name="notes" autoComplete="off" value={provider.notes} onChange={event => setAIProvider(draft, setDraft, index, { notes: event.target.value })} />
              </label>
              {provider.hasApiKey && <label className="col-span-full flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!provider.clearApiKey} onChange={event => {
                    if (!event.target.checked || window.confirm(t("adminUI.deleteKey"))) setAIProvider(draft, setDraft, index, { clearApiKey: event.target.checked, apiKey: "" });
                  }} />{t("admin.ai.clearKey")}
                </label>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AIModelsForm({ draft, setDraft }: FormProps) {
  const { t } = useI18n();
  const availableProviders = draft.providers.filter((provider) => provider.code.trim());

  return (
    <div className="grid gap-4">
      <div className="surface min-w-0 rounded-lg p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg">{t("admin.ai.modelList")}</h2>
          <button className="button-secondary focus-ring" type="button" onClick={() => setDraft({ ...draft, models: [...draft.models, { provider: availableProviders[0]?.code ?? "", model: "", displayName: "", enabled: false, contextTokens: 0, maxOutputTokens: 0, inputPricePerMillion: 0, outputPricePerMillion: 0 }] })}>
            {t("admin.ai.addModel")}
          </button>
        </div>
        <div className="grid gap-3">
          {draft.models.map((model, index) => (
            <div key={`ai-model-${index}`} className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-lg border border-[var(--line)] p-3 text-sm sm:grid-cols-2 xl:grid-cols-4 [&_label]:min-w-0">
              <AIEntryHeader title={model.displayName || model.model || t("admin.ai.model") + " " + (index + 1)} enabled={model.enabled}
                onToggle={enabled => setAIModel(draft, setDraft, index, { enabled })}
                onDelete={() => setDraft({ ...draft, models: draft.models.filter((_, row) => row !== index) })} />
              <label>{t("admin.ai.provider")}<select className="field" value={model.provider} onChange={(event) => setAIModel(draft, setDraft, index, { provider: event.target.value })}>
                <option disabled value="">{t("admin.ai.selectProvider")}</option>
                {model.provider && !availableProviders.some(provider => provider.code === model.provider) && <option value={model.provider}>{model.provider}</option>}
                {availableProviders.map((provider) => (
                  <option key={provider.code} value={provider.code}>{provider.name ? `${provider.name} (${provider.code})` : provider.code}</option>
                ))}
              </select></label>
              <label>{t("admin.ai.modelId")}<input className="field" name="model" autoComplete="off" spellCheck={false} value={model.model} onChange={(event) => setAIModel(draft, setDraft, index, { model: event.target.value })} /></label>
              <label className="sm:col-span-2">{t("admin.displayName")}<input className="field" name="displayName" autoComplete="off" value={model.displayName} onChange={(event) => setAIModel(draft, setDraft, index, { displayName: event.target.value })} /></label>
              <label>{t("admin.ai.contextTokens")}<input className="field" type="number" min={0} step="1" name="contextTokens" autoComplete="off" value={model.contextTokens} onChange={(event) => setAIModel(draft, setDraft, index, { contextTokens: Number(event.target.value) })} /></label>
              <label>{t("admin.ai.maxOutputTokens")}<input className="field" type="number" min={0} step="1" name="maxOutputTokens" autoComplete="off" value={model.maxOutputTokens} onChange={(event) => setAIModel(draft, setDraft, index, { maxOutputTokens: Number(event.target.value) })} /></label>
              <label>{t("admin.ai.inputPrice")} (CNY)<input className="field" type="number" min={0} step="any" name="inputPricePerMillion" autoComplete="off" value={model.inputPricePerMillion} onChange={(event) => setAIModel(draft, setDraft, index, { inputPricePerMillion: Number(event.target.value) })} /></label>
              <label>{t("admin.ai.outputPrice")} (CNY)<input className="field" type="number" min={0} step="any" name="outputPricePerMillion" autoComplete="off" value={model.outputPricePerMillion} onChange={(event) => setAIModel(draft, setDraft, index, { outputPricePerMillion: Number(event.target.value) })} /></label>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AITaskModelsForm({ draft, setDraft }: FormProps) {
  const { t } = useI18n();
  const enabledProviderCodes = new Set(draft.providers.filter((provider) => provider.enabled).map((provider) => provider.code));
  const availableModels = draft.models.filter((model) => model.enabled && enabledProviderCodes.has(model.provider));

  return (
    <div className="grid gap-4">
      <div className="surface min-w-0 rounded-lg p-4">
        <div className="grid gap-3">
          {draft.taskModels.map((item, index) => (
            <div key={item.taskType} className="grid min-w-0 grid-cols-1 items-end gap-3 rounded-lg border border-[var(--line)] p-3 text-sm sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] [&_label]:min-w-0">
              <h3 className="col-span-full wrap-anywhere border-b border-[var(--line)] pb-3 text-base font-semibold">{aiTaskTypeLabel(item.taskType, t)}</h3>
              <label>{t("admin.ai.model")}<select className="field" value={item.modelKey} onChange={(event) => setAITaskModel(draft, setDraft, index, { modelKey: event.target.value })}>
                <option value="">{t("admin.ai.selectModel")}</option>
                {item.modelKey && !availableModels.some(model => `${model.provider}/${model.model}` === item.modelKey) && <option value={item.modelKey}>{item.modelKey}</option>}
                {availableModels.map((model) => {
                  const key = `${model.provider}/${model.model}`;
                  return <option key={key} value={key}>{model.displayName ? `${model.displayName} (${key})` : key}</option>;
                })}
              </select></label>
              <label>{t("admin.ai.timeoutSeconds")}<input className="field" type="number" min={1} max={item.modelKey ? Math.min(600, (draft.queueTimeoutSeconds ?? 610) - 10) : 600} name="timeoutSeconds" autoComplete="off" value={item.timeoutSeconds} onChange={(event) => setAITaskModel(draft, setDraft, index, { timeoutSeconds: Number(event.target.value) })} /></label>
              <label className="col-span-full">{t("admin.ai.prompt")}<textarea
                className="field min-h-24 resize-y py-2"
                value={item.prompt ?? ""}
                placeholder={t("admin.ai.promptPlaceholder")}
                onChange={(event) => setAITaskModel(draft, setDraft, index, { prompt: event.target.value })}
              /></label>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


function setAIProvider(draft: AIConfig, setDraft: (config: AIConfig) => void, index: number, patch: Partial<AIProviderConfig>) {
  const providers = draft.providers.slice();
  const next = { ...providers[index], ...patch };
  // Match the redacted snapshot when a replacement or removal is undone.
  if (!next.clearApiKey) delete next.clearApiKey;
  if (next.apiKey === "") delete next.apiKey;
  providers[index] = next;
  setDraft({ ...draft, providers });
}

function setAIModel(draft: AIConfig, setDraft: (config: AIConfig) => void, index: number, patch: Partial<AIModelConfig>) {
  setDraft({ ...draft, models: draft.models.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
}

function setAITaskModel(draft: AIConfig, setDraft: (config: AIConfig) => void, index: number, patch: Partial<AITaskModelConfig>) {
  setDraft({ ...draft, taskModels: draft.taskModels.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
}

const forms = { providers: AIProvidersForm, models: AIModelsForm, taskModels: AITaskModelsForm };

export function AISettingsPanel({ section, token, canWrite }: { section: AISection; token: string; canWrite: boolean }) {
  const { t } = useI18n();
  const [base, setBase] = useState<AIConfig>();
  const [draft, setDraft] = useState<AIConfig>();
  const [latest, setLatest] = useState<AIConfig>();
  const [conflict, setConflict] = useState(false);
  const [denied, setDenied] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState<"load" | "save" | null>("load");
  const pending = useRef<AbortController | null>(null);
  const Form = forms[section];
  const editor = useRef<HTMLFieldSetElement>(null);
  const [difference, setDifference] = useState(0);
  const [validation, setValidation] = useState("");
  const rows = (data?: AIConfig) => data?.[section] ?? [];
  const changed = (a?: AIConfig, b?: AIConfig) => Array.from({ length: Math.max(rows(a).length, rows(b).length) }, (_, i) => i)
    .filter(i => JSON.stringify(rows(a)[i]) !== JSON.stringify(rows(b)[i]));
  const changes = changed(base, draft);
  useAdminDirty(changes.length > 0 || busy === "save");
  const needsInitialRead = useEffectEvent(() => !base);
  const differences = changed(draft, latest);
  const index = differences[difference % differences.length];
  const redact = (key: string, value: unknown) => key === "apiKey" ? undefined : value;
  const canEdit = canWrite && !!base?.revision && !denied && !busy && !conflict;

  function accept(snapshot: AIConfig, nextDraft = snapshot) {
    setBase(snapshot); setDraft(nextDraft); setConflict(false); setLatest(undefined); setLoadError(null);
  }
  function forbid() {
    setDenied(true); setDraft(undefined); setBase(undefined); setLatest(undefined); setConflict(false);
  }

  const read = useCallback(async (compare: boolean) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const snapshot = aiConfigSnapshot(await apiRequest<AIConfig>("/api/v1/admin/ai/config", { cache: "no-store", signal: controller.signal }, token));
      if (controller.signal.aborted) return;
      if (compare) setLatest(snapshot);
      else accept(snapshot);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && [401, 403].includes(error.status)) forbid();
      setLoadError(error);
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(null); }
    }
  }, [token]);

  function requestRead(compare: boolean) {
    setBusy("load"); setLoadError(null);
    void read(compare);
  }

  useEffect(() => {
    if (!needsInitialRead()) return;
    const timer = window.setTimeout(() => { void read(false); }, 0);
    return () => { window.clearTimeout(timer); pending.current?.abort(); pending.current = null; };
  }, [read]);

  async function save() {
    if (!canEdit || !draft || pending.current) return;
    const invalid = editor.current?.querySelector<HTMLInputElement>(":invalid");
    if (invalid) { invalid.reportValidity(); invalid.focus(); return; }
    setValidation("");
    const controller = new AbortController();
    pending.current = controller; setBusy("save");
    try {
      const snapshot = aiConfigSnapshot(await apiRequest<AIConfig>("/api/v1/admin/ai/config", {
        method: "PUT", body: JSON.stringify(aiConfigWrite(draft)), signal: controller.signal,
      }, token));
      if (controller.signal.aborted) return;
      if (!snapshot.revision) { setConflict(true); setLatest(snapshot); return; }
      accept(snapshot);
      notifyAdminNotice(t("admin.ai.configSaved"));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && (error.status === 409 && error.code === "AI_CONFIG_CONFLICT"
        || error.status === 428 && error.code === "AI_CONFIG_REVISION_REQUIRED")) {
        setConflict(true); setLatest(undefined); setLoadError(null);
      } else {
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          forbid();
          notifyAdminNotice(t("admin.permissionDeniedBody"), t("admin.permissionDeniedTitle"), "danger");
          return;
        }
        let message = apiErrorMessage(error, t, t("admin.ai.configSaveFailed"));
        if (error instanceof ApiError && error.code === "AI_PROVIDER_KEY_ACTION_REQUIRED") {
          const details = error.details;
          const provider = details && typeof details === "object" && "provider" in details && typeof details.provider === "string" ? details.provider : "";
          message = t("admin.ai.keyActionRequired", { provider });
        }
        if (error instanceof ApiError && error.code === "AI_BINDING_INVALID") {
          setValidation(JSON.stringify(error.details) || message);
          return;
        }
        notifyAdminNotice(message, t("admin.noticeTitle"), "danger");
      }
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(null); }
    }
  }

  const merged = base && draft && latest ? mergeAIDraft(section, base, draft, latest) : undefined;
  const movedKey = merged && draft ? changedCredentialDestination(draft, merged) : undefined;
  return <div className="grid min-w-0 gap-4">
    <div className="surface flex flex-wrap items-center justify-between gap-3 p-4 lg:sticky lg:top-0 lg:z-10">
      {changes.length > 0 && <span>{t("admin.ai.localDraft")} · {changes.length}</span>}
      <p className="text-sm leading-6 text-pretty text-[var(--muted)]">{t(`admin.ai.${section}Desc`)}</p>
      <button className="button-primary focus-ring disabled:cursor-not-allowed disabled:opacity-50" disabled={!canEdit} onClick={save} type="button">{busy === "save" ? t("admin.saving") : t("admin.ai.saveConfig")}</button>
    </div>
    {validation && <p role="alert" className="wrap-anywhere">{validation}</p>}
    {busy === "load" && <p role="status" className="text-sm text-[var(--muted)]">{t("common.loading")}</p>}
    {loadError !== null && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-[var(--danger)]">
      {apiErrorMessage(loadError, t, t("common.loadFailed"))}
      {!denied && <IconButton icon="refresh" label={t("common.retry")} onClick={() => requestRead(conflict)} />}
    </div>}
    {denied && <p role="status">{t("admin.permissionDeniedBody")}</p>}
    {base && (!canWrite || !base.revision) && <p role="status" className="text-sm">{t(base.revision ? "admin.ai.readOnly" : "admin.ai.noRevision")}</p>}
    {conflict && <section role="alert" className="surface grid min-w-0 gap-3 rounded-lg border border-[var(--line)] p-4">
      <strong>{t(latest && !latest.revision ? "admin.ai.noRevision" : "admin.ai.configConflict")}</strong>
      {!latest ? <button className="button-secondary focus-ring justify-self-start" type="button" disabled={!!busy} onClick={() => requestRead(true)}>{t("admin.ai.compareLatest")}</button> :
        <>
          <details open className="min-w-0"><summary className="focus-ring cursor-pointer font-semibold">{t("admin.ai.serverVersion")}</summary>
            {index !== undefined && <>
              <p>{section} #{index + 1} · {difference % differences.length + 1} / {differences.length}</p>
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {[latest, draft].map((source, i) => <div key={i}>{t(i ? "admin.ai.localDraft" : "admin.ai.serverVersion")}
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere">{JSON.stringify(rows(source)[index], redact, 2) ?? "—"}</pre>
                </div>)}
              </div>
              {differences.length > 1 && <button type="button" className="button-secondary" onClick={() => setDifference(n => n + 1)}>{t("common.next")}</button>}
            </>}
          </details>
          {draft?.providers.some(provider => provider.apiKey || provider.clearApiKey) && <p className="text-sm">{t("admin.ai.reviewHiddenKey")}</p>}
          {movedKey && <p className="text-sm">{t("admin.ai.reviewKeyDestination", movedKey)}</p>}
          {!merged && <p className="text-sm">{t(latest.revision ? "admin.ai.structuralConflict" : "admin.ai.noRevision")}</p>}
          <p className="text-sm">{t("admin.ai.discardHelp")}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {merged && !movedKey && <button type="button" className="button-secondary focus-ring" onClick={() => accept(latest, merged)}>{t("admin.ai.applyEdits")}</button>}
            <button type="button" className="button-secondary focus-ring text-[var(--red)]" onClick={() => accept(latest)}>{t("admin.ai.discardEdits")}</button>
          </div>
        </>}
    </section>}
    <fieldset ref={editor} className="grid min-w-0 grid-cols-1 gap-3" disabled={!canEdit}>
      {conflict && <legend className="mb-2 font-semibold">{t("admin.ai.localDraft")}</legend>}
      {draft && <Form draft={draft} setDraft={value => { if (canEdit) setDraft(value); }} />}
    </fieldset>
  </div>;
}
