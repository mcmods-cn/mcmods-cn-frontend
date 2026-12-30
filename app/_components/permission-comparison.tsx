"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { pageNumber, updateLocation } from "../_lib/page-location.mts";
import { optionName, optionValue, orderOptions, isLevel, type ComparisonOption } from "../_lib/level-roadmap.mts";
import { LevelRoadmap } from "./level-roadmap";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { IconFont } from "./iconfont";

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
const filters = ["all", "different", "left-only", "right-only", "same"] as const;
const perPage = 25;

export function PermissionComparison() {
  const { token, user, generation } = useAuthSnapshot();
  return <PermissionComparisonContent key={`${user?.id || "guest"}:${token}:${generation}`} />;
}

function PermissionComparisonContent() {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const params = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<ComparisonOption[] | null>(null);
  const { levels, options } = useMemo(() => orderOptions(items ?? []), [items]);
  const currentLevel = levels.findIndex(option => user?.roleCodes.includes(option.code));
  const fallbackRight = levels[currentLevel + 1] ?? levels.at(-1) ?? options.find(item => item.kind === "role");
  const fallbackLeft = options.find(item => item.kind === "me") ?? options[0];
  const left = params.get("left") ?? (fallbackLeft ? optionValue(fallbackLeft) : "");
  const right = params.get("right") ?? (fallbackRight ? optionValue(fallbackRight) : "");
  const leftOption = options.find(item => optionValue(item) === left);
  const rightOption = options.find(item => optionValue(item) === right);
  const setRight = (value: string) => updateLocation({ right: value, levels: null, page: null });
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!ready || !token) return;
    const controller = new AbortController();
    apiRequest<ComparisonOption[]>("/api/v1/permissions/compare/options", { signal: controller.signal }, token)
      .then(data => { if (!controller.signal.aborted) setItems(data); })
      .catch(error => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : t("permissions.compare.loadFailed"));
      });
    return () => controller.abort();
  }, [ready, t, token, attempt]);
  const canSwap = !message && !!leftOption && !!rightOption;

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!token)
    return <LoginRequiredState nextPath="/permissions/compare" description={t("permissions.compare.loginRequired")} />;

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <section className="mx-auto max-w-7xl px-4 py-8 wrap-anywhere sm:px-6 lg:px-8">
        <div className="mb-6">
          <p className="text-sm font-semibold text-[var(--accent)]">{t("permissions.compare.kicker")}</p>
          <h1 className="tracking-tight">{t("permissions.compare.title")}</h1>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-pretty text-[var(--muted)]">{t("permissions.compare.description")}</p>
        </div>

        {!items && !message && <p role="status" className="mb-4">{t("common.loading")}</p>}
        {items?.length === 0 && <p role="status" className="mb-4">{t("permissions.compare.empty")}</p>}
        {levels.length > 0 && <LevelRoadmap levels={levels} value={right} onSelect={setRight} />}
        <section className="surface grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-end">
          <SubjectSelector
            label={t("permissions.compare.leftSubject")}
            options={options}
            value={left}
            onChange={value => updateLocation({ left: value, page: null })}
          />
          <button
            className="button-secondary focus-ring h-11 px-4"
            type="button"
            disabled={!canSwap}
            onClick={() => updateLocation({ left: right, right: left, levels: null, page: null })}
            aria-label={t("permissions.compare.swap")}
            title={t("permissions.compare.swap")}
          >
            <IconFont name="swap" fallback="⇄" />
          </button>
          <SubjectSelector
            label={t("permissions.compare.rightSubject")}
            options={options}
            value={right}
            onChange={setRight}
          />
        </section>

        {message ? (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
          >
            {message}{" "}
            <button
              className="button-secondary focus-ring"
              type="button"
              onClick={() => {
                setItems(null);
                setMessage("");
                setAttempt(attempt + 1);
              }}
            >
              {t("common.retry")}
            </button>
          </p>
        ) : null}

        {canSwap && (
          <ComparisonTable
            key={JSON.stringify([locale, left, right])}
            token={token}
            leftOption={leftOption}
            rightOption={rightOption}
          />
        )}
      </section>
    </main>
  );
}

