"use client";

import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { createContext, use, useDeferredValue, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { loadLocaleDictionary, readMessage, type Messages } from "./locale-dictionaries.mts";
import { formatI18nMessage, parseI18nOverrides, readI18nOverride, type I18nOverrides } from "./i18n-message.mts";
import {
  defaultUILocale,
  readUILocaleCookie,
  resolveUILocaleSyncHint,
  serializeUILocaleCookie,
  supportedUILocales,
  type UILocale,
} from "./ui-locale.mts";

export type Locale = UILocale;
export type TranslationValue = string | Messages;

const defaultLocale = defaultUILocale;
export const supportedLocales = supportedUILocales;

const localeSyncStorageKey = "mcmods-ui-locale-sync";
let localeSyncChangedAt = 0;
let temporaryLocale: Locale | undefined;
const overrideStorageKey = "mcmods-i18n-overrides";
const overrideEditStorageKey = "mcmods-i18n-edit-version";
// In-flight local suggestions must also notice edits that restore the same text.
// The storage fingerprint detects writes in other tabs before an event is delivered.
let overrideEditVersion = 0;

const I18nContext = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  setTranslation: (locale: Locale, key: string, value: string) => void;
  setTranslations: (locale: Locale, values: Record<string, string>) => void;
  getTranslationEditVersion: () => string;
  setTranslationsIfUnchanged: (version: string, locale: Locale, values: Record<string, string>) => boolean;
  resetTranslation: (locale: Locale, key: string) => void;
  overrides: I18nOverrides;
} | null>(null);

export function I18nProvider({ children, initialLocale, initialMessages }: {
  children: React.ReactNode;
  initialLocale: Locale;
  initialMessages: Messages;
}) {
  const requestedLocale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, () => initialLocale);
  const locale = useDeferredValue(requestedLocale);
  const messages = locale === initialLocale ? initialMessages : use(loadLocaleDictionary(locale)).default;
  const overrideSnapshot = useSyncExternalStore(subscribeLocale, getOverrideSnapshot, () => "{}");
  const overrides = useMemo(() => parseI18nOverrides(overrideSnapshot), [overrideSnapshot]);

  const setLocale = useCallback((nextLocale: Locale) => {
    persistLocale(nextLocale);
    localeSyncChangedAt = Date.now();
    writeBrowserStorage(localeSyncStorageKey, `${localeSyncChangedAt}:${nextLocale}`);
    window.dispatchEvent(new Event("mcmods-locale-change"));
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = "ltr";
  }, [locale]);

  const setTranslation = useCallback((nextLocale: Locale, key: string, value: string) => {
    overrideEditVersion += 1;
    writeBrowserStorage(overrideEditStorageKey, crypto.randomUUID());
    const nextOverrides = parseI18nOverrides(readBrowserStorage(overrideStorageKey) ?? "{}");
    nextOverrides[nextLocale] = { ...(nextOverrides[nextLocale] ?? {}), [key]: value };
    writeBrowserStorage(overrideStorageKey, JSON.stringify(nextOverrides));
    window.dispatchEvent(new Event("mcmods-locale-change"));
  }, []);

  const setTranslations = useCallback((nextLocale: Locale, values: Record<string, string>) => {
    overrideEditVersion += 1;
    writeBrowserStorage(overrideEditStorageKey, crypto.randomUUID());
    const nextOverrides = parseI18nOverrides(readBrowserStorage(overrideStorageKey) ?? "{}");
    nextOverrides[nextLocale] = { ...(nextOverrides[nextLocale] ?? {}), ...values };
    writeBrowserStorage(overrideStorageKey, JSON.stringify(nextOverrides));
    window.dispatchEvent(new Event("mcmods-locale-change"));
  }, []);

  const getTranslationEditVersion = useCallback(() => `${overrideEditVersion}:${readBrowserStorage(overrideEditStorageKey) ?? ""}:${readBrowserStorage(overrideStorageKey) ?? "{}"}`, []);
  const setTranslationsIfUnchanged = useCallback((version: string, nextLocale: Locale, values: Record<string, string>) => {
    if (version !== getTranslationEditVersion()) return false;
    setTranslations(nextLocale, values);
    return true;
  }, [getTranslationEditVersion, setTranslations]);

  const resetTranslation = useCallback((nextLocale: Locale, key: string) => {
    overrideEditVersion += 1;
    writeBrowserStorage(overrideEditStorageKey, crypto.randomUUID());
    const nextOverrides = parseI18nOverrides(readBrowserStorage(overrideStorageKey) ?? "{}");
    if (nextOverrides[nextLocale]) delete nextOverrides[nextLocale]?.[key];
    writeBrowserStorage(overrideStorageKey, JSON.stringify(nextOverrides));
    window.dispatchEvent(new Event("mcmods-locale-change"));
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      const original = readMessage(messages, key);
      return formatI18nMessage(readI18nOverride(original, overrides[locale], key) ?? original ?? key, params);
    },
    [locale, messages, overrides],
  );

  const value = useMemo(
    () => ({ locale, setLocale, t, setTranslation, setTranslations, getTranslationEditVersion, setTranslationsIfUnchanged, resetTranslation, overrides }),
    [overrides, locale, resetTranslation, setLocale, setTranslation, setTranslations, getTranslationEditVersion, setTranslationsIfUnchanged, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used within I18nProvider");
  return value;
}

function subscribeLocale(onStoreChange: () => void) {
  const onStorageChange = (event: StorageEvent) => {
    if (event.key === localeSyncStorageKey) {
      const hint = resolveUILocaleSyncHint(event.newValue, readBrowserStorage(localeSyncStorageKey), localeSyncChangedAt);
      if (hint) {
        localeSyncChangedAt = hint.changedAt;
        persistLocale(hint.locale);
      }
    }
    if (event.key === overrideStorageKey || event.key === overrideEditStorageKey || event.key === null) overrideEditVersion += 1;
    onStoreChange();
  };
  window.addEventListener("storage", onStorageChange);
  window.addEventListener("mcmods-locale-change", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorageChange);
    window.removeEventListener("mcmods-locale-change", onStoreChange);
  };
}

function cookieLocale() {
  try { return readUILocaleCookie(document.cookie); } catch { return undefined; }
}

function persistLocale(locale: Locale) {
  temporaryLocale = locale;
  try {
    document.cookie = serializeUILocaleCookie(locale);
    if (cookieLocale() === locale) temporaryLocale = undefined;
  } catch { /* Keep the in-memory selection when cookies are unavailable. */ }
}

function getLocaleSnapshot(): Locale {
  return temporaryLocale ?? cookieLocale() ?? defaultLocale;
}

function getOverrideSnapshot() {
  return readBrowserStorage(overrideStorageKey) ?? "{}";
}
