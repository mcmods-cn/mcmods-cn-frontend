import type { ChangelogCategory } from "./project-changelog-api";

/** A temporarily empty datetime-local input must remain editable, not throw. */
export function normalizeChangelogEventAt(value: string): string | undefined {
  if (!value.trim()) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function localizedCategoryName(item: ChangelogCategory, locale: string) {
  return item.names?.[locale] || item.names?.[item.defaultLocale] || item.name;
}

export function mergeCategories(
  categories: ChangelogCategory[],
  selected: ChangelogCategory | undefined,
  locale: string,
) {
  const byId = new Map(categories.map((item) => [item.id, item]));
  if (selected && !byId.has(selected.id)) byId.set(selected.id, selected);
  return [...byId.values()].map((item) => ({
    ...item,
    name: localizedCategoryName(item, locale),
  }));
}
