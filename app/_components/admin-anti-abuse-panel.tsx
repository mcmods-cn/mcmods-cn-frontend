"use client";

import { SecretField } from "./ui/password-input";

import { useAdminDirty, useAdminFormDraft } from "./admin-navigation";
import { IconButton } from "./ui/icon-button";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { ApiError, apiErrorMessage } from "../_lib/api-error.mts";
import { useI18n } from "../_lib/i18n-provider";
import { validateAntiAbuseSettings, type AntiAbusePolicy, type RiskConfiguration, mergeRiskEdits, restrictionInput } from "../_lib/anti-abuse-settings.mts";

type Overview = { counts: Record<string, Record<string, number>>; activeRestrictions: number; highRiskUsers: number; trend: Array<Record<string, unknown>>; challengePassed24h: number; challengeFailed24h: number; duplicateBlocked24h: number; verifiedCrawlerReads24h: number; unknownCrawlerReads24h: number };
type RiskUser = { trustLevel: string; manuallyTrusted: boolean; riskScore: number; revision: number };
type RestrictionPage = { items: Record<string, unknown>[]; actions: string[]; modes: Record<string, { requiresActions: boolean; global: boolean; defaultActions?: string[] }> };
type RiskEvent = { revision: number; id: string; username: string; action: string; objectKey: string; outcome: string; riskScore: number; rules: string[]; crawlerClass: string; disposition: string; createdAt: string };

