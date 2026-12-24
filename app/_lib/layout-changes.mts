import type { ModContentLayoutSummary as Row, ModContentSection as Category } from "./mod-content-api.ts";
import type { AdvancementLayouts } from "./mod-content-layout-render-index.mts";

export type LayoutBase = { categories: Category[]; resources: Row[]; layouts: AdvancementLayouts };
const fields = (c: Category) => ({
  publicId: c.publicId,
  parentPublicId: c.parentPublicId,
  ordinal: c.ordinal,
  defaultLocale: c.defaultLocale,
  localizations: c.localizations,
});

export function layoutChanges(base: LayoutBase, current: LayoutBase, root: string, graph: boolean) {
  const originals = new Map(base.categories.map((c) => [c.publicId, c]));
  const categories = new Set(current.categories.map((c) => c.publicId));
  const removedCategories = base.categories.filter((c) => !categories.has(c.publicId)).map((c) => c.publicId);
  const categoryChanges = current.categories.filter((c) => {
    const before = originals.get(c.publicId);
    return !before || JSON.stringify(fields(before)) !== JSON.stringify(fields(c));
  });
  const existing = new Map(base.resources.map((row) => [row.resourcePublicId, row]));
  const resources = current.resources.flatMap((row) => {
    const id = row.resourcePublicId,
      before = existing.get(id);
    const changed = graph && JSON.stringify(current.layouts[id]) !== JSON.stringify(base.layouts[id]);
    if (
      !before ||
      (!changed &&
        row.ordinal === before.ordinal &&
        row.sectionPublicId === before.sectionPublicId &&
        (row.similarGroupId || "") === (before.similarGroupId || ""))
    )
      return [];
    // Omit displaced rows. The server moves the entire deleted category atomically.
    if (
      row.ordinal === displaced &&
      row.sectionPublicId === root &&
      !categories.has(before.sectionPublicId) &&
      before.sectionPublicId !== root
    )
      return [];
    return [
      {
        resourcePublicId: id,
        sectionPublicId: row.sectionPublicId || root,
        ordinal: row.ordinal,
        similarGroupId: row.similarGroupId || undefined,
        advancement: changed ? current.layouts[id] : undefined,
      },
    ];
  });
  return {
    categoryChanges,
    removedCategories,
    resources,
    dirty: !!(categoryChanges.length || removedCategories.length || resources.length),
  };
}
export const displaced = 1_000_000_000;

export function reorderPage(rows: Row[], id: string, delta: number | "end") {
  const from = rows.find((row) => row.resourcePublicId === id);
  if (!from) return rows;
  const peers = rows
    .filter((row) => row.sectionPublicId === from.sectionPublicId)
    .sort((a, b) => a.ordinal - b.ordinal);
  const start = peers.indexOf(from),
    end = delta === "end" ? peers.length - 1 : start + delta;
  if (!peers[end] || end === start) return rows;
  const ordinals = peers.map((row) => row.ordinal);
  if (new Set(ordinals).size !== peers.length || ordinals.some((n) => n < 0 || n > 999999)) return rows;
  peers.splice(start, 1);
  peers.splice(end, 0, from);
  const next = new Map(peers.map((row, i) => [row.resourcePublicId, ordinals[i]]));
  return rows.map((row) =>
    next.has(row.resourcePublicId) ? { ...row, ordinal: next.get(row.resourcePublicId)! } : row,
  );
}

export function appendToCategory(rows: Row[], ids: ReadonlySet<string>, target: string) {
  const existing = rows.filter((row) => row.sectionPublicId === target);
  let ordinal = existing.reduce((n, row) => Math.max(n, row.ordinal), -1) + 1;
  const next = rows.map((row) =>
    ids.has(row.resourcePublicId) && row.sectionPublicId !== target
      ? { ...row, sectionPublicId: target, similarGroupId: "", ordinal: ordinal++ }
      : row,
  );
  return ordinal > 1_000_000 ? rows : next;
}

export function undoLayout<T>(history: T[]) {
  const previous = history.at(-1);
  return previous && { previous, history: history.slice(0, -1) };
}
