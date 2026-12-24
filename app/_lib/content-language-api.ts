import { captureAuthenticatedSession } from "./auth";
import { apiRequest } from "./api";

export type ContentLanguageSettings = {
  primaryLocale: string;
  secondaryLocale: string;
  editableLocales: string[];
};

let cached: { session: AbortSignal; expires: number; value: Promise<ContentLanguageSettings> } | undefined;

export function loadContentLanguageSettings(token: string) {
  const { signal, isCurrent } = captureAuthenticatedSession(token);
  if (isCurrent() && cached?.session === signal && cached.expires > Date.now()) return cached.value;
  const value = apiRequest<ContentLanguageSettings>("/api/v1/users/me/content-languages", { signal }, token);
  if (isCurrent()) {
    cached = { session: signal, expires: Date.now() + 30_000, value };
    void value.catch(() => { if (cached?.value === value) cached = undefined; });
  }
  return value;
}

export async function contentLanguages(token: string, locale: string) {
  const settings = token ? await loadContentLanguageSettings(token).catch(() => undefined) : undefined;
  return { primaryLocale: settings?.primaryLocale || locale, secondaryLocale: settings?.secondaryLocale || "" };
}

export async function saveContentLanguageSettings(primaryLocale: string, secondaryLocale: string, token: string) {
  const result = await apiRequest<ContentLanguageSettings>(
    "/api/v1/users/me/content-languages",
    {
      method: "PUT",
      body: JSON.stringify({ primaryLocale, secondaryLocale }),
    },
    token,
  );
  cached = undefined;
  return result;
}
