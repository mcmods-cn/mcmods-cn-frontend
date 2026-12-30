"use client";
import { useAdminDirty } from "./admin-navigation";
import { IconButton } from "./ui/icon-button";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { apiRequest } from "../_lib/api";
import type { RoleTrack } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { PanelShell, PermissionCatalog, User, cleanError, localizedText, notifyAdminNotice } from "./admin-console-shared";

export function RoleTracksPanel({
  canWrite, canReadUsers, usersReady,
  catalog,
  token,
  users,
  refreshUsers,
}: {
  canWrite: boolean; canReadUsers: boolean; usersReady: boolean;
  catalog: PermissionCatalog;
  token: string;
  users: User[];
  refreshUsers: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [tracks, setTracks] = useState<RoleTrack[]>([]);
  const [selectedCode, setSelectedCode] = useState("");
  const [draft, setDraft] = useState<RoleTrack>({ code: "", name: "", description: "", roles: [] });
  const [baseline, setBaseline] = useState(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useAdminDirty(dirty);
  function switchTo(code: string) {
    if (saving || code === selectedCode || (dirty && !window.confirm(t("common.discardChangesConfirm")))) return;
    if (code) selectTrack(code);
    else newTrack();
  }
  const [chosenUser, setChosenUser] = useState<User>();
  const selectedUser = chosenUser?.id || "";
  const options = chosenUser && !users.some((item) => item.id === selectedUser) ? [chosenUser, ...users] : users;
  const [selectedTrack, setSelectedTrack] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const nextTracks = await apiRequest<RoleTrack[]>("/api/v1/admin/role-tracks", {}, token);
    setTracks(nextTracks);
  }, [token]);

  const reportLoadError = useEffectEvent((error: unknown) => notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger"));
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch(reportLoadError);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function selectTrack(code: string) {
    setSelectedCode(code);
    const track = tracks.find((item) => item.code === code);
    if (track) { setBaseline(track); setDraft(track); }
  }

  function newTrack() {
    setSelectedCode("");
    const empty = { code: "", name: "", description: "", roles: [] };
    setDraft(empty);
    setBaseline(empty);
  }

  async function saveTrack() {
    if (!canWrite) return;
    setSaving(true);
    try {
      const endpoint = selectedCode ? `/api/v1/admin/role-tracks/${encodeURIComponent(selectedCode)}` : "/api/v1/admin/role-tracks";
      const result = await apiRequest<RoleTrack>(endpoint, { method: selectedCode ? "PUT" : "POST", body: JSON.stringify(draft) }, token);
      setSelectedCode(result.code);
      setDraft(result);
      setBaseline(result);
      await load();
      notifyAdminNotice(t("admin.roleTracks.saved"));
    } catch (error) {
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  async function deleteTrack() {
    if (!canWrite || !selectedCode || !window.confirm(t("admin.roleTracks.deleteConfirm", { code: selectedCode }))) return;
    setSaving(true);
    try {
      await apiRequest(`/api/v1/admin/role-tracks/${encodeURIComponent(selectedCode)}`, { method: "DELETE" }, token);
      newTrack();
      await load();
      notifyAdminNotice(t("admin.roleTracks.deleted"));
    } catch (error) {
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  async function moveUser(direction: "upgrade" | "downgrade") {
    if (!canReadUsers || !usersReady || !canWrite || !selectedUser || !selectedTrack) return;
    setSaving(true);
    try {
      const result = await apiRequest<{ changed: boolean; roles: string[] }>(
        `/api/v1/admin/users/${selectedUser}/role-tracks/${encodeURIComponent(selectedTrack)}/${direction}`,
        { method: "POST" },
        token,
      );
      await refreshUsers();
      notifyAdminNotice(result.changed ? t("admin.roleTracks.userAdjusted") : t("admin.roleTracks.userUnaffected"));
    } catch (error) {
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  const roleCodes = new Set(catalog.roles.map(item => item.code));
  const roleOptions = catalog.roles.map(item => (
    <option key={item.code} value={item.code}>{localizedText(item, locale).name || item.code} ({item.code})</option>
  ));

  function updateRoleAt(index: number, role: string) {
    setDraft((current) => ({ ...current, roles: current.roles.map((item, itemIndex) => itemIndex === index ? role : item) }));
  }

  function moveRole(index: number, offset: number) {
    setDraft((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.roles.length) return current;
      const roles = [...current.roles];
      [roles[index], roles[target]] = [roles[target], roles[index]];
      return { ...current, roles };
    });
  }

  return (
    <PanelShell title={t("admin.roleTracks.title")}>
      <section className="grid min-w-0 grid-cols-1 gap-4 wrap-anywhere lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="min-w-0 border-[var(--line)] lg:border-r lg:pr-4">
          <button className="button-primary focus-ring mb-3 w-full" disabled={!canWrite || saving} type="button" onClick={() => switchTo("")}>{t("admin.roleTracks.newTrack")}</button>
          <div className="grid gap-1">
            {tracks.map((track) => (
              <button disabled={saving} key={track.code} className={`focus-ring rounded-md px-3 py-2 text-left ${selectedCode === track.code ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--panel-subtle)]"}`} type="button" aria-pressed={selectedCode === track.code} onClick={() => switchTo(track.code)}>
                <span className="block font-semibold">{track.name}</span><span className="block font-mono text-xs opacity-75">{track.code}</span>
              </button>
            ))}
            {tracks.length === 0 ? <p className="py-4 text-sm text-[var(--muted)]">{t("admin.roleTracks.noTracks")}</p> : null}
          </div>
        </aside>
        <fieldset className="min-w-0" disabled={!canWrite || saving}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-lg font-bold">{selectedCode ? t("admin.roleTracks.editTrack") : t("admin.roleTracks.newTrack")}</h3><p className="text-sm text-[var(--muted)]">{t("admin.roleTracks.orderHint")}</p></div>
            <div className="flex gap-2">
              {selectedCode ? <IconButton icon="trash" label={t("common.delete")} tone="danger" disabled={saving} onClick={() => void deleteTrack()} /> : null}
              <button className="button-primary focus-ring" disabled={saving} type="button" onClick={() => void saveTrack()}>{t("common.save")}</button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 items-end gap-4 md:grid-cols-2">
            <label className="text-sm font-semibold">{t("admin.roleTracks.code")}<input className="field font-mono" value={draft.code} onChange={(event) => setDraft((current) => ({ ...current, code: event.target.value }))} /></label>
            <label className="text-sm font-semibold">{t("admin.roleTracks.name")}<input className="field" value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} /></label>
            <label className="text-sm font-semibold md:col-span-2">{t("admin.description")}<textarea className="field min-h-20 resize-y" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} /></label>
          </div>
          <div className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-3"><h4 className="font-bold">{t("admin.roleTracks.orderedRoles")} · {draft.roles.length}</h4><button className="button-secondary focus-ring" type="button" disabled={draft.roles.length >= 256} onClick={() => setDraft((current) => ({ ...current, roles: [...current.roles, ""] }))}>{t("admin.roleTracks.addRole")}</button></div>
            <div role="region" aria-label={t("admin.roleTracks.orderedRoles")} tabIndex={0}
              className="focus-scroll mt-3 grid max-h-[55dvh] min-w-0 grid-cols-1 gap-1 overflow-auto tabular-nums">
              {draft.roles.map((role, index) => (
                <div key={index} className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] items-center gap-2 border-b border-[var(--line)] py-2 nth-[5n+1]:bg-[var(--panel-subtle)] sm:grid-cols-[2rem_minmax(0,1fr)_auto]">
                  <span className="text-center font-mono text-sm text-[var(--muted)]">{index + 1}</span>
                  <select className="field" aria-label={t("admin.roleTracks.selectRole") + " " + (index + 1)}
                    value={role} onChange={event => updateRoleAt(index, event.target.value)}>
                    <option value="">{t("admin.roleTracks.selectRole")}</option>
                    {role && !roleCodes.has(role) && <option value={role}>{role}</option>}
                    {roleOptions}
                  </select>
                  <div className="col-start-2 flex flex-wrap gap-2 sm:col-start-auto">
                    <IconButton icon="up" disabled={index === 0} label={t("admin.roleTracks.moveUp") + " · " + (index + 1)} onClick={() => moveRole(index, -1)} />
                    <IconButton icon="down" disabled={index === draft.roles.length - 1} label={t("admin.roleTracks.moveDown") + " · " + (index + 1)} onClick={() => moveRole(index, 1)} />
                    <IconButton icon="trash" tone="danger" label={t("common.delete") + " · " + (role || index + 1)} onClick={() => {
                      if (!role || window.confirm(t("admin.flow.remove", { code: role }))) setDraft(current => ({ ...current, roles: current.roles.filter((_, i) => i !== index) }));
                    }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {canReadUsers && <fieldset disabled={!usersReady} className="mt-6 min-w-0 border-t border-[var(--line)] pt-5">
            <h4 className="font-bold">{t("admin.roleTracks.quickAdjust")}</h4>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.roleTracks.quickAdjustDescription")}</p>
            <div className="mt-3 grid grid-cols-1 items-end gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
              <label>{t("admin.username")}<select name="user" className="field" value={selectedUser} onChange={(event) => setChosenUser(options.find((item) => item.id === event.target.value))}><option value="">{t("admin.roleTracks.selectUser")}</option>{options.map((item) => <option key={item.id} value={item.id}>{item.username} (UID {item.id})</option>)}</select></label>
              <label>{t("admin.roleTracks.selectTrack")}<select name="track" className="field" value={selectedTrack} onChange={(event) => setSelectedTrack(event.target.value)}><option value="">{t("admin.roleTracks.selectTrack")}</option>{tracks.map((track) => <option key={track.code} value={track.code}>{track.name}</option>)}</select></label>
              <button className="button-primary focus-ring" disabled={saving || !selectedUser || !selectedTrack} type="button" onClick={() => void moveUser("upgrade")}>{t("admin.roleTracks.upgrade")}</button>
              <button className="button-secondary focus-ring" disabled={saving || !selectedUser || !selectedTrack} type="button" onClick={() => void moveUser("downgrade")}>{t("admin.roleTracks.downgrade")}</button>
            </div>
          </fieldset>}
        </fieldset>
      </section>
    </PanelShell>
  );
}
