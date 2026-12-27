import { findProvider, type ProviderCode } from "./oauth-navigation.mts";

export type OAuthIdentity = {
  provider: ProviderCode;
  displayName: string;
  enabled: boolean;
  bound: boolean;
  canUnbind: boolean;
  externalDisplayName: string;
  boundAt: string | null;
};
export type OAuthIdentities = { hasPassword: boolean; providers: OAuthIdentity[] };

export function readIdentities(data: OAuthIdentities) {
  if (typeof data?.hasPassword !== "boolean" || !Array.isArray(data.providers) ||
      new Set(data.providers.map(row => row.provider)).size !== data.providers.length ||
      data.providers.some(row => !findProvider(row.provider) || typeof row.enabled !== "boolean" ||
        typeof row.bound !== "boolean" || typeof row.canUnbind !== "boolean" ||
        typeof row.displayName !== "string" || typeof row.externalDisplayName !== "string" ||
        !(row.boundAt === null || (typeof row.boundAt === "string" && Number.isFinite(Date.parse(row.boundAt)))))) {
    throw new Error("Invalid OAuth identity list");
  }
  return data;
}

export type BindNotice = { key: string; provider?: ProviderCode; success?: boolean };

export function bindNotice(query: URLSearchParams): BindNotice | undefined {
  const errors = query.getAll("oauth_bind_error");
  const codes = query.getAll("oauth_bound");
  if (!errors.length && !codes.length) return;
  if (!errors.length && codes.length === 1) {
    const provider = findProvider(codes[0]);
    if (provider) return { key: "oauthBind.success", success: true, provider: provider.key };
  }
  switch (errors[0]) {
    case "already_bound_other": return { key: "oauthBind.other" };
    case "provider_already_bound": return { key: "oauthBind.replace" };
    case "session": return { key: "oauthBind.session" };
    case "cancelled": return { key: "oauthBind.cancelled" };
    case "provider": return { key: "oauthBind.providerError" };
    default: return { key: "oauthBind.unavailable" };
  }
}
