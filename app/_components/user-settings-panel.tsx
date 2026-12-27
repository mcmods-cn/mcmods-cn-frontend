"use client";

import { Button } from "./ui/controls";
import { ConnectedAccounts } from "./connected-accounts";
import { useDraftWarning } from "./use-draft-warning";
import { useCallback, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useOwnedFileUpload } from "./use-owned-file-upload";
import { updateAuthProfile, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import type { OnlineStatus } from "../_lib/user-api";
import { ContentLanguagePreferences } from "./content-language-preferences";
import { TimezonePicker } from "./timezone-picker";
import { usernameValidationKey } from "../_lib/username-validation";
import { useEditorWrite } from "./editor/use-editor-write";
import { SectionStatus } from "./section-status";
import { useSectionData } from "./use-section-data";

export type ProfileSettings = {
  publicId: string;
  username: string;
  signature: string;
  signatureMaxBytes: number;
  avatarUrl: string;
  profileBackgroundUrl: string;
  timezone: string;
  canChangeMessageReceive: boolean;
  messageReceive: boolean;
  messageReceivePreference: boolean | null;
  showOnlineStatus: boolean;
  onlineStatus: OnlineStatus;
  publicCardStatSlots: string[];
  cardStatisticOptions: string[];
  canUpdateAvatar: boolean;
  canUseAnimatedAvatar: boolean;
};

type Notifications = { emailEnabled: boolean; projectUpdatesEnabled: boolean };

export function useNotificationSettings(token: string, visited: boolean) {
  return useSectionData(useCallback((signal: AbortSignal) =>
    apiRequest<Notifications>("/api/v1/users/me/notification-settings", { signal }, token), [token]), visited && !!token);
}

export function UserSettingsPanel({ profile, commit, refresh, notifications }: {
  notifications: ReturnType<typeof useNotificationSettings>;
  profile?: ProfileSettings;
  commit: (next: ProfileSettings) => void;
  refresh: () => void;
}) {
  const { t } = useI18n();
  const { token, user } = useAuthSnapshot();
  const { emailEnabled: emailNotifications, projectUpdatesEnabled: projectUpdateNotifications } = notifications.data ?? {};
  const notificationSettingsLoaded = !!notifications.data && !notifications.loading;
  const [notice, setNotice] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  async function updateNotificationSettings(patch: Partial<{ emailEnabled: boolean; projectUpdatesEnabled: boolean }>) {
    if (!token || savingSettings || !notificationSettingsLoaded) return;
    setSavingSettings(true);
    try {
      const settings = await apiRequest<{ emailEnabled: boolean; projectUpdatesEnabled: boolean }>(
        "/api/v1/users/me/notification-settings",
        { method: "PUT", body: JSON.stringify(patch) },
        token,
      );
      notifications.commit(settings);
      setNotice(t("user.notificationSettingsSaved"));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t("user.notificationSettingsFailed"));
    } finally {
      setSavingSettings(false);
    }
  }
  return <section className="surface min-w-0 rounded-lg p-4">
    <h2 className="text-lg font-bold">{t("user.settings")}</h2>
    {token && user && <ConnectedAccounts token={token} owner={user.id} />}
    <ContentLanguagePreferences token={token} />
    {profile && <ProfileFields profile={profile} commit={commit} refresh={refresh} token={token} owner={user?.id} />}
    <SectionStatus {...notifications} retry={notifications.refresh} />
    {notice && <p role="status">{notice}</p>}
    <label className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-[var(--line)] p-4">
      <span>
        <span className="block font-semibold">{t("user.emailNotifications")}</span>
        <span className="mt-1 block text-sm text-[var(--muted)]">{t("user.emailNotificationsDescription")}</span>
      </span>
      <input
        checked={!!emailNotifications}
        disabled={savingSettings || !notificationSettingsLoaded}
        type="checkbox"
        onChange={(event) => void updateNotificationSettings({ emailEnabled: event.target.checked })}
      />
    </label>
    <label className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-[var(--line)] p-4">
      <span>
        <span className="block font-semibold">{t("user.projectUpdateNotifications")}</span>
        <span className="mt-1 block text-sm text-[var(--muted)]">{t("user.projectUpdateNotificationsDescription")}</span>
      </span>
      <input checked={!!projectUpdateNotifications} disabled={savingSettings || !notificationSettingsLoaded} type="checkbox" onChange={(event) => void updateNotificationSettings({ projectUpdatesEnabled: event.target.checked })} />
    </label>
  </section>;
}

