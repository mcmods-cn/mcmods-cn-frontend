import { reportBackendAvailability } from "./backend-status";
import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { ApiError } from "./api-error.mts";
import { publicAPIURL, resolvePublicAPIBaseURL } from "./deployment-env.mts";
export { ApiError } from "./api-error.mts";

export const API_BASE_URL = resolvePublicAPIBaseURL(
  process.env.NEXT_PUBLIC_API_BASE_URL,
  process.env.NODE_ENV,
);

let observedAuthorizationVersion = "";
let observedProjectAclVersion = "";
let authenticationGeneration = 0;

export function advanceAuthenticationGeneration() {
  authenticationGeneration += 1;
  observedAuthorizationVersion = "";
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
  options: RequestInit = {},
  token?: string,
  fetcher?: typeof fetch,
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  if (isBearerAccessToken(token)) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (typeof window !== "undefined" && isMutation(options.method)) {
    headers.set("X-Client-ID", browserClientID());
    if (!headers.has("X-Request-ID")) headers.set("X-Request-ID", globalThis.crypto?.randomUUID?.() ?? `request-${Date.now()}`);
  }

  const response = await backendFetch(publicAPIURL(path, API_BASE_URL), {
    ...options,
    credentials: options.credentials ?? "include",
    headers,
    protectedSession: !["/api/v1/auth/login", "/api/v1/auth/email-login", "/api/v1/auth/register"].includes(path),
  }, fetcher);

  // DELETE endpoints intentionally return an empty 204 response.
  if (response.status === 204) return undefined as T;

  const envelope = (await response.json().catch((error: unknown) => {
    options.signal?.throwIfAborted();
    if (isAbortError(error)) throw error;
    return {};
  })) as ApiEnvelope<T>;
  if (!response.ok) {
    throw new ApiError(envelope.error ?? "请求失败", response.status, envelope.code, envelope.retryAfter, envelope.details);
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
    if (generation === authenticationGeneration) observeAuthenticationHeaders(response, protectedSession);
    // A structured JSON 502/503/504 is an API response from our backend, not
    // proof that the whole backend is offline. Optional dependencies (OSS,
    // mail, NATS, import providers, and others) deliberately use these status
    // codes while the synchronous API remains healthy. Infrastructure gateway
    // errors normally have no MCMods JSON response, so only those should raise
    // the global outage banner. The feature that failed still receives and
    // displays its ApiError below.
    reportBackendAvailability(!isUnstructuredGatewayFailure(response));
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
  const permissionVersion = response.headers.get("x-mcmods-permission-version")?.trim() ?? "";
  const rbacVersion = response.headers.get("x-mcmods-rbac-version")?.trim() ?? "";
  if (!/^\d+$/.test(permissionVersion) || !/^\d+$/.test(rbacVersion)) return;
  const version = `${permissionVersion}:${rbacVersion}`;
  const acl = response.headers.get("x-mcmods-project-acl-version")?.trim() || "";
  const projectAclVersion = /^\d+$/.test(acl) ? acl : "";
  const changed = observedAuthorizationVersion && (observedAuthorizationVersion !== version
    || (projectAclVersion && projectAclVersion !== observedProjectAclVersion));
  observedAuthorizationVersion = version;
  if (projectAclVersion) observedProjectAclVersion = projectAclVersion;
  if (changed) {
    window.dispatchEvent(new CustomEvent("mcmods-permissions-changed", {
      detail: { permissionVersion, rbacVersion, projectAclVersion },
    }));
  }
}

export function rememberAuthorizationVersion(permissionVersion?: number, rbacVersion?: number, projectAclVersion?: number) {
  if (Number.isSafeInteger(projectAclVersion) && Number(projectAclVersion) >= 0) observedProjectAclVersion = String(projectAclVersion);
  if (permissionVersion === undefined) observedProjectAclVersion = "";
  observedAuthorizationVersion = Number.isSafeInteger(permissionVersion) && Number(permissionVersion) > 0
    && Number.isSafeInteger(rbacVersion) && Number(rbacVersion) > 0
    ? `${permissionVersion}:${rbacVersion}`
    : "";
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
