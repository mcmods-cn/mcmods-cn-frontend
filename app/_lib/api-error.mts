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
  OSS_CATEGORY_RETRY: "apiErrors.HTTP_503",
  OSS_MEDIA_BUSY: "apiErrors.HTTP_429",
  OSS_CAPACITY_EXHAUSTED: "editorFlow.imageUnavailable",
  OSS_DRAIN_REQUIRED: "apiErrors.HTTP_409",
  NATS_CONFIG_INVALID: "apiErrors.HTTP_400",
  SERVER_DESTINATION_POLICY: "apiErrors.HTTP_422",
  search_busy: "apiErrors.HTTP_503",
  search_timeout: "apiErrors.HTTP_503",
  SETTINGS_UNAVAILABLE: "apiErrors.HTTP_503",
  BLUEPRINT_METADATA_CHANGED: "drafts.revisionConflict",
  TAG_EDIT_LIMIT: "apiErrors.HTTP_413",
  DUPLICATE_MODPACK_MEMBERS: "apiErrors.HTTP_409",
  MODPACK_CONFLICT: "drafts.revisionConflict",
  MODPACK_STORAGE_UNAVAILABLE: "apiErrors.HTTP_503",
  MINECRAFT_DISCOVERY_FAILED: "apiErrors.HTTP_502",
  MINECRAFT_STORAGE_UNAVAILABLE: "apiErrors.HTTP_503",
  BLUEPRINT_LEGACY_UNMAPPED: "apiErrors.HTTP_422",
  RESOURCE_DETAIL_TOO_LARGE: "apiErrors.HTTP_413",
  INVALID_MOD_FILTER: "apiErrors.HTTP_400",
  LEVEL_CONFIG_CHANGED: "admin.ai.configConflict",
  WALLET_CAPACITY: "apiErrors.HTTP_409",
  SHOP_LOOKUP_UNAVAILABLE: "apiErrors.HTTP_503",
  COMMUNITY_REFERENCE_CHANGED: "drafts.revisionConflict",
  STICKER_SORT_ORDER_INVALID: "apiErrors.HTTP_400",
  NO_COMPATIBLE_RELEASE: "apiErrors.HTTP_422",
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


const ossStages = new Set(["validation", "revision", "read", "reread", "transaction", "seal", "namespace", "lifecycle", "persist", "commit"]);
const lifecycleActions = new Map(Object.entries({
  missing: "adminUI.ossRuleMissing", disabled: "adminUI.ossRuleOff", days: "editorFlow.ossDays",
  filtered: "editorFlow.ossFilter", prefix: "editorFlow.ossPrefix", access_denied: "editorFlow.ossAccess",
  endpoint: "editorFlow.ossEndpoint", timeout: "editorFlow.ossNetwork", connection: "editorFlow.ossNetwork",
  provider_unavailable: "editorFlow.ossNetwork", unattested_delivery_origin: "adminUI.lifecycle.origin",
  public_acl: "adminUI.lifecycle.private", anonymous_read: "adminUI.lifecycle.private", unsafe: "adminUI.lifecycle.private",
  block_disabled: "adminUI.lifecycle.block", anonymous_probe_inconclusive: "adminUI.lifecycle.anonymous",
  versioned: "adminUI.lifecycle.versioned", expiration: "adminUI.lifecycle.expiration",
  malformed_policy: "adminUI.lifecycle.malformed", readback_mismatch: "adminUI.lifecycle.mismatch",
  probe_unavailable: "adminUI.lifecycle.probe", unknown: "adminUI.lifecycle.probe",
  unavailable: "adminUI.lifecycle.probe", acl_unavailable: "adminUI.lifecycle.probe", block_unavailable: "adminUI.lifecycle.probe",
  credentials: "adminUI.lifecycle.credentials", checksum: "adminUI.lifecycle.checksum", unsupported: "adminUI.lifecycle.unsupported",
}));
const ossReasons = new Set([...lifecycleActions.keys(), "json", "settings", "changed", "read_error", "decrypt_error",
  "probe", "begin", "lock", "encryption", "reserve", "write", "activity", "dependencies"]);
const ossOperations = new Set(["policy", "acl", "public_access_block", "anonymous_head", "versioning", "get_lifecycle", "put_lifecycle", "readback"]);
const ossProviderCodes = new Set([
  "NoSuchLifecycle", "NoSuchLifecycleConfiguration", "NoSuchBucket", "PermanentRedirect", "InvalidRegion",
  "InvalidBucketName", "AuthorizationHeaderMalformed", "InvalidAccessKeyId", "SignatureDoesNotMatch", "InvalidSecurityToken",
  "InvalidToken", "ExpiredToken", "RequestTimeTooSkewed", "AccessDenied", "InvalidDigest", "BadDigest", "MissingContentMD5",
  "MalformedXML", "InvalidRequest", "InvalidArgument", "NotImplemented", "MethodNotAllowed", "SlowDown", "ServiceUnavailable", "unknown",
]);

