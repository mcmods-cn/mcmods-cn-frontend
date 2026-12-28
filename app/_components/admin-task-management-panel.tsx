"use client";

import { readItemCollection } from "../_lib/collection-api";
import { IconButton } from "./ui/icon-button";
import { useCallback, useMemo, useState } from "react";
import { parseTaskJSON, serializeTask } from "../_lib/task-integers.mts";
import { useEntityDrafts } from "./admin-entity-drafts";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type Currency, type TaskDefinition, translatedRecord } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { canUseTaskRewardCurrency, renameTaskCurrencyReward, taskRewardCurrencyCodesAreUnique } from "../_lib/task-currency-rewards.mts";
import { CatalogResourceIconPicker } from "./catalog-resource-icon";
import { AdminPanel, Field, SelectionList, useInitialLoad, notifyAdmin } from "./admin-community-fields";
import { LocalizedFieldsEditor, localizedPersistenceFields, withLocalizedPersistenceFields, ensureBaseTranslation } from "./admin-community-localization";
import { taskActions, activityObjectTypes } from "../_lib/activity-filters";

type EditableTask = TaskDefinition<string | number>;

const emptyTask: EditableTask = {
  publicId: "",
  code: "",
  name: "",
  description: "",
  icon: "",
  translations: {},
  refreshPeriod: "never",
  condition: {
    action: "edit",
    objectType: "mod",
    metric: "count",
    target: 1,
    objectPublicId: "",
  },
  rewards: {
    experience: 0,
    currencies: {},
  },
  status: "active",
};

const taskRefreshPeriods = ["never", "daily", "weekly", "monthly"] as const;

