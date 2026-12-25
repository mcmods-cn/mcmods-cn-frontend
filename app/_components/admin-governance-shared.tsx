"use client";

import { AdminPanelHeading } from "./admin-navigation";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { apiRequest } from "../_lib/api";

export type BanReason = { code: string; label: string; sortOrder: number };
export type BanReasonLoadState = {
  items: BanReason[];
  loading: boolean;
  error: string;
  reload: () => void;
};
export type GovernancePage<T> = {
  items: T[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

export function AdminSplit({
  title,
  message,
  left,
  right,
}: {
  title: string;
  message: string;
  left: React.ReactNode;
  right: React.ReactNode;
}) {
  return (
    <section>
      <PanelHeader title={title} description="" />
      {message ? <Notice text={message} /> : null}
      <div className="mt-5 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="max-h-[42vh] overflow-auto xl:max-h-[72vh] rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3">
          {left}
        </div>
        <div className="min-w-0 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          {right}
        </div>
      </div>
    </section>
  );
}
export function PanelHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <header>
      <AdminPanelHeading className="text-2xl font-semibold">{title}</AdminPanelHeading>
      {description ? (
        <p className="mt-2 max-w-4xl text-sm leading-6 text-[var(--muted)]">
          {description}
        </p>
      ) : null}
    </header>
  );
}
export function Notice({ text }: { text: string }) {
  return (
    <p
      className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-sm font-bold"
      role="status"
    >
      {text}
    </p>
  );
}
export function Empty({ text }: { text: string }) {
  return (
    <div className="grid min-h-48 place-items-center text-center font-bold text-[var(--muted)]">
      {text}
    </div>
  );
}
export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 font-bold">
      <input
        checked={checked}
        type="checkbox"
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}
export function BanReasonSelect({
  items,
  value,
  onChange,
  label,
  name,
  required,
  loading,
  error,
  loadingText,
  errorText,
  retryText,
  onRetry,
}: {
  items: BanReason[];
  value?: string;
  label?: string;
  onChange?: (value: string) => void;
  name: string;
  required: boolean;
  loading: boolean;
  error: string;
  loadingText: string;
  errorText: string;
  retryText: string;
  onRetry: () => void;
}) {
  return (
    <div className="grid content-start gap-2">
      <label>{label}
      <select
        aria-busy={loading}
        className="field"
        aria-label={label}
        {...(onChange ? { value: value ?? "", onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value) } : { defaultValue: "" })}
        disabled={loading || Boolean(error)}
        name={name}
        required={required}
      >
        <option value="">—</option>
        {items.map((item) => (
          <option key={item.code} value={item.code}>
            {item.label}
          </option>
        ))}
      </select></label>
      {loading ? (
        <p className="text-xs font-bold text-[var(--muted)]" role="status">
          {loadingText}
        </p>
      ) : null}
      {error ? (
        <div
          className="rounded-lg border border-[var(--red)] p-3 text-sm text-[var(--red)]"
          role="alert"
        >
          <p className="font-bold">{errorText}</p>
          <p className="mt-1 break-words text-xs">{error}</p>
          <button
            className="button-secondary focus-ring mt-2"
            type="button"
            onClick={onRetry}
          >
            {retryText}
          </button>
        </div>
      ) : null}
    </div>
  );
}
export function useBanReasons(
  token: string,
  locale: string,
  enabled: boolean,
): BanReasonLoadState {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${locale}\u0000${token}\u0000${attempt}`;
  const [result, setResult] = useState<{
    requestKey: string;
    items: BanReason[];
    error: string;
  }>({ requestKey: "", items: [], error: "" });
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void apiRequest<{ items: BanReason[] }>(
      `/api/v1/admin/ban-reasons?locale=${encodeURIComponent(locale)}`,
      { signal: controller.signal },
      token,
    )
      .then((value) => { if (!controller.signal.aborted) setResult({ requestKey, items: value.items, error: "" }); })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({ requestKey, items: [], error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [enabled, locale, requestKey, token]);
  const loading = enabled && result.requestKey !== requestKey;
  return {
    items: enabled && !loading ? result.items : [],
    loading,
    error: enabled && !loading ? result.error : "",
    reload,
  };
}
export function RecordTable({
  title,
  items,
  onSelect,
  selectLabel, fields, labels,
}: {
  fields?: string[];
  labels?: Record<string, string>;
  title: string;
  items: Array<Record<string, unknown>>;
  onSelect?: (item: Record<string, unknown>) => void;
  selectLabel?: string;
}) {
  const { locale, t } = useI18n();
  const columns = Array.from(new Set([...(fields ?? []), ...items.flatMap(item => Object.keys(item))]));
  function cell(value: unknown) {
    const text = display(value);
    if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value)) return <time title={value}>{new Date(value).toLocaleString(locale)}</time>;
    if (text.length < 60 && typeof value !== "object") return text;
    return <details><summary className="cursor-pointer focus-ring">{t("admin.automation.details")}</summary>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere">{JSON.stringify(value, null, 2)}</pre></details>;
  }
  return (
    <section className="mt-6">
      <h3 className="text-lg font-black">{title}</h3>
      <div className="focus-scroll relative mt-3 overflow-x-auto rounded-xl border border-[var(--line)]">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-[var(--panel-subtle)]">
            <tr>
              {columns.map((key) => (
                <th scope="col" className="relative px-3 py-2" key={key}>
                  {labels?.[key] || key}
                </th>
              ))}
              {onSelect ? (
                <th scope="col" className="relative px-3 py-2">
                  <span className="sr-only">{selectLabel}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr
                className="border-t border-[var(--line)]"
                key={String(
                  item.id || item.public_id || item.externalProjectId || index,
                )}
              >
                {columns.map((key) => (
                  <td
                    className="min-w-32 max-w-72 px-3 py-2 wrap-anywhere"
                    key={key}
                  >
                    {cell(item[key])}
                  </td>
                ))}
                {onSelect ? (
                  <td className="px-3 py-2">
                    <button
                      className="button-secondary focus-ring whitespace-nowrap"
                      type="button"
                      onClick={() => onSelect(item)}
                    >
                      {selectLabel}
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {items.length === 0 ? (
          <p className="p-6 text-center text-[var(--muted)]">—</p>
        ) : null}
      </div>
    </section>
  );
}
export function display(value: unknown) {
  return typeof value === "object" && value !== null
    ? JSON.stringify(value)
    : String(value ?? "—");
}
export function errorMessage(value: unknown) {
  return value instanceof Error ? value.message : String(value);
}
export { localCalendarDate as today } from "../_lib/local-calendar-date.mts";