export type OSSDiagnostic = {
  text: string;
  requestId?: string;
  uncertain: boolean;
  stage?: string;
  reason?: string;
  operation?: string;
  providerCode?: string;
  providerStatus?: number;
  field?: "extensionText" | "endpoint" | "publicEndpoint" | "prefix";
};

export function ossRequestId(error: unknown, t: ErrorTranslator) {
  const id = error instanceof ApiError ? (error.details as { requestId?: unknown } | null)?.requestId : undefined;
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(id) ? t("editorFlow.requestId", { id }) : "";
}

export function ossAccessDiagnostic(access: { state: string; reason: string; anonymousStatus?: number }, t: ErrorTranslator): OSSDiagnostic {
  const reason = lifecycleActions.has(access.reason) ? access.reason : "probe_unavailable";
  const status = access.anonymousStatus;
  return {
    text: t(lifecycleActions.get(reason) ?? "adminUI.lifecycle.probe"), uncertain: false, reason,
    operation: reason === "acl_unavailable" || reason === "public_acl" ? "acl"
      : reason.startsWith("block_") ? "public_access_block" : reason.startsWith("anonymous_") ? "anonymous_head" : undefined,
    providerStatus: status && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined,
  };
}

export function ossSaveDiagnostic(error: unknown, t: ErrorTranslator, mode: "save" | "check" | "initialize" = "save"): OSSDiagnostic {
  const saving = mode === "save";
  if (!(error instanceof ApiError)) return {
    text: t(saving ? "editorFlow.ossUnknown" : mode === "initialize" ? "adminUI.lifecycle.recheck" : "editorFlow.ossNetwork"),
    uncertain: saving,
  };
  const details = error.details as (Pick<OSSDiagnostic, "stage" | "reason" | "operation" | "providerCode" | "providerStatus">
    & { unchanged?: boolean | null }) | null;
  const stage = details?.stage && ossStages.has(details.stage) ? details.stage : undefined;
  const reason = details?.reason && ossReasons.has(details.reason) ? details.reason : undefined;
  const operation = details?.operation && ossOperations.has(details.operation) ? details.operation : undefined;
  const providerCode = details?.providerCode && ossProviderCodes.has(details.providerCode) ? details.providerCode : undefined;
  const status = details?.providerStatus;
  const providerStatus = status && Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
  const uncertain = saving && (stage === "commit" || details?.unchanged === null || (details?.unchanged !== true && error.status >= 500));
  let action: string;
  let field: OSSDiagnostic["field"];
  if (stage === "lifecycle" || ["lifecycle_policy_error", "storage_probe_unavailable", "unsafe_storage"].includes(error.code)) {
    if (reason === "endpoint" || reason === "prefix") field = reason;
    if (reason === "unattested_delivery_origin") field = "publicEndpoint";
    action = t(lifecycleActions.get(reason ?? "") ?? (error.code === "lifecycle_policy_error" ? "editorFlow.ossRule" : "adminUI.lifecycle.probe"));
  } else switch (error.code) {
    case "OSS_CONFIG_INVALID":
      if (reason === "endpoint") field = "endpoint";
      action = t(!saving ? "adminUI.lifecycle.invalid" : reason === "endpoint" ? "editorFlow.ossEndpoint" : reason === "json" ? "adminUI.ossJson" : "editorFlow.ossInvalid");
      break;
    case "OSS_DRAIN_REQUIRED": action = t("adminUI.lifecycle.drain"); break;
    case "OSS_CONFIG_CHANGED": action = t("adminUI.ossChanged"); break;
    case "oss_namespace_unavailable": action = t("editorFlow.ossNamespace"); field = "prefix"; break;
    case "OSS_CONFIG_UNAVAILABLE": case "OSS_CONFIG_SAVE_FAILED":
      action = t(reason === "decrypt_error" || stage === "seal" ? "editorFlow.ossKey" : "editorFlow.ossDatabase");
      break;
    default:
      action = apiErrorMessage(error, t, t(error.status === 401 || error.status === 403 ? "apiErrors.HTTP_" + error.status : "editorFlow.ossCheck"));
  }
  // Only echo the bounded correlation token and explicitly documented enums.
  const requestId = ossRequestId(error, t);
  const text = [
    uncertain ? t("editorFlow.ossUnknown") : saving && details?.unchanged === true && t("editorFlow.ossUnchanged"),
    action,
    (operation === "put_lifecycle" || operation === "readback" || mode === "initialize") && t("adminUI.lifecycle.recheck"),
    error.retryAfter > 0 && t("adminUI.ossRetry", { seconds: error.retryAfter }),
    requestId,
  ].filter(Boolean).join(" ");
  return { text, uncertain, field, stage, reason, operation, providerCode, providerStatus, requestId };
}

export function readFailure(cause: unknown) {
  const delay = cause instanceof ApiError ? cause.retryAfter : 0;
  return { cause, deadline: delay ? Date.now() + delay * 1000 : 0 };
}
export type ReadFailure = ReturnType<typeof readFailure>;
