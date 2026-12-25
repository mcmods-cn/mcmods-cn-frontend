export function retryAfterSeconds(header: string | null, now = Date.now()): number {
  const value = header?.trim();
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Math.min(Number(value), Number.MAX_SAFE_INTEGER);
  const deadline = Date.parse(value);
  return Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
}

export function retryDelay(header: string | null, fallback: unknown, now = Date.now()) {
  return retryAfterSeconds(header, now) || (typeof fallback === "number" && Number.isSafeInteger(fallback) && fallback > 0 ? fallback : 0);
}

export class ApiError extends Error {
  status: number;
  code: string;
  retryAfter: number;
  details?: unknown;

  constructor(message: string, status: number, code = "", retryAfter = 0, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.details = details;
  }
}

export type ErrorTranslator = (key: string, params?: Record<string, string | number>) => string;

// These are presentation keys, not a second business-error authority. Keep the
// server code, details and retry budget unchanged; never classify by prose.
const errorTranslationKeys: Readonly<Record<string, string>> = {
  API_RESPONSE_EMPTY: "apiErrors.emptyResponse",
  CONTENT_LANGUAGE_REQUEST_INVALID: "apiErrors.HTTP_400",
  CONTENT_LANGUAGE_TAG_INVALID: "apiErrors.invalidLanguageTag",
  CONTENT_LANGUAGE_SECONDARY_UNSUPPORTED: "contentLanguage.unsupportedSecondary",
  CONTENT_LANGUAGE_SETTINGS_READ_FAILED: "contentLanguage.loadFailed",
  CONTENT_LANGUAGE_SETTINGS_UPDATE_FAILED: "contentLanguage.saveFailed",
  CONTENT_LANGUAGE_SETTINGS_AUDIT_FAILED: "contentLanguage.saveFailed",
  COMMENT_EDIT_CONFLICT: "apiErrors.editConflict",
  COMMUNITY_POST_EDIT_CONFLICT: "apiErrors.editConflict",
  CHANGELOG_LOOKUP_FAILED: "apiErrors.HTTP_500",
  PROJECT_REVIEW_PREVIEW_INVALID: "apiErrors.HTTP_400",
  PROJECT_REVIEW_PREVIEW_AUTH_REQUIRED: "apiErrors.HTTP_401",
  PROJECT_REVIEW_PREVIEW_NOT_FOUND: "apiErrors.HTTP_404",
  PROJECT_REVIEW_PREVIEW_FORBIDDEN: "apiErrors.HTTP_403",
  PROJECT_REVIEW_PREVIEW_UNAVAILABLE: "apiErrors.HTTP_503",
  PROJECT_REVIEW_PREVIEW_INVALID_SNAPSHOT: "apiErrors.HTTP_500",
  COMMENT_IDEMPOTENCY_SCOPE_CONFLICT: "apiErrors.idempotencyScopeConflict",
  PROJECT_IMAGE_STORAGE_DISABLED: "editorFlow.imageDisabled",
  PROJECT_IMAGE_STORAGE_UNAVAILABLE: "editorFlow.imageUnavailable",
  PROJECT_IMAGE_FETCH_FAILED: "editorFlow.imageFetch",
  PROJECT_IMAGE_INVALID: "editorFlow.imageInvalid",
  OSS_STORAGE_DISABLED: "editorFlow.imageDisabled",
  OSS_STORAGE_UNAVAILABLE: "editorFlow.imageUnavailable",
  OSS_RASTER_INVALID: "editorFlow.uploadInvalid",
  OSS_UPLOAD_OBJECT_MISSING: "editorFlow.uploadMissing",
  OSS_UPLOAD_READ_DENIED: "editorFlow.uploadDenied",
  OSS_READ_RETRY: "editorFlow.uploadRead",
  PROJECT_CREATE_FORBIDDEN: "editorFlow.permissionChanged",
  FORM_TOKEN_INVALID: "editorFlow.tokenInvalid",
  FORM_TOKEN_UNAVAILABLE: "editorFlow.tokenUnavailable",
  MOD_SITE_ID_CONFLICT: "editorFlow.siteTaken",
  MOD_ID_CONFLICT: "editorFlow.modIdTaken",
  IDEMPOTENCY_KEY_CONFLICT: "editorFlow.keyConflict",
  PROJECT_ALREADY_CREATED: "editorFlow.checkReceipt",
  duplicate_content: "editorFlow.duplicateProject",
  pending_review_limit: "editorFlow.pendingLimit",
  action_restricted: "editorFlow.restricted",
  request_denied: "editorFlow.restricted",
  temporarily_blocked: "editorFlow.restricted",
  challenge_required: "antiAbuse.challengeRequired",
  account_banned: "apiErrors.accountBanned",
  anti_abuse_state_unavailable: "apiErrors.HTTP_503",
  invalid_anti_abuse_config: "apiErrors.HTTP_400",
  rate_limit_unavailable: "apiErrors.HTTP_503",
  upstream_unavailable: "apiErrors.HTTP_503",
  maintenance: "apiErrors.HTTP_503",
  auth_rate_limited: "apiErrors.HTTP_429",
  crawler_rate_limited: "apiErrors.HTTP_429",
  LOG_SHARE_READ_RATE_LIMIT: "apiErrors.HTTP_429",
  LOG_SHARE_READ_BUSY: "apiErrors.HTTP_503",
  LOG_SHARE_ENTRY_INVALID: "apiErrors.HTTP_400",
  LOG_SHARE_CHUNK_QUERY_INVALID: "apiErrors.HTTP_400",
  LOG_SHARE_CHUNK_CURSOR_INVALID: "apiErrors.HTTP_400",
  LOG_SHARE_METADATA_QUERY_INVALID: "apiErrors.HTTP_400",
  LOG_SHARE_CHUNK_RESPONSE_BUDGET: "apiErrors.HTTP_413",
  LOG_SHARE_METADATA_RESPONSE_BUDGET: "apiErrors.HTTP_413",
};