export function AdminAntiAbusePanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { locale, t } = useI18n();
  const numbers = new Intl.NumberFormat(locale);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [settings, setSettings] = useState<RiskConfiguration | null>(null);
  const [base, setBase] = useState<RiskConfiguration>();
  useAdminDirty(!!base && !!settings && JSON.stringify(settings) !== JSON.stringify(base));
  const restrictionDraft = useAdminFormDraft();
  const [restrictionRevision, setRestrictionRevision] = useState(0);
  const botDraft = useAdminFormDraft();
  const trustDraft = useAdminFormDraft();
  const [latest, setLatest] = useState<RiskConfiguration>();
  const [restrictionOptions, setRestrictionOptions] = useState<RestrictionPage>();
  const [trustId, setTrustId] = useState("");
  const [trust, setTrust] = useState<RiskUser>();
  const panel = useRef<HTMLFieldSetElement>(null);
  const reads = useRef<AbortController | null>(null);
  const [events, setEvents] = useState<RiskEvent[]>([]);
  const [restrictions, setRestrictions] = useState<Array<Record<string, unknown>>>([]);
  const [botRules, setBotRules] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const mutationPending = useRef(false);
  const translation = useRef(t);
  useEffect(() => { translation.current = t; }, [t]);

  function accept(value: RiskConfiguration) {
    setBase(value); setSettings(value); setLatest(undefined);
  }
  const load = useCallback(async (scope: "all" | "events" | "restrictions" | "bots" = "all") => {
    reads.current?.abort();
    const controller = new AbortController();
    reads.current = controller;
    const { signal } = controller;
    const get = async <T,>(name: string, apply: (value: T) => void) => {
      const value = await apiRequest<T>("/api/v1/admin/anti-abuse/" + name, { signal }, token);
      if (!signal.aborted) apply(value);
    };
    const results = await Promise.allSettled([
      scope !== "bots" && get<Overview>("overview", setOverview),
      scope === "all" && get<RiskConfiguration>("config", next => {
        setBase(previous => previous ?? next);
        setSettings(previous => previous ?? next);
        setLatest(next);
      }),
      (scope === "all" || scope === "events") && get<{ items: RiskEvent[] }>("events?limit=100", value => setEvents(value.items)),
      (scope === "all" || scope === "restrictions") && get<RestrictionPage>("restrictions", value => {
        setRestrictions(value.items); setRestrictionOptions(value);
      }),
      (scope === "all" || scope === "bots") && get<{ items: Record<string, unknown>[] }>("bot-rules", value => setBotRules(value.items)),
    ]);
    const failure = results.find(result => result.status === "rejected");
    if (!signal.aborted) setMessage(failure ? apiErrorMessage(failure.reason, translation.current, translation.current("antiAbuse.loadFailed")) : "");
  }, [token, setBase, setSettings]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => { window.clearTimeout(timer); reads.current?.abort(); };
  }, [load]);

  async function runMutation(work: () => Promise<void>) {
    if (!canWrite || mutationPending.current) return;
    mutationPending.current = true;
    reads.current?.abort();
    setBusy(true);
    setMessage("");
    try { await work(); }
    catch (error) {
      if (error instanceof ApiError && error.code === "ANTI_ABUSE_CONFIG_CHANGED") setLatest((error.details as { current: RiskConfiguration }).current);
      if (error instanceof ApiError && error.code === "RISK_STATE_CHANGED") { setTrust(undefined); trustDraft.onReset(); }
      if (error instanceof ApiError && error.code === "EVENT_REVIEW_CHANGED") await load("events");
      setMessage(apiErrorMessage(error, translation.current, translation.current("antiAbuse.operationFailed")));
    }
    finally { mutationPending.current = false; setBusy(false); }
  }

  async function saveSettings() {
    if (!settings) return;
    const validationError = validateAntiAbuseSettings(settings);
    if (validationError) { panel.current?.querySelector<HTMLInputElement>("input:invalid")?.focus(); setMessage(t(`antiAbuse.validation.${validationError}`)); return; }
    await runMutation(async () => {
      const { revision: expectedRevision, ...fields } = settings;
      accept(await apiRequest<RiskConfiguration>("/api/v1/admin/anti-abuse/config", { method: "PUT", body: JSON.stringify({ ...fields, expectedRevision }) }, token));
      setMessage(translation.current("antiAbuse.saved"));
    });
  }

  async function resetSettings() {
    if (!settings || !window.confirm(t("antiAbuse.resetConfirm"))) return;
    await runMutation(async () => {
      accept(await apiRequest<RiskConfiguration>("/api/v1/admin/anti-abuse/config/reset", { method: "POST", body: JSON.stringify({ expectedRevision: settings.revision }) }, token));
      setMessage(translation.current("antiAbuse.resetDone"));
    });
  }

  async function reviewEvent({ id, revision: expectedRevision }: RiskEvent, disposition: "false_positive" | "confirmed_malicious" | "acknowledged") {
    const note = window.prompt(t("antiAbuse.dispositionNote"), "");
    if (note === null) return;
    await runMutation(async () => {
      await apiRequest(`/api/v1/admin/anti-abuse/events/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ expectedRevision, disposition, note }) }, token);
      await load("events");
    });
  }

  async function createRestriction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    await runMutation(async () => {
      await apiRequest("/api/v1/admin/anti-abuse/restrictions", { method: "POST", body: JSON.stringify(restrictionInput(values)) }, token);
      form.reset();
      setRestrictionRevision(current => current + 1);
      await load("restrictions");
    });
  }

  async function liftRestriction(id: string) {
    const reason = window.prompt(t("antiAbuse.liftReason"));
    if (!reason) return;
    await runMutation(async () => {
      await apiRequest(`/api/v1/admin/anti-abuse/restrictions/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ reason }) }, token);
      await load("restrictions");
    });
  }

  async function createBotRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    await runMutation(async () => {
      await apiRequest("/api/v1/admin/anti-abuse/bot-rules", { method: "POST", body: JSON.stringify({
        kind: values.get("kind"), label: values.get("label"), matcher: values.get("matcher"), token: values.get("botToken"),
      }) }, token);
      form.reset(); await load("bots");
    });
  }

  async function deleteBotRule(id: string) {
    if (!window.confirm(t("antiAbuse.deleteRuleConfirm"))) return;
    await runMutation(async () => {
      await apiRequest(`/api/v1/admin/anti-abuse/bot-rules/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
      await load("bots");
    });
  }

  async function updateUserState(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const path = "/api/v1/admin/anti-abuse/users/" + encodeURIComponent(trustId.trim());
    await runMutation(async () => {
      if (!trust) { setTrust(await apiRequest<RiskUser>(path, {}, token)); return; }
      const result = await apiRequest<{ current: RiskUser }>(path, { method: "PATCH", body: JSON.stringify({
        expectedRevision: trust.revision, trustLevel: values.get("trustLevel"),
        riskScore: Number(values.get("riskScore")), manuallyTrusted: values.get("manuallyTrusted") === "on",
      }) }, token);
      trustDraft.onReset();
      setTrust(result.current);
      setMessage(translation.current("antiAbuse.trustUpdated"));
    });
  }

  const changed = base && latest && base.revision !== latest.revision;
  return <div className="min-w-0 space-y-6 wrap-anywhere">
    {message ? <p className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-bold" role="status">{message}</p> : null}
    <section className="surface rounded-xl p-4 wrap-anywhere sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">{t("antiAbuse.overview")}</h2><p className="text-sm text-[var(--muted)]">{t("antiAbuse.privacyHint")}</p></div><IconButton icon="refresh" label={t("common.refresh")} disabled={busy} onClick={() => void load()} /></div>
      {overview ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label={t("antiAbuse.riskEvents24h")} value={sumCounts(overview.counts?.["24h"])} />
        <Metric label={t("antiAbuse.rateLimits24h")} value={overview.counts?.["24h"]?.delay || 0} />
        <Metric label={t("antiAbuse.challenges24h")} value={overview.counts?.["24h"]?.challenge || 0} />
        <Metric label={t("antiAbuse.activeRestrictions")} value={overview.activeRestrictions} />
        <Metric label={t("antiAbuse.highRiskUsers")} value={overview.highRiskUsers} />
        <Metric label={t("antiAbuse.challengeOutcomes")} value={`${numbers.format(overview.challengePassed24h)} / ${numbers.format(overview.challengeFailed24h)}`} />
        <Metric label={t("antiAbuse.duplicateBlocked")} value={overview.duplicateBlocked24h} />
        <Metric label={t("antiAbuse.verifiedCrawler")} value={overview.verifiedCrawlerReads24h} />
        <Metric label={t("antiAbuse.unknownCrawler")} value={overview.unknownCrawlerReads24h} />
      </div> : !message && <p role="status">{t("common.loading")}</p>}
    </section>

    {changed && settings && <section role="alert" className="surface grid min-w-0 gap-2 p-4">
      {t("admin.ai.configConflict")}
      <pre className="max-h-60 overflow-auto">{JSON.stringify(latest, null, 2)}</pre>
      <button type="button" className="button-secondary" disabled={busy} onClick={() => { setSettings(mergeRiskEdits(base, settings, latest)); setBase(latest); }}>{t("admin.ai.applyEdits")}</button>
      <button type="button" className="button-secondary" disabled={busy} onClick={() => accept(latest)}>{t("admin.ai.discardEdits")}</button>
    </section>}
    {settings ? <fieldset ref={panel} disabled={!canWrite || busy} className="surface min-w-0 rounded-xl p-4 wrap-anywhere sm:p-5">
      <h2 className="text-lg font-semibold">{t("antiAbuse.rules")}</h2>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Check label={t("antiAbuse.enabled")} checked={settings.enabled} onChange={(enabled) => setSettings({ ...settings, enabled })} />
        <Check label={t("antiAbuse.emergency")} checked={settings.emergencyMode} onChange={(emergencyMode) => setSettings({ ...settings, emergencyMode })} />
      </div>
      <h3 className="mt-5 font-semibold">{t("antiAbuse.thresholds")}</h3>
      <p className="mt-1 text-xs text-[var(--muted)]">{t("antiAbuse.thresholdsHint")}</p>
      <div className="mt-3 grid grid-cols-1 items-end gap-4 md:grid-cols-2 xl:grid-cols-3">
        <NumberField label={t("antiAbuse.logThreshold")} min={1} max={100} value={settings.logThreshold} onChange={(logThreshold) => setSettings({ ...settings, logThreshold })} />
        <NumberField label={t("antiAbuse.moderationThreshold", { minimum: settings.logThreshold })} min={settings.logThreshold} max={200} value={settings.moderationThreshold} onChange={(moderationThreshold) => setSettings({ ...settings, moderationThreshold })} />
        <NumberField label={t("antiAbuse.challengeThreshold", { minimum: settings.moderationThreshold })} min={settings.moderationThreshold} max={300} value={settings.challengeThreshold} onChange={(challengeThreshold) => setSettings({ ...settings, challengeThreshold })} />
        <NumberField label={t("antiAbuse.tempBlockThreshold", { minimum: settings.challengeThreshold })} min={settings.challengeThreshold} max={500} value={settings.tempBlockThreshold} onChange={(tempBlockThreshold) => setSettings({ ...settings, tempBlockThreshold })} />
        <NumberField label={t("antiAbuse.denyThreshold", { minimum: settings.tempBlockThreshold })} min={settings.tempBlockThreshold} max={1000} value={settings.denyThreshold} onChange={(denyThreshold) => setSettings({ ...settings, denyThreshold })} />
        <NumberField label={t("antiAbuse.similarityThreshold")} min={700} max={1000} value={settings.similarityThreshold} onChange={(similarityThreshold) => setSettings({ ...settings, similarityThreshold })} />
      </div>
      <h3 className="mt-5 font-semibold">{t("antiAbuse.accounts")}</h3>
      <p className="mt-1 text-xs text-[var(--muted)]">{t("antiAbuse.accountsHint")}</p>
      <div className="mt-3 grid grid-cols-1 items-end gap-4 md:grid-cols-2 xl:grid-cols-3">
        <NumberField label={t("antiAbuse.newAccountDays")} min={1} max={90} value={settings.newAccountDays} onChange={(newAccountDays) => setSettings({ ...settings, newAccountDays })} />
        <NumberField label={t("antiAbuse.trustedAccountDays", { minimum: settings.newAccountDays })} min={settings.newAccountDays} max={3650} value={settings.trustedAccountDays} onChange={(trustedAccountDays) => setSettings({ ...settings, trustedAccountDays })} />
        <NumberField label={t("antiAbuse.trustedLevel")} min={0} max={1000} value={settings.trustedMinimumLevel} onChange={(trustedMinimumLevel) => setSettings({ ...settings, trustedMinimumLevel })} />
        <NumberField label={t("antiAbuse.duplicateWindow")} min={1} max={720} value={settings.duplicateWindowHours} onChange={(duplicateWindowHours) => setSettings({ ...settings, duplicateWindowHours })} />
        <NumberField label={t("antiAbuse.temporaryBlockMinutes")} min={1} max={43200} value={settings.temporaryBlockMinutes} onChange={(temporaryBlockMinutes) => setSettings({ ...settings, temporaryBlockMinutes })} />
      </div>
      <h3 className="mt-5 font-semibold">{t("antiAbuse.policies")}</h3>
      {Object.entries(settings.policies).map(([action, policy]) => (
        <fieldset key={action} className="mt-4 grid min-w-0 grid-cols-1 items-end gap-4 rounded-xl border border-[var(--line)] p-4 md:grid-cols-2 xl:grid-cols-4">
          <legend className="max-w-full font-mono font-bold wrap-anywhere">{action}</legend>
          {policyFields.map(field => <NumberField key={field.key} label={t(`antiAbuse.policy.${field.key}`)}
            min={field.min} max={field.max} value={policy[field.key]} onChange={value => setSettings({
              ...settings, policies: { ...settings.policies, [action]: { ...policy, [field.key]: value } },
            })} />)}
        </fieldset>
      ))}
      {canWrite && <div className="mt-4 flex flex-wrap gap-2">
        <button className="button-primary focus-ring" disabled={busy || changed} onClick={() => void saveSettings()} type="button">{t("antiAbuse.saveRules")}</button>
        <button className="button-secondary focus-ring" disabled={busy || changed} onClick={() => void resetSettings()} type="button">{t("antiAbuse.resetRules")}</button>
      </div>}
    </fieldset> : null}

    <section className="surface min-w-0 rounded-xl p-4 wrap-anywhere sm:p-5">
      <h2 className="text-lg font-semibold">{t("antiAbuse.recentEvents")}</h2>
      {events.map(item => <RiskEventRow key={item.id} item={item} busy={busy} review={canWrite ? reviewEvent : undefined} />)}
    </section>
    {canWrite && <section className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-2">
      <form className="surface min-w-0 rounded-xl p-4 wrap-anywhere sm:p-5" {...restrictionDraft} onSubmit={createRestriction}>
        <RestrictionFields key={restrictionRevision} busy={busy} options={restrictionOptions} />
      </form>
      <form className="surface min-w-0 rounded-xl p-4 wrap-anywhere sm:p-5" {...botDraft} onSubmit={createBotRule}>
        <BotRuleFields busy={busy} />
      </form>
      <form className="surface min-w-0 rounded-xl p-4 wrap-anywhere sm:p-5" {...trustDraft} onSubmit={updateUserState}>
        <TrustFields busy={busy} id={trustId} onId={id => { trustDraft.onReset(); setTrustId(id); setTrust(undefined); }} trust={trust} />
      </form>
    </section>}
    <section className="surface rounded-xl p-4 wrap-anywhere sm:p-5">
      <h2 className="text-lg font-semibold">{t("antiAbuse.restrictionsAndBots")}</h2>
      <div className="mt-3 grid gap-2">
      {restrictions.map((item) => <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--line)] p-3" key={String(item.public_id)}>
      <span>{String(item.username || item.user_id)} · {String(item.mode)} · {String(item.reason)}</span>{canWrite && item.state === "active" ? <button type="button" className="button-secondary" disabled={busy} onClick={() => void liftRestriction(String(item.public_id))}>{t("antiAbuse.lift")}</button> : null}</div>)}
      {botRules.map((item) => <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--line)] p-3" key={String(item.public_id)}>
      <span>{String(item.label)} · {String(item.kind)} · {t("antiAbuse.readOnly")}</span>{canWrite && <IconButton icon="trash" label={t("common.delete")} tone="danger" disabled={busy} onClick={() => void deleteBotRule(String(item.public_id))} />}</div>)}</div>
      </section>
  </div>;
}

function Metric({ label, value }: { label: string; value: number | string }) {
  const { locale } = useI18n();
  return <div className="rounded-lg border border-[var(--line)] p-4"><b className="text-2xl">{typeof value === "number" ? value.toLocaleString(locale) : value}</b><p className="text-sm text-[var(--muted)]">{label}</p></div>; }
function sumCounts(values?: Record<string, number>) { return Object.values(values || {}).reduce((sum, value) => sum + value, 0); }
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) { return <label className="flex items-center gap-2 rounded border border-[var(--line)] p-3"><input checked={checked} type="checkbox" onChange={(e) => onChange(e.target.checked)} /> {label}</label>; }
const policyFields: ReadonlyArray<{ key: keyof AntiAbusePolicy; min: number; max: number }> = [
  { key: "burstLimit", min: 1, max: 10000 },
  { key: "burstSeconds", min: 1, max: 3600 },
  { key: "hourLimit", min: 1, max: 100000 },
  { key: "dayLimit", min: 1, max: 1000000 },
  { key: "objectLimit", min: 1, max: 10000 },
  { key: "objectMinutes", min: 1, max: 10080 },
  { key: "pendingLimit", min: 0, max: 10000 },
];

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) { return <label className="text-sm font-bold"><span>{label}</span><input className="field" min={min} max={max} step={1} type="number" value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>; }

function RiskEventRow({ item, busy, review }: { item: RiskEvent; busy: boolean; review?: (item: RiskEvent, disposition: "false_positive" | "confirmed_malicious") => void }) {
  const { t, locale } = useI18n();
  return <article className="mt-3 grid min-w-0 grid-cols-1 gap-2 wrap-anywhere border-t border-[var(--line)] py-3 text-sm md:grid-cols-3">
    <div><time>{new Date(item.createdAt).toLocaleString(locale)}</time>
      <p><b>{item.username || t("antiAbuse.anonymous")}</b> · {item.action}</p>{item.objectKey}</div>
    <div>{item.outcome} · {item.crawlerClass}
      <p>{t("antiAbuse.scoreRules")} · {item.riskScore} · {item.rules?.join(", ")}</p></div>
    <div>{item.disposition}
      {review && <div className="flex flex-wrap gap-2">
        <button type="button" className="button-secondary" disabled={busy} onClick={() => review(item, "false_positive")}>{t("antiAbuse.falsePositive")}</button>
        <button type="button" className="button-secondary" disabled={busy} onClick={() => review(item, "confirmed_malicious")}>{t("antiAbuse.malicious")}</button>
      </div>}
    </div>
  </article>;
}

function RestrictionFields({ busy, options }: { busy: boolean; options?: RestrictionPage }) {
  const { t } = useI18n();
  const [mode, setMode] = useState("cooldown");
  const rule = options?.modes?.[mode];
  return <fieldset className="grid min-w-0 gap-3" disabled={busy}>
    <h2 className="text-lg font-semibold">{t("antiAbuse.manualRestriction")}</h2>
    <label>{t("antiAbuse.userId")}<input className="field" name="userId" required /></label>
    <select className="field" aria-label={t("antiAbuse.manualRestriction")} name="mode" data-initial-value="cooldown" value={mode} onChange={e => setMode(e.target.value)}>
      {Object.keys(options?.modes ?? {}).map(code => <option key={code} value={code}>{t("antiAbuse.restrictionModes." + code)}</option>)}
    </select>
    {!rule?.global && <label>{t("antiAbuse.actions")}
      <input key={mode} className="field" name="actions" required={rule?.requiresActions} defaultValue={rule?.defaultActions?.join(",")} list="risk-actions" />
      <datalist id="risk-actions">{options?.actions?.map(action => <option key={action} value={action} />)}</datalist>
    </label>}
    {mode !== "permanent_ban" && <label>{t("antiAbuse.duration")}
      <input className="field" defaultValue={60} min={1} max={43200} required name="durationMinutes" type="number" /></label>}
    <label>{t("antiAbuse.reason")}<textarea className="field" name="reason" required /></label>
    <label><input defaultChecked name="appealAllowed" type="checkbox" /> {t("antiAbuse.appealAllowed")}</label>
    <button className="button-primary" disabled={!rule} type="submit">{t("antiAbuse.addRestriction")}</button>
  </fieldset>;
}

function BotRuleFields({ busy }: { busy: boolean }) {
  const { t } = useI18n();
  return <fieldset disabled={busy} className="min-w-0">
    <h2 className="text-lg font-semibold">{t("antiAbuse.botRules")}</h2>
    <div className="mt-4 grid gap-3">
    <label>{t("adminUI.type")}<select className="field" name="kind">
    <option value="allowed_bot">{t("antiAbuse.botKinds.allowed_bot")}</option>
    <option value="monitoring_bot">{t("antiAbuse.botKinds.monitoring_bot")}</option>
    <option value="blocked_bot">{t("antiAbuse.botKinds.blocked_bot")}</option>
    <option value="ip_allow">{t("antiAbuse.botKinds.ip_allow")}</option>
    <option value="ip_block">{t("antiAbuse.botKinds.ip_block")}</option>
    </select></label>
    <label>{t("antiAbuse.botRuleName")}<input className="field" name="label" required spellCheck={false} /></label>
    <label>{t("antiAbuse.botMatcher")}<input className="field" name="matcher" spellCheck={false} /></label>
    <SecretField label={t("antiAbuse.botToken")} name="botToken" autoComplete="off" />
    <button className="button-primary" type="submit">{t("antiAbuse.saveBotRule")}</button>
    </div>
  </fieldset>;
}

function TrustFields({ busy, id, onId, trust }: { busy: boolean; id: string; onId: (value: string) => void; trust?: RiskUser }) {
  const { t } = useI18n();
  return <fieldset disabled={busy} className="grid min-w-0 gap-3">
    <h2 className="text-lg font-semibold">{t("antiAbuse.trust")}</h2>
    <label>{t("antiAbuse.userId")}<input className="field" required value={id} onChange={e => onId(e.target.value)} /></label>
    {trust && <div className="grid gap-2" key={trust.revision}>
      <label>{t("antiAbuse.trust")}<select className="field" name="trustLevel" defaultValue={trust.trustLevel}>
        {["normal", "new", "trusted", "high_risk", "restricted"].map(code => <option key={code} value={code}>{t("antiAbuse.trustLevels." + code)}</option>)}
      </select></label>
      <label>{t("antiAbuse.scoreRules")}<input className="field" defaultValue={trust.riskScore} max={1000} min={0} name="riskScore" type="number" required /></label>
      <label><input name="manuallyTrusted" type="checkbox" defaultChecked={trust.manuallyTrusted} /> {t("antiAbuse.manualTrust")}</label>
    </div>}
    <button className="button-primary" type="submit">{trust ? t("antiAbuse.updateTrust") : t("common.search")}</button>
  </fieldset>;
}
