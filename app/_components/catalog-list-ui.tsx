"use client";

import type { CatalogView, CatalogFilterChip } from "../_lib/catalog-state";
import { loginReturnHref } from "../_lib/navigation";
import { Icon } from "./ui/icon";
import { IconButton, IconLink } from "./ui/icon-button";
import Link from "next/link";
import { Button, Input, Select, Skeleton } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { createContext, useContext, useId, useState } from "react";
import { type CatalogSortDirection, type CatalogSortField } from "../_lib/catalog-sort";
import { useI18n } from "../_lib/i18n-provider";

type CatalogFilterPanelProps = {
  title: string;
  clearLabel: string;
  closeLabel: string;
  children: React.ReactNode;
  showResultsLabel?: string;
  onClear?: () => void;
  onClose?: () => void;
  onShowResults?: () => void;
};

type CatalogPaginationLabels = {
  previous: string;
  next: string;
  pageSize: string;
  pageSummary: string;
  itemSummary: string;
};

export function CatalogPageFallback() {
  const {t}=useI18n();
  return <main className="mx-auto min-h-screen max-w-6xl space-y-4 bg-[var(--background)] p-6">
    <p role="status" className="font-bold">{t("common.loading")}</p>
    <div aria-hidden className="grid gap-3 sm:grid-cols-2">
      {[1,2,3,4].map(i=><Skeleton className="h-28" key={i}/>)}
    </div>
  </main>;
}

export function CatalogSearch({ help, example, value, onChange, onSubmit, id }: {
  example?: string;
  help: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: React.FormEventHandler<HTMLFormElement>;
  id?: string;
}) {
  const { t } = useI18n();
  const helpId = useId();
  return <form className="catalog-search" onSubmit={onSubmit}>
    <label>
      <span className="text-sm font-semibold">{t("home.searchPlaceholder")}</span>
      <Input id={id} type="search" inputMode="search" name="q" autoComplete="off" spellCheck={false}
        value={value} aria-describedby={helpId} placeholder={example && `${example}…`} onChange={event => onChange(event.target.value)} />
    </label>
    <Button variant="primary" type="submit"><Icon name="search" />{t("common.search")}</Button>
    <p id={helpId}>{help}</p>
  </form>;
}

export function CatalogViews({ value, onChange, namespace }: {
  value: CatalogView;
  onChange: (view: CatalogView) => void;
  namespace: "mods" | "largeProjects.catalog";
}) {
  const { t } = useI18n();
  return <div className="catalog-views" role="group" aria-label={t(`${namespace}.viewLabel`)}>
    {(["list", "grid"] as const).map(view =>
      <IconButton key={view} label={t(`${namespace}.view.${view}`)} icon={view}
        pressed={view === value} onClick={() => onChange(view)} />
    )}
  </div>;
}

export function CatalogChips({ chips, reset }: { chips: CatalogFilterChip[]; reset: () => void }) {
  const { t } = useI18n();
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    {chips.map(chip => <button key={chip.id} type="button" className="button-secondary min-w-0 gap-2 px-3 text-sm"
      aria-label={t("browse.remove", { label: chip.label })} onClick={chip.remove}>
      <span className="[overflow-wrap:anywhere]">{chip.label}</span>
      <Icon name="close" size={16} className="shrink-0" />
    </button>)}
    <IconButton icon="reset" label={t("interaction.resetSearch")} onClick={reset} />
  </div>;
}

export function CatalogResultCount({ namespace, count, query, refreshing }: {
  refreshing?: boolean;
  namespace: "mods" | "modpacks" | "largeProjects.catalog" | "servers";
  count: number | undefined;
  query: string;
}) {
  const { t } = useI18n();
  if (count === undefined) return <h2 aria-busy="true">{t("common.loading")}</h2>;
  const key = namespace === "servers"
    ? (query ? "queryLoadedResults" : "loadedResults")
    : (query ? "queryResults" : "results");
  const singular = { queryLoadedResults: "queryLoadedResultOne", loadedResults: "loadedResultOne",
    queryResults: "queryResultOne", results: "resultOne" };
  return <h2 aria-live="polite" aria-busy={refreshing || undefined}>{t(`${namespace}.${count === 1 ? singular[key] : key}`, { query, count })}</h2>;
}

