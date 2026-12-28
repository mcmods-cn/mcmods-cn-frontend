"use client";

import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { updateLocation } from "../_lib/page-location.mts";
import { useSearchParams } from "next/navigation";
import { PasswordInput } from "./ui/password-input";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { hasPermission, type AuthUser } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import {
  createPlayerProfile,
  deleteLauncherCredential,
  deleteLauncherSession,
  deletePlayerProfile,
  LauncherSession,
  launcherServiceURL,
  loadLauncherSessions,
  loadMyPlayerProfiles,
  loadSkinService,
  loadWardrobe,
  PlayerProfile,
  removeFromWardrobe,
  saveLauncherCredential,
  SkinServiceInfo,
  SkinTexture,
  skinTextureURL,
  SkinVisibility,
  updatePlayerProfile,
  updatePlayerTextures,
} from "../_lib/skin-api";
import { notifySite } from "../_lib/site-notice";
import { SkinPreview2D } from "./skin-preview";
import { useSlidingIndicator } from "./ui/use-sliding-indicator";

const SkinViewerCanvas = dynamic(
  () => import("@/components/minecraft-skin/SkinViewerCanvas").then((module) => module.SkinViewerCanvas),
  { ssr: false },
);

const playerProfileNamePattern = /^[A-Za-z0-9_]{3,16}$/;

type Fields = Pick<PlayerProfile, "name" | "bio" | "visibility" | "isDefault"> & { skinId: string; capeId: string };
type Changes = { base: Partial<Fields>; patch: Partial<Fields> };
const slots = ["skinId", "capeId"] as const;
const info = ["name", "bio", "visibility", "isDefault"] as const;

function profileFields(profile: PlayerProfile | null): Fields {
  return {
    name: profile?.name ?? "", bio: profile?.bio ?? "", visibility: profile?.visibility ?? "private",
    isDefault: !!profile?.isDefault, skinId: profile?.skin?.publicId ?? "", capeId: profile?.cape?.publicId ?? "",
  };
}

function reconcileEdits(changes: Record<string, Changes>, profiles: PlayerProfile[]) {
  const next: Record<string, Changes> = {};
  for (const profile of profiles) {
    const edits = changes[profile.publicId];
    if (!edits) continue;
    const saved = profileFields(profile);
    const remaining = forgetFields(edits, [...info, ...slots].filter(key => edits.patch[key] === saved[key]));
    if (Object.keys(remaining.patch).length) next[profile.publicId] = remaining;
  }
  return next;
}

function forgetFields(changes: Changes, keys: ReadonlyArray<keyof Fields>) {
  const base = { ...changes.base };
  const patch = { ...changes.patch };
  for (const key of keys) { delete base[key]; delete patch[key]; }
  return { base, patch };
}

