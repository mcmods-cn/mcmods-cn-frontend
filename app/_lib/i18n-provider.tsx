"use client";

import { readBrowserStorage, writeBrowserStorage } from "./browser-storage.mts";
import { createContext, use, useDeferredValue, useCallback, useContext, useEffect, useMemo, useState, useTransition, useSyncExternalStore } from "react";
import { retryAfterSeconds } from "./api-error.mts";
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
type BundleResult = { messages: Messages } | { failed: true; retryAt: number };
const loaded = new Map<string, Promise<BundleResult>>();

function requestMessages(locale: Locale, bundle: string) {
  const path = `/api/ui-messages/${locale}/${bundle}`;
  let response = loaded.get(path);
  if (!response) {
    response = fetch(path, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10000) })
      .then(async (result): Promise<BundleResult> => {
        if (!result.ok) return { failed: true, retryAt: Date.now() + retryAfterSeconds(result.headers.get("retry-after")) * 1000 };
        const messages = await result.json() as Messages;
        if (!messages?.common || !readMessage(messages, "common.retry")) throw new Error();
        return { messages };
      }).catch(() => ({ failed: true as const, retryAt: 0 }));
    loaded.set(path, response);
  }
  return response;
}

type OverrideResult = boolean | "common.storageFull" | "common.storageBlocked";
const I18nContext = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  setTranslation: (locale: Locale, key: string, value: string) => Promise<OverrideResult>;
  setTranslations: (locale: Locale, values: Record<string, string>) => void;
  getTranslationEditVersion: () => string;
  setTranslationsIfUnchanged: (version: string, locale: Locale, values: Record<string, string>) => Promise<OverrideResult>;
  resetTranslation: (locale: Locale, key: string) => Promise<OverrideResult>;
  overrides: I18nOverrides;
} | null>(null);

export function I18nProvider({ children, initialLocale, initialMessages }: {
  children: React.ReactNode;
  initialLocale: Locale;
  initialMessages: Messages;
}) {
  const requestedLocale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, () => initialLocale);
  const target = useDeferredValue(requestedLocale);
  const route = useContext(RouteBundleContext);
  const [last, setLast] = useState({ locale: initialLocale, messages: initialMessages, bundle: route?.initial });
  const [attempt, setAttempt] = useState(0);
  const [pending, transition] = useTransition();
  const result = !route || target === initialLocale && route.current === route.initial
    ? { messages: initialMessages } : use(requestMessages(target, route.current));
  const failure = "failed" in result ? result : undefined;
  const locale = failure ? last.locale : target;
  const messages = "messages" in result ? result.messages : last.messages;
  if (!failure && (locale !== last.locale || messages !== last.messages || route?.current !== last.bundle)) {
    setLast({ locale, messages, bundle: route?.current });
  }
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

  const unavailable = failure && route?.current !== last.bundle;
  return <I18nContext.Provider value={value}>
    {failure && route && <BundleRecovery key={attempt} deadline={failure.retryAt} pending={pending} page={!!unavailable} retry={() => {
      loaded.delete(`/api/ui-messages/${target}/${route.current}`);
      transition(() => setAttempt(n => n + 1));
    }} />}
    {!unavailable && children}
  </I18nContext.Provider>;
}

function BundleRecovery({ deadline, pending, page, retry }: { deadline: number; pending: boolean; page: boolean; retry: () => void }) {
  const { t } = useI18n();
  const [ready, setReady] = useState(!deadline);
  useEffect(() => {
    let timer = 0;
    function check() {
      const wait = deadline - Date.now();
      if (wait <= 0) setReady(true);
      else timer = window.setTimeout(check, Math.min(wait, 2_147_000_000));
    }
    check();
    return () => clearTimeout(timer);
  }, [deadline]);
  const action = <button className="button-secondary" type="button" disabled={!ready || pending} onClick={retry}>{t(pending ? "common.loading" : "common.retry")}</button>;
  // A document navigation can recover when the client message cache cannot.
  // eslint-disable-next-line @next/next/no-html-link-for-pages
  return page ? <main className="mx-auto max-w-xl space-y-4 p-6"><h1>{t("common.languageFailed")}</h1>{action} <a className="target-link" href="/">{t("common.home")}</a></main>
    : <div role="alert" className="flex flex-wrap items-center justify-center gap-3 bg-[var(--warning-soft)] p-3 text-[var(--warning)]">{t("common.languageFailed")}{action}</div>;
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
    const current = storage.getItem(overrideEditStorageKey);
    if (current?.startsWith("{")) {
      const snapshot = JSON.parse(current);
      return cachedOverrides = JSON.stringify(snapshot.values);
    }
    // Import legacy per-key edits on the first atomic save.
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

export async function commitOverrides(locale: Locale, values: Record<string, string | null>, expected?: string | Record<string, string | undefined>): Promise<OverrideResult> {
  try {
    if (!navigator.locks) throw new Error("Web Locks unavailable");
    return await navigator.locks.request(overrideEditStorageKey, () => {
      if (typeof expected === "string" && expected !== editVersion()) return false;
      cachedOverrides = undefined;
      const snapshot = parseI18nOverrides(getOverrideSnapshot());
      const entries: Record<string, string> = Object.assign(Object.create(null), snapshot[locale]);
      if (typeof expected === "object" && Object.keys(values).some(key => expected[key] !== entries[key])) return false;
      for (const [key, value] of Object.entries(values)) {
        if (value === null) delete entries[key];
        else entries[key] = value;
      }
      snapshot[locale] = entries;
      // One storage write commits both the optimistic fence and every value.
      window.localStorage.setItem(overrideEditStorageKey, JSON.stringify({ version: crypto.randomUUID(), values: snapshot }));
      overrideEditVersion++;
      cachedOverrides = JSON.stringify(snapshot);
      window.dispatchEvent(new Event("mcmods-overrides-change"));
      return true;
    });
  } catch (error) {
    return error instanceof DOMException && error.name === "QuotaExceededError" ? "common.storageFull" : "common.storageBlocked";
  }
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