export function CatalogSortControl({
  field,
  direction,
  fields,
  labels,
  onFieldChange,
  onDirectionChange,
  fixedDirection = false,
  disabled = false,
  className = "",
}: {
  field: CatalogSortField;
  direction: CatalogSortDirection;
  fields: readonly CatalogSortField[];
  labels?: Partial<Record<CatalogSortField, string>>;
  onFieldChange: (field: CatalogSortField) => void;
  onDirectionChange: (direction: CatalogSortDirection) => void;
  fixedDirection?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={`catalog-sort ${className}`}>
      <Select
        name="sort" aria-label={t("catalogSort.fieldLabel")}
        className="sort-select"
        disabled={disabled}
        value={field}
        onChange={(event) => onFieldChange(event.target.value as CatalogSortField)}
      >
        {fields.map(item => <option key={item} value={item}>{labels?.[item] ?? t(`catalogSort.fields.${item}`)}</option>)}
      </Select>
      <Select
        name="order" aria-label={t("catalogSort.directionLabel")}
        disabled={disabled || fixedDirection}
        className="sort-select"
        value={direction}
        onChange={(event) => onDirectionChange(event.target.value as CatalogSortDirection)}
      >
        {(["desc", "asc"] as const).map((item) => <option key={item} value={item}>{t(`catalogSort.directions.${item}`)}</option>)}
      </Select>
    </div>
  );
}

export function CatalogLoginLink({ nextPath }: { nextPath: string }) {
  const { t } = useI18n();
  return <Link className="button-primary" href={loginReturnHref(nextPath, null, "")}>
    {t("browse.loginToSubmit")}
  </Link>;
}

export function CatalogHero({
  kicker,
  title,
  total,
  description,
  actions,
  children,
}: {
  kicker: string;
  title: React.ReactNode;
  total?: React.ReactNode;
  description: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="border-b border-[var(--line)] bg-[var(--panel)]">
      <div className="mx-auto max-w-7xl px-4 py-6 lg:py-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1 text-sm font-bold text-[var(--accent)]">{kicker}</p>
            <h1 className="font-bold">{title}</h1>
            {total ? <p className="mt-2 text-sm font-semibold text-[var(--muted)]">{total}</p> : null}
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{description}</p>
          </div>
          {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
        </header>
        {children ? <div className="mt-4">{children}</div> : null}
      </div>
    </section>
  );
}

export function CatalogFilterSidebar({ children }: { children: React.ReactNode }) {
  return (
    <aside className="hidden lg:block">
      <div className="surface catalog-filters sticky top-20 max-h-[calc(100dvh-6rem)]">
        {children}
      </div>
    </aside>
  );
}

export function CatalogMobileFilterDrawer({
  open,
  title,
  children,
  onClose,
}: {
  open: boolean;
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <Dialog sheet aria-label={title} className="catalog-filters p-0" onDismiss={onClose}>
      {children}
    </Dialog>
  );
}

export function CatalogFilterPanel({
  title,
  clearLabel,
  closeLabel,
  children,
  showResultsLabel,
  onClear,
  onClose,
  onShowResults,
}: CatalogFilterPanelProps) {
  return (
    <div>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--panel)] px-4 py-3">
        <h2 className="text-base font-bold">{title}</h2>
        <div className="flex items-center gap-2">
          {onClear && <IconButton icon="reset" label={clearLabel} onClick={onClear} />}
          {onClose && <IconButton icon="close" label={closeLabel} onClick={onClose} />}
        </div>
      </div>
      {children}
      {showResultsLabel && onShowResults ? (
        <div className="sticky bottom-0 border-t border-[var(--line)] bg-[var(--panel)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button className="button-primary focus-ring w-full" type="button" onClick={onShowResults}>{showResultsLabel}</button>
        </div>
      ) : null}
    </div>
  );
}

const FilterLabel = createContext("");

export function CatalogFilterGroup({
  group,
  label,
  expanded,
  defaultExpanded = true,
  children,
  onToggle,
}: {
  group?: string;
  label: string;
  expanded?: boolean;
  defaultExpanded?: boolean;
  children: React.ReactNode;
  onToggle?: (group: string, open: boolean) => void;
}) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  const open = expanded ?? uncontrolledExpanded;
  return (
    <details
      className="group border-b border-[var(--line)]"
      open={open}
      onToggle={(event) => {
        if (expanded === undefined) setUncontrolledExpanded(event.currentTarget.open);
        if (group && onToggle) onToggle(group, event.currentTarget.open);
      }}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-3 text-sm font-semibold hover:bg-[var(--panel-subtle)]">
        {label}
        <Icon name={open ? "up" : "down"} className="text-[var(--muted)]" />
      </summary>
      <div className="px-4 pb-4"><FilterLabel.Provider value={label}>{children}</FilterLabel.Provider></div>
    </details>
  );
}

