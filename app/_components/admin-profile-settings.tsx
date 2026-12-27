"use client";
import { useAdminDirty } from "./admin-navigation";
import { useState } from "react";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, cleanError, notifyAdminNotice } from "./admin-console-shared";

export function ProfileSettingsPanel({ initialConfig, token }: { initialConfig: { signatureMaxBytes: number }; token: string }) {
  const { t } = useI18n();
  const [signatureMaxBytes, setSignatureMaxBytes] = useState(initialConfig.signatureMaxBytes || 256);
  const [baseline, setBaseline] = useState(signatureMaxBytes);
  useAdminDirty(signatureMaxBytes !== baseline);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const result = await apiRequest<{ signatureMaxBytes: number }>(
        "/api/v1/admin/config/profile",
        { method: "PUT", body: JSON.stringify({ signatureMaxBytes }) },
        token,
      );
      setSignatureMaxBytes(result.signatureMaxBytes);
      setBaseline(result.signatureMaxBytes);
      notifyAdminNotice(t("admin.profileSettings.saved"));
    } catch (error) {
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PanelShell title={t("admin.profileSettings.title")}>
      <div className="grid max-w-3xl gap-5 md:grid-cols-[240px_1fr]">
        <div><h3 className="font-bold">{t("admin.profileSettings.signature")}</h3><p className="mt-1 text-sm text-[var(--muted)]">{t("admin.profileSettings.description")}</p></div>
        <div>
          <label className="text-sm font-semibold">{t("admin.profileSettings.signatureMaxBytes")}<input className="field mt-2" disabled={saving} min={1} max={4096} type="number" value={signatureMaxBytes} onChange={(event) => setSignatureMaxBytes(Number(event.target.value))} /></label>
          <p className="mt-2 text-xs text-[var(--muted)]">{t("admin.profileSettings.signatureMaxBytesHint")}</p>
          <button className="button-primary focus-ring mt-4" disabled={saving} type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
        </div>
      </div>
    </PanelShell>
  );
}
