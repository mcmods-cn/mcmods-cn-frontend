"use client";

import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { IconFont } from "./iconfont";

type ComparisonOption = { kind: "me" | "role"; code: string; name: string };
type EffectivePermission = { code: string; allow: boolean; priority: number; source: string };
type ComparisonSubject = {
  kind: "me" | "role";
  code: string;
  name: string;
  groups: string[];
  permissions: EffectivePermission[];
};
type LocalizedPermissionText = { name?: string; description?: string };
type ComparisonRow = {
  leftAllowed?: boolean;
  rightAllowed?: boolean;
  leftValue?: number;
  rightValue?: number;
  leftEffective?: EffectivePermission;
  rightEffective?: EffectivePermission;
  code: string;
  name: string;
  description: string;
  translations?: Record<string, LocalizedPermissionText>;
  left?: EffectivePermission;
  right?: EffectivePermission;
};
type ComparisonResult = { left: ComparisonSubject; right: ComparisonSubject; rows: ComparisonRow[] };
type DifferenceFilter = "all" | "different" | "left-only" | "right-only" | "same";

export function PermissionComparison() {
  const { token, user } = useAuthSnapshot();
  return <PermissionComparisonContent key={`${user?.id || "guest"}:${token}`} />;
}

function PermissionComparisonContent() {
  const { locale, t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [attempt, setAttempt] = useState(0);
  const [options, setOptions] = useState<ComparisonOption[]>([]);
  const [left, setLeft] = useState("me:me");
  const [right, setRight] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<DifferenceFilter>("different");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!ready || !token) return;
    let cancelled = false;
    apiRequest<ComparisonOption[]>("/api/v1/permissions/compare/options", {}, token)
      .then((items) => {
        if (cancelled) return;
        setOptions(items);
        setMessage("");
        setLeft((old) =>
          items.some((item) => optionValue(item) === old) ? old : items[0] ? optionValue(items[0]) : "",
        );
        const firstRole = items.find((item) => item.kind === "role");
        setRight((current) =>
          current === "" || items.some((item) => optionValue(item) === current)
            ? current
            : firstRole
              ? optionValue(firstRole)
              : "",
        );
      })
      .catch((error) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : t("permissions.compare.loadFailed"));
      });
    return () => {
      cancelled = true;
    };
  }, [ready, t, token, attempt]);
  const canSwap = !message && [left, right].every((value) => options.some((item) => optionValue(item) === value));

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!token)
    return <LoginRequiredState nextPath="/permissions/compare" description={t("permissions.compare.loginRequired")} />;

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <section className="mx-auto max-w-7xl px-4 py-8">
        <div className="mb-6">
          <p className="text-sm font-semibold text-[var(--accent)]">{t("permissions.compare.kicker")}</p>
          <h1 className="text-3xl font-bold">{t("permissions.compare.title")}</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("permissions.compare.description")}</p>
        </div>

        <section className="surface grid gap-4 p-4 md:grid-cols-[1fr_auto_1fr] md:items-end">
          <SubjectSelector
            label={t("permissions.compare.leftSubject")}
            options={options}
            value={left}
            onChange={setLeft}
          />
          <button
            className="button-secondary focus-ring h-11 px-4"
            type="button"
            disabled={!canSwap}
            onClick={() => {
              setLeft(right ?? "");
              setRight(left);
            }}
            aria-label={t("permissions.compare.swap")}
            title={t("permissions.compare.swap")}
          >
            <IconFont name="swap" fallback="⇄" />
          </button>
          <SubjectSelector
            label={t("permissions.compare.rightSubject")}
            options={options}
            value={right ?? ""}
            onChange={setRight}
          />
        </section>

        {message ? (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
          >
            {message}{" "}
            <button
              className="button-secondary focus-ring"
              type="button"
              onClick={() => {
                setOptions([]);
                setMessage("");
                setAttempt(attempt + 1);
              }}
            >
              {t("common.retry")}
            </button>
          </p>
        ) : null}

        {canSwap && left && right && (
          <ComparisonTable
            key={JSON.stringify([locale, left, right])}
            token={token}
            left={left}
            right={right}
            search={search}
            setSearch={setSearch}
            filter={filter}
            setFilter={setFilter}
          />
        )}
      </section>
    </main>
  );
}

