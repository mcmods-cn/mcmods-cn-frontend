"use client";

import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { ossSaveDiagnostic, type OSSDiagnostic } from "../_lib/api-error.mts";
import { captureAuthenticatedSession } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { canInitializeLifecycle, lifecycleProviders, lifecycleRequest, supportsPathStyle, type LifecycleDraft } from "../_lib/oss-lifecycle.mts";
import { retryAt, useDeadline } from "../_lib/use-deadline";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { useAdminDirty } from "./admin-navigation";
import { Button, Input, Select } from "./ui/controls";
import { SecretField } from "./ui/password-input";

export function OSSDiagnosticView({ id, diagnostic, current }: { id: string; diagnostic: OSSDiagnostic; current?: boolean }) {
  const { t } = useI18n();
  const { text, requestId, stage, reason, operation, providerCode, providerStatus } = diagnostic;
  const separateId = requestId && text.endsWith(requestId);
  return <div id={id} className="editor-error mt-2 grid min-w-0 gap-1 wrap-anywhere" role={current ? "status" : "alert"} tabIndex={-1}>
    {current && <strong>{t("editorFlow.ossCurrent")}</strong>}
    {stage === "lifecycle" && <strong>{t("adminUI.lifecycle.title")}</strong>}
    <span>{separateId ? text.slice(0, -requestId.length).trim() : text}</span>
    {(stage || reason) && <span className="text-xs">{t("adminUI.ossReason")} · <code translate="no">{[stage, reason].filter(Boolean).join(" / ")}</code></span>}
    {operation && <span className="text-xs">{t("adminUI.lifecycle." + operation)} · <code translate="no">{operation}</code></span>}
    {(providerStatus || providerCode) && <span className="text-xs">{t("adminUI.lifecycle.provider")} · <code translate="no">
      {[providerStatus && "HTTP " + providerStatus, providerCode].filter(Boolean).join(" · ")}
    </code></span>}
    {separateId && <span className="select-text text-xs" translate="no">{requestId}</span>}
  </div>;
}

const empty: LifecycleDraft = {
  provider: "aliyun", endpoint: "", region: "", bucket: "", prefix: "", usePathStyle: false,
  accessKeyId: "", accessKeySecret: "", securityToken: "",
};
type Result = { lifecycleVerified: boolean; initialized: boolean; settingsChanged: boolean };
type Feedback = { field: keyof LifecycleDraft; message: string } | { error: unknown; mode: "check" | "initialize" } | { success: string };

