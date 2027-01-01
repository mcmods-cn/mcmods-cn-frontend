import { reportBackendAvailability } from "./backend-status";
import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { ApiError, backendUnavailableDetails, retryDelay } from "./api-error.mts";
import { publicAPIURL, resolvePublicAPIBaseURL } from "./deployment-env.mts";
export { ApiError } from "./api-error.mts";

export const API_BASE_URL = resolvePublicAPIBaseURL(
  process.env.NEXT_PUBLIC_API_BASE_URL,
  process.env.NODE_ENV,
);

let observedPermission = "";
let observedRBAC = "";
let recheckingVersions = false;
let observedProjectAclVersion = "";
let authenticationGeneration = 0;

export function advanceAuthenticationGeneration() {
  authenticationGeneration += 1;
  observedPermission = observedRBAC = "";
  recheckingVersions = false;
  observedProjectAclVersion = "";
}

type ApiEnvelope<T> = {
  data?: T;
  error?: string;
  code?: string;
  retryAfter?: number;
  details?: unknown;
};

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { expectedStatus?: number; onHeaders?: (headers: Headers) => void; parseJSON?: (source: string) => unknown } = {},
  token?: string,
  fetcher?: typeof fetch,
): Promise<T> {
  const { parseJSON, onHeaders, expectedStatus, ...request } = options;
  // Include body consumption in the budget. Long-running jobs use separate polling reads.
  const deadline = AbortSignal.timeout(60_000);
  request.signal = request.signal ? AbortSignal.any([request.signal, deadline]) : deadline;
  const headers = new Headers(request.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (typeof request.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (isBearerAccessToken(token)) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (typeof window !== "undefined" && isMutation(options.method)) {
    headers.set("X-Client-ID", browserClientID());
    if (!headers.has("X-Request-ID")) headers.set("X-Request-ID", globalThis.crypto?.randomUUID?.() ?? `request-${Date.now()}`);
  }

  const response = await backendFetch(publicAPIURL(path, API_BASE_URL), {
    ...request,
    cache: "no-store",
    credentials: options.credentials ?? "include",
    headers,
    protectedSession: !["/api/v1/auth/login", "/api/v1/auth/email-login", "/api/v1/auth/register"].includes(path),
  }, fetcher);

  if (response.ok) onHeaders?.(response.headers);
  if (response.ok && expectedStatus !== undefined && response.status !== expectedStatus) {
    throw new ApiError("Unexpected API response", response.status, "API_RESPONSE_EMPTY");
  }
  // DELETE and verified binary relays intentionally return an empty 204 response.
  if (response.status === 204) return undefined as T;

  const body = parseJSON && response.ok ? response.text().then(parseJSON) : response.json();
  const envelope = (await body.catch((error: unknown) => {
    request.signal?.throwIfAborted();
    if (isAbortError(error)) throw error;
    return {};
  }) ?? {}) as ApiEnvelope<T>;
  if (!response.ok) {
    throw new ApiError(envelope.error ?? "请求失败", response.status, envelope.code, retryDelay(response.headers.get("retry-after"), envelope.retryAfter), envelope.details ?? (response.status === 503 ? backendUnavailableDetails(envelope) : undefined));
  }
  if (typeof envelope.data === "undefined") {
    throw new ApiError("API response is missing data", response.status, "API_RESPONSE_EMPTY");
  }
  return envelope.data;
}

export async function backendFetch(input: RequestInfo | URL, { protectedSession, ...init }: RequestInit & { protectedSession?: boolean } = {}, fetcher: typeof fetch = fetch) {
  const generation = authenticationGeneration;
  try {
    const response = await fetcher(input, init);
    // The link endpoint verifies the submitted site password after authenticating
    // the session. Only that specific rejection is retryable in the same form.
    // An explicit session invalidation header always takes priority.
    if (protectedSession && response.status === 401 && init.method === "POST" &&
        typeof input === "string" && input.startsWith(API_BASE_URL) &&
        /^\/api\/v1\/auth\/oauth\/(wechat|qq|google|github)\/link$/.test(input.slice(API_BASE_URL.length))) {
      const challenge = await response.clone().json().catch(() => undefined);
      if (challenge?.code === "INVALID_CREDENTIALS") protectedSession = false;
    }
    if (generation === authenticationGeneration && ![429, 503].includes(response.status)) observeAuthenticationHeaders(response, protectedSession);
    let unavailable = isUnstructuredGatewayFailure(response);
    // Startup and dependency outages return a readiness snapshot before the normal API handler.
    if (response.status === 503 && !unavailable && !response.headers.has("x-mcmods-api-response")) {
      const envelope: unknown = await response.clone().json().catch(() => undefined);
      unavailable = Boolean(backendUnavailableDetails(envelope));
    }
    reportBackendAvailability(!unavailable);
    return response;
  } catch (error) {
    // Effect cleanup and route changes intentionally abort obsolete requests.
    // An AbortError says nothing about backend health and must not raise the
    // global outage banner.
    if (!isAbortError(error) && !init.signal?.aborted) {
      reportBackendAvailability(false);
    }
    throw error;
  }
}

function observeAuthenticationHeaders(response: Response, protectedSession = false) {
  if (typeof window === "undefined") return;
  if (response.headers.get("x-mcmods-auth-state") === "invalid" || (protectedSession && response.status === 401)) {
    clearExpiredAuth();
    return;
  }
  const values = ["permission", "rbac", "project-acl"].map(key =>
    response.headers.get(`x-mcmods-${key}-version`)?.trim() ?? "");
  if (!values.some(Boolean)) return;
  const unknown = values.some(value => value && !/^\d{1,20}$/.test(value));
  const before = [observedPermission, observedRBAC, observedProjectAclVersion];
  const after = values.map((value, i) => newerVersion(before[i], value));
  [observedPermission, observedRBAC, observedProjectAclVersion] = after;
  if (after.some((value, i) => before[i] && value !== before[i]) || (unknown && !recheckingVersions)) {
    recheckingVersions ||= unknown;
    window.dispatchEvent(new CustomEvent("mcmods-permissions-changed", {
      detail: { permissionVersion: after[0], rbacVersion: after[1], projectAclVersion: after[2] },
    }));
  }
}

function newerVersion(current: string, candidate: string) {
  if (!/^\d{1,20}$/.test(candidate)) return current;
  return !current || BigInt(candidate) > BigInt(current) ? candidate : current;
}

export function currentProjectAclVersion(header: string | null = observedProjectAclVersion): number | undefined {
  const value = header?.trim();
  if (!value || !/^\d+$/.test(value)) return undefined;
  const version = Number(value);
  return Number.isSafeInteger(version) ? version : undefined;
}

export function rememberAuthorizationVersion(permissionVersion?: number, rbacVersion?: number, projectAclVersion?: number) {
  recheckingVersions = false;
  if (permissionVersion === undefined) {
    observedPermission = observedRBAC = observedProjectAclVersion = "";
    return;
  }
  observedPermission = newerVersion(observedPermission, String(permissionVersion));
  observedRBAC = newerVersion(observedRBAC, String(rbacVersion));
  observedProjectAclVersion = newerVersion(observedProjectAclVersion, String(projectAclVersion));
}

export function isUnstructuredGatewayFailure(response: Pick<Response, "status" | "headers">) {
  if (![502, 503, 504].includes(response.status)) return false;
  if (response.headers.get("x-mcmods-api-response") === "1") return false;
  // Keep the JSON fallback during rolling deployments while older backend
  // instances may not have the explicit response marker yet.
  return !response.headers.get("content-type")?.toLowerCase().includes("application/json");
}

function isMutation(method?: string) {
  return Boolean(method && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()));
}

function browserClientID() {
  const storageKey = "mcmods-client-id";
  const existing = readBrowserStorage(storageKey);
  if (existing) return existing;
  const value = globalThis.crypto?.randomUUID?.() ?? `client-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  writeBrowserStorage(storageKey, value);
  return value;
}

function isAbortError(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

function clearExpiredAuth() {
  window.dispatchEvent(new Event("mcmods-auth-expired"));
}

export function isBearerAccessToken(token?: string) {
  return Boolean(token && token.split(".").length === 3);
}
