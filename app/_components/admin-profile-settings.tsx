"use client";
import { useAdminDirty } from "./admin-navigation";
import { useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, cleanError, notifyAdminNotice } from "./admin-console-shared";

export function ProfileSettingsPanel({ initialConfig, token }: { initialConfig: { signatureMaxBytes: number; revision?: number }; token: string }) {
  const { t } = useI18n();
  const [signatureMaxBytes, setSignatureMaxBytes] = useState(initialConfig.signatureMaxBytes || 256);
  const [revision, setRevision] = useState(initialConfig.revision ?? 0);
  const [baseline, setBaseline] = useState(signatureMaxBytes);
  useAdminDirty(signatureMaxBytes !== baseline);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const result = await apiRequest<{ signatureMaxBytes: number; revision?: number }>(
        "/api/v1/admin/config/profile",
        { method: "PUT", body: JSON.stringify({ signatureMaxBytes, expectedRevision: revision }) },
        token,
      );
      setSignatureMaxBytes(result.signatureMaxBytes);
      setRevision(result.revision ?? 0);
      setBaseline(result.signatureMaxBytes);
      notifyAdminNotice(t("admin.profileSettings.saved"));
    } catch (error) {
      const current = error instanceof ApiError && error.code === "SETTINGS_CHANGED"
        ? (error.details as { current?: typeof initialConfig })?.current : undefined;
      if (current && Number.isSafeInteger(current.revision)) {
        setRevision(current.revision!);
        setBaseline(current.signatureMaxBytes);
        if (signatureMaxBytes === baseline) setSignatureMaxBytes(current.signatureMaxBytes);
      }
      notifyAdminNotice(current ? t("admin.ai.configConflict") : cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PanelShell title={t("admin.profileSettings.title")}>
      <div className="grid max-w-3xl grid-cols-1 gap-5 md:grid-cols-2">
        <div><h3 className="font-bold">{t("admin.profileSettings.signature")}</h3><p className="mt-1 text-sm text-[var(--muted)]">{t("admin.profileSettings.description")}</p></div>
        <div className="grid min-w-0 grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <label className="text-sm font-semibold">{t("admin.profileSettings.signatureMaxBytes")}<input className="field" aria-describedby="signature-limit" disabled={saving} min={1} max={4096} type="number" value={signatureMaxBytes} onChange={(event) => setSignatureMaxBytes(Number(event.target.value))} /></label>
          <button className="button-primary" disabled={saving} type="button" onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
          <p id="signature-limit" className="col-span-full text-xs text-[var(--muted)]">{t("admin.profileSettings.signatureMaxBytesHint")}</p>
        </div>
      </div>
    </PanelShell>
  );
}
