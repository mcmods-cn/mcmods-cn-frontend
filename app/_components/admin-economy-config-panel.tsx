"use client";

import { useAdminDirty } from "./admin-navigation";

import { useCallback, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type Currency, type EconomyConfig, translatedRecord } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { AdminPanel, Field, PanelState, useInitialLoad, numberValue, updateAt, notifyAdmin } from "./admin-community-fields";

const rewardObjectTypes = ["blueprint"] as const;

export function EconomyConfigPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { locale, t } = useI18n();
  const [config, setConfig] = useState<EconomyConfig | null>(null);
  const [base, setBase] = useState<EconomyConfig | null>(null);
  useAdminDirty(JSON.stringify(config) !== JSON.stringify(base));
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [nextConfig, response] = await Promise.all([
        apiRequest<EconomyConfig>("/api/v1/admin/economy/config", {}, token),
        apiRequest<{ items: Currency[] }>("/api/v1/admin/economy/currencies", {}, token),
      ]);
      setBase(nextConfig); setConfig(nextConfig);
      setCurrencies(response.items);
    } catch (error) {
      setLoadError(apiErrorMessage(error, t, t("admin.community.loadFailed")));
    }
  }, [t, token]);

  useInitialLoad(load, token);

  const form = useRef<HTMLFormElement>(null);
  const occupied = (code: string, except = -1) => config?.downloadRewards.some((r, i) => i !== except && r.currency.trim().toLowerCase() === code.trim().toLowerCase());
  const available = currencies.find(c => !occupied(c.code));
  async function save() {
    if (!canWrite || !config || saving || !form.current?.reportValidity()) return;
    const conflict = config.downloadRewards.findIndex((row, i) => occupied(row.currency, i));
    if (conflict >= 0) {
      form.current.querySelectorAll<HTMLSelectElement>("[data-rule]")[conflict]?.focus();
      setLoadError(t("admin.community.duplicateTaskCurrencyReward")); return;
    }
    setLoadError("");
    setSaving(true);
    try {
      const saved = await apiRequest<EconomyConfig>(
        "/api/v1/admin/economy/config",
        { method: "PUT", body: JSON.stringify({ checkin: config.checkin, downloadRewards: config.downloadRewards.map(({ objectType, currency, amount, downloadsPerReward }) => ({ objectType, currency, amount, downloadsPerReward })) }) },
        token,
      );
      setBase(saved); setConfig(saved);
      notifyAdmin(t("admin.community.economySaved"), t("admin.noticeTitle"));
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  if (!config && loadError) return <PanelState><p role="alert">{loadError}</p><button type="button" className="button-secondary focus-ring" onClick={() => void load()}>{t("common.retry")}</button></PanelState>;
  if (!config) {
    return <PanelState>{t("common.loading")}</PanelState>;
  }

  return (
    <AdminPanel
      readOnly={!canWrite}
      title={t("admin.community.economyConfig")}
      description={t("admin.community.economyConfigDescription")}
      action={
        <button className="button-primary focus-ring" disabled={!canWrite || saving} type="button" onClick={() => void save()}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      }
    >
      <form ref={form} onSubmit={event => { event.preventDefault(); void save(); }}>
      {loadError && <p role="alert">{loadError}</p>}
      <fieldset className="min-w-0" disabled={!canWrite || saving}>
        <h3 className="text-lg font-black">{t("admin.community.checkin")}</h3>
        <div className="mt-4 grid gap-4 lg:grid-cols-4">
          <label className="flex min-h-12 items-center gap-3 rounded-lg border border-[var(--line)] px-4">
            <input
              checked={config.checkin.enabled}
              type="checkbox"
              onChange={(event) =>
                setConfig({ ...config, checkin: { ...config.checkin, enabled: event.target.checked } })
              }
            />
            <span className="font-bold">{t("common.enabled")}</span>
          </label>
          <Field label={t("admin.community.currency")}>
            <select
              className="field"
              value={config.checkin.currency}
              onChange={(event) =>
                setConfig({ ...config, checkin: { ...config.checkin, currency: event.target.value } })
              }
            >
              {currencies.map((currency) => (
                <option key={currency.publicId} value={currency.code}>
                  {translatedRecord(currency.translations, locale, "name", currency.name)} ({currency.code})
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("admin.community.rewardAmount")}>
            <input
              className="field"
              min={config.checkin.enabled ? 1 : 0} required
              type="number"
              value={config.checkin.amount}
              onChange={(event) =>
                setConfig({ ...config, checkin: { ...config.checkin, amount: numberValue(event.target.value) } })
              }
            />
          </Field>
          <Field label={t("admin.community.minimumHours")}>
            <input
              className="field"
              min={1}
              max={72} required
              type="number"
              value={config.checkin.minimumHours}
              onChange={(event) =>
                setConfig({
                  ...config,
                  checkin: { ...config.checkin, minimumHours: numberValue(event.target.value) },
                })
              }
            />
          </Field>
        </div>
      </fieldset>

      <fieldset disabled={!canWrite || saving} className="mt-8 min-w-0 border-t border-[var(--line)] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-black">{t("admin.community.downloadRewards")}</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.community.downloadRewardsDescription")}</p>
          </div>
          <button
            className="button-secondary focus-ring"
            type="button"
            disabled={!available}
            onClick={() => available &&
              setConfig({
                ...config,
                downloadRewards: [
                  ...config.downloadRewards,
                  {
                    objectType: "blueprint",
                    currency: available.code,
                    downloadsPerReward: 100,
                    amount: 1,
                  },
                ],
              })
            }
          >
            {t("common.add")}
          </button>
        </div>
        <div className="mt-4 grid gap-3">
          {config.downloadRewards.map((reward, index) => (
            <div
              className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-[var(--line)] p-3 lg:grid-cols-2"
              key={`${reward.objectType}-${index}`}
            >
              <select
                aria-label={t("admin.community.objectType")}
                className="field"
                value={reward.objectType}
                onChange={(event) =>
                  setConfig({
                    ...config,
                    downloadRewards: updateAt(config.downloadRewards, index, {
                      ...reward,
                      objectType: event.target.value,
                    }),
                  })
                }
              >
                {rewardObjectTypes.map((value) => (
                  <option key={value} value={value}>
                    {t(`admin.community.objects.${value}`)}
                  </option>
                ))}
              </select>
              <select
                aria-label={t("admin.community.currency")}
                className="field"
                value={reward.currency} data-rule=""
                onChange={(event) =>
                  setConfig({
                    ...config,
                    downloadRewards: updateAt(config.downloadRewards, index, {
                      ...reward,
                      currency: event.target.value,
                    }),
                  })
                }
              >
                {currencies.map((currency) => (
                  <option disabled={!!occupied(currency.code, index)} key={currency.publicId} value={currency.code}>
                    {translatedRecord(currency.translations, locale, "name", currency.name)}
                  </option>
                ))}
              </select>
              <label>{t("admin.community.downloadsPerReward")}<input required
                aria-label={t("admin.community.downloadsPerReward")}
                className="field"
                min={1}
                type="number"
                value={reward.downloadsPerReward}
                onChange={(event) =>
                  setConfig({
                    ...config,
                    downloadRewards: updateAt(config.downloadRewards, index, {
                      ...reward,
                      downloadsPerReward: numberValue(event.target.value),
                    }),
                  })
                }
              />
              </label><label>{t("admin.community.rewardAmount")} · {reward.currency}<input required
                aria-label={t("admin.community.rewardAmount")}
                className="field"
                min={1}
                type="number"
                value={reward.amount}
                onChange={(event) =>
                  setConfig({
                    ...config,
                    downloadRewards: updateAt(config.downloadRewards, index, {
                      ...reward,
                      amount: numberValue(event.target.value),
                    }),
                  })
                }
              />
              </label>
              <p>{t("admin.community.objects.blueprint")} × {reward.downloadsPerReward} → {reward.amount} {reward.currency}</p>
              <button
                className="button-secondary focus-ring"
                type="button"
                onClick={() =>
                  setConfig({
                    ...config,
                    downloadRewards: config.downloadRewards.filter((_, itemIndex) => itemIndex !== index),
                  })
                }
              >
                {t("common.delete")}
              </button>
            </div>
          ))}
          {config.downloadRewards.length === 0 ? (
            <PanelState>{t("admin.community.noDownloadRewards")}</PanelState>
          ) : null}
        </div>
      </fieldset>
      </form>
    </AdminPanel>
  );
}