function ProfileFields({ profile, commit, refresh, token, owner }: {
  profile: ProfileSettings; commit: (next: ProfileSettings) => void; refresh: () => void; token: string; owner?: string;
}) {
  const { t } = useI18n();
  const [message, setMessage] = useState("");
  const avatarWrite = useEditorWrite();
  const profileOwner = useOwnedFileUpload(token, owner);
  const [username, setUsername] = useState(profile.username);
  const [signature, setSignature] = useState(profile.signature);
  const [timezone, setTimezone] = useState(profile.timezone);
  const [cardSlots, setCardSlots] = useState(profile.publicCardStatSlots);
  const validation = usernameValidationKey(username);
  useDraftWarning(username !== profile.username || signature !== profile.signature || timezone !== profile.timezone ||
    cardSlots.some((slot, index) => slot !== profile.publicCardStatSlots[index]));
  const [savingProfile, setSavingProfile] = useState(false);
  async function updateProfile(payload: Record<string, unknown>, signal?: AbortSignal) {
    const session = profileOwner.session();
    if (!session?.isCurrent()) return null;
    const nextProfile = await apiRequest<ProfileSettings>(
      "/api/v1/users/me/profile-settings",
      { method: "PUT", body: JSON.stringify(payload), signal },
      token,
    );
    signal?.throwIfAborted();
    if (!session.isCurrent()) return null;
    commit(nextProfile);
    if ("username" in payload) setUsername((current) => current === payload.username ? nextProfile.username : current);
    if ("signature" in payload) setSignature((current) => current === payload.signature ? nextProfile.signature : current);
    if ("timezone" in payload) setTimezone((current) => current === payload.timezone ? nextProfile.timezone : current);
    if ("publicCardStatSlots" in payload) setCardSlots((current) => current === payload.publicCardStatSlots ? nextProfile.publicCardStatSlots : current);
    updateAuthProfile(session, nextProfile);
    return nextProfile;
  }

  function profileWriteError(error: unknown, success: string, fallback: string) {
    if (error instanceof ApiError && error.code === "PROFILE_SETTINGS_REFRESH_FAILED" && error.details
      && typeof error.details === "object" && "committed" in error.details && error.details.committed === true) {
      setMessage(t(success));
      refresh();
      return;
    }
    setMessage(error instanceof Error ? error.message : t(fallback));
  }

  async function saveProfile(payload: Record<string, unknown>, success: string) {
    if (savingProfile) return;
    setSavingProfile(true);
    setMessage("");
    try {
      if (await updateProfile(payload)) setMessage(t(success));
    } catch (error) {
      profileWriteError(error, success, "user.profileSaveFailed");
    } finally {
      setSavingProfile(false);
    }
  }

  async function uploadAvatar(file: File) {
    if (!profile || !profileOwner.session()?.isCurrent()) return;
    const operation = avatarWrite.beginWrite();
    if (!operation) return;
    setSavingProfile(true);
    setMessage("");
    try {
      const { signal } = operation;
      const apng = await isAPNG(file);
      signal.throwIfAborted();
      const animated = apng || /\.(gif|apng)$/i.test(file.name) || file.type === "image/gif" || file.type === "image/apng";
      if (animated && !profile.canUseAnimatedAvatar) {
        setMessage(t("user.animatedAvatarPermissionRequired"));
        return;
      }
      const uploadFile = apng && file.type !== "image/apng"
        ? new File([file], file.name, { type: "image/apng", lastModified: file.lastModified })
        : file;
      const uploaded = await profileOwner.upload(uploadFile, "avatar");
      signal.throwIfAborted();
      if (!await updateProfile({ avatarFileId: uploaded.id }, signal)) return;
      setMessage(t("user.avatarUpdated"));
    } catch (error) {
      if (!operation.signal.aborted) profileWriteError(error, "user.avatarUpdated", "user.avatarUpdateFailed");
    } finally {
      if (avatarWrite.finishWrite(operation)) setSavingProfile(false);
    }
  }

  return <>
    {message && <p role="status" className="my-3">{message}</p>}
    <div className="mt-3 grid gap-3">
      <div className="rounded-lg border border-[var(--line)] p-4">
        <p className="font-semibold">{t("user.timezone")}</p>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("user.timezoneDescription")}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
          <TimezonePicker className="min-w-0 flex-1" disabled={savingProfile} title={t("timezonePicker.settingsTitle")} value={timezone} onChange={setTimezone} />
          <button className="button-primary focus-ring shrink-0" disabled={savingProfile || timezone === profile.timezone} type="button" onClick={() => void saveProfile({ timezone }, "user.profileSaved")}>{t("user.saveTimezone")}</button>
        </div>
      </div>
      <div className="rounded-lg border border-[var(--line)] p-4">
        <label className="font-semibold" htmlFor="profile-username">{t("user.username")}</label>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("user.usernameDescription")}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input type="text" name="username" autoComplete="username" spellCheck={false} id="profile-username" aria-invalid={!!validation} aria-describedby={validation ? "username-error" : undefined} className="field min-w-0 flex-1" value={username} onChange={(event) => setUsername(event.target.value)} />
          <Button variant="primary" className="shrink-0" busy={savingProfile} disabled={username === profile.username} onClick={() => {
            if (validation) document.getElementById("profile-username")?.focus();
            else void saveProfile({ username }, "user.usernameSaved");
          }}>{t("user.saveUsername")}</Button>
        </div>
        {validation && <p id="username-error" role="alert" className="mt-1 text-sm text-[var(--red)]">{t(validation)}</p>}
      </div>
      <div className="rounded-lg border border-[var(--line)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">{t("user.avatar")}</p>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("user.avatarDescription")}</p>
          </div>
          {profile.canUpdateAvatar ? (
            <label className="button-secondary focus-ring cursor-pointer">
              {savingProfile ? t("admin.saving") : t("user.chooseAvatar")}
              <input
                className="sr-only"
                accept="image/png,image/jpeg,image/webp,image/gif,image/apng,.apng"
                disabled={savingProfile}
                type="file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void uploadAvatar(file);
                }}
              />
            </label>
          ) : <span className="text-sm text-[var(--muted)]">{t("user.avatarPermissionRequired")}</span>}
        </div>
      </div>
      <div className="rounded-lg border border-[var(--line)] p-4">
        <label className="font-semibold" htmlFor="profile-signature">{t("user.signature")}</label>
        <textarea name="signature" rows={3} id="profile-signature" aria-describedby="signature-size" aria-invalid={utf8Bytes(signature) > profile.signatureMaxBytes} className="field mt-2" value={signature} onChange={(event) => setSignature(event.target.value)} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <span id="signature-size" className={`text-xs font-semibold tabular-nums ${utf8Bytes(signature) > profile.signatureMaxBytes ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
            {t("user.signatureBytes", { used: utf8Bytes(signature), limit: profile.signatureMaxBytes })}
          </span>
          <Button variant="primary" busy={savingProfile} onClick={() => {
            if (utf8Bytes(signature) > profile.signatureMaxBytes) document.getElementById("profile-signature")?.focus();
            else void saveProfile({ signature }, "user.profileSaved");
          }}>{t("user.saveProfile")}</Button>
        </div>
      </div>
      <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--line)] p-4">
        <span>
          <span className="block font-semibold">{t("user.allowPrivateMessages")}</span>
          <span className="mt-1 block text-sm text-[var(--muted)]">{t("user.allowPrivateMessagesDescription")}</span>
        </span>
        <input checked={profile.messageReceive} disabled={savingProfile || !profile.canChangeMessageReceive} type="checkbox" onChange={(event) => void saveProfile({ messageReceive: event.target.checked }, "user.privateMessageSettingSaved")} />
      </label>
      <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--line)] p-4">
        <span>
          <span className="block font-semibold">{t("user.showOnlineStatus")}</span>
          <span className="mt-1 block text-sm text-[var(--muted)]">{t("user.showOnlineStatusDescription")}</span>
        </span>
        <input checked={profile.showOnlineStatus} disabled={savingProfile} type="checkbox" onChange={(event) => void saveProfile({ showOnlineStatus: event.target.checked }, "user.onlineStatusSettingSaved")} />
      </label>
      <div className="rounded-lg border border-[var(--line)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="font-semibold">{t("user.userCardDisplay")}</p><p className="mt-1 text-sm text-[var(--muted)]">{t("user.userCardDisplayDescription")}</p></div>
          <button className="button-secondary focus-ring" disabled={savingProfile} type="button" onClick={() => setCardSlots(["", "", "", "", "", ""])}>{t("user.clearUserCard")}</button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {cardSlots.map((value, index) => (
            <label className="text-sm font-semibold" key={index}>{t("user.userCardPosition", { position: index + 1 })}
              <select name={`slot-${index}`} className="field mt-2" value={value} onChange={(event) => setCardSlots((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))}>
                <option value="">{t("user.userCardEmpty")}</option>
                {profile.cardStatisticOptions.map((option) => <option disabled={cardSlots.includes(option) && option !== value} key={option} value={option}>{t(`user.cardStatistics.${option}`)}</option>)}
              </select>
            </label>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 overflow-hidden rounded-lg border border-[var(--line)]" aria-label={t("user.userCardPreview")}>
          {cardSlots.map((value, index) => <div className={`grid min-h-16 place-items-center border-[var(--line)] p-2 text-center text-xs ${index % 2 === 0 ? "border-r" : ""} ${index < 4 ? "border-b" : ""}`} key={index}>{value ? t(`user.cardStatistics.${value}`) : "—"}</div>)}
        </div>
        <button className="button-primary focus-ring mt-4" disabled={savingProfile || cardSlots.some((value, index) => value !== "" && cardSlots.indexOf(value) !== index)} type="button" onClick={() => void saveProfile({ publicCardStatSlots: cardSlots }, "user.userCardSettingSaved")}>{t("user.saveUserCard")}</button>
      </div>
    </div>
  </>;
}

function utf8Bytes(value: string) {
  return new TextEncoder().encode(value).length;
}

async function isAPNG(file: File) {
  if (!/\.png$/i.test(file.name) && file.type !== "image/png") return false;
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer());
  for (let index = 8; index + 7 < bytes.length;) {
    const length = ((bytes[index] << 24) | (bytes[index + 1] << 16) | (bytes[index + 2] << 8) | bytes[index + 3]) >>> 0;
    const type = String.fromCharCode(bytes[index + 4], bytes[index + 5], bytes[index + 6], bytes[index + 7]);
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") return false;
    index += 12 + length;
  }
  return false;
}
