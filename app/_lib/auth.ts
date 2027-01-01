"use client";

import type { ImportableProjectType } from "./project-import-source.mts";
import { clearActivity, activityScope } from "./session-activity.mts";
import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { useEffect, useState } from "react";
import { API_BASE_URL, advanceAuthenticationGeneration, apiRequest, ApiError, backendFetch, isBearerAccessToken, currentProjectAclVersion, rememberAuthorizationVersion } from "./api";
import { retryDelay } from "./api-error.mts";
import { realtimeQueryCoordinator } from "./realtime-query-cache.mts";
import { runAuthenticationMutation } from "./authentication-mutation.mts";

type AuthPermissionRule = {
  code: string;
  allow: boolean;
  priority: number;
  source?: string;
};

export type AuthUser = {
  id: string;
  username: string;
  email: string;
  roleCodes: string[];
  permissionRules: AuthPermissionRule[];
  permissionVersion: number;
  rbacVersion: number;
  projectAclVersion?: number;
  avatarUrl?: string;
  signature?: string;
};

type SessionIdentity = AuthUser & { sessionMarker?: string };

export type AuthResult = {
  sessionMarker?: string;
  token?: string;
  user: AuthUser;
};

export type AuthSnapshot = {
  loginRevision: number;
  generation: number;
  permissionsStale?: boolean;
  ready: boolean;
  token: string;
  user: AuthUser | null;
  error?: string;
  retryAt?: number;
  logoutStatus?: "pending" | "checking" | "retry" | "revoked" | "check" | "choose" | "source";
};

export const cookieSessionToken = "cookie-session";

const authSyncKey = "mcmods-auth-sync";
const profileSyncKey = "mcmods-profile-update";

const identity = {
  token: "", sessionMarker: "", broadcast: null as string | null, user: null as AuthUser | null,
  ready: false, error: "", retryAt: 0,
};
let permissionsStale = false;
let bootstrapController: AbortController | undefined;

function cancelBootstrap() {
  bootstrapController?.abort();
  bootstrapController = undefined;
  bootstrapRequest = null;
}

let bootstrapRequest: Promise<AuthUser | null> | null = null;
let queuedPermissionRefresh: Promise<AuthUser | null> | null = null;
let authGeneration = 0;
let authorization = new AbortController();
let sessionRevision = 0;
let loginRevision = 0;
function invalidateAuthorizedWork() {
  sessionRevision++;
  const previous = authorization;
  authorization = new AbortController();
  previous.abort();
}
let profileRevision = 0;
type SavedLogout = { id: string; sessionMarker: string; state: "retry" | "revoked" | "check" };
type LogoutPhase = { kind: "idle" | "choose" } | { kind: "pending" | "checking"; request: Promise<boolean> };
type LogoutIntent = SavedLogout & { token: string; phase: LogoutPhase };
let logoutIntent: LogoutIntent | undefined;
const authSubscribers = new Set<(snapshot: AuthSnapshot) => void>();
let authEventsInstalled = false;

function logoutView(intent?: LogoutIntent): AuthSnapshot["logoutStatus"] {
  if (!intent) return;
  if (intent.phase.kind !== "idle") return intent.phase.kind;
  return intent.id.startsWith("bearer:") && !intent.token ? "source" : intent.state;
}

function currentSnapshot(): AuthSnapshot {
  return { loginRevision, generation: sessionRevision, permissionsStale, ready: identity.ready, token: identity.token, user: identity.user, error: identity.error, retryAt: identity.retryAt, logoutStatus: logoutView(logoutIntent) };
}

function publishAuthSnapshot() {
  const snapshot = currentSnapshot();
  for (const subscriber of authSubscribers) subscriber(snapshot);
}

function clearIdentity() {
  if (identity.user) clearActivity(activityScope(identity.user.id, identity.sessionMarker, identity.broadcast));
  loginRevision++;
  if (identity.user) realtimeQueryCoordinator.forgetUser(identity.user.id);
  invalidateAuthorizedWork();
  permissionsStale = false;
  identity.token = "";
  identity.sessionMarker = "";
  identity.user = null;
  identity.error = "";
  identity.retryAt = 0;
  rememberAuthorizationVersion();
}

