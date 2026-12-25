import { ApiError } from "./api-error.mts";

type Read = (ids: string[], signal: AbortSignal) => Promise<{ entityPublicIds: string[] }>;
type Scope = { requests: Map<string, Promise<Set<string>>>; until: number };
const scopes = new WeakMap<AbortSignal, Scope>();

export function favoritePageKey(ids: readonly string[]) {
  return JSON.stringify([...new Set(ids.filter(Boolean))].sort());
}

// The authorization signal changes on logout, login and permission refresh.
// A cookie token string alone does not distinguish two accounts.
export function readFavoritePage(signal: AbortSignal, type: string, page: string, read: Read) {
  signal.throwIfAborted();
  const key = type + ":" + page;
  const scope = scopes.get(signal) ?? { requests: new Map<string, Promise<Set<string>>>(), until: 0 };
  scopes.set(signal, scope);
  const pending = scope.requests.get(key);
  if (pending) return pending;
  const wait = scope.until - Date.now();
  if (wait > 0) return Promise.reject(new ApiError("Retry-After", 429, "", Math.ceil(wait / 1000)));

  const request = read(JSON.parse(page), signal).then(summary => {
    signal.throwIfAborted();
    if (!Array.isArray(summary.entityPublicIds)) throw new Error("Invalid favorite summary");
    return new Set(summary.entityPublicIds);
  }).catch(error => {
    if (error instanceof ApiError && error.retryAfter > 0) {
      scope.until = Math.max(scope.until, Date.now() + error.retryAfter * 1000);
    }
    throw error;
  }).finally(() => {
    if (scope.requests.get(key) === request) scope.requests.delete(key);
  });
  scope.requests.set(key, request);
  return request;
}

export function invalidateFavoriteReads(signal: AbortSignal) {
  scopes.get(signal)?.requests.clear();
}

export function favoriteRetryDelay(error: unknown, attempt: number) {
  if (error instanceof ApiError && error.status < 500 && error.status !== 429 && error.status !== 408) return 0;
  const retryAfter = error instanceof ApiError ? error.retryAfter : 0;
  if (attempt >= 3 && !retryAfter) return 0;
  return Math.max(retryAfter, 2 ** Math.min(attempt, 5));
}
