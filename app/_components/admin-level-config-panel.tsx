"use client";

import { useCallback, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type LevelConfig, type RoleTrack } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { AdminPanel, PanelState, useInitialLoad, numberValue, updateAt, notifyAdmin } from "./admin-community-fields";

export function LevelConfigPanel({ token, canWrite, canReadTracks }: { token: string; canWrite: boolean; canReadTracks: boolean }) {
  const { t } = useI18n();
  const [config, setConfig] = useState<LevelConfig | null>(null);
  const [tracks, setTracks] = useState<RoleTrack[]>([]);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [nextConfig, nextTracks] = await Promise.all([
        apiRequest<LevelConfig>("/api/v1/admin/levels/config", {}, token),
        canReadTracks ? apiRequest<RoleTrack[]>("/api/v1/admin/role-tracks", {}, token) : [],
      ]);
      setConfig(nextConfig);
      setTracks(nextTracks);
    } catch (error) {
      setLoadError(apiErrorMessage(error, t, t("admin.community.loadFailed")));
    }
  }, [canReadTracks, t, token]);

  useInitialLoad(load, token);

  const selectedTrack = tracks.find((track) => track.code === config?.roleTrackCode);
  const roles = selectedTrack?.roles ?? config?.levelThresholds.map(() => "") ?? [];

  async function save() {
    if (!canWrite || !config) return;
    setSaving(true);
    try {
      const saved = await apiRequest<LevelConfig>(
        "/api/v1/admin/levels/config",
        { method: "PUT", body: JSON.stringify(config) },
        token,
      );
      setConfig(saved);
      notifyAdmin(t("admin.community.levelSaved"), t("admin.noticeTitle"));
    } catch (error) {
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  if (!config && loadError) return <PanelState><p role="alert">{loadError}</p><button type="button" className="button-secondary focus-ring" onClick={() => void load()}>{t("common.retry")}</button></PanelState>;
  if (!config) return <PanelState>{t("common.loading")}</PanelState>;

  return (
    <AdminPanel
      readOnly={!canWrite}
      title={t("admin.community.levelConfig")}
      description={t("admin.community.levelConfigDescription")}
      action={
        <button className="button-primary focus-ring" disabled={!canWrite || saving} type="button" onClick={() => void save()}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      }
    >
      <section className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
        <h3 className="font-black">{t("admin.community.roleTrack")}</h3>
        <p className="mt-2 font-mono text-sm">
          {selectedTrack ? `${selectedTrack.name} (${selectedTrack.code})` : config.roleTrackCode || t("admin.community.noRoleTrack")}
        </p>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("admin.community.roleTrackManagedInPermissionSettings")}</p>
      </section>
      {config.roleTrackCode ? (
        <div className="mt-6 overflow-hidden rounded-lg border border-[var(--line)]">
          <div className="grid grid-cols-[90px_minmax(180px,1fr)_minmax(160px,240px)] gap-3 bg-[var(--panel-subtle)] px-4 py-3 text-sm font-black">
            <span>{t("admin.community.level")}</span>
            <span>{t("admin.community.permissionGroup")}</span>
            <span>{t("admin.community.requiredExperience")}</span>
          </div>
          {roles.map((role, index) => (
            <div
              className="grid grid-cols-[90px_minmax(180px,1fr)_minmax(160px,240px)] items-center gap-3 border-t border-[var(--line)] px-4 py-3"
              key={role || index}
            >
              <strong>{index + 1}</strong>
              <span className="font-mono text-sm">{role || "—"}</span>
              <input
                aria-label={t("admin.community.requiredExperience")}
                className="field"
                min={0}
                type="number"
                readOnly={!canWrite}
                value={config.levelThresholds[index] ?? 0}
                onChange={(event) =>
                  setConfig({
                    ...config,
                    levelThresholds: updateAt(
                      roles.map((_, i) => config.levelThresholds[i] ?? 0),
                      index,
                      numberValue(event.target.value),
                    ),
                  })
                }
              />
            </div>
          ))}
        </div>
      ) : (
        <PanelState>{t("admin.community.selectRoleTrack")}</PanelState>
      )}
    </AdminPanel>
  );
}
