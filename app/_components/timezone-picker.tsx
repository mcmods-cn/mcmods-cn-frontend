"use client";

import { PickerDialog } from "./picker-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supportedTimezones, timezoneLabel, timezoneOption } from "../_lib/timezones";
import { useI18n } from "../_lib/i18n-provider";

export function TimezonePicker({
  value,
  onChange,
  disabled = false,
  className = "",
  title,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  return <div className={className}>
    <button className="field focus-ring flex min-h-11 w-full items-center justify-between gap-3 text-left" disabled={disabled} aria-expanded={open} aria-haspopup="dialog" type="button" onClick={() => setOpen(true)}>
      <span className="min-w-0 truncate">{value ? timezoneLabel(value, locale) : t("timezonePicker.select")}</span>
      <span aria-hidden="true" className="shrink-0 text-[var(--muted)]">…</span>
    </button>
    <TimezonePickerDialog
      open={open}
      title={title}
      value={value}
      onClose={() => setOpen(false)}
      onConfirm={(timezone) => {
        onChange(timezone);
        setOpen(false);
      }}
    />
  </div>;
}

function TimezonePickerDialog({
  open,
  value,
  title,
  onClose,
  onConfirm,
}: {
  open: boolean;
  value: string;
  title?: string;
  onClose: () => void;
  onConfirm: (value: string) => void;
}) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <OpenTimezonePickerDialog title={title} value={value} onClose={onClose} onConfirm={onConfirm} />,
    document.body,
  );
}

function OpenTimezonePickerDialog({
  value,
  title,
  onClose,
  onConfirm,
}: Omit<Parameters<typeof TimezonePickerDialog>[0], "open">) {
  const { locale, t } = useI18n();
  const [search, setSearch] = useState("");
  const results = useRef<HTMLDivElement>(null);
  const [detectedZone, setDetectedZone] = useState("");
  const [selected, setSelected] = useState(value || "Asia/Shanghai");
  const [now, setNow] = useState(() => new Date());
  const [limit, setLimit] = useState(36);
  useEffect(() => {
    let timer = 0;
    const update = () => {
      clearInterval(timer);
      if (!document.hidden) {
        setNow(new Date());
        timer = window.setInterval(() => setNow(new Date()), 60_000);
      }
    };
    if (!document.hidden) timer = window.setInterval(() => setNow(new Date()), 60_000);
    document.addEventListener("visibilitychange", update);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", update); };
  }, []);
  const options = useMemo(() => supportedTimezones([value, detectedZone].filter(Boolean))
    .map(zone => timezoneOption(zone, locale, now)), [detectedZone, value, locale, now]);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (query) return options.filter(option => option.searchText.includes(query));
    if (!detectedZone) return options;
    return [...options.filter(o => o.timezone === detectedZone), ...options.filter(o => o.timezone !== detectedZone)];
  }, [detectedZone, options, search]);
  const filteredOptions = filtered.slice(0, limit);

  function detectTimezone() {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!detected) return;
    setSearch("");
    setSelected(detected);
    setDetectedZone(detected);
    setLimit(36);
    requestAnimationFrame(() => {
      const row = results.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      row?.focus();
      row?.scrollIntoView({ block: "center" });
    });
  }

  return <PickerDialog aria-label={title ?? t("timezonePicker.title")} className="p-3 sm:p-6 backdrop:bg-black/55" onDismiss={onClose}>
    <section className="surface flex h-[min(780px,92dvh)] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[var(--line)] shadow-2xl">
      <header className="border-b border-[var(--line)] p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-black">{title ?? t("timezonePicker.title")}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("timezonePicker.description")}</p>
          </div>
          <button className="button-secondary focus-ring" type="button" onClick={onClose}>{t("common.close")}</button>
        </div>
        <form className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]" onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          results.current?.querySelector<HTMLButtonElement>("button")?.focus();
        }}>
          <input aria-label={t("timezonePicker.search")} data-initial-focus className="field" placeholder={t("timezonePicker.search")} type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(36); }} />
          <button className="button-primary focus-ring" type="submit">{t("common.search")}</button>
          <button className="button-secondary focus-ring" type="button" onClick={detectTimezone}>{t("timezonePicker.detect")}</button>
        </form>
      </header>

      <div ref={results} key={search} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5" onScroll={({ currentTarget }) => {
        if (currentTarget.scrollTop + currentTarget.clientHeight >= currentTarget.scrollHeight - 160 && limit < filtered.length) setLimit(limit + 36);
      }}>
        {filteredOptions.length ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {filteredOptions.map((option) => {
            const active = option.timezone === selected;
            return <button aria-pressed={active} className={`focus-ring flex min-h-16 items-center gap-3 rounded-lg border px-3 py-2 text-left ${active ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)] hover:border-[var(--accent)]"}`} key={option.timezone} type="button" onClick={() => setSelected(option.timezone)}>
              <span aria-hidden="true" className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-xs font-black ${active ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--control-line)]"}`}>{active ? "✓" : ""}</span>
              <span className="min-w-0">
                <strong className="block truncate">{option.name}</strong>
                <small className="mt-0.5 block truncate text-[var(--muted)]">{option.offset} · {option.timezone}</small>
              </span>
            </button>;
          })}
        </div> : <p className="grid min-h-52 place-items-center rounded-lg border border-dashed border-[var(--line)] text-sm font-bold text-[var(--muted)]">{t("timezonePicker.empty")}</p>}
        {limit < filtered.length && <button className="button-secondary focus-ring mt-2" type="button" onClick={() => setLimit(limit + 36)}>{t("common.next")}</button>}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] p-4">
        <span className="min-w-0 truncate text-sm font-bold text-[var(--muted)]">{timezoneLabel(selected, locale, now)}</span>
        <button className="button-primary focus-ring" type="button" onClick={() => onConfirm(selected)}>{t("common.confirm")}</button>
      </footer>
    </section>
  </PickerDialog>;
}