function ComparisonTable({ token, leftOption, rightOption }: {
  token: string;
  leftOption: ComparisonOption;
  rightOption: ComparisonOption;
}) {
  const { locale, t } = useI18n();
  const left = optionValue(leftOption);
  const right = optionValue(rightOption);
  const params = useSearchParams();
  const search = params.get("q") ?? "";
  const filter = filters.find(item => item === params.get("filter")) ?? "different";
  const [attempt, setAttempt] = useState(0);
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
  }, [left, right, t, token, attempt]);

  const indexed = useMemo(
    () =>
      result?.rows?.map((row) => {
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

  const table = useRef<HTMLTableElement>(null);
  const pages = Math.ceil(visibleRows.length / perPage);
  const page = Math.min(pages || 1, pageNumber(params.get("page")));
  function turnPage(page: number) {
    updateLocation({ page });
    table.current?.focus({ preventScroll: true });
    table.current?.scrollIntoView({ block: "start" });
  }
  if (message)
    return (
      <p role="alert" className="mt-4 rounded-lg bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]">
        {message} <button type="button" className="button-secondary"
          onClick={() => { setMessage(""); setAttempt(n => n + 1); }}>{t("common.retry")}</button>
      </p>
    );
  if (!result)
    return (
      <p role="status" className="mt-4 text-sm">
        {t("common.loading")}
      </p>
    );
  const leftName = optionName(leftOption, locale, result.left.name);
  const rightName = optionName(rightOption, locale, result.right.name);
  return (
    <section className="surface mt-4 min-w-0">
      <header className="grid gap-3 border-b border-[var(--line)] p-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="grid gap-3 sm:grid-cols-2">
          <SubjectSummary subject={result.left} name={leftName} />
          <SubjectSummary subject={result.right} name={rightName} />
        </div>
        <span className="text-sm font-semibold text-[var(--muted)]">
          {t("permissions.compare.visibleCount", { count: visibleRows.length })}
        </span>
      </header>
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] p-4">
        <input
          aria-label={t("permissions.compare.searchPlaceholder")}
          className="field min-w-0 flex-1 basis-60"
          type="search"
          placeholder={t("permissions.compare.searchPlaceholder")}
          value={search}
          onChange={(event) => updateLocation({ q: event.target.value || null, page: null }, true)}
        />
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("permissions.compare.filter")}>
          {filters.map((item) => (
            <button
              key={item}
              className={filter === item ? "button-primary focus-ring" : "button-secondary focus-ring"}
              type="button"
              aria-pressed={filter === item}
              onClick={() => updateLocation({ filter: item, page: null })}
            >
              {t(`permissions.compare.filters.${item}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="min-w-0">
        <table ref={table} aria-label={t("permissions.compare.title")} tabIndex={-1} className="block w-full text-left text-sm [overflow-wrap:anywhere] md:table md:table-fixed">
          <thead className="sticky top-[var(--site-header-height,4rem)] z-20 hidden md:table-header-group bg-[var(--panel-subtle)] text-[var(--muted)]">
            <tr>
              <th scope="col" className="w-[34%] bg-[var(--panel-subtle)] px-4 py-3">
                {t("permissions.compare.permission")}
              </th>
              <th scope="col" className="px-4 py-3">{leftName}</th>
              <th scope="col" className="px-4 py-3">{rightName}</th>
              <th scope="col" className="px-4 py-3">{t("permissions.compare.difference")}</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {visibleRows.slice((page - 1) * perPage, page * perPage).map((row) => (
              <tr key={row.code} className="grid grid-cols-2 md:table-row border-t border-[var(--line)]">
                <PermissionIdentity locale={locale} row={row} />
                <PermissionValue
                  entry={row.left}
                  value={row.leftValue}
                  allowed={row.leftAllowed}
                  name={leftName}
                />
                <PermissionValue
                  entry={row.right}
                  value={row.rightValue}
                  allowed={row.rightAllowed}
                  name={rightName}
                />
                <td className="col-span-2 px-4 py-3 font-semibold">{differenceLabel(row, t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {pages > 1 && <nav aria-label={t("common.pagination")} className="flex flex-wrap items-center justify-center gap-3 border-t border-[var(--line)] p-4">
          <button type="button" className="button-secondary" disabled={page <= 1}
            onClick={() => turnPage(page - 1)}>{t("common.previous")}</button>
          <span className="tabular-nums" aria-current="page">{page} / {pages}</span>
          <button type="button" className="button-secondary" disabled={page >= pages}
            onClick={() => turnPage(page + 1)}>{t("common.next")}</button>
        </nav>}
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
    <th scope="row" className="col-span-2 bg-[var(--panel)] px-4 py-3 text-left font-normal">
      <div className="font-mono font-semibold">{row.code}</div>
      {name ? <div className="mt-1 font-semibold">{name}</div> : null}
      {description ? <div className="mt-1 max-w-xl text-xs leading-5 text-[var(--muted)]">{description}</div> : null}
    </th>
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
  const { locale, t } = useI18n();
  return (
    <label className="min-w-0 text-sm font-semibold">
      {label}
      <select className="field mt-2" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{label}</option>
        {options.map((option) => (
          <option key={optionValue(option)} value={optionValue(option)}>
            {option.kind === "me" ? t("permissions.compare.me") : isLevel(option)
              ? `${optionName(option, locale)} · ${option.experienceThreshold.toLocaleString(locale)} XP`
              : `${optionName(option, locale)} (${option.code})`}
          </option>
        ))}
      </select>
    </label>
  );
}

function SubjectSummary({ subject, name }: { subject: ComparisonSubject; name: string }) {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <p className="font-bold">{name || subject.name}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">{t("permissions.compare.permissionCount", { count: subject.permissions?.length ?? 0 })}</p>
      <p className="mt-1 font-mono text-xs text-[var(--muted)]">
        {subject.groups?.map((group) => `group.${group}`).join(", ") || t("permissions.compare.noGroup")}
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

function parseOptionValue(value: string) {
  const [kind, ...parts] = value.split(":");
  return { kind, code: parts.join(":") };
}
