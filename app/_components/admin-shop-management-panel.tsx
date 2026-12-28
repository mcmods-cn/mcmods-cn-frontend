"use client";

import { readItemCollection } from "../_lib/collection-api";
import { useCallback, useState } from "react";
import { useEntityDrafts } from "./admin-entity-drafts";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type Currency, type ShopItem, translatedRecord } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { CatalogResourceIconPicker } from "./catalog-resource-icon";
import { AdminPanel, Field, SelectionList, useInitialLoad, numberValue, notifyAdmin } from "./admin-community-fields";
import { LocalizedFieldsEditor, localizedPersistenceFields, withLocalizedPersistenceFields, ensureBaseTranslation, structuredCloneSafe } from "./admin-community-localization";

const emptyShopItem: ShopItem = {
  publicId: "",
  code: "",
  itemType: "profile_background",
  name: "",
  description: "",
  icon: "",
  translations: {},
  priceCurrency: "diamond",
  priceAmount: 10,
  purchasePermission: "",
  usePermission: "",
  config: {},
  status: "active",
};

type ShopDraft = ShopItem & { configText: string };
function shopDraft(item: ShopItem): ShopDraft {
  return { ...cloneShopItem(item), configText: JSON.stringify(item.config ?? {}, null, 2) };
}
const heatDefaults = { power: 1, halfLifeHours: 72, durationHours: 432 };
const heatFields = Object.keys(heatDefaults) as (keyof typeof heatDefaults)[];
const limits = { power: 100, halfLifeHours: 8760, durationHours: 87600 };

