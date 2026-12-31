"use client";

import { supportedLocales, type Locale } from "../_lib/i18n-provider";
import { type FormEvent, createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";

const fields: Record<string, readonly string[]> = {
  overview: ["metric"],
  users: ["status"],
  "notification-templates": ["template", "source", "lang"],
  "site-about": ["document", "lang"],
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
  private editors = new Set<symbol>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  get dirty() { return this.editors.size > 0; }
  // Activity disconnects layout effects while a confirmed draft is hidden.
  // Keep that navigation decision separate from mounted editor registrations.
  retained = false;
  constructor(readonly sensitive = false) {}

  track() {
    const editor = Symbol();
    this.editors.add(editor);
    if (this.editors.size === 1) this.listeners.forEach(listener => listener());
    return () => {
      if (this.editors.delete(editor) && !this.dirty) this.listeners.forEach(listener => listener());
    };
  }
}
export const AdminPageTitle = createContext("");
export function AdminPanelHeading({ children, className }: { children: string; className?: string }) {
  const pageTitle = useContext(AdminPageTitle);
  return children === pageTitle ? null : <h2 className={className}>{children}</h2>;
}

export const AdminDraftContext = createContext<DraftState | null>(null);

// Only editors own drafts. Queries, pagination and other view state never register.
export function useAdminDirty(dirty: boolean) {
  const state = useContext(AdminDraftContext);
  useLayoutEffect(() => {
    if (dirty) return state?.track();
  }, [state, dirty]);
}

// For explicitly opted-in native forms, compare named fields with their reset
// values. Never copy credentials or other form data into navigation state.
export function useAdminFormDraft() {
  const [dirty, setDirty] = useState(false);
  useAdminDirty(dirty);
  return {
    onReset: () => setDirty(false),
    onChange(event: FormEvent<HTMLFormElement>) {
      if (event.currentTarget.closest("dialog:not([open])")) return;
      setDirty(Array.from(event.currentTarget.elements).some(field => {
        if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement)
          || !field.name || field.type === "search" || field.closest("[data-admin-filter]")) return false;
        if (field instanceof HTMLSelectElement) {
          if (field.dataset.initialValue !== undefined) return field.value !== field.dataset.initialValue;
          const initial = Array.from(field.options).findIndex(option => option.defaultSelected);
          return field.selectedIndex !== Math.max(0, initial);
        }
        if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) {
          return field.checked !== field.defaultChecked;
        }
        return field.value !== field.defaultValue;
      }));
    },
  };
}