export function UserPlayerProfilesPanel({ user, token }: { user: AuthUser; token: string }) {
  const canAdd = hasPermission(user, "skin.profile.create");
  const canWrite = hasPermission(user, "skin.profile.write");
  const canSetCredential = hasPermission(user, "skin.launcher.login");
  const { locale, t } = useI18n();
  const bioId = useId();
  const [service, setService] = useState<SkinServiceInfo | null>(null);
  const [profiles, setProfiles] = useState<PlayerProfile[]>([]);
  const [wardrobe, setWardrobe] = useState<SkinTexture[]>([]);
  const [wardrobeTotal, setWardrobeTotal] = useState(0);
  const [wardrobeHasMore, setWardrobeHasMore] = useState(false);
  const [wardrobeNextCursor, setWardrobeNextCursor] = useState("");
  const [sessions, setSessions] = useState<LauncherSession[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [newProfileName, setNewProfileName] = useState("");
  const [visibility, setVisibility] = useState<SkinVisibility>("private");
  const [changes, setChanges] = useState<Record<string, Changes>>({});
  const search = useSearchParams();
  const panel = ["wardrobe", "launcher"].find(v => v === search.get("playerTab")) ?? "profiles";
  const setPanel = (id: string) => updateLocation({ playerTab: id });
  const tabs = useRef<HTMLElement>(null);
  useSlidingIndicator(tabs, panel, 3);
  const selected = profiles.find(profile => profile.publicId === selectedId) ?? null;
  const saved = profileFields(selected);
  const edits = changes[selectedId] ?? { base: {}, patch: {} };
  const draft = { ...saved, ...edits.patch };
  const { skinId, capeId } = draft;
  const dirty = (key: keyof Fields) => draft[key] !== saved[key];
  const conflicts = [...info, ...slots].filter(key => dirty(key) && saved[key] !== edits.base[key]);
  const dirtyTextures = slots.some(dirty);
  const dirtyInfo = info.some(dirty);

  function changeField<K extends keyof Fields>(key: K, value: Fields[K]) {
    setChanges(current => {
      const entry = current[selectedId] ?? { base: {}, patch: {} };
      return { ...current, [selectedId]: value === saved[key] ? forgetFields(entry, [key]) : {
        base: { ...entry.base, [key]: entry.base[key] ?? saved[key] }, patch: { ...entry.patch, [key]: value },
      } };
    });
  }

  function resetFields(keys: ReadonlyArray<keyof Fields>) {
    setChanges(current => ({ ...current, [selectedId]: forgetFields(edits, keys) }));
  }

  const [launcherPassword, setLauncherPassword] = useState("");
  const passwordId = useId();
  const [showPassword, setShowPassword] = useState(false);
  type Part = "service" | "profiles" | "wardrobe" | "sessions";
  const [errors, setErrors] = useState<Partial<Record<Part, ReadFailure>>>({});
  const [pendingReads, setPendingReads] = useState<Partial<Record<Part, boolean>>>({});
  const loading = !!pendingReads.profiles;
  const requests = useRef(new Map<Part, AbortController>());
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState("");
  const [readable, setReadable] = useState({ service: false, profiles: false, wardrobe: false, sessions: false });
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const validBio = Array.from(draft.bio.trim()).length <= 500;
  const passwordBytes = new TextEncoder().encode(launcherPassword).length;
  const validPassword = passwordBytes >= 12 && passwordBytes <= 256;
  const canCreate = canAdd && readable.profiles && readable.service && (!service?.profileLimit || profiles.length < service.profileLimit) && playerProfileNamePattern.test(newProfileName.trim());
  const inFlight = useRef(false);
  const load = useCallback((only?: Part) => {
    const read = async <T,>(part: Part, fetch: (signal: AbortSignal) => Promise<T>, commit: (value: T) => void) => {
      if (only && only !== part) return;
      requests.current.get(part)?.abort();
      const controller = new AbortController();
      requests.current.set(part, controller);
      const current = () => alive.current && requests.current.get(part) === controller && !controller.signal.aborted;
      setPendingReads(old => ({ ...old, [part]: true }));
      setErrors(old => ({ ...old, [part]: undefined }));
      try {
        const value = await fetch(AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]));
        if (!current()) return;
        commit(value);
        setReadable(old => ({ ...old, [part]: true }));
      } catch (reason) {
        if (!current()) return;
        setReadable(old => ({ ...old, [part]: false }));
        setErrors(old => ({ ...old, [part]: readFailure(reason) }));
      } finally {
        if (current()) {
          requests.current.delete(part);
          setPendingReads(old => ({ ...old, [part]: false }));
        }
      }
    };
    return Promise.all([
      read("service", signal => loadSkinService(token, signal), setService),
      read("profiles", signal => loadMyPlayerProfiles(token, signal), values => {
        setProfiles(values);
        setChanges(current => reconcileEdits(current, values));
        setSelectedId(current => values.some(item => item.publicId === current) ? current : values[0]?.publicId || "");
      }),
      read("wardrobe", signal => loadWardrobe(token, { limit: 12 }, signal), page => {
        setWardrobe(page.items);
        setWardrobeTotal(page.total);
        setWardrobeHasMore(page.hasMore);
        setWardrobeNextCursor(page.nextCursor);
      }),
      read("sessions", signal => loadLauncherSessions(token, signal), setSessions),
    ]);
  }, [token]);

  const initialLoad = useEffectEvent(() => { if (!inFlight.current) setBusy(""); void load(); });
  useEffect(() => {
    const active = requests.current;
    const timer = window.setTimeout(initialLoad, 0);
    return () => {
      window.clearTimeout(timer);
      active.forEach(controller => controller.abort());
      active.clear();
    };
  }, [token]);

  const skins = wardrobeTextureOptions(wardrobe, selected?.skin, "skin");
  const capes = wardrobeTextureOptions(wardrobe, selected?.cape, "cape");

  const previewSkin = skins.find(item => item.publicId === skinId);
  const previewCape = capes.find(item => item.publicId === capeId);
  const missingTexture = !!((skinId && !previewSkin) || (capeId && !previewCape));

  async function refreshSessions() {
    setSessions([]);
    setReadable(current => ({ ...current, sessions: false }));
    await load("sessions");
  }

  async function loadMoreWardrobe() {
    if (pendingReads.wardrobe || !wardrobeHasMore || !wardrobeNextCursor || busy || inFlight.current) return;
    inFlight.current = true;
    setBusy("wardrobe:more");
    try {
      const controller = new AbortController();
      requests.current.get("wardrobe")?.abort();
      requests.current.set("wardrobe", controller);
      const page = await loadWardrobe(token, { limit: 12, cursor: wardrobeNextCursor }, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]));
      if (!alive.current || controller.signal.aborted) return;
      setWardrobe((items) => {
        const byID = new Map(items.map((item) => [item.publicId, item]));
        for (const item of page.items) byID.set(item.publicId, item);
        return [...byID.values()];
      });
      setWardrobeTotal(page.total);
      setWardrobeHasMore(page.hasMore);
      setWardrobeNextCursor(page.nextCursor);
    } catch (reason) {
      if (!alive.current) return;
      notifySite(errorMessage(reason, t("skins.profileLoadFailed")), t("skins.wardrobe"), "danger");
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function createProfile() {
    if (busy || inFlight.current || !canCreate) return;
    inFlight.current = true;
    setBusy("create");
    try {
      const created = await createPlayerProfile({ name: newProfileName.trim(), visibility }, token);
      if (!alive.current) return;
      setProfiles((items) => [...items, created]);
      setSelectedId(created.publicId);
      setNewProfileName("");
      notifySite(t("skins.profileCreated"), created.name, "success");
    } catch (reason) {
      if (!alive.current) return;
      notifySite(errorMessage(reason, t("skins.createFailed")), t("skins.playerProfiles"), "danger");
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function saveProfile() {
    if (!canWrite || busy || inFlight.current || !selected || !dirtyInfo || conflicts.length || !validBio || !playerProfileNamePattern.test(draft.name.trim())) return;
    inFlight.current = true;
    setBusy("profile");
    try {
      const updated = await updatePlayerProfile(selected.publicId, {
        name: dirty("name") ? draft.name.trim() : undefined,
        bio: dirty("bio") ? draft.bio : undefined,
        isDefault: dirty("isDefault") ? draft.isDefault : undefined,
        visibility: dirty("visibility") ? draft.visibility : undefined,
      }, token);
      if (!alive.current) return;
      replaceProfile(updated);
      resetFields(info);
      if (!updated.isDefault && selected.isDefault) await reloadProfiles();
      if (!alive.current) return;
      notifySite(t("skins.profileSaved"), updated.name, "success");
    } catch (reason) {
      if (!alive.current) return;
      notifySite(errorMessage(reason, t("skins.saveFailed")), selected.name, "danger");
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function saveTextures() {
    if (!canWrite || !selected || !dirtyTextures || missingTexture || conflicts.length || busy || inFlight.current) return;
    inFlight.current = true;
    setBusy("textures");
    try {
      const updated = await updatePlayerTextures(selected.publicId, {
        skinPublicId: dirty("skinId") ? skinId || null : undefined,
        capePublicId: dirty("capeId") ? capeId || null : undefined,
      }, token);
      if (!alive.current) return;
      replaceProfile(updated);
      resetFields(slots);
      notifySite(t("skins.textureAssignmentSaved"), updated.name, "success");
    } catch (reason) {
      if (!alive.current) return;
      notifySite(errorMessage(reason, t("skins.saveFailed")), selected.name, "danger");
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function removeProfile() {
    if (!canWrite || busy || inFlight.current || !selected || !window.confirm(t("skins.deleteProfileConfirm", { name: selected.name }))) return;
    inFlight.current = true;
    setBusy("delete-profile");
    try {
      await deletePlayerProfile(selected.publicId, token);
      if (!alive.current) return;
      const remaining = profiles.filter((item) => item.publicId !== selected.publicId);
      setProfiles(remaining);
      setSelectedId(remaining[0]?.publicId || "");
      resetFields([...slots, ...info]);
      await refreshSessions();
      if (selected.isDefault && remaining.length) await reloadProfiles();
      if (!alive.current) return;
      notifySite(t("skins.profileDeleted"), selected.name, "success");
    } catch (reason) {
      if (!alive.current) return;
      notifySite(errorMessage(reason, t("skins.deleteFailed")), selected.name, "danger");
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function removeWardrobeItem(texture: SkinTexture) {
    if (busy || inFlight.current || !window.confirm(t("skins.removeWardrobeConfirm", { name: texture.name }))) return;
    inFlight.current = true;
    setBusy(`wardrobe:${texture.publicId}`);
    try {
      await removeFromWardrobe(texture.publicId, token);
      if (!alive.current) return;
      setWardrobe((items) => items.filter((item) => item.publicId !== texture.publicId));
      const slot = texture.kind === "skin" ? "skinId" : "capeId";
      if (Object.values(changes).some(entry => entry.patch[slot] === texture.publicId)) {
        setChanges(current => Object.fromEntries(Object.entries(current).map(([id, entry]) =>
          [id, entry.patch[slot] === texture.publicId ? forgetFields(entry, [slot]) : entry])));
        setMessage(t("social.textureRemoved"));
      }
      setWardrobeTotal((total) => Math.max(0, total - 1));
      notifySite(t("skins.wardrobeRemoved"), texture.name, "success");
    } catch (reason) {
      if (!alive.current) return;
      notifySite(errorMessage(reason, t("skins.actionFailed")), texture.name, "danger");
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function updateCredential() {
    if (!canSetCredential || busy || inFlight.current) return;
    if (service?.enabled !== true) {
      setMessage(t("skins.launcherServiceUnavailable"));
      return;
    }
    if (!validPassword) {
      setMessage(t("skins.launcherPasswordHint"));
      return;
    }
    inFlight.current = true;
    setBusy("credential");
    try {
      const result = await saveLauncherCredential(launcherPassword, token);
      if (!alive.current) return;
      setService((current) => current ? {
        ...current,
        launcher: {
          ...current.launcher,
          enabled: result.enabled ?? true,
          accountUuid: result.accountUuid || current.launcher?.accountUuid,
        },
      } : current);
      setLauncherPassword("");
      setShowPassword(false);
      setMessage(t("skins.credentialSaved") + " " + t("social.revoked"));
      await refreshSessions();
      notifySite(t("skins.credentialSaved"), t("skins.launcherLogin"), "success");
    } catch (reason) {
      if (!alive.current) return;
      setMessage(errorMessage(reason, t("skins.saveFailed")));
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function revokeCredential() {
    if (busy || inFlight.current || !window.confirm(t("skins.revokeCredentialConfirm"))) return;
    inFlight.current = true;
    setBusy("revoke-credential");
    try {
      await deleteLauncherCredential(token);
      if (!alive.current) return;
      setService((current) => current ? {
        ...current,
        launcher: { ...current.launcher, enabled: false },
      } : current);
      setSessions([]);
      setMessage(t("skins.credentialRevoked"));
    } catch (reason) {
      if (!alive.current) return;
      setMessage(errorMessage(reason, t("skins.deleteFailed")));
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function revokeSession(session: LauncherSession) {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(`session:${session.id}`);
    try {
      await deleteLauncherSession(session.id, token);
      if (!alive.current) return;
      setSessions((items) => items.filter((item) => String(item.id) !== String(session.id)));
    } catch (reason) {
      if (!alive.current) return;
      setMessage(errorMessage(reason, t("skins.deleteFailed")));
    } finally {
      inFlight.current = false;
      setBusy("");
    }
  }

  async function reloadProfiles() {
    await load("profiles");
  }

  function replaceProfile(updated: PlayerProfile) {
    setProfiles(items => items.map(item => item.publicId === updated.publicId ? updated : updated.isDefault && item.isDefault ? { ...item, isDefault: false } : item));
  }

  async function copyValue(kind: "root" | "authlib", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      if (!alive.current) return;
      setCopied(kind);
      window.setTimeout(() => setCopied((current) => current === kind ? "" : current), 1600);
    } catch {
      setMessage(t("skins.copyFailed"));
    }
  }

  const apiRoot = launcherServiceURL(service);
  const launcherServiceEnabled = service?.enabled === true;
  const authlibValue = `authlib-injector:yggdrasil-server:${encodeURIComponent(apiRoot)}`;

  return (
    <fieldset className="grid min-w-0 gap-4" disabled={Boolean(busy)}>
      <nav className="project-tabs flex flex-wrap gap-2" ref={tabs} aria-label={t("skins.playerProfiles")}>
        {Object.entries({ profiles: "skins.playerProfiles", wardrobe: "skins.wardrobe", launcher: "skins.launcherLogin" }).map(([id, label]) =>
          <button key={id} type="button" className="button-secondary focus-ring" aria-pressed={panel === id} onClick={() => setPanel(id)}>{t(label)}</button>)}
      </nav>
      {(["service", "profiles", "wardrobe", "sessions"] as const).map(part => {
        const label = t(part === "profiles" ? "skins.playerProfiles" : part === "wardrobe" ? "skins.wardrobe" : "skins.launcherLogin");
        if (errors[part]) return <div key={part}><strong>{label}</strong><ReadError error={errors[part]} retry={() => void load(part)} /></div>;
        return pendingReads[part] ? <span key={part} className="sr-only" role="status">{label} · {t("common.loading")}</span> : null;
      })}
      {message && <p role="status" className="text-sm">{message}</p>}
      {panel === "profiles" && <div className="surface min-w-0 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><h2 className="text-xl font-black">{t("skins.playerProfiles")}</h2><p className="mt-1 text-sm text-[var(--muted)]">{t("skins.playerProfilesDescription")}</p></div>
          <button className="button-secondary focus-ring" disabled={loading} type="button" onClick={() => void load()}>{loading ? t("common.loading") : t("skins.refresh")}</button>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="min-w-0 space-y-3">
            <label className="block text-sm">{t("skins.visibility")}
              <select className="field" value={visibility} disabled={!canAdd} onChange={event => setVisibility(event.target.value as SkinVisibility)}>
                <option value="private">{t("skins.visibilityPrivate")}</option>
                <option value="unlisted">{t("skins.visibilityUnlisted")}</option>
                <option value="public">{t("skins.visibilityPublic")}</option>
              </select>
            </label>
            <p className="text-xs">{t("social.visibilityHint")}</p>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <input aria-label={t("common.create") + " · " + t("skins.profileName")} name="newProfileName" autoComplete="off" spellCheck={false} className="field" disabled={!canAdd} maxLength={16} minLength={3} pattern="[A-Za-z0-9_]{3,16}" placeholder={t("skins.profileName")} value={newProfileName} onChange={(event) => setNewProfileName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void createProfile(); } }} />
              <button aria-label={t("common.create")} className="button-primary focus-ring" disabled={!canCreate || busy === "create"} type="button" onClick={() => void createProfile()}>+</button>
            </div>
            {readable.profiles && readable.service && service?.profileLimit ? <p className="text-xs text-[var(--muted)]">{t("skins.profileLimit", { used: profiles.length, limit: service.profileLimit })}</p> : null}
            <div className="grid gap-2">
              {profiles.map((profile) => (
                <button className={`focus-ring flex items-center gap-3 rounded-lg border p-3 text-left ${selectedId === profile.publicId ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] hover:border-[var(--accent)]"}`} key={profile.publicId} type="button" onClick={() => setSelectedId(profile.publicId)}>
                  <SkinPreview2D className="h-20 w-14 shrink-0 rounded-md" kind="skin" label={profile.name} model={profile.skin?.model || "default"} src={skinTextureURL(profile.skin)} />
                  <span className="min-w-0"><span className="block truncate font-black">{profile.name}</span><code className="mt-1 block truncate text-[10px] text-[var(--muted)]">{profile.uuid}</code>{profile.isDefault ? <span className="mt-1 inline-block rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--on-accent)]">{t("skins.defaultProfile")}</span> : null}</span>
                </button>
              ))}
              {!loading && readable.profiles && profiles.length === 0 ? <p className="rounded-lg border border-dashed border-[var(--line)] p-6 text-center text-sm text-[var(--muted)]">{t("skins.noProfiles")}</p> : null}
            </div>
          </aside>

          {selected ? <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[minmax(280px,0.9fr)_minmax(320px,1.1fr)]">
            <section className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)]">
              <p className="p-2 text-sm" role="status">{t(missingTexture ? "social.missingTexture" : dirtyTextures ? "social.preview" : "social.applied")}</p>
              <SkinViewerCanvas capeUrl={skinTextureURL(previewCape)} className="h-[min(420px,48dvh)]" model={previewSkin?.model || "default"} skinUrl={skinTextureURL(previewSkin)} />
              <div className="flex items-center justify-between gap-3 border-t border-[var(--line)] bg-[var(--panel)] p-3"><span className="min-w-0 truncate font-mono text-xs text-[var(--muted)]">{selected.publicId}</span><Link className="text-sm font-black text-[var(--accent)]" href={`/players/${selected.publicId}`}>{t("skins.openPublicProfile")}</Link></div>
            </section>
            <fieldset className="min-w-0 space-y-4" disabled={!canWrite || !readable.profiles}>
              {!!conflicts.length && <div role="alert" className="grid gap-2 [overflow-wrap:anywhere]">
                <p>{t("social.profileConflict")}</p>
                {conflicts.map(key => <p key={key}>{t("skins." + ({ name: "profileName", bio: "profileBio", visibility: "visibility", isDefault: "makeDefault", skinId: "skinSlot", capeId: "capeSlot" })[key])} · {String(saved[key])} → {String(draft[key])}</p>)}
                <button type="button" className="button-secondary focus-ring" onClick={() => setChanges({ ...changes, [selectedId]: { base: saved, patch: edits.patch } })}>{t("social.keep")}</button>
              </div>}
              {(dirtyInfo || dirtyTextures) && <button type="button" className="button-secondary focus-ring" onClick={() => resetFields([...info, ...slots])}>{t("social.reset")}</button>}
              <section className="rounded-lg border border-[var(--line)] p-4">
                <h3 className="font-black">{t("skins.profileSettings")}</h3>
                <div className="mt-3 grid gap-3">
                  <label className="text-sm font-bold">{t("skins.profileName")}<input name="profileName" autoComplete="off" spellCheck={false} className="field mt-1" maxLength={16} minLength={3} pattern="[A-Za-z0-9_]{3,16}" value={draft.name} onChange={(event) => changeField("name", event.target.value)} /></label>
                  <div className="text-sm font-bold">
                    <label htmlFor={bioId}>{t("skins.profileBio")}</label>
                    <textarea id={bioId} className="field mt-1 min-h-20" aria-invalid={!validBio} aria-describedby={validBio ? undefined : `${bioId}-error`} value={draft.bio} onChange={(event) => changeField("bio", event.target.value)} />
                    {!validBio && <span id={`${bioId}-error`} role="alert">{t("skins.profileBioLimit")}</span>}
                  </div>
                  <label className="text-sm font-bold">{t("skins.visibility")}<select className="field mt-1" value={draft.visibility} onChange={(event) => changeField("visibility", event.target.value as SkinVisibility)}><option value="public">{t("skins.visibilityPublic")}</option><option value="unlisted">{t("skins.visibilityUnlisted")}</option><option value="private">{t("skins.visibilityPrivate")}</option></select></label>
                  <label className="flex items-center gap-2 text-sm font-bold"><input checked={draft.isDefault} type="checkbox" onChange={(event) => changeField("isDefault", event.target.checked)} />{t("skins.makeDefault")}</label>
                  <button className="button-primary focus-ring" disabled={!dirtyInfo || !!conflicts.length || !validBio || !playerProfileNamePattern.test(draft.name.trim()) || busy === "profile"} type="button" onClick={() => void saveProfile()}>{busy === "profile" ? t("skins.saving") : t("skins.saveProfile")}</button>
                </div>
              </section>
              <section className="rounded-lg border border-[var(--line)] p-4">
                <h3 className="font-black">{t("skins.textureSlots")}</h3>
                <div className="mt-3 grid gap-3">
                  <label className="text-sm font-bold">{t("skins.skinSlot")}<select className="field mt-1" value={skinId} onChange={(event) => changeField("skinId", event.target.value)}><option value="">{t("skins.none")}</option>{skinId && !previewSkin && <option disabled value={skinId}>{skinId}</option>}{skins.map((item) => <option key={item.publicId} value={item.publicId}>{item.name} · {item.model === "slim" ? t("skins.modelSlim") : t("skins.modelDefault")}</option>)}</select></label>
                  <label className="text-sm font-bold">{t("skins.capeSlot")}<select className="field mt-1" value={capeId} onChange={(event) => changeField("capeId", event.target.value)}><option value="">{t("skins.none")}</option>{capeId && !previewCape && <option disabled value={capeId}>{capeId}</option>}{capes.map((item) => <option key={item.publicId} value={item.publicId}>{item.name}</option>)}</select></label>
                  <button className="button-primary focus-ring" disabled={!dirtyTextures || !!conflicts.length || missingTexture || busy === "textures"} type="button" onClick={() => void saveTextures()}>{busy === "textures" ? t("skins.saving") : t("skins.saveTextures")}</button>
                </div>
              </section>
              <button className="text-sm font-bold text-[var(--red)] hover:underline" disabled={busy === "delete-profile"} type="button" onClick={() => void removeProfile()}>{t("skins.deleteProfile")}</button>
            </fieldset>
          </div> : null}
        </div>
      </div>}

      {panel === "wardrobe" && <section className="surface min-w-0 rounded-lg p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3"><h2 className="text-xl font-black">{t("skins.wardrobe")}</h2>{readable.wardrobe && <span className="text-xs text-[var(--muted)]">{t("skins.wardrobeLoaded", { loaded: wardrobe.length, total: wardrobeTotal })}</span>}</div>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("skins.wardrobeDescription")}</p>
        {wardrobe.length ? <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{wardrobe.map((texture) => <article className="overflow-hidden rounded-lg border border-[var(--line)]" key={texture.publicId}><Link href={`/skins/${texture.publicId}`}><SkinPreview2D className="h-48 w-full p-4" kind={texture.kind} label={texture.name} model={texture.model} src={skinTextureURL(texture)} /></Link><div className="p-3"><div className="flex items-start justify-between gap-2"><span className="min-w-0"><Link className="block truncate font-black hover:text-[var(--accent)]" href={`/skins/${texture.publicId}`}>{texture.name}</Link><span className="text-xs text-[var(--muted)]">{texture.kind === "cape" ? t("skins.kindCape") : texture.model === "slim" ? t("skins.modelSlim") : t("skins.modelDefault")}</span></span><button className="text-xs font-bold text-[var(--red)]" disabled={busy === `wardrobe:${texture.publicId}`} type="button" onClick={() => void removeWardrobeItem(texture)}>{t("common.delete")}</button></div></div></article>)}</div> : readable.wardrobe ? <p className="mt-5 rounded-lg border border-dashed border-[var(--line)] p-10 text-center text-sm text-[var(--muted)]">{t("skins.wardrobeEmpty")}</p> : null}
        {wardrobeHasMore ? <div className="mt-5 text-center"><button className="button-secondary focus-ring" disabled={Boolean(busy)} type="button" onClick={() => void loadMoreWardrobe()}>{busy === "wardrobe:more" ? t("common.loading") : t("skins.wardrobeLoadMore")}</button></div> : null}
      </section>}

      {panel === "launcher" && <section className="surface min-w-0 rounded-lg p-5 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-3"><h2 className="text-xl font-black">{t("skins.launcherLogin")}</h2>{readable.service && <span className={`rounded-full px-2.5 py-1 text-xs font-black ${service?.launcher?.enabled ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-[var(--panel-subtle)] text-[var(--muted)]"}`}>{service?.launcher?.enabled ? t("skins.launcherCredentialEnabled") : t("skins.launcherCredentialDisabled")}</span>}</div>
        <p className="mt-1 max-w-4xl text-sm leading-6 text-[var(--muted)]">{t("skins.launcherDescription")}</p>
        {service?.launcher?.accountUuid ? <p className="mt-2 text-xs text-[var(--muted)]">{t("skins.launcherAccountId")}: <code>{service.launcher.accountUuid}</code></p> : null}
        {readable.service && !launcherServiceEnabled ? <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-6 text-amber-800 dark:text-amber-200">{t("skins.launcherServiceUnavailable")}</p> : null}
        <div className="mt-5 grid gap-5 xl:grid-cols-2">
          <div className="grid content-start gap-4">
            {launcherServiceEnabled ? <><CopyCard copied={copied === "root"} label={t("skins.serviceAddress")} value={apiRoot} onCopy={() => void copyValue("root", apiRoot)} /><CopyCard copied={copied === "authlib"} draggable label={t("skins.authlibValue")} value={authlibValue} onCopy={() => void copyValue("authlib", authlibValue)} /></> : null}
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-6 text-amber-800 dark:text-amber-200">{t("skins.launcherPasswordSecurity")}</p>
            <div className="grid gap-2">
              <label className="text-sm font-semibold" htmlFor={passwordId}>{t("skins.launcherPassword")}</label>
              <PasswordInput id={passwordId} name="launcherPassword" autoComplete="new-password"
                disabled={!canSetCredential || !launcherServiceEnabled} aria-invalid={Boolean(launcherPassword) && !validPassword}
                aria-describedby={passwordId + "-hint"} value={launcherPassword} onChange={event => setLauncherPassword(event.target.value)}
                visible={showPassword} onToggle={() => setShowPassword(value => !value)} />
              <span id={passwordId + "-hint"} className="text-xs text-[var(--muted)]">{t("skins.launcherPasswordHint")}</span>
            </div>
            <div className="flex flex-wrap gap-2"><button className="button-primary focus-ring" disabled={!canSetCredential || !launcherServiceEnabled || !validPassword || busy === "credential"} type="button" onClick={() => void updateCredential()}>{t("skins.saveCredential")}</button><button className="button-secondary focus-ring border-[var(--red)] text-[var(--red)]" disabled={!service?.launcher?.enabled || busy === "revoke-credential"} type="button" onClick={() => void revokeCredential()}>{t("skins.revokeCredential")}</button></div>
          </div>
          <div>
            <h3 className="font-black">{t("skins.launcherSessions")}</h3>
            <div className="mt-3 grid gap-2">{sessions.map((session) => <div className="rounded-lg border border-[var(--line)] p-3" key={String(session.id)}><div className="flex items-start justify-between gap-3"><span className="min-w-0"><strong className="block truncate">{session.deviceName || session.userAgent || t("skins.unknownDevice")}</strong><span className="mt-1 block text-xs text-[var(--muted)]">{t("skins.lastSeen")}: {formatTime(session.lastSeenAt || session.updatedAt || session.createdAt, locale)}{session.ip ? ` · ${session.ip}` : ""}</span></span><button className="text-xs font-bold text-[var(--red)]" disabled={busy === `session:${session.id}`} type="button" onClick={() => void revokeSession(session)}>{t("skins.revokeSession")}</button></div></div>)}{readable.sessions && sessions.length === 0 ? <p className="rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--muted)]">{t("skins.noSessions")}</p> : null}</div>
          </div>
        </div>
      </section>}
    </fieldset>
  );
}

function CopyCard({ label, value, copied, draggable = false, onCopy }: { label: string; value: string; copied: boolean; draggable?: boolean; onCopy: () => void }) {
  const { t } = useI18n();
  return <div className="rounded-lg border border-[var(--line)] p-3"><span className="text-xs font-black text-[var(--muted)]">{label}</span><div className="mt-2 flex items-start gap-2"><code className="min-w-0 flex-1 break-all rounded bg-[var(--panel-subtle)] p-2 text-xs" draggable={draggable} title={draggable ? t("skins.dragToLauncher") : undefined} onDragStart={(event) => { if (draggable) event.dataTransfer.setData("text/plain", value); }}>{value}</code><button className="button-secondary focus-ring shrink-0 px-3 py-2 text-xs" type="button" onClick={onCopy}>{copied ? t("skins.copied") : t("skins.copyAddress")}</button></div></div>;
}

function formatTime(value: string | undefined, locale: string) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function wardrobeTextureOptions(items: SkinTexture[], selected: SkinTexture | null | undefined, kind: "skin" | "cape") {
  const options = items.filter((item) => item.kind === kind);
  if (selected?.kind === kind && !options.some((item) => item.publicId === selected.publicId)) {
    return [selected, ...options];
  }
  return options;
}

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}
