"use client";

import type { SiteFilings } from "../_lib/site-filings.mts";
import { useContext, useId } from "react";
import { AdminPageTitle } from "./admin-navigation";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { usePickerDialog, keepFocusInDialog } from "./picker-dialog-focus";
import { apiErrorMessage, ossRequestId, type ErrorTranslator } from "../_lib/api-error.mts";
import { Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import type { OAuthConfig } from "../_lib/oauth-settings.mts";
import { type MarkdownRendererConfig } from "../_lib/markdown-config";
import { type AdminYggdrasilConfig } from "./admin-yggdrasil-panel";

type User = {
  id: string;
  username: string;
  publicId?: string;
  displayName?: string;
  avatarUrl?: string;
  email: string;
  status: string;
  roleCodes: string[];
  roles?: Array<string | { code: string; name?: string }>;
  directPermissions?: UserPermissionEntry[];
  createdAt?: string;
  lastLoginAt?: string;
};

type AdminUserDetails = {
  user: User & { emailVerified: boolean };
  country?: string;
  timezone: string;
  primaryLanguage: string;
  secondaryLanguage: string;
  registrationIp?: string;
  registrationCountryCode?: string;
  registrationCity?: string;
  oauthProviders: string[];
  lastLogin?: {
    at: string;
    ip: string;
    countryCode: string;
    city: string;
    userAgent: string;
  };
  rootPermissions?: Array<{
    code: string;
    allow: boolean;
    priority: number;
    source: string;
  }>;
};

type AdminUserBalance = {
  publicId: string;
  code: string;
  name: string;
  icon: string;
  balance: number;
  status: string;
};

type MailConfig = {
  revision: number;
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  from: string;
  useTLS: boolean;
  hasPassword: boolean;
};

type AdminConfig = {
  general: { revision: number; siteName: string; logoUrl: string } & Partial<SiteFilings>;
  yggdrasil: AdminYggdrasilConfig;
  auth: Record<string, string | number | boolean | string[]>;
  oauth: OAuthConfig;
  mail: MailConfig;
  markdown: MarkdownRendererConfig;
  profile: { signatureMaxBytes: number; revision?: number };
  oss?: OSSConfig;
  permissions: Record<string, string | number | boolean>;
  database: Record<string, string>;
  features: Record<string, boolean>;
};

type ModImportProviderConfig = {
  enabled: boolean;
  baseUrl: string;
  token?: string;
  apiKey?: string;
  hasToken?: boolean;
  hasApiKey?: boolean;
  clearToken?: boolean;
  clearApiKey?: boolean;
};

type ModImportConfig = {
  revision?: string;
  userAgent: string;
  requestTimeoutSeconds: number;
  modrinth: ModImportProviderConfig;
  curseforge: ModImportProviderConfig;
  github: ModImportProviderConfig;
};

type OSSConfig = {
  revision?: string;
  enabled: boolean;
  region: string;
  endpoint: string;
  publicEndpoint: string;
  bucket: string;
  accessKeyId: string;
  hasAccessKeySecret: boolean;
  hasSecurityToken: boolean;
  useCName: boolean;
  prefix: string;
  downloadUrlTtlMinutes: number;
  downloadUrlMode: string;
  allowedExtensions: string[];
  bucketAccessPolicy?: string;
  requiredBucketAccessPolicy?: string;
  bucketAccess?: { state: "private" | "unsafe" | "unknown"; reason: string; checkedAt: string; anonymousStatus?: number };
  temporaryDownloadPolicy?: string;
};

type OSSFile = {
  id: string;
  bucket: string;
  objectKey: string;
  category: string;
  source: string;
  originalName: string;
  sourceOriginalName?: string;
  contentType: string;
  sizeBytes: number;
  sourceSizeBytes?: number;
  converted?: boolean;
  storedSha256?: string;
  sha256: string;
  scanStatus: string;
  status: string;
  createdAt: string;
  updatedAt: string;
};

type LogRow = Record<string, string | number | boolean | null | Record<string, unknown>>;

type LogPage = {
  items: LogRow[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

type RuntimeLogEntry = {
  id: number;
  createdAt: string;
  level: "info" | "warn" | "error";
  line: string;
};

type RuntimeLogResponse = {
  instanceId: string;
  bootId: string;
  hasMore: boolean;
  items: RuntimeLogEntry[];
  lastId: number;
  oldestId: number;
  resetNeeded: boolean;
};

type LogRetentionConfig = {
  revision: number;
  enabled: boolean;
  defaultDays: number;
  categoryDays: Record<string, number>;
};

type LocalizedText = {
  name?: string;
  description?: string;
};

type LocalizedTexts = Partial<Record<Locale, LocalizedText>> & Record<string, LocalizedText | undefined>;

type Role = {
  version?: number;
  code: string;
  name: string;
  description: string;
  translations: LocalizedTexts;
  weight: number;
  parents: string[];
  permissions: string[];
  permissionEntries: RolePermissionEntry[];
};

type RolePermissionEntry = {
  code: string;
  allow: boolean;
  expiresAt?: string;
};

type Permission = {
  revision?: string;
  code: string;
  module: string;
  name: string;
  description: string;
  translations: LocalizedTexts;
};

type PermissionCatalog = {
  roles: Role[];
  permissions: Permission[];
};

type UserPermissionEntry = {
  code: string;
  allow: boolean;
  expiresAt?: string;
  source?: string;
  sourceKey?: string;
  editable?: boolean;
};

type UserPermissionDetails = {
  version: number;
  roles: string[];
  groupPermissions: string[];
  roleBindings: UserPermissionEntry[];
  directPermissions: UserPermissionEntry[];
  effectivePermissionRules: Array<{ code: string; allow: boolean; priority: number; source?: string }>;
};

const defaultOSSConfig: OSSConfig = {
  enabled: false,
  region: "cn-beijing",
  endpoint: "https://oss-cn-beijing.aliyuncs.com",
  publicEndpoint: "",
  bucket: "",
  accessKeyId: "",
  hasAccessKeySecret: false,
  hasSecurityToken: false,
  useCName: false,
  prefix: "mcmods",
  downloadUrlTtlMinutes: 10,
  downloadUrlMode: "oss_presigned",
  allowedExtensions: [
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg",
    ".mp4", ".webm", ".mov", ".avi",
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".md",
    ".txt", ".log", ".json", ".nbt", ".schem", ".schematic",
    ".zip", ".rar", ".7z", ".jar", ".gz", ".tar",
  ],
  bucketAccessPolicy: "private-read-write",
  temporaryDownloadPolicy: "presigned-url",
};

type PermissionDefaults = {
  revision?: number;
  registeredRole: string;
  bannedRole: string;
};

const emptyCatalog: PermissionCatalog = { roles: [], permissions: [] };

type AdminNotice = {
  title: string;
  message: string;
  tone?: "info" | "danger";
};

function LocalizedTextPairEditor({
  value,
  sourceLocale,
  targetLocale,
  description,
  onChange,
  onSourceLocaleChange,
  onTargetLocaleChange,
}: {
  value: { name: string; description: string; translations?: LocalizedTexts };
  sourceLocale: Locale;
  targetLocale: Locale;
  description?: string;
  onChange: (translations: LocalizedTexts) => void;
  onSourceLocaleChange: (locale: Locale) => void;
  onTargetLocaleChange: (locale: Locale) => void;
}) {
  const { t } = useI18n();
  const source = editableLocalizedText(value, sourceLocale);
  const target = editableLocalizedText(value, targetLocale);
  const panel = useId();
  const languages = supportedLocales.map(item => {
    const translation = editableLocalizedText(value, item.code);
    const complete = !!translation.name.trim() && !!translation.description.trim();
    const partial = !complete && !!(translation.name.trim() || translation.description.trim());
    return { ...item, complete, hint: item.code === sourceLocale ? t("adminUI.reference") : undefined,
      error: partial ? t("adminUI.fieldsRequired") : undefined };
  });

  return (
    <div className="mt-2 grid gap-3 rounded-lg border border-[var(--line)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="grid min-w-0 gap-1 text-sm">{t("admin.sourceLanguage")}<select name="source" className="field w-auto" value={sourceLocale} onChange={(event) => onSourceLocaleChange(event.target.value as Locale)}>
          {supportedLocales.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </select></label>
      </div>
      {description ? <p className="text-sm font-normal text-[var(--muted)]">{description}</p> : null}
      <CompactLocaleTabs panelId={panel} label={t("admin.targetLanguage")} locales={languages}
        defaultLocale="zh-CN" value={targetLocale} onChange={onTargetLocaleChange}>
      <div className={sourceLocale === targetLocale ? "grid gap-3" : "grid gap-3 lg:grid-cols-2"}>
        {sourceLocale !== targetLocale && <div className="grid gap-2 rounded-md bg-[var(--panel-subtle)] p-3" lang={sourceLocale}>
          <div className="text-xs font-bold uppercase text-[var(--muted)]">{sourceLocale} {t("admin.reference")}</div>
          <div className="font-bold">{source.name || t("admin.emptyTranslation")}</div>
          <div className="text-sm font-normal text-[var(--muted)]">{source.description || t("admin.emptyTranslation")}</div>
        </div>}
        <div className="grid gap-2">
          <label className="grid gap-1">
            {targetLocale} {t("admin.displayName")}
            <input
              name="localizedName" lang={targetLocale} key={`${targetLocale}:name`}
              className="field"
              value={target.name}
              onChange={(event) => onChange(setLocalizedText(value.translations, targetLocale, { name: event.target.value }))}
            />
          </label>
          <label className="grid gap-1">
            {targetLocale} {t("admin.description")}
            <textarea
              name="localizedDescription" lang={targetLocale} key={`${targetLocale}:description`}
              className="field min-h-20"
              value={target.description}
              onChange={(event) => onChange(setLocalizedText(value.translations, targetLocale, { description: event.target.value }))}
            />
          </label>
        </div>
      </div>
      </CompactLocaleTabs>
    </div>
  );
}

function PanelShell({ title, children }: { title: string; children: React.ReactNode }) {
  const pageTitle = useContext(AdminPageTitle);
  return (
    <section className="surface min-w-0 rounded-lg p-4">
      {title !== pageTitle && <h2 className="mb-3 text-lg font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

function ConfigBlock({ title, children }: { title: string; children: React.ReactNode }) {
  const pageTitle = useContext(AdminPageTitle);
  return (
    <section className="surface min-w-0 rounded-lg p-4">
      {title !== pageTitle && <h2 className="mb-3 text-lg font-semibold">{title}</h2>}
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function ConfigLine({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-2 text-sm wrap-anywhere last:border-b-0">
      <span className="font-semibold">{label}</span>
      <span className="text-[var(--muted)]">{value}</span>
    </div>
  );
}

function InlineMessage({ text }: { text: string }) {
  return text ? <p className="my-3 rounded-lg bg-[var(--panel-subtle)] px-3 py-2 text-sm font-medium wrap-anywhere" role="status" aria-live="polite" aria-atomic="true">{text}</p> : null;
}

function EmptyState({ text }: { text: string }) {
  return <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4 text-sm text-[var(--muted)]">{text}</div>;
}

function AdminGateMessage({ text }: { text: string }) {
  const { t } = useI18n();

  return (
    <main className="grid min-h-screen place-items-center bg-[var(--background)] px-4 text-[var(--foreground)]">
      <div className="surface w-full max-w-md rounded-lg p-6 text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-lg bg-[var(--accent)] font-bold text-[var(--on-accent)]">
          M
        </div>
        <h1 className="text-xl font-bold">{t("admin.title")}</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">{text}</p>
      </div>
    </main>
  );
}

function AdminNoticeDialog({ notice, onClose }: { notice: AdminNotice | null; onClose: () => void }) {
  const { t } = useI18n();

  const dialog = usePickerDialog(!!notice?.message);
  if (!notice?.message) return null;
  const danger = notice.tone === "danger";

  return (
    <dialog ref={dialog} role="alertdialog" aria-labelledby="admin-notice-title" aria-describedby="admin-notice-message"
      onKeyDown={keepFocusInDialog} onCancel={onClose} className="ui-dialog w-[min(28rem,92vw)]">
      <div className="flex max-h-[80dvh] w-full min-w-0 flex-col items-start wrap-anywhere">
        <h2 id="admin-notice-title" className={danger ? "text-lg font-semibold text-[var(--red)]" : "text-lg font-semibold"}>{notice.title || t("admin.noticeTitle")}</h2>
        <p id="admin-notice-message" tabIndex={0} className="mt-3 w-full min-h-0 overflow-y-auto text-sm leading-6 text-[var(--muted)] [overflow-wrap:anywhere]">{notice.message}</p>
        <button className="button-primary focus-ring mt-5 shrink-0 self-end" type="button" onClick={onClose} autoFocus>
          {t("common.close")}
        </button>
      </div>
    </dialog>
  );
}

function valueText(value: unknown) {
  return value ? "true" : "false";
}

function formatDateTime(value?: string, locale = typeof document === "undefined" ? undefined : document.documentElement.lang || undefined) {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
}

function displayCell(value: unknown, locale?: string) {
  if (value === null || typeof value === "undefined") return "-";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatDateTime(text, locale);
  return text;
}

function logCategoryTitle(category: string, t: (key: string, params?: Record<string, string | number>) => string) {
  const titles: Record<string, string> = {
    system: t("admin.panels.logsSystem"),
    user_interaction: t("admin.logCleanup.categories.userInteraction"),
    admin_operation: t("admin.panels.logsAdmin"),
    permission_change: t("admin.panels.logsPermission"),
    login_security: t("admin.panels.logsLogin"),
    api_access: t("admin.panels.logsApi"),
    file_upload: t("admin.panels.logsFileUpload"),
    file_scan: t("admin.logCleanup.categories.fileScan"),
    download: t("admin.logCleanup.categories.download"),
    ai_call: t("admin.panels.logsAi"),
  };
  return titles[category] ?? category;
}

function normalizePermissionCatalog(catalog: PermissionCatalog): PermissionCatalog {
  const grouped = new Map<string, Permission>();
  for (const permission of catalog.permissions) {
    const code = permissionTemplateCode(permission.code);
    const existing = grouped.get(code);
    const normalized: Permission = {
      ...permission,
      code,
      module: permission.module || permissionModule(code),
      name: permission.name || code,
      description: permission.description || "New permission",
      translations: normalizeEntityTranslations(permission),
    };
    if (!existing || permission.code === code || isTemplatePermissionCode(permission.code)) {
      grouped.set(code, normalized);
    }
  }
  return {
    ...catalog,
    roles: catalog.roles.map((role) => ({ ...role, translations: normalizeEntityTranslations(role) })),
    permissions: Array.from(grouped.values()).sort((left, right) =>
      left.module === right.module ? left.code.localeCompare(right.code) : left.module.localeCompare(right.module),
    ),
  };
}

function permissionInfoForCode(catalog: PermissionCatalog, code: string) {
  const exact = catalog.permissions.find((permission) => permission.code === code);
  return exact ?? catalog.permissions.find((permission) => permission.code === permissionTemplateCode(code));
}

function permissionTemplateCode(code: string) {
  const parts = code.split(".");
  if (parts.length < 2) return code;
  const oldProjectTemplate = code.match(/^project\.(\[(?:projectID|projectid|project_id|project_uuid)\]|<projectID>|<projectid>|<project_id>|<project_uuid>)\.(.+)$/);
  if (oldProjectTemplate) {
    return `project.${oldProjectTemplate[2]}.<projectID>`;
  }
  const oldProjectConcrete = code.match(/^project\.([0-9a-f-]{4,})\.(edit|review|delete|no_review)$/);
  if (oldProjectConcrete) {
    return `project.${oldProjectConcrete[2]}.<projectID>`;
  }
  const projectActionTemplate = code.match(/^project\.(edit|review|delete|no_review)\.(.+)$/);
  if (projectActionTemplate && projectActionTemplate[2] !== "<projectID>") {
    return `project.${projectActionTemplate[1]}.<projectID>`;
  }
  const last = parts[parts.length - 1];
  if (/^-?\d+$/.test(last) || (last === "*" && parts.some((part) => part.includes("limit")))) {
    return `${parts.slice(0, -1).join(".")}.<num>`;
  }
  return code.replace(/\[(projectID|projectid|project_id|project_uuid)\]$/i, "<projectID>");
}

function isTemplatePermissionCode(code: string) {
  return /(?:<[^>]+>|\[[^\]]+\])/.test(code);
}

function localizedText(value: { name: string; description: string; translations?: LocalizedTexts }, locale: Locale) {
  const translations = normalizeEntityTranslations(value);
  const localized = translations[locale];
  return {
    name: localized?.name?.trim() || value.name || "",
    description: localized?.description?.trim() || value.description || "",
  };
}

function editableLocalizedText(
  value: { name?: string; description?: string; translations?: LocalizedTexts },
  locale: Locale,
) {
  const localized = value.translations?.[locale];
  if (localized) {
    return {
      name: localized.name ?? "",
      description: localized.description ?? "",
    };
  }
  const name = value.name?.trim() ?? "";
  const description = value.description?.trim() ?? "";
  if (!name && !description) return { name: "", description: "" };
  const baseLocale = detectTextLocale(`${name} ${description}`.trim(), "en-US");
  return baseLocale === locale ? { name, description } : { name: "", description: "" };
}

function setLocalizedText(translations: LocalizedTexts | undefined, locale: Locale, patch: LocalizedText): LocalizedTexts {
  return {
    ...(translations ?? {}),
    [locale]: {
      ...(translations?.[locale] ?? {}),
      ...patch,
    },
  };
}

function normalizeLocalizedTexts(translations: LocalizedTexts | undefined): LocalizedTexts {
  const result: LocalizedTexts = {};
  for (const [locale, text] of Object.entries(translations ?? {})) {
    const name = text?.name?.trim() ?? "";
    const description = text?.description?.trim() ?? "";
    if (!locale || (!name && !description)) continue;
    result[locale] = { name, description };
  }
  return result;
}

function normalizeEntityTranslations(value: { name: string; description: string; translations?: LocalizedTexts }): LocalizedTexts {
  const result = normalizeLocalizedTexts(value.translations);
  const baseName = value.name.trim();
  const baseDescription = value.description.trim();
  if (!baseName && !baseDescription) return result;

  const baseLocale = detectTextLocale(`${baseName} ${baseDescription}`.trim(), preferredTranslationLocale(result));
  result[baseLocale] = {
    name: result[baseLocale]?.name?.trim() || baseName,
    description: result[baseLocale]?.description?.trim() || baseDescription,
  };
  return normalizeLocalizedTexts(result);
}

function preferredTranslationLocale(translations: LocalizedTexts): Locale {
  if (translations["zh-CN"]) return "zh-CN";
  if (translations["en-US"]) return "en-US";
  const first = Object.keys(translations).find((key): key is Locale =>
    supportedLocales.some((locale) => locale.code === key),
  );
  return first ?? "en-US";
}

function withFallbackLocalizedText<T extends { name: string; description: string; translations?: LocalizedTexts }>(value: T): T {
  const translations = normalizeEntityTranslations(value);
  const fallback = translations["zh-CN"] ?? translations["en-US"] ?? Object.values(translations)[0];
  return {
    ...value,
    name: value.name.trim() || fallback?.name || "Unnamed",
    description: value.description.trim() || fallback?.description || "",
    translations,
  };
}

function detectTextLocale(text: string, preferredLocale: Locale): Locale {
  if (/[\u3040-\u30ff]/.test(text)) return "ja-JP";
  if (/[\u3400-\u9fff]/.test(text)) return "zh-CN";
  return preferredLocale || "en-US";
}

function cloneRole(role: Role): Role {
  const permissionEntries =
    role.permissionEntries?.length > 0
      ? role.permissionEntries.map((permission) => ({ ...permission }))
      : role.permissions.map((code) => ({ code, allow: true }));
  return {
    ...role,
    translations: normalizeEntityTranslations(role),
    parents: [...role.parents],
    permissionEntries,
    permissions: permissionEntries.map((permission) => permission.code),
  };
}

function splitCodes(value: string) {
  return value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function permissionModule(code: string) {
  const index = code.indexOf(".");
  return index > 0 ? code.slice(0, index) : code;
}

function permissionSuggestions(permissions: Permission[], input: string, selectedCodes: string[], locale: Locale) {
  const assigned = new Set(selectedCodes);
  const keyword = input.split(/[\s,;，；]+/).at(-1)?.trim().toLowerCase() ?? "";
  return permissions
    .filter((permission) => {
      if (assigned.has(permission.code)) return false;
      if (!keyword) return true;
      const text = localizedText(permission, locale);
      return `${permission.code} ${text.name} ${text.description}`.toLowerCase().includes(keyword);
    })
    .slice(0, 24);
}

function cleanError(error: unknown) {
  const message = error instanceof Error ? error.message : "Request failed";
  if (message === "Failed to fetch") {
    return "后端不可用或请求失败";
  }
  return message;
}

function cleanOSSError(error: unknown, t: ErrorTranslator, action: "read" | "upload" = "read") {
  const reason = apiErrorMessage(error, t, t(action === "read" ? "adminUI.ossRead" : "adminUI.ossUpload"));
  return [reason, ossRequestId(error, t)].filter(Boolean).join(" ");
}

function notifyPermissionDenied(message: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("mcmods-permission-denied", { detail: { message } }));
}

function notifyAdminNotice(message: string, title?: string, tone: "info" | "danger" = "info") {
  if (typeof window === "undefined" || !message.trim()) return;
  window.dispatchEvent(new CustomEvent("mcmods-admin-notice", { detail: { message, title, tone } }));
}

export type { AdminConfig, AdminNotice, AdminUserBalance, AdminUserDetails, LocalizedText, LocalizedTexts, LogPage, LogRetentionConfig, LogRow, MailConfig, ModImportConfig, ModImportProviderConfig, OSSConfig, OSSFile, Permission, PermissionCatalog, PermissionDefaults, Role, RolePermissionEntry, RuntimeLogEntry, RuntimeLogResponse, User, UserPermissionDetails, UserPermissionEntry };
export { AdminGateMessage, AdminNoticeDialog, ConfigBlock, ConfigLine, EmptyState, InlineMessage, LocalizedTextPairEditor, PanelShell, cleanError, cleanOSSError, cloneRole, detectTextLocale, displayCell, editableLocalizedText, defaultOSSConfig, emptyCatalog, formatDateTime, isTemplatePermissionCode, localizedText, logCategoryTitle, normalizeEntityTranslations, normalizeLocalizedTexts, normalizePermissionCatalog, notifyAdminNotice, notifyPermissionDenied, permissionInfoForCode, permissionModule, permissionSuggestions, permissionTemplateCode, preferredTranslationLocale, setLocalizedText, splitCodes, valueText, withFallbackLocalizedText };
