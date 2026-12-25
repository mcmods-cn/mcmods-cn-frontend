"use client";

import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from "react";

const fields: Record<string, readonly string[]> = {
  projects: ["project", "type", "metric", "days", "q"],
  "reviews-content": ["revision", "category", "operation", "projectType", "page", "q"],
  reports: ["report", "status", "mine"],
};

export function adminURL(panel: string, params = new URLSearchParams()) {
  const next = new URLSearchParams({ panel });
  for (const key of fields[panel] ?? []) {
    const value = params.get(key);
    if (!value) continue;
    if (key === "q") {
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

export class DraftState {
  dirty = false;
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
