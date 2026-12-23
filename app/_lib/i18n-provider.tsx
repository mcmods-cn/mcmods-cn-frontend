"use client";

import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { createContext, use, useDeferredValue, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { readMessage, type Messages } from "./locale-dictionaries.mts";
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
const overrideStorageKey = "mcmods-i18n-overrides:";
const overrideEditStorageKey = "mcmods-i18n-edit-version";
// In-flight local suggestions must also notice edits that restore the same text.
// The storage fingerprint detects writes in other tabs before an event is delivered.
let overrideEditVersion = 0;

export const RouteBundleContext = createContext<{ initial: string; current: string } | null>(null);
const loaded = new Map<string, Promise<Messages>>();

function requestMessages(locale: Locale, bundle: string) {
  const path = `/api/ui-messages/${locale}/${bundle}`;
  let response = loaded.get(path);
  if (!response) {
    response = fetch(path, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10000) })
      .then(result => {
        if (!result.ok) throw new Error("Could not load interface translations");
        return result.json() as Promise<Messages>;
      }).catch(error => {
        loaded.delete(path);
        throw error;
      });
    loaded.set(path, response);
  }
  return response;
}

const I18nContext = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  setTranslation: (locale: Locale, key: string, value: string) => Promise<boolean>;
  setTranslations: (locale: Locale, values: Record<string, string>) => void;
  getTranslationEditVersion: () => string;
  setTranslationsIfUnchanged: (version: string, locale: Locale, values: Record<string, string>) => Promise<boolean>;
  resetTranslation: (locale: Locale, key: string) => Promise<boolean>;
  overrides: I18nOverrides;
} | null>(null);

export function I18nProvider({ children, initialLocale, initialMessages }: {
  children: React.ReactNode;
  initialLocale: Locale;
  initialMessages: Messages;
}) {
  const requestedLocale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, () => initialLocale);
  const locale = useDeferredValue(requestedLocale);
  const route = useContext(RouteBundleContext);
  const messages = !route || locale === initialLocale && route.current === route.initial
    ? initialMessages : use(requestMessages(locale, route.current));
  const overrideSnapshot = useSyncExternalStore(subscribeOverrides, getOverrideSnapshot, () => "{}");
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

  const setTranslation = useCallback((locale: Locale, key: string, value: string) =>
    commitOverrides(locale, { [key]: value }), []);
  const setTranslations = useCallback((locale: Locale, values: Record<string, string>) =>
    commitOverrides(locale, values), []);
  const getTranslationEditVersion = useCallback(() => editVersion(), []);
  const setTranslationsIfUnchanged = useCallback((version: string, locale: Locale, values: Record<string, string>) =>
    commitOverrides(locale, values, version), []);
  const resetTranslation = useCallback((locale: Locale, key: string) =>
    commitOverrides(locale, { [key]: null }), []);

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
    if (event.key === localeSyncStorageKey || event.key === null) onStoreChange();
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

function editVersion() {
  return `${overrideEditVersion}:${readBrowserStorage(overrideEditStorageKey) ?? ""}`;
}

let cachedOverrides: string | undefined;
function getOverrideSnapshot() {
  if (cachedOverrides !== undefined) return cachedOverrides;
  const overrides: I18nOverrides = {};
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const name = storage.key(index);
      if (!name?.startsWith(overrideStorageKey)) continue;
      const [locale, ...rest] = name.slice(overrideStorageKey.length).split(":");
      const key = rest.join(":");
      if (!supportedUILocales.some(item => item.code === locale) || !key) continue;
      const value = storage.getItem(name);
      if (value !== null) (overrides[locale as Locale] ??= Object.create(null))[key] = value;
    }
  } catch { return "{}"; }
  cachedOverrides = JSON.stringify(overrides);
  return cachedOverrides;
}

async function commitOverrides(locale: Locale, values: Record<string, string | null>, expected?: string) {
  if (!navigator.locks) return false;
  try {
    return await navigator.locks.request(overrideEditStorageKey, () => {
      if (expected !== undefined && expected !== editVersion()) return false;
      // Advance the fence before any per-key write, even if storage fills during a batch.
      const storage = window.localStorage;
      storage.setItem(overrideEditStorageKey, crypto.randomUUID());
      overrideEditVersion++;
      try {
        for (const [key, value] of Object.entries(values)) {
          const name = `${overrideStorageKey}${locale}:${key}`;
          if (value === null) storage.removeItem(name);
          else storage.setItem(name, value);
        }
        return true;
      } finally {
        cachedOverrides = undefined;
        window.dispatchEvent(new Event("mcmods-overrides-change"));
      }
    });
  } catch { return false; }
}

function subscribeOverrides(onStoreChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== overrideEditStorageKey && !event.key.startsWith(overrideStorageKey)) return;
    cachedOverrides = undefined;
    onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("mcmods-overrides-change", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("mcmods-overrides-change", onStoreChange);
  };
}
