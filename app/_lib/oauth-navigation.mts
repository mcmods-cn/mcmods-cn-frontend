import { normalizeInternalPath } from "./navigation.ts";

export const oauthProviders = [
  { key: "wechat", label: "WeChat" },
  { key: "qq", label: "QQ" },
  { key: "google", label: "Google" },
  { key: "github", label: "GitHub" },
] as const;

export type OAuthProvider = typeof oauthProviders[number];
export type ProviderCode = OAuthProvider["key"];

export function findProvider(code: unknown) {
  return oauthProviders.find(item => item.key === code);
}

export const settingsPath = "/user?section=settings";

// Only a deliberate action in authenticated settings can construct a bind.
// /login/provider always initiates a normal login, even with an intent query.
export function oauthBindURL(apiBaseURL: string, code: ProviderCode) {
  return findProvider(code)
    ? `${apiBaseURL}/api/v1/auth/oauth/${code}/start?intent=bind&next=${encodeURIComponent(settingsPath)}`
    : "";
}

export function oauthProviderStartPath(provider: string, returnTo: unknown) {
  if (!findProvider(provider)) return "";
  const query = new URLSearchParams({ provider });
  const next = normalizeInternalPath(returnTo);
  if (next) query.set("next", next);
  return `/login/provider?${query}`;
}

export function oauthProviderRedirect(apiBaseURL: string, provider: unknown, returnTo: unknown) {
  if (!findProvider(provider)) return "";
  const next = normalizeInternalPath(returnTo);
  return `${apiBaseURL}/api/v1/auth/oauth/${provider}/start${next ? `?next=${encodeURIComponent(next)}` : ""}`;
}
