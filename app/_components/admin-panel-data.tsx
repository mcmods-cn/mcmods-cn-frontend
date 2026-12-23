import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { hasCompleteOAuthConfig } from "../_lib/oauth-settings.mts";
import { hasNATSSettings, type NATSConfig } from "../_lib/nats-config.mts";
import { defaultMarkdownConfig, type MarkdownRendererConfig } from "../_lib/markdown-config";
import { validateServerCatalogSettings } from "../_lib/server-api";
import { AdminDeadLetterPanel } from "./admin-dead-letter-panel";
import { ServerSettingsPanel } from "./admin-server-panels";
import { AdminYggdrasilPanel, readYggdrasilSettings } from "./admin-yggdrasil-panel";
import { AuthPanelV2, GeneralSettingsPanel, MailPanelV2, MarkdownConfigPanel, NATSConfigPanel, PermissionSettingsPanel, ProfileSettingsPanel, RoleTracksPanel } from "./admin-console-infrastructure";
import { PermissionCatalogEditor, PermissionGroupEditor, UserRolePanel } from "./admin-console-permissions";
import { emptyCatalog, normalizePermissionCatalog, type AdminConfig, type MailConfig, type PermissionCatalog, type User } from "./admin-console-shared";
import { UsersPanelV2 } from "./admin-console-users";

import { ReadStatus, usePanelRead } from "./admin-panel-read";

export { AdminOverview } from "./admin-overview";

type SettingsPanel = "general-settings" | "mail" | "auth" | "profile-settings" | "server-settings" | "yggdrasil" | "markdown" | "nats";
type AuthConfig = Pick<AdminConfig, "auth" | "oauth">;

function readSettings<T>(valid: (value: T) => boolean) {
  return (value: T) => {
    if (!valid(value)) throw new Error("Incomplete settings snapshot");
    return value;
  };
}

const readGeneral = readSettings((config: AdminConfig["general"]) => typeof config.siteName === "string" && typeof config.logoUrl === "string");
const readMail = readSettings((config: MailConfig) => typeof config.enabled === "boolean" && typeof config.host === "string"
  && Number.isFinite(config.port) && typeof config.username === "string" && typeof config.from === "string" && typeof config.useTLS === "boolean");
const readAuth = readSettings((config: AuthConfig) => hasCompleteOAuthConfig(config.oauth)
  && ["allowRegistration", "emailPasswordLogin", "usernamePasswordLogin", "userIDPasswordLogin", "emailCodeLogin", "requireEmailVerification"].every(key => typeof config.auth?.[key] === "boolean")
  && Number.isFinite(config.auth?.passwordMinLength) && Number.isFinite(config.auth?.tokenTTLHours));
const readProfile = readSettings((config: AdminConfig["profile"]) => Number.isFinite(config.signatureMaxBytes));
const readMarkdown = readSettings((config: MarkdownRendererConfig) =>
  (Object.keys(defaultMarkdownConfig) as (keyof MarkdownRendererConfig)[]).every(key => typeof config[key] === typeof defaultMarkdownConfig[key]));
const readNATS = readSettings<NATSConfig>(hasNATSSettings);

function SettingsRead<T>({ path, token, validate, editable, children }: {
  path: string; token: string; validate: (value: T) => T; editable: boolean; children: (value: T) => ReactNode;
}) {
  const config = usePanelRead(path, token, validate);
  if (!config.value) return <ReadStatus error={config.error} retry={config.refresh} />;
  return <fieldset disabled={!editable} className="min-w-0">{children(config.value)}</fieldset>;
}

export function AdminSettingsEditor({ panel, token, canWrite }: { panel: SettingsPanel; token: string; canWrite: boolean }) {
  switch (panel) {
    case "general-settings": return <SettingsRead path="/api/v1/site/config" token={token} validate={readGeneral} editable={canWrite}>
      {general => <GeneralSettingsPanel initialConfig={general} token={token} />}
    </SettingsRead>;
    case "mail": return <SettingsRead path="/api/v1/admin/config/mail" token={token} validate={readMail} editable={canWrite}>
      {mail => <MailPanelV2 config={mail} token={token} />}
    </SettingsRead>;
    case "auth": return <SettingsRead path="/api/v1/admin/config/auth" token={token} validate={readAuth} editable={canWrite}>
      {auth => <AuthPanelV2 config={auth} token={token} />}
    </SettingsRead>;
    case "profile-settings": return <SettingsRead path="/api/v1/admin/config/profile" token={token} validate={readProfile} editable={canWrite}>
      {profile => <ProfileSettingsPanel initialConfig={profile} token={token} />}
    </SettingsRead>;
    case "server-settings": return <SettingsRead path="/api/v1/admin/server-settings" token={token} validate={validateServerCatalogSettings} editable={canWrite}>
      {settings => <ServerSettingsPanel initialConfig={settings} token={token} canWrite={canWrite} />}
    </SettingsRead>;
    case "yggdrasil": return <SettingsRead path="/api/v1/admin/config/yggdrasil" token={token} validate={readYggdrasilSettings} editable={canWrite}>
      {settings => <AdminYggdrasilPanel initialConfig={settings} token={token} />}
    </SettingsRead>;
    case "markdown": return <SettingsRead path="/api/v1/admin/config/markdown" token={token} validate={readMarkdown} editable={canWrite}>
      {markdown => <MarkdownConfigPanel initialConfig={markdown} token={token} />}
    </SettingsRead>;
    case "nats": return <div className="grid gap-4">
      <SettingsRead path="/api/v1/admin/config/nats" token={token} validate={readNATS} editable>
        {settings => <NATSConfigPanel initialConfig={settings} token={token} canWrite={canWrite} />}
      </SettingsRead>
      <AdminDeadLetterPanel token={token} canReplay={canWrite} />
    </div>;
  }
}