function expireAuthSnapshot() {
  clearIdentity();
  authGeneration++;
  advanceAuthenticationGeneration();
  cancelBootstrap();
  identity.ready = true;
  publishAuthSnapshot();
}

function readAuthSync() { return readBrowserStorage(authSyncKey, true); }
function writeAuthSync(value: string) { writeBrowserStorage(authSyncKey, value, true); }

// This digest identifies a session but cannot authenticate a request.
function validSessionMarker(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : "";
}

function pendingLogoutMarker(value: string | null): SavedLogout | undefined {
  if (!value || value.length > 512) return;
  const bound = /^signout-(retry|revoked|check):(-|[A-Za-z0-9_-]{43}):((?:cookie|bearer):.+)$/.exec(value);
  if (bound) return { state: bound[1] as SavedLogout["state"], sessionMarker: validSessionMarker(bound[2]), id: bound[3] };
  const old = /^logout-(pending|revoked):(.+)$/.exec(value);
  if (old) return { state: old[1] === "revoked" ? "revoked" : "check", sessionMarker: "", id: old[2] };
}

function storeLogout(intent: SavedLogout) {
  // Older clients ignore this prefix, so cannot replay our conditional intent
  // at their unconditional endpoint. No token or account data is persisted.
  writeAuthSync(`signout-${intent.state}:${intent.sessionMarker || "-"}:${intent.id}`);
}

export function hasUnconfirmedLogout() {
  return Boolean(logoutIntent || pendingLogoutMarker(readAuthSync()));
}

// Long-running editors can outlive both their React tree and their Cookie.
// Read the shared login marker synchronously, even before a storage event arrives.
export function captureAuthenticatedSession(token: string | undefined, expectedSubjectId?: string) {
  const generation = authGeneration;
  const subjectId = identity.user?.id || "";
  const sessionMarker = identity.sessionMarker;
  const marker = identity.broadcast;
  const signal = authorization.signal;
  return {
    signal,
    activityScope: activityScope(subjectId, sessionMarker, marker),
    loginGeneration: generation,
    subjectId,
    sessionMarker,
    isCurrent: () => Boolean(!signal.aborted && token && token === identity.token && subjectId && subjectId === identity.user?.id
      && (expectedSubjectId === undefined || expectedSubjectId === subjectId)
      && generation === authGeneration && sessionMarker === identity.sessionMarker
      && readAuthSync() === marker && !logoutIntent && !pendingLogoutMarker(marker)),
  };
}

function syncLogoutIntent(marker: string | null) {
  const saved = pendingLogoutMarker(marker);
  if (!saved) return false;
  if (logoutIntent?.id === saved.id) Object.assign(logoutIntent, saved);
  else logoutIntent = { ...saved, token: "", phase: { kind: "idle" } };
  expireAuthSnapshot();
  return true;
}

function synchronizeAuthTabs(event: StorageEvent) {
  if (event.key === profileSyncKey && identity.user && event.newValue?.startsWith(`${identity.user.id}:`)) {
    void bootstrapAuth(true);
    return;
  }
  if (event.key !== authSyncKey || (event.storageArea && readAuthSync() !== event.newValue)) return;
  if (syncLogoutIntent(event.newValue)) return;
  if (event.newValue?.startsWith("logout:")) {
    logoutIntent = undefined;
    expireAuthSnapshot();
  } else if (event.newValue?.startsWith("login:")) {
    logoutIntent = undefined;
    // Invalidate once for the whole module, rather than once for every hook.
    expireAuthSnapshot();
    identity.ready = false;
    publishAuthSnapshot();
    void bootstrapAuth();
  }
}