// This form has its own credentials and a separate handler. No setting or masked
// credential is copied between the configuration PUT and the lifecycle POST.
export function OSSLifecyclePanel({ token, disabled, onBusy }: {
  token: string; disabled: boolean; onBusy: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const form = useRef<HTMLFormElement>(null);
  const [open, setOpen] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState(empty);
  const [baseline, setBaseline] = useState(empty);
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState<"check" | "initialize">();
  const [deadline, setDeadline] = useState(0);
  const delay = useDeadline(deadline);
  useAdminDirty(JSON.stringify(draft) !== JSON.stringify(baseline));
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (busy || !feedback) return;
    const target = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form.current?.querySelector<HTMLElement>('[role="alert"], [role="status"]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [busy, feedback]);

  const diagnostic = feedback && "error" in feedback ? ossSaveDiagnostic(feedback.error, t, feedback.mode) : undefined;
  const offerInit = feedback && "mode" in feedback && feedback.mode === "check" && diagnostic && canInitializeLifecycle(diagnostic);
  const invalid = feedback && "field" in feedback ? feedback.field : diagnostic?.field;
  function update(change: Partial<LifecycleDraft>) {
    setDraft(current => ({ ...current, ...change }));
    setFeedback(undefined);
  }
  function status(field: keyof LifecycleDraft) {
    return invalid === field ? { "aria-invalid": true, "aria-describedby": "lifecycle-error" } : {};
  }
  function input(field: Exclude<keyof LifecycleDraft, "provider" | "usePathStyle">) {
    return {
      ...status(field), name: "lifecycle-" + field, value: draft[field], spellCheck: false, autoComplete: "off",
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => update({ [field]: event.target.value }),
    };
  }
  async function run(mode: "check" | "initialize") {
    const initializeIfMissing = mode === "initialize";
    if (pending.current || disabled || delay || (initializeIfMissing && !offerInit)) return;
    const request = lifecycleRequest(draft);
    if ("field" in request) { setFeedback(request); return; }
    const { payload } = request;
    if (initializeIfMissing && !window.confirm(t("adminUI.lifecycle.confirm", {
      endpoint: payload.endpoint, bucket: payload.bucket, prefix: payload.prefix,
    }))) return;
    const controller = new AbortController();
    pending.current = controller;
    onBusy(true);
    setBusy(mode);
    setFeedback(undefined);
    try {
      const session = captureAuthenticatedSession(token);
      const result = await withVerifiedSession(token, session, (_, signal) =>
        apiRequest<Result>("/api/v1/admin/config/oss/lifecycle", {
          method: "POST", signal, body: JSON.stringify({ ...payload, initializeIfMissing }),
        }, token), controller.signal);
      if (controller.signal.aborted) return;
      if (result.lifecycleVerified !== true || result.settingsChanged !== false ||
        !(result.initialized === false || (initializeIfMissing && result.initialized === true))) throw new Error();
      const cleared = { ...draft, accessKeyId: "", accessKeySecret: "", securityToken: "" };
      setDraft(cleared);
      setBaseline(cleared);
      setFeedback({ success: result.initialized ? "adminUI.lifecycle.initialized" : "adminUI.lifecycle.verified" });
    } catch (error) {
      if (!controller.signal.aborted) {
        setDeadline(retryAt(error));
        setFeedback({ error, mode });
      }
    } finally {
      pending.current = null;
      onBusy(false);
      setBusy(undefined);
    }
  }

  return <details className="surface min-w-0 p-4 sm:p-5" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring min-h-11 cursor-pointer py-3 text-sm font-semibold">{t("adminUI.lifecycle.title")}</summary>
    {open && <form ref={form} noValidate className="mt-3 grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void run("check"); }}>
      <p className="max-w-3xl text-sm text-[var(--muted)]">{t("adminUI.lifecycle.intro")}</p>
      <fieldset disabled={!!busy || disabled} className="grid min-w-0 gap-4 text-sm font-medium md:grid-cols-2">
        <label className="grid content-start gap-1">{t("adminUI.lifecycle.provider")}
          <Select name="lifecycle-provider" value={draft.provider} {...status("provider")} onChange={event => {
            const provider = event.target.value as LifecycleDraft["provider"];
            update({ provider, usePathStyle: supportsPathStyle(provider) && draft.usePathStyle });
          }}>
            {Object.entries(lifecycleProviders).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </Select>
        </label>
        <label className="grid content-start gap-1">Region
          <Input {...input("region")} placeholder={draft.provider === "r2" ? "auto…" : draft.provider === "aliyun" ? "cn-beijing…" : "us-east-1…"} />
        </label>
        <label className="grid gap-1 md:col-span-2">{t("adminUI.lifecycle.host")}
          <Input {...input("endpoint")} type="url" inputMode="url" placeholder="https://storage.example.com…" />
        </label>
        <label className="grid gap-1">Bucket<Input {...input("bucket")} /></label>
        <label className="grid gap-1">{t("admin.oss.objectKeyPrefix")}<Input {...input("prefix")} placeholder="mcmods…" /></label>
        {supportsPathStyle(draft.provider) && <label className="flex min-h-11 items-center gap-2 md:col-span-2">
          <input name="lifecycle-usePathStyle" type="checkbox" checked={draft.usePathStyle}
            onChange={event => update({ usePathStyle: event.target.checked })} />{t("adminUI.lifecycle.pathStyle")}
        </label>}
        <label className="grid content-start gap-1">AccessKey ID<Input {...input("accessKeyId")} /></label>
        <SecretField {...input("accessKeySecret")} autoComplete="new-password" label="AccessKey Secret" />
        <SecretField {...input("securityToken")} autoComplete="new-password" label="SecurityToken / STS Token" />
      </fieldset>
      {feedback && "field" in feedback && <p id="lifecycle-error" role="alert" className="editor-error">{t(feedback.message)}</p>}
      {diagnostic && <OSSDiagnosticView id="lifecycle-error" diagnostic={diagnostic} />}
      {feedback && "success" in feedback && <p role="status" tabIndex={-1} className="text-sm text-[var(--success)]">{t(feedback.success)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={busy === "check"} disabled={!!busy || disabled || !!delay}>{t("adminUI.lifecycle.check")}</Button>
        {(offerInit || busy === "initialize") && <Button busy={busy === "initialize"} disabled={disabled || !!delay}
          onClick={() => void run("initialize")}>{t("adminUI.lifecycle.initialize")}</Button>}
        <Button disabled={!!busy || disabled} onClick={() => { setDraft(empty); setBaseline(empty); setFeedback(undefined); }}>{t("adminUI.lifecycle.clear")}</Button>
      </div>
    </form>}
  </details>;
}
