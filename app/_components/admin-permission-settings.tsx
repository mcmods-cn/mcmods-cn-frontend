"use client";

import { IconButton } from "./ui/icon-button";
import { useAdminDirty } from "./admin-navigation";
import { LevelConflict } from "./admin-level-conflict";
import { changedLevels, sameLevels, saveLevels } from "../_lib/admin-level-settings";
import { ReactNode, useRef, useEffect, useEffectEvent, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import type { LevelConfig, RoleTrack } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, PermissionCatalog, PermissionDefaults, Role, cleanError, notifyAdminNotice } from "./admin-console-shared";

export function PermissionSettingsPanel({ catalog, token, canWrite, canReadLevels, canWriteLevels }: { catalog: PermissionCatalog; token: string; canWrite: boolean; canReadLevels: boolean; canWriteLevels: boolean }) {
  const { t } = useI18n();
  const [defaults, setDefaults] = useState<PermissionDefaults>({ registeredRole: "", bannedRole: "" });
  const [levelConfig, setLevelConfig] = useState<LevelConfig | null>(null);
  const [roleTracks, setRoleTracks] = useState<RoleTrack[]>([]);
  const [remoteLevels, setRemoteLevels] = useState<LevelConfig>();
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [savedDefaults, setSavedDefaults] = useState(defaults);
  const [savedLevels, setSavedLevels] = useState<LevelConfig | null>(null);
  const [receipt, setReceipt] = useState({ defaults: "", levels: "" });
  const lock = useRef(false);
  const duplicate = !!defaults.registeredRole && defaults.registeredRole === defaults.bannedRole;
  const defaultsChanged = defaults.registeredRole !== savedDefaults.registeredRole || defaults.bannedRole !== savedDefaults.bannedRole;
  const levelsChanged = savedLevels && levelConfig && !sameLevels(savedLevels, levelConfig);
  useAdminDirty(defaultsChanged || !!levelsChanged);
  const initialized = useEffectEvent(() => ready);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);

  const reportLoadError = useEffectEvent((error: unknown) => notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger"));
  useEffect(() => {
    if (initialized()) return;
    let cancelled = false;
    const controller = new AbortController();
    Promise.all([
      apiRequest<PermissionDefaults>("/api/v1/admin/permission-defaults", { signal: controller.signal }, token),
      canReadLevels ? apiRequest<LevelConfig>("/api/v1/admin/levels/config", { signal: controller.signal }, token) : null,
      apiRequest<RoleTrack[]>("/api/v1/admin/role-tracks", { signal: controller.signal }, token),
    ])
      .then(([nextDefaults, nextLevelConfig, nextRoleTracks]) => {
        if (cancelled) return;
        setSavedDefaults(nextDefaults); setSavedLevels(nextLevelConfig);
        setReady(true);
        setDefaults(nextDefaults);
        setLevelConfig(nextLevelConfig);
        setRoleTracks(nextRoleTracks);
        setLoadError("");
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(cleanError(error));
        reportLoadError(error);
        controller.abort();
      });
    return () => { cancelled = true; controller.abort(); };
  }, [canReadLevels, token, loadAttempt]);

  function selectLevelRoleTrack(code: string) {
    setReceipt(current => ({ ...current, levels: "" }));
    if (savedLevels?.roleTrackCode === code) { setLevelConfig(savedLevels); return; }
    const track = roleTracks.find((item) => item.code === code);
    if (!track) {
      setLevelConfig({ roleTrackCode: "", levelThresholds: [] });
      return;
    }
    const previous = levelConfig?.levelThresholds ?? [];
    let lastThreshold = -1;
    const levelThresholds = track.roles.map((_, index) => {
      let threshold = previous[index] ?? (index + 1) * 100;
      if (threshold <= lastThreshold) threshold = lastThreshold + 100;
      lastThreshold = threshold;
      return threshold;
    });
    setLevelConfig({ roleTrackCode: code, levelThresholds });
  }

  async function save(domain: "defaults" | "levels") {
    if (!ready || lock.current) return;
    lock.current = true;
    setSaving(true);
    try {
      if (domain === "levels" && !remoteLevels && canWriteLevels && levelsChanged && levelConfig && savedLevels) {
        const saved = await saveLevels(token, savedLevels, levelConfig, t("admin.ai.configConflict"));
        setLevelConfig(saved); setSavedLevels(saved);
      } else if (domain === "defaults" && canWrite && defaultsChanged && !duplicate) {
        const saved = await apiRequest<PermissionDefaults>("/api/v1/admin/permission-defaults", { method: "PUT", body: JSON.stringify({ registeredRole: defaults.registeredRole, bannedRole: defaults.bannedRole, expectedRevision: savedDefaults.revision ?? 0 }) }, token);
        setDefaults(saved); setSavedDefaults(saved);
      } else return;
      setReceipt(current => ({ ...current, [domain]: t("admin.permissionSettings.saved") }));
    } catch (error) {
      const remote = changedLevels(error);
      if (domain === "levels" && remote) { setRemoteLevels(remote); return; }
      const current = error instanceof ApiError && error.code === "SETTINGS_CHANGED"
        ? (error.details as { current?: PermissionDefaults })?.current : undefined;
      if (current && Number.isSafeInteger(current.revision)) {
        setDefaults({
          ...current,
          registeredRole: defaults.registeredRole === savedDefaults.registeredRole ? current.registeredRole : defaults.registeredRole,
          bannedRole: defaults.bannedRole === savedDefaults.bannedRole ? current.bannedRole : defaults.bannedRole,
        });
        setSavedDefaults(current);
      }
      setReceipt(previous => ({ ...previous, [domain]: current ? t("admin.ai.configConflict") : cleanError(error) }));
    } finally {
      setSaving(false); lock.current = false;
    }
  }

  const roleOptions = (roles: Role[], other: string) => <>{roles.map((role) => <option disabled={role.code === other} key={role.code} value={role.code}>{role.name || role.code} ({role.code})</option>)}</>;
  return (
    <PanelShell title={t("admin.permissionSettings.title")}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] pb-5">
        <p className="max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("admin.permissionSettings.description")}</p>
      </div>

      {!ready ? (
        <div className="pt-5">
          {loadError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-[var(--danger)]">
              <span>{loadError}</span>
              <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setLoadError(""); setLoadAttempt((current) => current + 1); }} />
            </div>
          ) : <p role="status" className="text-sm text-[var(--muted)]">{t("common.loading")}</p>}
        </div>
      ) : null}

      <section className="grid gap-4 border-b border-[var(--line)] py-5 md:grid-cols-2">
        <div className="md:col-span-2">
          <h3 className="font-black">{t("admin.permissionSettings.accountDefaults")}</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.permissionSettings.accountDefaultsDescription")}</p>
        </div>
        <PermissionRoleSelect
          label={t("admin.permissionSettings.registeredRole")}
          value={defaults.registeredRole}
          disabled={!ready || !canWrite || saving}
          onChange={registeredRole => { setDefaults({ ...defaults, registeredRole }); setReceipt({ ...receipt, defaults: "" }); }}
        >
          {roleOptions(catalog.roles, defaults.bannedRole)}
        </PermissionRoleSelect>
        <PermissionRoleSelect
          label={t("admin.permissionSettings.bannedRole")}
          value={defaults.bannedRole}
          disabled={!ready || !canWrite || saving}
          onChange={bannedRole => { setDefaults({ ...defaults, bannedRole }); setReceipt({ ...receipt, defaults: "" }); }}
        >
          {roleOptions(catalog.roles, defaults.registeredRole)}
        </PermissionRoleSelect>
        {duplicate && <p role="alert">{t("admin.permissionSettings.distinct")}</p>}
        <button className="button-primary focus-ring" type="button" disabled={!ready || saving || !canWrite || !defaultsChanged || duplicate} onClick={() => void save("defaults")}>
          {t("common.save")} · {t("admin.permissionSettings.accountDefaults")}
        </button>
        <p role="status">{receipt.defaults}</p>
      </section>

      {canReadLevels && <section className="grid gap-4 pt-5">
        <div>
          <h3 className="font-black">{t("admin.permissionSettings.levelRoleTrack")}</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.permissionSettings.levelRoleTrackDescription")}</p>
        </div>
        <label className="max-w-xl text-sm font-semibold">
          {t("admin.community.roleTrack")}
          <select
            className="field mt-2"
            disabled={!levelConfig || !!remoteLevels || !canWriteLevels || saving}
            value={levelConfig?.roleTrackCode ?? ""}
            onChange={(event) => selectLevelRoleTrack(event.target.value)}
          >
            <option value="">{t("admin.community.noRoleTrack")}</option>
            {roleTracks.map((track) => (
              <option key={track.code} value={track.code}>
                {track.name} ({track.code})
              </option>
            ))}
          </select>
        </label>
        {levelConfig && roleTracks.length === 0 ? (
          <p className="text-sm font-bold text-[var(--warning)]">{t("admin.permissionSettings.noRoleTracks")}</p>
        ) : null}
        {levelConfig && savedLevels && remoteLevels && <LevelConflict base={savedLevels} draft={levelConfig} current={remoteLevels} choose={next => {
          setSavedLevels(remoteLevels); setLevelConfig(next); setRemoteLevels(undefined);
        }} />}
        <button className="button-primary focus-ring w-fit" type="button" disabled={!ready || !!remoteLevels || saving || !canWriteLevels || !levelsChanged} onClick={() => void save("levels")}>
          {t("common.save")} · {t("admin.permissionSettings.levelRoleTrack")}
        </button>
        <p role="status">{receipt.levels}</p>
      </section>}
    </PanelShell>
  );
}

function PermissionRoleSelect({ label, value, disabled, onChange, children }: { label: string; value: string; disabled: boolean; onChange: (value: string) => void; children: ReactNode }) {
  const { t } = useI18n();
  return <label className="text-sm font-semibold">{label}<select className="field mt-2" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}><option value="">{t("admin.permissionSettings.noAutomaticRole")}</option>{children}</select></label>;
}
