"use client";

import { readItemCollection } from "../_lib/collection-api";
import { useCallback, useState } from "react";
import { useEntityDrafts } from "./admin-entity-drafts";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type Currency, translatedRecord } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { CatalogResourceIconPicker } from "./catalog-resource-icon";
import { AdminPanel, Field, SelectionList, useInitialLoad, numberValue, notifyAdmin } from "./admin-community-fields";
import { LocalizedFieldsEditor, localizedPersistenceFields, withLocalizedPersistenceFields, ensureBaseTranslation } from "./admin-community-localization";

const emptyCurrency: Currency = {
  publicId: "",
  code: "",
  name: "",
  description: "",
  icon: "",
  translations: {},
  transferTaxBps: 0,
  status: "active",
  displayOrder: 0,
};

export function CurrencyManagementPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<Currency[]>([]);
  const { draft, setDraft, select, begin, finish, acknowledge, edits, saving, frozen } = useEntityDrafts<Currency>({ ...emptyCurrency });

  const load = useCallback(async () => {
    try {
      const response = await readItemCollection<Currency>("/api/v1/admin/economy/currencies", {}, token);
      setItems(response.items);
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.loadFailed")), t("admin.noticeTitle"), "danger");
    }
  }, [t, token]);

  useInitialLoad(load, token);

  async function save() {
    if (!canWrite) return;
    if (!begin()) return;
    try {
      const payload = withLocalizedPersistenceFields(draft, items.find(item => item.publicId === draft.publicId));
      const path = draft.publicId
        ? `/api/v1/admin/economy/currencies/${draft.publicId}`
        : "/api/v1/admin/economy/currencies";
      const saved = await apiRequest<Currency>(
        path,
        { method: draft.publicId ? "PUT" : "POST", body: JSON.stringify(payload) },
        token,
      );
      acknowledge(cloneCurrency(saved));
      await load();
      notifyAdmin(t("admin.community.currencySaved"), t("admin.noticeTitle"));
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      finish();
    }
  }

  return (
    <AdminPanel
      readOnly={!canWrite}
      title={t("admin.community.currencies")}
      description={t("admin.community.currenciesDescription")}
      action={
        <button className="button-secondary focus-ring" disabled={!canWrite} type="button" onClick={() => select({ ...emptyCurrency })}>
          {t("admin.community.newCurrency")}
        </button>
      }
    >
      {edits.size > 0 && <p role="status" className="mb-3 text-sm">● {t("admin.ai.localDraft")} · {edits.size}</p>}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <SelectionList
          emptyText={t("admin.community.noCurrencies")}
          items={items.map((item) => ({
            id: item.publicId,
            title: translatedRecord(item.translations, locale, "name", item.name),
            subtitle: (edits.has(item.publicId) ? "● " : "") + `${item.code} / ${item.status}`,
          }))}
          selectedId={draft.publicId}
          onSelect={(publicId) => {
            const selected = items.find((item) => item.publicId === publicId);
            if (selected) select(cloneCurrency(selected));
          }}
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
            <Field label={t("admin.community.icon")}>
              <CatalogResourceIconPicker
                fallbackName={translatedRecord(draft.translations, locale, "name", draft.name || draft.code)}
                token={token}
                value={draft.icon}
                onChange={(icon) => setDraft({ ...draft, icon })}
              />
            </Field>
            <Field label={t("admin.community.status")}>
              <select
                className="field"
                value={draft.status}
                onChange={(event) => setDraft({ ...draft, status: event.target.value as Currency["status"] })}
              >
                <option value="active">{t("admin.active")}</option>
                <option value="disabled">{t("admin.disabled")}</option>
              </select>
            </Field>
            <Field label={t("admin.community.transferTaxBps")}>
              <input
                className="field"
                min={0}
                max={10000}
                type="number"
                value={draft.transferTaxBps}
                onChange={(event) => setDraft({ ...draft, transferTaxBps: numberValue(event.target.value) })}
              />
            </Field>
            <Field label={t("admin.community.displayOrder")}>
              <input
                className="field"
                type="number"
                value={draft.displayOrder}
                onChange={(event) => setDraft({ ...draft, displayOrder: numberValue(event.target.value) })}
              />
            </Field>
          </fieldset>
          <LocalizedFieldsEditor
            readOnly={!canWrite}
            translations={draft.translations}
            onChange={(translations) => setDraft({ ...draft, translations })}
          />
          <div className="flex justify-end">
            <button
              className="button-primary focus-ring"
              disabled={!canWrite || saving || !draft.code.trim() || !localizedPersistenceFields(draft.translations).name}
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

function cloneCurrency(item: Currency): Currency {
  return {
    ...item,
    translations: ensureBaseTranslation(item.translations, item.name, item.description),
  };
}
