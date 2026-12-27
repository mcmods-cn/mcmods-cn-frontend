export type RecipeSide = "recipes" | "uses";
type Row = Record<string, unknown>;
export type RecipeQuery = {
  recipeLimit: number;
  alternativeLimit: number;
  alternativeOffset: number;
  recipesCursor?: string;
  usesCursor?: string;
};
export type RecipeResponse = {
  recipes: Row[];
  uses: Row[];
  recipesHasMore?: boolean;
  recipesNextCursor?: string;
  usesHasMore?: boolean;
  usesNextCursor?: string;
};

export const firstRecipeQuery: RecipeQuery = { recipeLimit: 20, alternativeLimit: 16, alternativeOffset: 0 };

function object(value: unknown): Row | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : undefined;
}

// Layout references are scoped to a single response. Do not look up a layout
// in a previous batch, another revision or another session.
export function resolveRecipeLayouts<T extends RecipeResponse>(response: T, query: RecipeQuery) {
  const layouts = new Map<string, Row>();
  const recipes = (response.recipes ?? []).map(row => {
    const layout = object(row.layout) ?? object(row.jeiLayout);
    if (layout && typeof row.entityId === "string") layouts.set(row.entityId, layout);
    return { ...row, layout };
  });
  const uses = (response.uses ?? []).map(row => {
    const layout = typeof row.layoutRef === "string" ? layouts.get(row.layoutRef) : object(row.layout) ?? object(row.jeiLayout);
    if (row.layoutRef && !layout) throw new Error("Missing recipe layout reference");
    return { ...row, layout };
  });
  nextAlternativeOffset(recipes, query.alternativeOffset);
  nextAlternativeOffset(uses, query.alternativeOffset);
  return { ...response, recipes, uses, recipeQuery: query };
}

function slots(row: Row): Row[] {
  const value = object(row.layout)?.slots;
  return Array.isArray(value) ? value : [];
}

export function nextAlternativeOffset(rows: Row[], offset: number) {
  let next: number | undefined;
  for (const row of rows) for (const slot of slots(row)) {
    const value = slot.nextAlternativeOffset;
    if (value == null) continue;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= offset || value > 10_000_000 ||
        (next !== undefined && value !== next)) throw new Error("Invalid recipe alternative window");
    next = value;
  }
  return next;
}

// Only bindings that advertised the requested offset receive another slice.
// A refreshed page with a changed identity must never be spliced into a recipe.
export function mergeRecipeAlternatives(previous: Row[], incoming: Row[], offset: number) {
  if (previous.length !== incoming.length) throw new Error("Changed recipe page");
  return previous.map((row, i) => {
    const update = incoming[i];
    const other = slots(update);
    const original = slots(row);
    if (!row.entityId || row.entityId !== update.entityId || original.length !== other.length) throw new Error("Changed recipe page");
    const merged = original.map((slot, index) => {
      if (slot.nextAlternativeOffset !== offset) return slot;
      const next = other[index];
      if (!Array.isArray(next.alternatives) || !next.alternatives.length || !Array.isArray(slot.alternatives)) {
        throw new Error("Incomplete recipe alternatives");
      }
      return { ...slot, alternatives: [...slot.alternatives, ...next.alternatives], nextAlternativeOffset: next.nextAlternativeOffset };
    });
    return { ...row, layout: { ...object(row.layout), slots: merged } };
  });
}