function refreshAuthPermissions() {
  const pending = bootstrapRequest;
  if (pending && queuedPermissionRefresh === pending) return;
  if (identity.user) {
    permissionsStale = true;
    identity.user = { ...identity.user, permissionRules: [], roleCodes: [] };
  }
  invalidateAuthorizedWork();
  if (identity.user) realtimeQueryCoordinator.forgetUser(identity.user.id);
  publishAuthSnapshot();
  if (!pending) {
    void bootstrapAuth(true);
    return;
  }
  // An ACL can change after the server has already read the pending /me.
  if (queuedPermissionRefresh === pending) return;
  queuedPermissionRefresh = pending;
  const generation = authGeneration;
  void pending.then(() => {
    if (queuedPermissionRefresh === pending) queuedPermissionRefresh = null;
    if (generation === authGeneration && identity.user && !logoutIntent) void bootstrapAuth(true);
  });
}

export async function continueVerifiedLogin(token: string, initial: ReturnType<typeof captureAuthenticatedSession>) {
  while (bootstrapRequest) await bootstrapRequest;
  const next = captureAuthenticatedSession(token, initial.subjectId);
  if (!next.isCurrent() || identity.error || next.loginGeneration !== initial.loginGeneration
    || next.sessionMarker !== initial.sessionMarker) throw new DOMException("Session changed", "AbortError");
  return next;
}

function subscribeAuthSnapshot(subscriber: (snapshot: AuthSnapshot) => void) {
  authSubscribers.add(subscriber);
  if (!authEventsInstalled) {
    authEventsInstalled = true;
    syncLogoutIntent(readAuthSync());
    // One listener set belongs to the browser module for its window lifetime.
    // Hook subscriptions are removed independently on component unmount.
    window.addEventListener("storage", synchronizeAuthTabs);
    window.addEventListener("mcmods-auth-expired", () => {
      // Optional-auth reads keep reporting the same invalid cookie. Re-expiring
      // a settled guest would restart every read keyed by the session revision.
      if (identity.ready && !identity.user && !identity.token && !bootstrapRequest) return;
      expireAuthSnapshot();
    });
    window.addEventListener("mcmods-permissions-changed", refreshAuthPermissions);
    window.addEventListener("focus", () => {
      if (permissionsStale && !bootstrapRequest) void retryAuthentication();
    });
  }
  subscriber(currentSnapshot());
  if (!identity.ready && !identity.error) void bootstrapAuth();
  return () => { authSubscribers.delete(subscriber); };
}

