"use client";

import { IconButton } from "./ui/icon-button";
import { useAdminDirty } from "./admin-navigation";

import { invalidThreshold, minimumThreshold } from "../_lib/level-edit.mts";
import { LevelConflict } from "./admin-level-conflict";
import { changedLevels, sameLevels, saveLevels } from "../_lib/admin-level-settings";
import { useCallback, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type LevelConfig, type RoleTrack } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { AdminPanel, PanelState, useInitialLoad, numberValue, updateAt, notifyAdmin } from "./admin-community-fields";

export function LevelConfigPanel({ token, canWrite, canReadTracks }: { token: string; canWrite: boolean; canReadTracks: boolean }) {
  const { t } = useI18n();
  const [config, setConfig] = useState<LevelConfig | null>(null);
  const [base, setBase] = useState<LevelConfig | null>(null);
  useAdminDirty(!!config && !!base && !sameLevels(base, config));
  const form = useRef<HTMLFieldSetElement>(null);
  const [tracks, setTracks] = useState<RoleTrack[]>([]);
  const [loadError, setLoadError] = useState("");
  const [remoteLevels, setRemoteLevels] = useState<LevelConfig>();
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [nextConfig, nextTracks] = await Promise.all([
        apiRequest<LevelConfig>("/api/v1/admin/levels/config", {}, token),
        canReadTracks ? apiRequest<RoleTrack[]>("/api/v1/admin/role-tracks", {}, token) : [],
      ]);
      setBase(nextConfig); setConfig(nextConfig);
      setTracks(nextTracks);
    } catch (error) {
      setLoadError(apiErrorMessage(error, t, t("admin.community.loadFailed")));
    }
  }, [canReadTracks, t, token]);

  useInitialLoad(load, token);

  const selectedTrack = tracks.find((track) => track.code === config?.roleTrackCode);
  const roles = selectedTrack?.roles ?? config?.levelThresholds.map(() => "") ?? [];
  const thresholds = roles.map((_, i) => config?.levelThresholds[i] ?? 0);
  const invalid = invalidThreshold(thresholds);

  async function save() {
    if (!canWrite || remoteLevels || saving || !config || !base || sameLevels(config, base)) return;
    if (invalid >= 0) {
      form.current?.querySelectorAll("input")[invalid]?.focus();
      return;
    }
    setLoadError("");
    setSaving(true);
    try {
      const saved = await saveLevels(token, base, config, t("admin.ai.configConflict"));
      setBase(saved);
      setConfig(saved);
      notifyAdmin(t("admin.community.levelSaved"), t("admin.noticeTitle"));
    } catch (error) {
      const current = changedLevels(error);
      if (current) { setRemoteLevels(current); return; }
      notifyAdmin(apiErrorMessage(error, t, t("admin.community.saveFailed")), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  if (!config && loadError) return <PanelState><p role="alert">{loadError}</p><IconButton icon="refresh" label={t("common.retry")} onClick={() => void load()} /></PanelState>;
  if (!config) return <PanelState>{t("common.loading")}</PanelState>;

  return (
    <AdminPanel
      readOnly={!canWrite}
      title={t("admin.community.levelConfig")}
      description={t("admin.community.levelConfigDescription")}
      action={
        <button className="button-primary focus-ring" disabled={!canWrite || !!remoteLevels || saving || !base || sameLevels(base, config)} type="button" onClick={() => void save()}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      }
    >
      {base && remoteLevels && <LevelConflict base={base} draft={config} current={remoteLevels} choose={next => {
        setBase(remoteLevels); setConfig(next); setRemoteLevels(undefined);
      }} />}
      <fieldset className="min-w-0 wrap-anywhere" disabled={saving || !!remoteLevels || !canWrite} ref={form}>
        {loadError && <p role="alert">{loadError}</p>}
        <section className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
          <h3 className="font-black">{t("admin.community.roleTrack")}</h3>
          <p className="mt-2 font-mono text-sm">
            {selectedTrack ? `${selectedTrack.name} (${selectedTrack.code})` : config.roleTrackCode || t("admin.community.noRoleTrack")}
          </p>
          <p className="mt-2 text-sm text-[var(--muted)]">{t("admin.community.roleTrackManagedInPermissionSettings")}</p>
        </section>
        {config.roleTrackCode ? (
          <>
            {invalid >= 0 && <p role="alert" id="threshold-error" className="mt-3 text-sm text-[var(--danger)]">
              Lv.{invalid + 1} · {t("admin.permissionSettings.threshold")}
            </p>}
            <div role="region" aria-label={t("admin.community.levelConfig")} tabIndex={0}
              className="focus-scroll mt-4 max-h-[55dvh] min-w-0 overflow-auto rounded-lg border border-[var(--line)] tabular-nums md:pt-0">
              <div className="sticky top-0 z-10 hidden md:grid md:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)] gap-3 bg-[var(--panel-subtle)] px-4 py-3 text-sm font-black">
                <span>{t("admin.community.level")}</span>
                <span>{t("admin.community.permissionGroup")}</span>
                <span>{t("admin.community.requiredExperience")}</span>
              </div>
              {roles.map((role, index) => (
                <div
                  className={`grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-2 border-t border-[var(--line)] px-3 py-2 md:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)] md:gap-3 md:px-4 ${index % 5 === 0 ? "bg-[var(--panel-subtle)]" : ""}`}
                  key={role || index}
                >
                  <strong className="text-sm text-[var(--accent)]">Lv.{index + 1}</strong>
                  <span className="font-mono text-sm">{role || "—"}</span>
                  <label className="col-span-2 min-w-0 md:col-span-1">
                    <span className="md:sr-only">{t("admin.community.requiredExperience")}</span>
                    <input
                      aria-label={`${t("admin.community.requiredExperience")} · Lv.${index + 1}`}
                      aria-invalid={invalid === index || undefined}
                      aria-describedby={invalid === index ? "threshold-error" : undefined}
                      className="field tabular-nums"
                      min={minimumThreshold(thresholds, index)} step={1} inputMode="numeric"
                      type="number"
                      readOnly={!canWrite}
                      value={thresholds[index]}
                      onChange={(event) =>
                        setConfig({
                          ...config,
                          levelThresholds: updateAt(thresholds, index, numberValue(event.target.value)),
                        })
                      }
                    />
                  </label>
                </div>
              ))}
            </div>
          </>
        ) : (
          <PanelState>{t("admin.community.selectRoleTrack")}</PanelState>
        )}
      </fieldset>
    </AdminPanel>
  );
}
