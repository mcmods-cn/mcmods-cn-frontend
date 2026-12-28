"use client";

import { useSyncExternalStore } from "react";
import { readUILocaleCookie, defaultUILocale } from "./_lib/ui-locale.mts";
import "./globals.css";

// Root recovery cannot depend on the provider, a working API or a dictionary fetch.
const recovery = {
  "zh-CN": ["页面加载失败", "重试", "首页"],
  "zh-TW": ["頁面載入失敗", "重試", "首頁"],
  "en-US": ["Couldn’t load this page", "Retry", "Home"],
  "de-DE": ["Seite konnte nicht geladen werden", "Erneut versuchen", "Startseite"],
  "es-ES": ["No se pudo cargar la página", "Reintentar", "Inicio"],
  "fr-FR": ["Impossible de charger la page", "Réessayer", "Accueil"],
  "ja-JP": ["ページを読み込めませんでした", "再試行", "ホーム"],
  "ru-RU": ["Не удалось загрузить страницу", "Повторить", "Главная"],
};
const subscribe = () => () => {};
function currentLocale() {
  try { return readUILocaleCookie(document.cookie) ?? defaultUILocale; } catch { return defaultUILocale; }
}

export default function GlobalError({ reset }: { reset: () => void }) {
  const locale = useSyncExternalStore(subscribe, currentLocale, () => defaultUILocale);
  const [title, retry, home] = recovery[locale];
  return <html lang={locale}><body><title>{title}</title>
    <main className="mx-auto max-w-xl space-y-6 p-6"><h1>{title}</h1>
      <button className="button-primary" type="button" onClick={reset}>{retry}</button>{" "}
      {/* The router itself may be unavailable after a root failure. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="button-secondary" href="/">{home}</a>
    </main>
  </body></html>;
}
