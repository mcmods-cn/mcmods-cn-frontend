export function recipeSlotAmountLabel(candidate: Record<string, unknown>): string {
  if (typeof candidate.amount_text === "string" && candidate.amount_text.trim()) return candidate.amount_text;
  const raw = candidate.amount ?? candidate.count;
  const amount = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return "";
  const unit = typeof candidate.unit === "string" ? candidate.unit : typeof candidate.amount_unit === "string" ? candidate.amount_unit : "";
  return amount === 1 && !unit ? "" : `${amount}${unit ? ` ${unit}` : ""}`;
}

export type RecipeMaterial = {
  id: string;
  name: string;
  amount: string;
  quantity?: number;
  unit?: string;
  href?: string;
  mergeKey?: string;
  alternatives?: RecipeMaterial[];
  tag?: string;
};

// Display hints may be ranges or other third-party text. Only the source's
// numeric quantity and exact unit can participate in ingredient totals.
export function recipeMaterialMeasure(candidate: Record<string, unknown>): Pick<RecipeMaterial, "amount" | "quantity" | "unit"> {
  if (typeof candidate.amount_text === "string" && candidate.amount_text.trim()) return { amount: candidate.amount_text };
  const raw = candidate.amount ?? candidate.count;
  if (typeof raw !== "number" && !(typeof raw === "string" && raw.trim())) return { amount: "" };
  const quantity = Number(raw);
  if (!Number.isFinite(quantity)) return { amount: "" };
  const unit = typeof candidate.unit === "string" ? candidate.unit : typeof candidate.amount_unit === "string" ? candidate.amount_unit : "";
  return { amount: `${quantity}${unit}`, quantity, unit };
}

export function mergeRecipeMaterials(materials: RecipeMaterial[]): RecipeMaterial[] {
  const rows: RecipeMaterial[] = [];
  const totals = new Map<string, RecipeMaterial>();
  for (const item of materials) {
    const identity = item.mergeKey || item.id;
    if (item.alternatives || item.quantity === undefined || !identity || identity === "?") {
      rows.push(item);
      continue;
    }
    const unit = item.unit || "";
    const key = JSON.stringify([identity, unit]);
    const existing = totals.get(key);
    if (existing?.quantity !== undefined) {
      const sum = existing.quantity + item.quantity;
      if (Number.isFinite(sum)) {
        existing.quantity = sum;
        existing.amount = `${Number.isInteger(sum) ? sum : Number(sum.toPrecision(15))}${unit}`;
        continue;
      }
    }
    const row = { ...item };
    totals.set(key, row);
    rows.push(row);
  }
  return rows;
}

export function ingredientGroup(candidates: RecipeMaterial[], tag = ""): RecipeMaterial[] {
  if (!candidates.length) return [];
  if (candidates.length === 1 && !tag) return candidates;
  return [{ id: tag || candidates[0].id, name: "", amount: "", tag, alternatives: candidates }];
}

export function recipeInputs(
  slots: Record<string, unknown>[],
  describe: (slot: Record<string, unknown>, item: Record<string, unknown>) => RecipeMaterial,
): RecipeMaterial[] {
  return slots.flatMap(slot => {
    const role = String(slot.semantic_role || slot.role || "").toLowerCase();
    if (slot.ingredient_present === false || (role !== "input" &&
        (["output", "byproduct", "catalyst"].includes(role) || String(slot.role).toLowerCase() !== "input"))) return [];
    const candidates: Record<string, unknown>[] = Array.isArray(slot.alternatives)
      ? slot.alternatives.filter(item => item && typeof item === "object") : [];
    const tag = slot.tag || slot.item_tag_equivalent || candidates.find(item => item.tag)?.tag;
    const tagId = typeof tag === "string" && tag ? "#" + tag.replace(/^#/, "") : "";
    const options = candidates.length ? candidates : [slot];
    return ingredientGroup(options.map(item => describe(slot, item)), tagId);
  });
}
