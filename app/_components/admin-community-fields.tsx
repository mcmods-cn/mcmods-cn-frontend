"use client";

import { AdminPanelHeading } from "./admin-navigation";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { useI18n } from "../_lib/i18n-provider";

export function AdminPanel({
  title,
  description,
  readOnly = false,
  action,
  children,
}: {
  title: string;
  description: string;
  readOnly?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section className="surface rounded-lg">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] p-5">
        <div>
          <AdminPanelHeading className="text-xl font-semibold">{title}</AdminPanelHeading>
          <p className="mt-1 max-w-4xl text-sm text-[var(--muted)]">{description}</p>
          {readOnly ? <p className="mt-1 text-sm">{t("admin.ai.readOnly")}</p> : null}
        </div>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 grid-cols-1 content-start gap-2">
      <span className="text-sm font-bold">{label}</span>
      {children}
    </label>
  );
}

export function PanelState({ children }: { children: ReactNode }) {
  return <div className="py-12 text-center text-sm font-bold text-[var(--muted)]">{children}</div>;
}

export function SelectionList({
  items,
  selectedId,
  emptyText,
  onSelect,
}: {
  items: Array<{ id: string; title: string; subtitle: string }>;
  selectedId: string;
  emptyText: string;
  onSelect: (id: string) => void;
}) {
  if (items.length === 0) {
    return <div className="rounded-lg border border-[var(--line)] p-5 text-sm text-[var(--muted)]">{emptyText}</div>;
  }
  return (
    <aside className="grid min-w-0 grid-cols-1 max-h-[70vh] content-start gap-2 overflow-y-auto rounded-lg border border-[var(--line)] p-2">
      {items.map((item) => (
        <button
          className={`focus-ring min-w-0 rounded-lg px-3 py-3 text-left [overflow-wrap:anywhere] ${
            selectedId === item.id ? "bg-[var(--accent)] text-[var(--on-accent)]" : "hover:bg-[var(--panel-subtle)]"
          }`}
          key={item.id}
          aria-pressed={selectedId === item.id}
          title={`${item.title} · ${item.subtitle}`}
          type="button"
          onClick={() => onSelect(item.id)}
        >
          <span className="block font-black">{selectedId === item.id && <span aria-hidden="true">✓ </span>}{item.title}</span>
          <span className="mt-1 block font-mono text-sm">{item.subtitle}</span>
        </button>
      ))}
    </aside>
  );
}

export function useInitialLoad(load: () => Promise<void>, identity: unknown = load) {
  const initialize = useEffectEvent(load);
  const loaded = useRef<unknown>(null);
  useEffect(() => {
    // A suspended, dirty admin panel resumes with its existing editor state.
    if (loaded.current === identity) return;
    const timer = window.setTimeout(() => {
      loaded.current = identity;
      void initialize();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [identity]);
}

export function updateAt<T>(items: T[], index: number, value: T) {
  return items.map((item, itemIndex) => (itemIndex === index ? value : item));
}

export function numberValue(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatDateTime(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}


export function notifyAdmin(message: string, title: string, tone: "info" | "danger" = "info") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("mcmods-admin-notice", { detail: { message, title, tone } }));
}