function syncID() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}:${Math.random()}`;
}

// Check uncertain writes in the same queue. Never revive a pending logout.
export async function reconcileAuthentication() {
  if (hasUnconfirmedLogout()) return;
  cancelBootstrap();
  clearIdentity();
  authGeneration++;
  advanceAuthenticationGeneration();
  identity.ready = false;
  publishAuthSnapshot();
  await bootstrapAuth(true);
}

export function saveAuth(result: AuthResult) {
  if (!validIdentity(result?.user)
    || (result.sessionMarker !== undefined && result.sessionMarker !== "" && !validSessionMarker(result.sessionMarker))
    || (result.token !== undefined && result.token !== cookieSessionToken
      && (typeof result.token !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(result.token)))) {
    throw new ApiError("Invalid identity", 200, "API_RESPONSE_EMPTY");
  }
  const next = normalizeAuthUser(result.user);
  permissionsStale = false;
  if (identity.user) clearActivity(activityScope(identity.user.id, identity.sessionMarker, identity.broadcast));
  loginRevision++;
  if (identity.user) realtimeQueryCoordinator.forgetUser(identity.user.id);
  logoutIntent = undefined;
  invalidateAuthorizedWork();
  authGeneration += 1;
  advanceAuthenticationGeneration();
  cancelBootstrap();
  identity.error = "";
  identity.retryAt = 0;
  identity.token = result.token || cookieSessionToken;
  identity.sessionMarker = validSessionMarker(result.sessionMarker);
  identity.user = next;
  identity.ready = true;
  rememberAuthorizationVersion(identity.user.permissionVersion, identity.user.rbacVersion, identity.user.projectAclVersion);
  identity.broadcast = `login:${syncID()}`;
  writeAuthSync(identity.broadcast);
  publishAuthSnapshot();
}

// The OAuth return page reads a cookie already set by the server callback.
// A bookmarked return URL alone is not evidence of a new credential write.
export async function acceptOAuthSession(isCurrent: () => boolean, signal?: AbortSignal): Promise<AuthUser | null> {
  const marker = readAuthSync();
  const generation = authGeneration;
  if (logoutIntent || pendingLogoutMarker(marker)) return null;
  const result = await apiRequest<SessionIdentity>("/api/v1/auth/me", { signal: signal ?? AbortSignal.timeout(10_000) });
  if (!validIdentity(result)) {
    if (isCurrent() && generation === authGeneration) await reconcileAuthentication();
    throw new ApiError("Invalid OAuth identity", 200, "API_RESPONSE_EMPTY");
  }
  const { sessionMarker, ...user } = result;
  if (!isCurrent() || generation !== authGeneration || readAuthSync() !== marker) return null;
  saveAuth({ token: cookieSessionToken, user, sessionMarker });
  return user;
}

function profileFields(user: Pick<AuthUser, "username" | "avatarUrl" | "signature">) {
  return { username: user.username, avatarUrl: user.avatarUrl, signature: user.signature };
}

export function updateAuthProfile(session: ReturnType<typeof captureAuthenticatedSession>, fields: Pick<AuthUser, "username" | "avatarUrl" | "signature">) {
  if (!identity.user || !session.isCurrent()) return;
  identity.user = { ...identity.user, ...profileFields(fields) };
  profileRevision++;
  writeBrowserStorage(profileSyncKey, `${identity.user.id}:${syncID()}`);
  publishAuthSnapshot();
}

function ownsLogout(intent: LogoutIntent) {
  return logoutIntent === intent && pendingLogoutMarker(readAuthSync())?.id === intent.id;
}

function confirmLogout(intent: LogoutIntent) {
  if (!ownsLogout(intent)) return false;
  writeAuthSync(`logout:${intent.id}`);
  logoutIntent = undefined;
  expireAuthSnapshot();
  return true;
}

// An old or superseded intent may inspect the current cookie, never adopt it
// as the target of a retry. Keep the private UI closed on a read failure.
async function inspectCurrentSession(intent: LogoutIntent, assertCurrent: () => void, signal: AbortSignal) {
  try {
    const bearer = isBearerAccessToken(intent.token);
    const { sessionMarker, ...user } = await apiRequest<SessionIdentity>("/api/v1/auth/me", { signal, cache: "no-store", credentials: bearer ? "omit" : "include" }, intent.token);
    assertCurrent();
    if (ownsLogout(intent) && user.id) saveAuth({ user, sessionMarker, token: bearer ? intent.token : undefined });
  } catch (error) {
    assertCurrent();
    if (error instanceof ApiError && error.status === 401) return confirmLogout(intent);
  }
  return false;
}

function submitLogout(intent: LogoutIntent, explicitCurrent = false): Promise<boolean> {
  if ("request" in intent.phase) return intent.phase.request;
  const bearer = isBearerAccessToken(intent.token);
  // A legacy bearer never survives a reload. Its original tab owns the retry.
  if (intent.id.startsWith("bearer:") && !bearer) return Promise.resolve(false);
  const checkOnly = !explicitCurrent && (intent.state === "check" || (!intent.sessionMarker && !bearer));
  const request = runAuthenticationMutation(API_BASE_URL, async ({ fetch: fetcher, assertCurrent, signal }) => {
    if (!ownsLogout(intent)) return false;
    if (checkOnly) return inspectCurrentSession(intent, assertCurrent, signal);
    try {
      const path = intent.sessionMarker ? "/api/v1/auth/logout/if-current" : "/api/v1/auth/logout";
      const response = await apiRequest<{ ok: boolean }>(path, {
        method: "POST",
        credentials: bearer ? "omit" : "include",
        body: intent.sessionMarker ? JSON.stringify({ sessionMarker: intent.sessionMarker }) : undefined,
      }, intent.token, fetcher);
      if (response?.ok !== true) return false;
    } catch (error) {
      assertCurrent();
      if (!(error instanceof ApiError) || !ownsLogout(intent)) return false;
      if (error.status === 401) return confirmLogout(intent);
      const details = error.details as { committed?: boolean; operation?: string } | null;
      if (error.code === "SECURITY_VERSION_REFRESH_FAILED" && details?.committed === true && details.operation === "logout") {
        intent.state = "revoked";
      } else if (intent.sessionMarker && error.status === 409 && error.code === "AUTH_SESSION_CHANGED") {
        intent.state = "check";
        storeLogout(intent);
        if ("request" in intent.phase) intent.phase = { ...intent.phase, kind: "checking" };
        publishAuthSnapshot();
        return inspectCurrentSession(intent, assertCurrent, signal);
      } else if (intent.sessionMarker && (error.status === 404 || error.status === 405)) {
        // An older replica cannot process a conditional write. Never downgrade it.
        intent.state = "check";
      }
      storeLogout(intent);
      return false;
    }
    assertCurrent();
    return confirmLogout(intent);
  }).catch(() => false).finally(() => {
    if (logoutIntent !== intent) return;
    intent.phase = { kind: "idle" };
    publishAuthSnapshot();
  });
  intent.phase = { kind: checkOnly ? "checking" : "pending", request };
  return request;
}

export function signOutCurrentBrowserSession(): Promise<boolean> {
  const intent = logoutIntent;
  if (intent?.phase.kind !== "choose" || !ownsLogout(intent)) return Promise.resolve(false);
  const request = submitLogout(intent, true);
  publishAuthSnapshot();
  return request;
}

export function clearAuth(): Promise<boolean> {
  if (!logoutIntent) syncLogoutIntent(readAuthSync());
  if (logoutIntent) {
    const request = submitLogout(logoutIntent);
    publishAuthSnapshot();
    return request;
  }
  if (identity.ready && !identity.token && !identity.user) return Promise.resolve(true);
  const bearer = isBearerAccessToken(identity.token);
  const bound = Boolean(identity.sessionMarker || bearer);
  const intent: LogoutIntent = {
    id: `${bearer ? "bearer" : "cookie"}:${syncID()}`,
    sessionMarker: identity.sessionMarker,
    token: identity.token,
    state: bound ? "retry" : "check",
    phase: { kind: !bound && identity.user ? "choose" : "idle" },
  };
  logoutIntent = intent;
  storeLogout(intent);
  // Reserve the write before delivering the local dismissal to subscribers.
  const request = bound ? submitLogout(intent) : Promise.resolve(false);
  expireAuthSnapshot();
  return request;
}

export function useAuthSnapshot(): AuthSnapshot {
  const [snapshot, setSnapshot] = useState<AuthSnapshot>({ loginRevision: 0, generation: 0, ready: false, token: "", user: null });

  useEffect(() => subscribeAuthSnapshot(setSnapshot), []);

  useEffect(() => {
    const expiresAt = tokenExpiresAt(snapshot.token);
    if (!expiresAt) return;
    let timer = 0;
    const checkExpiration = () => {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        if (identity.token === snapshot.token) expireAuthSnapshot();
        return;
      }
      timer = window.setTimeout(checkExpiration, Math.min(remaining, 2_147_000_000));
    };
    checkExpiration();
    return () => window.clearTimeout(timer);
  }, [snapshot.token]);

  return snapshot;
}

export function canAccessAdmin(user: AuthUser | null) {
  return hasPermission(user, "admin.access");
}

export function canAccessReviewQueue(user: AuthUser | null) {
  if (hasPermission(user, "admin.*") || hasPermission(user, "content.review") || hasPermission(user, "project.review") || hasPermission(user, "project.review.*")) return true;
  return user?.permissionRules.some((rule) => {
    const code = rule.code.toLowerCase().trim();
    return code.startsWith("project.review.")
      && !/[<>*\[\]]/.test(code)
      && hasPermission(user, code);
  }) === true;
}

// Only the Mod endpoint uses the unsuffixed node. Servers have a separate submission flow.
export function projectCreatePermission(kind: ImportableProjectType) {
  if (kind === "mod") return "project.create";
  if (kind === "modpack") return "modpack.create";
  return `project.create.${kind}`;
}

export function canCreateProject(user: AuthUser | null | undefined, kind: ImportableProjectType) {
  return hasPermission(user, projectCreatePermission(kind));
}

export function canCreateMod(user: AuthUser | null | undefined) {
  return canCreateProject(user, "mod");
}

export function hasPermission(user: AuthUser | null | undefined, required: string) {
  return !!user && selectedPermissionRule(user, required)?.allow === true;
}

function selectedPermissionRule(user: AuthUser, required: string) {
  let selected: AuthPermissionRule | undefined;
  let selectedSpecificity = -1;
  for (const rule of user.permissionRules ?? []) {
    const specificity = permissionSpecificity(rule.code, required);
    if (specificity < 0) continue;
    if (!selected || rule.priority > selected.priority
      || (rule.priority === selected.priority && specificity > selectedSpecificity)
      || (rule.priority === selected.priority && specificity === selectedSpecificity && !rule.allow && selected.allow)) {
      selected = rule;
      selectedSpecificity = specificity;
    }
  }
  return selected;
}

// Mirrors projectPermission for editing and project automation. A project
// rule overrides the global edit permission, including an explicit denial.
export function hasProjectEditPermission(user: AuthUser | null | undefined, id: string) {
  if (!user || !id) return false;
  return selectedPermissionRule(user, `project.edit.${id}`)?.allow ?? hasPermission(user, "project.edit");
}

// Mirrors canEditProjectReviewTarget. A scoped denial takes precedence over the parent permission.
export function canEditProjectTarget(user: AuthUser, kind: string, id: string) {
  if (!id || !kind) return false;
  if (["admin.*", "content.review", "project.review"].some(permission => hasPermission(user, permission))) return true;
  const scoped = selectedPermissionRule(user, `project.edit.${id}`);
  if (kind === "minecraft_server" || kind === "server") return Boolean(scoped?.allow || hasPermission(user, "server.review"));
  return scoped?.allow ?? hasPermission(user, "project.edit");
}

function permissionSpecificity(rule: string, required: string) {
  if (rule === "*" || rule === "admin.*") return 0;
  if (rule === required) return rule.length + 10_000;
  if (rule.endsWith(".*") && required.startsWith(rule.slice(0, -1))) return rule.length - 1;
  return -1;
}

export function retryAuthentication() {
  if (Date.now() < identity.retryAt) return Promise.resolve(null);
  return bootstrapAuth(true);
}

async function bootstrapAuth(force = false) {
  if (logoutIntent) return null;
  if (identity.user && !force) return identity.user;
  if (bootstrapRequest) return bootstrapRequest;
  const generation = authGeneration;
  const loginBroadcast = readAuthSync();
  const requestedProfileRevision = profileRevision;
  const controller = bootstrapController = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
  const request = backendFetch(`${API_BASE_URL}/api/v1/auth/me?optional=1`, {
    signal, credentials: "include", cache: "no-store", redirect: "error",
    headers: { Accept: "application/json" },
  })
    .then(async (response) => {
      signal.throwIfAborted();
      if (!response.ok || response.status === 204) {
        if (generation !== authGeneration || loginBroadcast !== readAuthSync()) return null;
        if (response.status === 204 || response.status === 401) {
          clearIdentity();
        } else {
          const envelope = await response.json().catch(() => null);
          signal.throwIfAborted();
          if (generation !== authGeneration) return null;
          identity.error = String(response.status);
          const now = Date.now();
          const delay = retryDelay(response.headers.get("retry-after"), envelope?.retryAfter, now) * 1000;
          identity.retryAt = now + Math.min(delay, Number.MAX_SAFE_INTEGER - now);
        }
        return null;
      }
      const envelope = await response.json().catch(() => null) as { data?: SessionIdentity } | null;
      signal.throwIfAborted();
      if (queuedPermissionRefresh === request && identity.user) return null;
      if (generation !== authGeneration || loginBroadcast !== readAuthSync()) return null;
      if (!validIdentity(envelope?.data)) {
        clearIdentity();
        advanceAuthenticationGeneration();
        identity.error = "protocol";
        return null;
      }
      identity.error = "";
      identity.retryAt = 0;
      permissionsStale = false;
      identity.token = cookieSessionToken;
      identity.broadcast = loginBroadcast;
      const { sessionMarker, ...user } = envelope.data;
      const nextMarker = validSessionMarker(sessionMarker);
      const sameSession = identity.user?.id === user.id && (!nextMarker || !identity.sessionMarker || identity.sessionMarker === nextMarker);
      if (!sameSession) loginRevision++;
      if (identity.user && (!sameSession || JSON.stringify(identity.user.permissionRules) !== JSON.stringify(user.permissionRules)
          || JSON.stringify(identity.user.roleCodes) !== JSON.stringify(user.roleCodes) || (user.projectAclVersion !== undefined && identity.user.projectAclVersion !== user.projectAclVersion))) {
        invalidateAuthorizedWork();
        realtimeQueryCoordinator.forgetUser(identity.user.id);
        if (!sameSession) advanceAuthenticationGeneration();
      }
      identity.sessionMarker = nextMarker || (sameSession ? identity.sessionMarker : "");
      const headerAcl = currentProjectAclVersion(response.headers.get("x-mcmods-project-acl-version"));
      const refreshed = sameSession && identity.user && requestedProfileRevision !== profileRevision
        ? { ...user, ...profileFields(identity.user) } : user;
      identity.user = normalizeAuthUser(refreshed, headerAcl ?? (sameSession ? currentProjectAclVersion() ?? identity.user?.projectAclVersion : undefined));
      rememberAuthorizationVersion(identity.user.permissionVersion, identity.user.rbacVersion, identity.user.projectAclVersion);
      return identity.user;
    })
    .catch(() => { if (generation === authGeneration) identity.error = "network"; return null; })
    .finally(() => {
      if (bootstrapRequest === request) { bootstrapRequest = null; bootstrapController = undefined; }
      if (generation === authGeneration) {
        identity.ready = !identity.error || Boolean(identity.user);
        publishAuthSnapshot();
      }
    });
  bootstrapRequest = request;
  return request;
}

function validIdentity(user?: SessionIdentity): user is SessionIdentity {
  return Boolean(user && typeof user.id === "string" && user.id.trim()
    && typeof user.username === "string" && user.username.trim()
    && (user.sessionMarker === undefined || user.sessionMarker === "" || validSessionMarker(user.sessionMarker))
    && (user.projectAclVersion === undefined || (Number.isSafeInteger(user.projectAclVersion) && user.projectAclVersion >= 0))
    && Array.isArray(user.roleCodes) && user.roleCodes.every(code => typeof code === "string" && code.trim())
    && Array.isArray(user.permissionRules) && user.permissionRules.every(rule => rule && typeof rule.code === "string" && rule.code.trim()
      && typeof rule.allow === "boolean" && Number.isSafeInteger(rule.priority))
    && Number.isSafeInteger(user.permissionVersion) && user.permissionVersion > 0
    && Number.isSafeInteger(user.rbacVersion) && user.rbacVersion > 0);
}

function normalizeAuthUser(user: AuthUser, previousAcl?: number): AuthUser {
  return {
    ...user,
    projectAclVersion: Number.isSafeInteger(user.projectAclVersion) && Number(user.projectAclVersion) >= 0 ? user.projectAclVersion : previousAcl,
    roleCodes: Array.isArray(user.roleCodes) ? user.roleCodes : [],
    permissionRules: Array.isArray(user.permissionRules) ? user.permissionRules : [],
    permissionVersion: Number.isSafeInteger(user.permissionVersion) && user.permissionVersion > 0 ? user.permissionVersion : 1,
    rbacVersion: Number.isSafeInteger(user.rbacVersion) && user.rbacVersion > 0 ? user.rbacVersion : 1,
  };
}

function tokenExpiresAt(token: string): number | null {
  if (!isBearerAccessToken(token) || typeof window === "undefined") return null;
  const payload = token.split(".")[1];
  try {
    const normalized = payload.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const bytes = Uint8Array.from(window.atob(padded), (character) => character.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as { exp?: unknown };
    return typeof claims.exp === "number" && Number.isFinite(claims.exp) ? claims.exp * 1000 : null;
  } catch {
    return null;
  }
}