function parseConfig(draft: ShopDraft): { value?: Record<string, unknown>; invalid?: string } {
  let value;
  try { value = JSON.parse(draft.configText); } catch { return { invalid: "JSON" }; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { invalid: "JSON" };
  if (draft.itemType !== "profile_background") {
    for (const key of Object.keys(value)) {
      const name = key as keyof typeof limits;
      const v = value[name];
      if (!Object.hasOwn(limits, name) || typeof v !== "number" || !(v > 0 && v <= limits[name]) ||
        (key !== "power" && !Number.isInteger(v))) return { value, invalid: key || "JSON" };
    }
  }
  return { value };
}

export function ShopManagementPanel({ token, canWrite, canReadAllCurrencies }: { token: string; canWrite: boolean; canReadAllCurrencies: boolean }) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<ShopItem[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const { draft, setDraft, select, begin, finish, acknowledge, edits, saving, frozen } = useEntityDrafts<ShopDraft>(shopDraft(emptyShopItem));

  const load = useCallback(async () => {
    try {
      const [shopResponse, currencyResponse] = await Promise.all([
        readItemCollection<ShopItem>("/api/v1/admin/shop/items", {}, token),
        readItemCollection<Currency>(canReadAllCurrencies ? "/api/v1/admin/economy/currencies" : "/api/v1/economy/currencies", {}, token),
      ]);
      setItems(shopResponse.items);
      setCurrencies(currencyResponse.items);
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.loadFailed")), t("admin.noticeTitle"), "danger");
    }
  }, [canReadAllCurrencies, t, token]);

  useInitialLoad(load, token);

  function selectItem(publicId: string) {
    const selected = items.find((item) => item.publicId === publicId);
    if (!selected) return;
    select(shopDraft(selected));
  }

  const parsed = parseConfig(draft);
  async function save() {
    if (!canWrite || !parsed.value) return;
    const { configText, ...item } = draft;
    if (!configText || parsed.invalid) return;
    if (!begin()) return;
    try {
      const payload = { ...withLocalizedPersistenceFields(item, items.find(row => row.publicId === draft.publicId)), config: parsed.value };
      const path = draft.publicId ? `/api/v1/admin/shop/items/${draft.publicId}` : "/api/v1/admin/shop/items";
      const saved = await apiRequest<ShopItem>(
        path,
        { method: draft.publicId ? "PUT" : "POST", body: JSON.stringify(payload) },
        token,
      );
      acknowledge(shopDraft(saved));
      await load();
      notifyAdmin(t("admin.community.shopItemSaved"), t("admin.noticeTitle"));
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      finish();
    }
  }

  return (
    <AdminPanel
      readOnly={!canWrite}
      title={t("admin.community.shopItems")}
      description={t("admin.community.shopItemsDescription")}
      action={
        <button
          className="button-secondary focus-ring"
          type="button"
          disabled={!canWrite}
          onClick={() => {
            select(shopDraft({ ...emptyShopItem, priceCurrency: currencies[0]?.code ?? "diamond" }));
          }}
        >
          {t("admin.community.newShopItem")}
        </button>
      }
    >
      {edits.size > 0 && <p role="status" className="mb-3 text-sm">● {t("admin.ai.localDraft")} · {edits.size}</p>}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <SelectionList
          emptyText={t("admin.community.noShopItems")}
          items={items.map((item) => ({
            id: item.publicId,
            title: translatedRecord(item.translations, locale, "name", item.name),
            subtitle: (edits.has(item.publicId) ? "● " : "") + `${item.code} / ${item.status}`,
          }))}
          selectedId={draft.publicId}
          onSelect={selectItem}
        />
        <fieldset key={draft.publicId} disabled={frozen} className="grid min-w-0 grid-cols-1 gap-4">
          <fieldset disabled={!canWrite} className="grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2">
            <Field label={t("admin.community.code")}>
              <input
                className="field font-mono"
                value={draft.code}
                onChange={(event) => setDraft({ ...draft, code: event.target.value })}
              />
            </Field>
            <Field label={t("admin.community.itemType")}>
              <select
                className="field"
                value={draft.itemType}
                onChange={event => {
                  const itemType = event.target.value as ShopItem["itemType"];
                  const configText = itemType === "profile_background" ? "{}" : JSON.stringify(heatDefaults, null, 2);
                  if (draft.configText !== "{}" && !window.confirm(t("admin.community.replaceConfig"))) return;
                  setDraft({ ...draft, itemType, configText });
                }}
              >
                <option value="profile_background">{t("admin.community.profileBackgroundItem")}</option>
                <option value="project_heat_boost">{t("admin.community.projectHeatBoostItem")}</option>
                <option value="server_heat_boost">{t("admin.community.serverHeatBoostItem")}</option>
              </select>
            </Field>
            <Field label={t("admin.community.icon")}>
              <CatalogResourceIconPicker
                fallbackName={translatedRecord(draft.translations, locale, "name", draft.name || draft.code)}
                token={token}
                value={draft.icon}
                onChange={(icon) => setDraft({ ...draft, icon })}
              />
            </Field>
            <Field label={t("admin.community.priceCurrency")}>
              <select
                className="field"
                value={draft.priceCurrency}
                onChange={(event) => setDraft({ ...draft, priceCurrency: event.target.value })}
              >
                {draft.priceCurrency && !currencies.some(currency => currency.code === draft.priceCurrency) ? <option value={draft.priceCurrency}>{draft.priceCurrency}</option> : null}
                {currencies.map((currency) => (
                  <option key={currency.publicId} value={currency.code}>
                    {translatedRecord(currency.translations, locale, "name", currency.name)} ({currency.code})
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("admin.community.priceAmount")}>
              <input
                className="field"
                min={0}
                type="number"
                value={draft.priceAmount}
                onChange={(event) => setDraft({ ...draft, priceAmount: numberValue(event.target.value) })}
              />
            </Field>
            <Field label={t("admin.community.purchasePermission")}>
              <input
                className="field font-mono"
                value={draft.purchasePermission}
                onChange={(event) => setDraft({ ...draft, purchasePermission: event.target.value })}
              />
            </Field>
            <Field label={t("admin.community.usePermission")}>
              <input
                className="field font-mono"
                value={draft.usePermission}
                onChange={(event) => setDraft({ ...draft, usePermission: event.target.value })}
              />
            </Field>
            <Field label={t("admin.community.status")}>
              <select
                className="field"
                value={draft.status}
                onChange={(event) => setDraft({ ...draft, status: event.target.value as ShopItem["status"] })}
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
          {draft.itemType === "profile_background" ? <p>{t("admin.community.profileConfig")}</p> :
            <div className="grid gap-2 md:grid-cols-3">
              {heatFields.map(name => <Field key={name} label={t("admin.community." + name)}>
                <input className="field" type="number" min={name === "power" ? 0 : 1} max={limits[name]} step={name === "power" ? "any" : 1}
                  disabled={!canWrite || (!!parsed.invalid && parsed.invalid !== name)}
                  aria-invalid={parsed.invalid === name}
                  value={Number(parsed.value?.[name] ?? heatDefaults[name])}
                  onChange={event => setDraft({ ...draft, configText: JSON.stringify({ ...JSON.parse(draft.configText), [name]: Number(event.target.value) }, null, 2) })} />
              </Field>)}
            </div>}
          <Field label={t("admin.community.itemConfig") + " · JSON"}>
            <textarea
              className="field min-h-28 font-mono text-xs"
              spellCheck={false}
              readOnly={!canWrite}
              value={draft.configText} aria-invalid={!!parsed.invalid}
              onChange={(event) => setDraft({ ...draft, configText: event.target.value })}
            />
          </Field>
          {parsed.invalid && <p role="alert">{t("admin.community.invalidJson")} · {parsed.invalid}</p>}
          <div className="flex justify-end">
            <button
              className="button-primary focus-ring"
              disabled={!canWrite || saving || !!parsed.invalid || !draft.code.trim() || !localizedPersistenceFields(draft.translations).name}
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

function cloneShopItem(item: ShopItem): ShopItem {
  return {
    ...item,
    translations: ensureBaseTranslation(item.translations, item.name, item.description),
    config: structuredCloneSafe(item.config),
  };
}