type AccessPanel = "roles" | "user-roles" | "role-tracks" | "permission-list" | "permission-settings" | "users";

export function AdminAccessEditor({ panel, token, canReadUsers, canReadCatalog, canWrite, canReadLevels = false, canWriteLevels = false, canReadBalances = false, canAdjustBalances = false, canTranslate = false, canCreateUsers = false, canAssignInitialRoles = false }: {
  panel: AccessPanel; token: string; canTranslate?: boolean; canReadUsers: boolean; canReadCatalog: boolean;
  canCreateUsers?: boolean; canAssignInitialRoles?: boolean; canWrite: boolean;
  canReadLevels?: boolean; canWriteLevels?: boolean; canReadBalances?: boolean; canAdjustBalances?: boolean;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const needsUsers = panel === "user-roles" || panel === "users";
  const showSearch = canReadUsers && (needsUsers || panel === "role-tracks");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const userPath = search ? `/api/v1/admin/users?q=${encodeURIComponent(search)}` : "/api/v1/admin/users";
  const catalog = usePanelRead<PermissionCatalog>("/api/v1/admin/permissions", canReadCatalog ? token : undefined, normalizePermissionCatalog);
  const users = usePanelRead<{ items: User[]; hasMore: boolean; nextCursor: string }>(userPath, showSearch ? token : undefined);
  if (needsUsers && !canReadUsers) return <p role="alert">{t("admin.permissionDeniedBody")}</p>;
  if (panel !== "users" && !catalog.value) return <ReadStatus error={catalog.error} retry={catalog.refresh} />;
  if (needsUsers && !users.value && !users.error) return <ReadStatus retry={users.refresh} />;

  const permissions = catalog.value ?? emptyCatalog;
  const list = users.value?.items ?? [];
  let editor: ReactNode;
  switch (panel) {
    case "roles": editor = <PermissionGroupEditor canWrite={canWrite} catalog={permissions} token={token} refreshCatalog={catalog.refresh} />; break;
    case "user-roles": editor = <UserRolePanel canWrite={canWrite} catalog={permissions} token={token} users={list} refreshUsers={users.refresh} />; break;
    case "role-tracks": editor = <RoleTracksPanel canWrite={canWrite} catalog={permissions} token={token} users={list} refreshUsers={users.refresh} />; break;
    case "permission-list": editor = <PermissionCatalogEditor canWrite={canWrite} canTranslate={canTranslate} key={JSON.stringify(permissions.permissions)} catalog={permissions} token={token} refreshCatalog={catalog.refresh} />; break;
    case "permission-settings": editor = <PermissionSettingsPanel canWrite={canWrite} canReadLevels={canReadLevels} canWriteLevels={canWriteLevels} catalog={permissions} token={token} />; break;
    case "users": editor = <UsersPanelV2
      catalog={permissions}
      token={token}
      users={list}
      refreshUsers={users.refresh}
      canReadBalances={canReadBalances}
      canAdjustBalances={canAdjustBalances}
      canCreateUsers={canCreateUsers}
      canAssignInitialRoles={canAssignInitialRoles}
    />; break;
  }
  return <>
    {catalog.error ? <ReadStatus error={catalog.error} retry={catalog.refresh} /> : null}
    {showSearch && <label className="mb-3 grid gap-1 text-sm font-semibold">{t("admin.searchUsers")}
      <input className="field" type="search" placeholder={t("admin.searchUsersPlaceholder")} value={query} onChange={(event) => setQuery(event.target.value)} />
    </label>}
    {users.error ? <ReadStatus error={users.error} retry={users.refresh} /> : null}
    {showSearch && query && <button type="button" className="button-secondary focus-ring mb-3" onClick={() => setQuery("")}>{t("common.clear")}</button>}
    {(!needsUsers || !users.error) && editor}
  </>;
}