function ComparisonTable({
  token,
  left,
  right,
  search,
  setSearch,
  filter,
  setFilter,
}: {
  token: string;
  left: string;
  right: string;
  search: string;
  setSearch: (value: string) => void;
  filter: DifferenceFilter;
  setFilter: (value: DifferenceFilter) => void;
}) {
  const { locale, t } = useI18n();
  const [result, setResult] = useState<ComparisonResult | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const next = await apiRequest<ComparisonResult>(
          "/api/v1/permissions/compare",
          {
            method: "POST",
            signal: controller.signal,
            body: JSON.stringify({ left: parseOptionValue(left), right: parseOptionValue(right) }),
          },
          token,
        );
        if (!controller.signal.aborted) {
          setResult(next);
          setMessage("");
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setMessage(error instanceof Error ? error.message : t("permissions.compare.loadFailed"));
      }
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [left, right, t, token]);

  const indexed = useMemo(
    () =>
      result?.rows.map((row) => {
        const localized = row.translations?.[locale];
        const left = row.leftEffective ?? row.left,
          right = row.rightEffective ?? row.right;
        return {
          ...row,
          left,
          right,
          searchable: [
            row.code,
            row.name,
            row.description,
            localized?.name,
            localized?.description,
            left?.source,
            right?.source,
            row.left?.source,
            row.right?.source,
          ]
            .join(" ")
            .toLowerCase(),
        };
      }) ?? [],
    [result, locale],
  );
  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return indexed.filter((row) => {
      if (query && !row.searchable.includes(query)) return false;
      const same = samePermission(row);
      if (filter === "different") return !same;
      if (filter === "left-only") return Boolean(row.left && !row.right);
      if (filter === "right-only") return Boolean(!row.left && row.right);
      if (filter === "same") return same;
      return true;
    });
  }, [filter, indexed, search]);

  if (message)
    return (
      <p role="alert" className="mt-4 rounded-lg border border-red-300 px-4 py-3 text-sm">
        {message}
      </p>
    );
  if (!result)
    return (
      <p role="status" className="mt-4 text-sm">
        {t("common.loading")}
      </p>
    );
  return (
    <section className="surface mt-4 overflow-hidden">
      <header className="grid gap-3 border-b border-[var(--line)] p-4 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="grid gap-3 sm:grid-cols-2">
          <SubjectSummary subject={result.left} count={result.left.permissions.length} />
          <SubjectSummary subject={result.right} count={result.right.permissions.length} />
        </div>
        <span className="text-sm font-semibold text-[var(--muted)]">
          {t("permissions.compare.visibleCount", { count: visibleRows.length })}
        </span>
      </header>
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] p-4">
        <input
          aria-label={t("permissions.compare.searchPlaceholder")}
          className="field min-w-56 flex-1"
          type="search"
          placeholder={t("permissions.compare.searchPlaceholder")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("permissions.compare.filter")}>
          {(["all", "different", "left-only", "right-only", "same"] as DifferenceFilter[]).map((item) => (
            <button
              key={item}
              className={filter === item ? "button-primary focus-ring" : "button-secondary focus-ring"}
              type="button"
              onClick={() => setFilter(item)}
            >
              {t(`permissions.compare.filters.${item}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="min-w-0 md:max-h-[70vh] md:overflow-auto">
        <table className="block w-full text-left text-sm [overflow-wrap:anywhere] md:table md:min-w-[900px]">
          <thead className="sticky top-0 z-20 hidden md:table-header-group bg-[var(--panel-subtle)] text-[var(--muted)]">
            <tr>
              <th className="sticky left-0 bg-[var(--panel-subtle)] px-4 py-3">
                {t("permissions.compare.permission")}
              </th>
              <th className="px-4 py-3">{result.left.name}</th>
              <th className="px-4 py-3">{result.right.name}</th>
              <th className="px-4 py-3">{t("permissions.compare.difference")}</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {visibleRows.map((row) => (
              <tr key={row.code} className="grid grid-cols-2 md:table-row border-t border-[var(--line)]">
                <PermissionIdentity locale={locale} row={row} />
                <PermissionValue
                  entry={row.left}
                  value={row.leftValue}
                  allowed={row.leftAllowed}
                  name={result.left.name}
                />
                <PermissionValue
                  entry={row.right}
                  value={row.rightValue}
                  allowed={row.rightAllowed}
                  name={result.right.name}
                />
                <td className="col-span-2 px-4 py-3 font-semibold">{differenceLabel(row, t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {visibleRows.length === 0 ? (
          <p className="p-8 text-center text-sm text-[var(--muted)]">{t("permissions.compare.empty")}</p>
        ) : null}
      </div>
    </section>
  );
}

function PermissionIdentity({ locale, row }: { locale: string; row: ComparisonRow }) {
  const localized = row.translations?.[locale];
  const name = localized?.name?.trim() || row.name?.trim();
  const description = localized?.description?.trim() || row.description?.trim();
  return (
    <td className="col-span-2 bg-[var(--panel)] px-4 py-3 md:sticky md:left-0 md:max-w-xs">
      <div className="font-mono font-semibold">{row.code}</div>
      {name ? <div className="mt-1 font-semibold">{name}</div> : null}
      {description ? <div className="mt-1 max-w-xl text-xs leading-5 text-[var(--muted)]">{description}</div> : null}
    </td>
  );
}

function SubjectSelector({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ComparisonOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="text-sm font-semibold">
      {label}
      <select className="field mt-2" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{label}</option>
        {options.map((option) => (
          <option key={optionValue(option)} value={optionValue(option)}>
            {option.kind === "me" ? t("permissions.compare.me") : `${option.name} (${option.code})`}
          </option>
        ))}
      </select>
    </label>
  );
}

function SubjectSummary({ subject, count }: { subject: ComparisonSubject; count: number }) {
  const { t } = useI18n();
  return (
    <div>
      <p className="font-bold">{subject.name}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">{t("permissions.compare.permissionCount", { count })}</p>
      <p className="mt-1 truncate font-mono text-xs text-[var(--muted)]">
        {subject.groups.map((group) => `group.${group}`).join(", ") || t("permissions.compare.noGroup")}
      </p>
    </div>
  );
}

function PermissionValue({
  entry,
  value,
  allowed,
  name,
}: {
  entry?: EffectivePermission;
  value?: number;
  allowed?: boolean;
  name: string;
}) {
  const { t } = useI18n();
  return (
    <td className="min-w-0 px-4 py-3">
      <strong className="block md:hidden">{name}</strong>
      <span className="font-bold">
        {entry ? t((allowed ?? entry.allow) ? "editorFlow.allow" : "editorFlow.deny") : t("editorFlow.unset")}
      </span>{" "}
      {value ?? ""}
      <span className="block font-mono text-xs text-[var(--muted)]">{entry?.source}</span>
    </td>
  );
}

function samePermission(row: ComparisonRow) {
  return (
    (row.leftAllowed ?? row.left?.allow) === (row.rightAllowed ?? row.right?.allow) &&
    row.leftValue === row.rightValue &&
    !!row.left === !!row.right
  );
}
function differenceLabel(row: ComparisonRow, t: (key: string) => string) {
  if (row.left && !row.right) return t("permissions.compare.leftOnly");
  if (!row.left && row.right) return t("permissions.compare.rightOnly");
  if (!samePermission(row)) return t("permissions.compare.valueDifferent");
  return t("permissions.compare.same");
}

function optionValue(option: ComparisonOption) {
  return `${option.kind}:${option.code}`;
}
function parseOptionValue(value: string) {
  const [kind, ...parts] = value.split(":");
  return { kind, code: parts.join(":") };
}
