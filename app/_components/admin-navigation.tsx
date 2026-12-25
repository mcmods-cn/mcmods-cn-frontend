"use client";

import { supportedLocales, type Locale } from "../_lib/i18n-provider";
import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";

const fields: Record<string, readonly string[]> = {
  overview: ["metric"],
  "notification-templates": ["template", "source", "lang"],
  "site-about": ["lang"],
  "site-changelogs": ["lang"],
  "resource-attributes": ["lang"],
  i18n: ["source", "lang", "q", "page", "missing"],
  notifications: ["lang"],
  roles: ["source", "lang"],
  tasks: ["source", "lang"],
  currencies: ["source", "lang"],
  "shop-items": ["source", "lang"],
  "permission-list": ["q", "module", "page", "changed", "lang", "source", "node"],
  stickers: ["packLang", "stickerLang", "edit", "lang", "pack"],
  projects: ["project", "type", "metric", "days", "q"],
  "reviews-content": ["revision", "category", "operation", "projectType", "page", "q"],
  reports: ["report", "status", "mine"],
};

export function adminURL(panel: string, params = new URLSearchParams()) {
  const next = new URLSearchParams({ panel });
  for (const key of fields[panel] ?? []) {
    const value = params.get(key);
    if (!value) continue;
    if (key === "q" || key === "node" || key === "module") {
      if (/^[^\p{Cc}]{1,100}$/u.test(value)) next.set(key, value);
    } else if (value !== "." && value !== ".." && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) {
      next.set(key, value);
    }
  }
  return "/admin?" + next;
}

const changed = "mcmods-admin-navigate";
function subscribe(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener("popstate", update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("popstate", update);
  };
}

export function useAdminQuery(panel?: string) {
  const params = new URLSearchParams(useSyncExternalStore(subscribe, () => location.search, () => ""));
  return panel ? new URLSearchParams(adminURL(panel, params).split("?")[1]) : params;
}

export function navigateAdmin(panel: string, values: Record<string, string> = {}, replace = false) {
  const next = location.pathname === "/reviews" ? adminURL(panel, new URLSearchParams(values)).replace(/^\/admin\?panel=reviews-content&?/, "/reviews?") : adminURL(panel, new URLSearchParams(values));
  if (location.pathname + location.search === next) return;
  window.history[replace ? "replaceState" : "pushState"](null, "", next);
  window.dispatchEvent(new Event(changed));
}

// Merge against the current address so independent editors cannot erase each other's tabs.
export function updateAdminQuery(changes: Record<string, string | undefined>, replace = false) {
  if (location.pathname !== "/admin") return;
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  navigateAdmin(params.get("panel") || "overview", Object.fromEntries(params), replace);
}

export function useAdminLanguage(fallback: Locale, key = "lang") {
  const [initial] = useState(fallback);
  const params = useAdminQuery();
  const language = supportedLocales.find(item => item.code === params.get(key))?.code ?? initial;
  return [language, (code: Locale) => updateAdminQuery({ [key]: code })] as const;
}

export class DraftState {
  private listeners = new Set<() => void>();
  private changed = false;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  get dirty() { return this.changed; }
  private set dirty(value: boolean) {
    if (value === this.changed) return;
    this.changed = value;
    this.listeners.forEach(listener => listener());
  }
  sensitive = false;
  private managed = false;

  change(sensitive: boolean) {
    if (!this.managed) this.dirty = true;
    this.sensitive ||= sensitive;
  }

  track(dirty: boolean) {
    this.managed = true;
    this.dirty = dirty;
    return () => { this.managed = false; };
  }
}
export const AdminPageTitle = createContext("");
export function AdminPanelHeading({ children, className }: { children: string; className?: string }) {
  const pageTitle = useContext(AdminPageTitle);
  return children === pageTitle ? null : <h2 className={className}>{children}</h2>;
}

export const AdminDraftContext = createContext<DraftState | null>(null);

// Editors with non-input actions or a server receipt report their own baseline.
export function useAdminDirty(dirty: boolean) {
  const state = useContext(AdminDraftContext);
  useLayoutEffect(() => {
    return state?.track(dirty);
  }, [state, dirty]);
}
