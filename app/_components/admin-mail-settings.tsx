"use client";

import { SecretField } from "./ui/password-input";
import { useAdminDirty } from "./admin-navigation";
import { FormEvent, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { ConfigBlock, ConfigLine, InlineMessage, MailConfig, cleanError } from "./admin-console-shared";

function sameMailDestination(left: { host: string; port: string | number; username: string }, right: { host: string; port: string | number; username: string }) {
  const host = (value: string) => value.trim().replace(/[A-Z]/g, letter => letter.toLowerCase());
  return host(left.host) === host(right.host) && Number(left.port) === Number(right.port) && left.username === right.username;
}

export function MailPanelV2({ config: initialConfig, token }: { config: MailConfig; token: string }) {
  const [config, setConfig] = useState(initialConfig);
  const { t, locale } = useI18n();
  const [destination, setDestination] = useState({ host: initialConfig.host, port: String(initialConfig.port), username: initialConfig.username });
  const [draft, setDraft] = useState(initialConfig);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [serverDecision, setServerDecision] = useState(false);
  const saveInFlight = useRef(false);
  const needsDecision = serverDecision || config.hasPassword && !sameMailDestination(destination, config);
  useAdminDirty(!sameMailDestination(destination, config) || !!password || clearPassword ||
    draft.enabled !== config.enabled || draft.useTLS !== config.useTLS || draft.from !== config.from);
  const missingDecision = needsDecision && !password.trim() && !clearPassword;

  function changeDestination(field: keyof typeof destination, value: string) {
    const next = { ...destination, [field]: value };
    if (!sameMailDestination(next, destination)) {
      setPassword("");
      setClearPassword(false);
    }
    setDestination(next);
  }

  const [message, setMessage] = useState("");
  const [testTo, setTestTo] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  async function saveMail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveInFlight.current || missingDecision) return;
    saveInFlight.current = true;
    setSaving(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const payload = {
      expectedRevision: config.revision,
      enabled: form.get("enabled") === "on",
      host: destination.host.trim(),
      port: Number(destination.port),
      username: destination.username,
      ...(clearPassword ? { clearPassword: true } : password.trim() ? { password } : {}),
      from: String(form.get("from") ?? ""),
      useTLS: form.get("useTLS") === "on",
    };
    try {
      const saved = await apiRequest<MailConfig>("/api/v1/admin/config/mail", { method: "PUT", body: JSON.stringify(payload) }, token);
      setConfig(saved);
      setDraft(saved);
      setDestination({ host: saved.host, port: String(saved.port), username: saved.username });
      setPassword("");
      setClearPassword(false);
      setServerDecision(false);
      setMessage(t("admin.saveSuccess"));
    } catch (error) {
      if (error instanceof ApiError && error.code === "MAIL_PASSWORD_DECISION_REQUIRED") {
        setServerDecision(true);
        setMessage(t("admin.mailPasswordDecision"));
      } else if (error instanceof ApiError && error.code === "MAIL_CONFIG_CHANGED") {
        setMessage(t("admin.governance.editConflict"));
      } else setMessage(cleanError(error));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  async function testMail() {
    setTesting(true);
    setMessage("");
    try {
      await apiRequest<{ sent: boolean }>("/api/v1/admin/mail/test", {
        method: "POST",
        headers: { "Accept-Language": locale },
        body: JSON.stringify({ to: testTo }),
      }, token);
      setMessage(t("admin.saveSuccess"));
    } catch (error) {
      setMessage(cleanError(error));
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <ConfigBlock title={t("admin.smtpConfig")}>
        <form onSubmit={saveMail}>
          <fieldset className="grid min-w-0 grid-cols-1 items-end gap-4 md:grid-cols-2" disabled={saving}>
            <div className="col-span-full flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} name="enabled" type="checkbox" />
                {t("common.enabled")}
              </label>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input checked={draft.useTLS} onChange={event => setDraft({ ...draft, useTLS: event.target.checked })} name="useTLS" type="checkbox" />
                TLS / STARTTLS
              </label>
            </div>
            <label className="text-sm font-semibold">
              {t("admin.server")}
              <input className="field" value={destination.host} onChange={event => changeDestination("host", event.target.value)} name="host" />
            </label>
            <label className="text-sm font-semibold">
              {t("admin.port")}
              <input className="field" value={destination.port} onChange={event => changeDestination("port", event.target.value)} min={1} max={65535} required name="port" type="number" />
            </label>
            <label className="text-sm font-semibold">
              {t("admin.username")}
              <input className="field" value={destination.username} onChange={event => changeDestination("username", event.target.value)} name="username" />
            </label>
            <SecretField label={t("login.password")} name="password" disabled={clearPassword} value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder={!needsDecision && config.hasPassword && !clearPassword ? t("admin.clientSecretSaved") : ""} />
            <label className="col-span-full text-sm font-semibold">
              {t("admin.sender")}
              <input className="field" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} name="from" />
            </label>
            {(config.hasPassword || serverDecision) && <label className="col-span-full flex items-center gap-2 text-sm font-semibold">
              <input name="clearPassword" type="checkbox" checked={clearPassword} onChange={event => { setClearPassword(event.target.checked); if (event.target.checked) setPassword(""); }} />
              {t("admin.nats.clearPassword")}
            </label>}
            {needsDecision && <p role="status" className="col-span-full text-sm">{t("admin.mailPasswordDecision")}</p>}
            <button className="button-primary col-span-full justify-self-end" disabled={saving || missingDecision} type="submit">
              {saving ? t("admin.saving") : t("admin.saveMail")}
            </button>
          </fieldset>
        </form>
      </ConfigBlock>
      <ConfigBlock title={t("admin.testSend")}>
        <ConfigLine label={t("admin.status")} value={config.enabled ? t("common.enabled") : t("common.disabled")} />
        <ConfigLine label={t("admin.server")} value={config.host || t("admin.notConfigured")} />
        <ConfigLine label={t("admin.sender")} value={config.from || t("admin.notConfigured")} />
        <div className="grid min-w-0 grid-cols-1 items-end gap-2 pt-2 md:grid-cols-[minmax(0,1fr)_auto]">
          <label>{t("admin.email")}<input className="field" name="testEmail" spellCheck={false} autoComplete="email" onChange={(event) => setTestTo(event.target.value)} placeholder="test@example.com…" type="email" value={testTo} /></label>
          <button className="button-secondary focus-ring" disabled={testing || saving || !config.enabled || !testTo.trim()} type="button" onClick={testMail}>
            {testing ? t("admin.sending") : t("admin.sendTestMail")}
          </button>
          {message && <div className="col-span-full"><InlineMessage text={message} /></div>}
        </div>
      </ConfigBlock>
    </div>
  );
}
