export function recipeIngredientMergeKey(slot: Record<string, unknown>, selected: Record<string, unknown>) {
  const tag = firstRecipeIdentityString(slot.tag, slot.item_tag_equivalent, selected.tag);
  if (tag) {
    const registry = firstRecipeIdentityString(
      slot.tagRegistry,
      slot.tag_registry,
      selected.tagRegistry,
      selected.sourceRegistry,
      selected.kindCode,
      selected.ingredient_kind,
      selected.ingredient_type,
    );
    return JSON.stringify(["tag", registry, tag]);
  }
  const alternatives = Array.isArray(slot.alternatives)
    ? slot.alternatives.map(recipeIdentityRecord)
    : [];
  const candidates = alternatives.length ? alternatives : [selected];
  const identities = candidates.map(recipeAlternativeIdentity).sort();
  return JSON.stringify(["alternatives", identities]);
}

function recipeAlternativeIdentity(value: Record<string, unknown>) {
  const kind = firstRecipeIdentityString(
    value.ingredientKind,
    value.kind,
    value.kindCode,
    value.sourceRegistry,
    value.ingredient_kind,
    value.ingredient_type,
    value.visualType,
  );
  const resource = firstRecipeIdentityString(
    value.resourcePublicId,
    value.publicId,
    value.id,
    value.rawResourceId,
    value.item,
    value.resource_location,
    value.unique_id,
  );
  const nbt = firstRecipeIdentityString(value.nbt_snbt);
  const variant = [value.components ?? value.component_data, value.metadata, value.damage];
  return JSON.stringify([kind, resource, nbt, ...variant.map(field => field === undefined ? [] : [canonical(field)])]);
}

function recipeIdentityRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function firstRecipeIdentityString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(record).sort().map(key => [key, canonical(record[key])]));
}
