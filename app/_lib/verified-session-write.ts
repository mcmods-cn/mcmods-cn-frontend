import { API_BASE_URL, apiRequest, isBearerAccessToken } from "./api";
import type { captureAuthenticatedSession } from "./auth";
import { runAuthenticationMutation } from "./authentication-mutation.mts";

// The Cookie can change before another tab's login broadcast arrives. Read the
// actual identity under the same lock used by sign-in and sign-out.
export function withVerifiedSession<T>(
  token: string,
  session: ReturnType<typeof captureAuthenticatedSession>,
  write: (verify: () => Promise<void>, signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const lifetime = signal ? AbortSignal.any([signal, session.signal]) : session.signal;
  return runAuthenticationMutation(API_BASE_URL, async ({ assertCurrent, signal: owned }) => {
    function check() {
      lifetime.throwIfAborted();
      assertCurrent();
      if (!session.isCurrent()) throw new DOMException("The signed-in account changed.", "AbortError");
    }
    async function verify() {
      check();
      const identity = await apiRequest<{ id: string; sessionMarker?: string }>("/api/v1/auth/me", {
        cache: "no-store", credentials: isBearerAccessToken(token) ? "omit" : "include", signal: owned,
      }, token);
      check();
      if (identity.id !== session.subjectId || (session.sessionMarker && identity.sessionMarker !== session.sessionMarker)) {
        throw new DOMException("The signed-in account changed.", "AbortError");
      }
    }
    await verify();
    const result = await write(verify, owned);
    check();
    return result;
  }, lifetime);
}