export function TaskManagementPanel({ token, canWrite, canReadAllCurrencies }: { token: string; canWrite: boolean; canReadAllCurrencies: boolean }) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<EditableTask[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const { draft, setDraft, select, begin, finish, acknowledge, edits, saving, frozen } = useEntityDrafts<EditableTask>(cloneTask(emptyTask));

  const load = useCallback(async () => {
    try {
      const [taskResponse, currencyResponse] = await Promise.all([
        apiRequest<{ items: EditableTask[] }>("/api/v1/admin/tasks", { parseJSON: parseTaskJSON }, token),
        readItemCollection<Currency>(canReadAllCurrencies ? "/api/v1/admin/economy/currencies" : "/api/v1/economy/currencies", {}, token),
      ]);
      setItems(taskResponse.items);
      setCurrencies(currencyResponse.items);
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.loadFailed")), t("admin.noticeTitle"), "danger");
    }
  }, [canReadAllCurrencies, t, token]);

  useInitialLoad(load, token);

  const validAction = taskActions.some(action => action === draft.condition.action);

  async function save() {
    if (!canWrite || !validAction) return;
    if (!taskRewardCurrencyCodesAreUnique(draft.rewards.currencies ?? {})) {
      notifyAdmin(t("admin.community.duplicateTaskCurrencyReward"), t("admin.noticeTitle"), "danger");
      return;
    }
    if (!begin()) return;
    try {
      const payload = withLocalizedPersistenceFields(draft, items.find(item => item.publicId === draft.publicId));
      const path = draft.publicId ? `/api/v1/admin/tasks/${draft.publicId}` : "/api/v1/admin/tasks";
      const saved = await apiRequest<EditableTask>(
        path,
        { method: draft.publicId ? "PUT" : "POST", body: serializeTask(payload), parseJSON: parseTaskJSON },
        token,
      );
      acknowledge(cloneTask(saved));
      await load();
      notifyAdmin(t("admin.community.taskSaved"), t("admin.noticeTitle"));
    } catch (error) {
      notifyAdmin(error instanceof RangeError ? t("admin.community.taskIntegerInvalid") : apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      finish();
    }
  }

  async function remove() {
    const taskName = translatedRecord(draft.translations, locale, "name", draft.code);
    if (!canWrite || !draft.publicId || !window.confirm(t("admin.community.deleteTaskConfirm", { name: taskName }))) return;
    if (!begin()) return;
    try {
      await apiRequest(`/api/v1/admin/tasks/${draft.publicId}`, { method: "DELETE" }, token);
      acknowledge(cloneTask(emptyTask));
      await load();
      notifyAdmin(t("admin.community.taskDeleted"), t("admin.noticeTitle"));
    } catch (error) {
      notifyAdmin(error instanceof RangeError ? t("admin.community.taskIntegerInvalid") : apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      finish();
    }
  }

  const nextCurrency = currencies.find(currency => canUseTaskRewardCurrency(draft.rewards.currencies ?? {}, "", currency.code));
  const currencyRewards = useMemo(
    () => Object.entries(draft.rewards.currencies ?? {}),
    [draft.rewards.currencies],
  );

  return (
    <AdminPanel
      readOnly={!canWrite}
      title={t("admin.community.tasks")}
      description={t("admin.community.tasksDescription")}
      action={
        <button className="button-secondary focus-ring" disabled={!canWrite} type="button" onClick={() => select(cloneTask(emptyTask))}>
          {t("admin.community.newTask")}
        </button>
      }
    >
      {edits.size > 0 && <p role="status" className="mb-3 text-sm">● {t("admin.ai.localDraft")} · {edits.size}</p>}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <SelectionList
          emptyText={t("admin.community.noTasks")}
          items={items.map((item) => ({
            id: item.publicId,
            title: translatedRecord(item.translations, locale, "name", item.name),
            subtitle: (edits.has(item.publicId) ? "● " : "") + `${item.code} / ${item.refreshPeriod}`,
          }))}
          selectedId={draft.publicId}
          onSelect={(publicId) => {
            const selected = items.find((item) => item.publicId === publicId);
            if (selected) select(cloneTask(selected));
          }}
        />
        <fieldset key={draft.publicId} disabled={frozen} className="grid min-w-0 grid-cols-1 gap-5">
          <fieldset disabled={!canWrite} className="grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2">
            <Field label={t("admin.community.code")}>
              <input
                className="field font-mono"
                value={draft.code}
                onChange={(event) => setDraft({ ...draft, code: event.target.value })}
              />
            </Field>
            <Field label={t("admin.community.icon")}>
              <CatalogResourceIconPicker
                fallbackName={translatedRecord(draft.translations, locale, "name", draft.name || draft.code)}
                token={token}
                value={draft.icon}
                onChange={(icon) => setDraft({ ...draft, icon })}
              />
            </Field>
            <Field label={t("admin.community.refreshPeriod")}>
              <select
                className="field"
                value={draft.refreshPeriod}
                onChange={(event) =>
                  setDraft({ ...draft, refreshPeriod: event.target.value as TaskDefinition["refreshPeriod"] })
                }
              >
                {taskRefreshPeriods.map((value) => (
                  <option key={value} value={value}>
                    {t(`admin.community.refreshPeriods.${value}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("admin.community.status")}>
              <select
                className="field"
                value={draft.status}
                onChange={(event) => setDraft({ ...draft, status: event.target.value as TaskDefinition["status"] })}
              >
                <option value="active">{t("admin.active")}</option>
                <option value="disabled">{t("admin.disabled")}</option>
              </select>
            </Field>
          </fieldset>
          <LocalizedFieldsEditor
            readOnly={!canWrite}
            translations={draft.translations}
            onChange={(translations) => setDraft({ ...draft, translations })}
          />

          <fieldset disabled={!canWrite} className="min-w-0 rounded-xl border border-[var(--line)] p-4">
            <h3 className="font-semibold">{t("admin.community.taskCondition")}</h3>
            <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
              <Field label={t("admin.community.action")}>
                <select
                  className="field"
                  value={draft.condition.action ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, condition: { ...draft.condition, action: event.target.value } })
                  }
                >
                  {!validAction && <option disabled value={draft.condition.action ?? ""}>{draft.condition.action} · {t("social.unavailable")}</option>}
                  {taskActions.map((value) => (
                    <option key={value} value={value}>
                      {t(`admin.community.actions.${value}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("admin.community.objectType")}>
                <select
                  className="field"
                  value={draft.condition.objectType ?? ""}
                  onChange={(event) =>
                    setDraft({ ...draft, condition: { ...draft.condition, objectType: event.target.value } })
                  }
                >
                  {activityObjectTypes.map((value) => (
                    <option key={value} value={value}>
                      {t(`admin.community.objects.${value}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("admin.community.metric")}>
                <select
                  className="field"
                  value={draft.condition.metric ?? "count"}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      condition: {
                        ...draft.condition,
                        metric: event.target.value as "count" | "markdown_bytes",
                      },
                    })
                  }
                >
                  <option value="count">{t("admin.community.metrics.count")}</option>
                  <option value="markdown_bytes">{t("admin.community.metrics.markdown_bytes")}</option>
                </select>
              </Field>
              <Field label={t("admin.community.target")}>
                <input
                  className="field"
                  min={1}
                  type="number"
                  value={draft.condition.target ?? 1}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      condition: { ...draft.condition, target: event.target.value },
                    })
                  }
                />
              </Field>
              <Field label={t("admin.community.objectPublicIdOptional")}>
                <input
                  className="field font-mono"
                  value={draft.condition.objectPublicId ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      condition: { ...draft.condition, objectPublicId: event.target.value },
                    })
                  }
                />
              </Field>
            </div>
          </fieldset>

          <fieldset disabled={!canWrite} className="min-w-0 rounded-xl border border-[var(--line)] p-4">
            <h3 className="font-semibold">{t("admin.community.taskRewards")}</h3>
            <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
              <Field label={t("admin.community.experience")}>
                <input
                  className="field"
                  min={0}
                  type="number"
                  value={draft.rewards.experience ?? 0}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      rewards: { ...draft.rewards, experience: event.target.value },
                    })
                  }
                />
              </Field>
            </div>
            <div className="mt-4 grid gap-3">
              {currencyRewards.map(([code, amount]) => (
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2" key={code}>
                  <select aria-label={t("admin.currency") + " · " + code}
                    className="field"
                    value={code}
                    onChange={(event) => {
                      const next = renameTaskCurrencyReward(draft.rewards.currencies ?? {}, code, event.target.value);
                      if (!next) {
                        notifyAdmin(t("admin.community.duplicateTaskCurrencyReward"), t("admin.noticeTitle"), "danger");
                        return;
                      }
                      setDraft({ ...draft, rewards: { ...draft.rewards, currencies: next } });
                    }}
                  >
                    {!currencies.some(currency => currency.code === code) ? <option value={code}>{code}</option> : null}
                    {currencies.map((currency) => (
                      <option disabled={!canUseTaskRewardCurrency(draft.rewards.currencies ?? {}, code, currency.code)} key={currency.publicId} value={currency.code}>
                        {translatedRecord(currency.translations, locale, "name", currency.name)}
                      </option>
                    ))}
                  </select>
                  <input aria-label={t("admin.value") + " · " + code}
                    className="field"
                    min={1}
                    type="number"
                    value={amount}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        rewards: {
                          ...draft.rewards,
                          currencies: {
                            ...(draft.rewards.currencies ?? {}),
                            [code]: event.target.value,
                          },
                        },
                      })
                    }
                  />
                  <IconButton icon="trash" label={t("common.delete")} tone="danger"
                    onClick={() => {
                      if (!window.confirm(t("editorFlow.confirmDelete") + " " + code)) return;
                      const next = { ...(draft.rewards.currencies ?? {}) };
                      delete next[code];
                      setDraft({ ...draft, rewards: { ...draft.rewards, currencies: next } });
                    }} />
                </div>
              ))}
              <button
                className="button-secondary focus-ring justify-self-start"
                disabled={!nextCurrency}
                type="button"
                onClick={() => {
                  if (!nextCurrency) return;
                  setDraft({
                    ...draft,
                    rewards: {
                      ...draft.rewards,
                      currencies: { ...(draft.rewards.currencies ?? {}), [nextCurrency.code]: 1 },
                    },
                  });
                }}
              >
                {t("admin.community.addCurrencyReward")}
              </button>
            </div>
          </fieldset>

          <div className="flex justify-end gap-2">
            {draft.publicId ? (
              <IconButton icon="trash" label={t("common.delete")} tone="danger" disabled={!canWrite || saving} onClick={() => void remove()} />
            ) : null}
            <button
              className="button-primary focus-ring"
              disabled={!canWrite || saving || !validAction || !draft.code.trim() || !localizedPersistenceFields(draft.translations).name}
              type="button"
              onClick={() => void save()}
            >
              {saving ? t("common.saving") : t("common.save")}
            </button>
          </div>
        </fieldset>
      </div>
    </AdminPanel>
  );
}

function cloneTask(item: EditableTask): EditableTask {
  return {
    ...item,
    translations: ensureBaseTranslation(item.translations, item.name, item.description),
    condition: { ...item.condition },
    rewards: {
      ...item.rewards,
      currencies: { ...(item.rewards.currencies ?? {}) },
    },
  };
}