export function CatalogEmptyState({
  title,
  description,
  clearLabel,
  onClear,
}: {
  title: string;
  description?: string;
  clearLabel?: string;
  onClear?: () => void;
}) {
  return (
    <div className="mt-4 border-y border-[var(--line)] py-16 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-xl bg-[var(--panel-subtle)] text-[var(--muted)]" aria-hidden="true"><Icon name="search" size={20} /></div>
      <h2 className="mt-4 font-bold">{title}</h2>
      {description && <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[var(--muted)]">{description}</p>}
      {onClear && clearLabel && <button className="button-primary focus-ring mt-5" type="button" onClick={onClear}>{clearLabel}</button>}
    </div>
  );
}

export function CatalogOptionList<T extends string>({
  options,
  selected,
  label,
  count,
  onToggle,
}: {
  options: readonly T[];
  selected: readonly string[];
  label: (value: T) => string;
  count?: (value: T) => number;
  onToggle: (value: T) => void;
}) {
  return (
    <div className="grid gap-1">
      {options.map((option) => (
        <label key={option} className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-[var(--panel-subtle)]">
          <input className="h-4 w-4 shrink-0 accent-[var(--accent)]" type="checkbox" checked={selected.includes(option)} onChange={() => onToggle(option)} />
          <span className="min-w-0 flex-1">{label(option)}</span>
          {count ? <span className="text-xs tabular-nums text-[var(--muted)]">{count(option)}</span> : null}
        </label>
      ))}
    </div>
  );
}

export function CatalogRadioList<T extends string>({
  options,
  selected,
  label,
  onChange,
}: {
  options: readonly T[];
  selected: string;
  label: (value: T) => string;
  onChange: (value: T) => void;
}) {
  const name = useId();
  const groupLabel = useContext(FilterLabel);
  const { t } = useI18n();
  return (
    <fieldset className="grid min-w-0 gap-1">
      <legend className="sr-only">{groupLabel || t("editorFlow.radio")}</legend>
      {options.map((option) => (
        <label key={option} className="flex min-h-[var(--target)] cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-[var(--panel-subtle)]">
          <input className="h-4 w-4 accent-[var(--accent)]" name={name} type="radio" checked={selected === option} onChange={() => onChange(option)} />
          <span>{label(option)}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function CatalogPagination({
  currentPage,
  totalPages,
  pageSize,
  labels,
  pageSizes = [20, 40, 60],
  onPageChange,
  pageHref,
  onPageSizeChange,
}: {
  currentPage: number;
  totalPages: number;
  pageSize: number;
  labels: CatalogPaginationLabels;
  pageSizes?: number[];
  onPageSizeChange?: (size: number) => void;
} & ({ onPageChange: (page: number) => void; pageHref?: never } | { pageHref: (page: number) => string; onPageChange?: never })) {
  const {t}=useI18n();
  const pages = paginationPages(currentPage, totalPages);
  function step(page: number, label: string, icon: "left" | "right") {
    const disabled = page < 1 || page > totalPages;
    if (pageHref && !disabled) return <IconLink href={pageHref(page)} icon={icon} label={label} />;
    return <IconButton label={label} icon={icon} disabled={disabled} onClick={() => onPageChange?.(page)} />;
  }
  function pageControl(page: number, label: string | number, className: string) {
    if (pageHref) return <Link key={page} className={className} href={pageHref(page)}
      aria-current={page === currentPage ? "page" : undefined}>{label}</Link>;
    return <button key={page} aria-current={page===currentPage?"page":undefined} className={className} type="button" onClick={() => onPageChange?.(page)}>{label}</button>;
  }
  return (
    <div role="navigation" aria-label={t("editorFlow.pagination")} className="mt-6 border-t border-[var(--line)] pt-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1">
          {step(currentPage - 1, labels.previous, "left")}
          {pages.map((page, index) => page === "ellipsis"
            ? <span key={`ellipsis-${index}`} className="px-2 text-[var(--muted)]">…</span>
            : pageControl(page, page, `focus-ring grid min-h-[var(--target)] min-w-[var(--target)] place-items-center tabular-nums rounded-md border px-2 text-sm font-bold ${page === currentPage ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--line)] bg-[var(--panel)]"}`))}
          {step(currentPage + 1, labels.next, "right")}
        </div>
        {onPageSizeChange && <label className="flex items-center gap-2 text-sm font-bold text-[var(--muted)]">
          {labels.pageSize}
          <Select
            aria-label={labels.pageSize}
            className="catalog-page-size-select tabular-nums"
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
          >
            {pageSizes.map((size) => <option key={size} value={size}>{size}</option>)}
          </Select>
        </label>}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs font-semibold text-[var(--muted)]">
        <span>{labels.pageSummary}</span>
        {labels.itemSummary && <span>{labels.itemSummary}</span>}
      </div>
    </div>
  );
}

function paginationPages(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  const sorted = [...pages].filter((page) => page > 0 && page <= total).sort((left, right) => left - right);
  const result: Array<number | "ellipsis"> = [];
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) result.push("ellipsis");
    result.push(page);
  });
  return result;
}