export function apiErrorMessage(error: unknown, t: ErrorTranslator, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  const key = Object.hasOwn(errorTranslationKeys, error.code)
    ? errorTranslationKeys[error.code]
    : /^HTTP_[45][0-9]{2}$/.test(error.code) ? `apiErrors.${error.code}`
    : error.status === 429 ? "apiErrors.HTTP_429" : undefined;
  if (!key) return fallback;
  const translated = t(key);
  return translated && translated !== key ? translated : fallback;
}

export function backendUnavailableDetails(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || "code" in value || !("error" in value) || typeof value.error !== "string" || !("data" in value)) return;
  const data = value.data;
  if (data && typeof data === "object" && "ready" in data && data.ready === false && "status" in data && data.status === "error") {
    return { ...data };
  }
}


export function ossSaveDiagnostic(error: unknown, t: ErrorTranslator) {
  if (!(error instanceof ApiError)) return { text: t("editorFlow.ossUnknown"), uncertain: true };
  const details = error.details as { stage?: string; reason?: string; unchanged?: boolean | null; requestId?: string } | null;
  const stage = details?.stage;
  const reason = details?.reason;
  const uncertain = details?.unchanged === null || (!stage && error.status >= 500);
  let action: string;
  switch (error.code) {
    case "lifecycle_policy_error":
      switch (reason) {
        case "missing": case "disabled": action = "ossRule"; break;
        case "days": action = "ossDays"; break;
        case "filtered": action = "ossFilter"; break;
        case "prefix": action = "ossPrefix"; break;
        case "access_denied": action = "ossAccess"; break;
        case "endpoint": action = "ossEndpoint"; break;
        case "timeout": case "connection": case "provider_unavailable": action = "ossNetwork"; break;
        default: action = "ossCheck";
      }
      break;
    case "OSS_CONFIG_INVALID": action = reason === "endpoint" ? "ossEndpoint" : "ossInvalid"; break;
    case "oss_namespace_unavailable": action = "ossNamespace"; break;
    case "OSS_CONFIG_UNAVAILABLE": case "OSS_CONFIG_SAVE_FAILED":
      action = reason === "decrypt_error" || stage === "seal" ? "ossKey" : "ossDatabase";
      break;
    default:
      return { text: apiErrorMessage(error, t, t(uncertain ? "editorFlow.ossUnknown" : "editorFlow.ossCheck")), uncertain };
  }
  const text = [
    uncertain ? t("editorFlow.ossUnknown") : details?.unchanged === true && t("editorFlow.ossUnchanged"),
    t("editorFlow." + action),
    typeof details?.requestId === "string" && t("editorFlow.requestId", { id: details.requestId }),
  ].filter(Boolean).join(" ");
  return { text, uncertain };
}
