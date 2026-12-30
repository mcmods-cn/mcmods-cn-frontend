export type EffectivePermission = { code: string; allow: boolean; priority: number; source?: string };
type LocalizedPermissionText = { name?: string; description?: string };
export type ComparisonRow = {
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
  leftLabel?: string;
  rightLabel?: string;
};

// The API repeats the two effective limits on every concrete catalog entry,
// including amounts held by neither subject. Compare the winning grants once.
// Keep every individual grant available in All and preserve explicit denials.
export function comparisonRows(rows: ComparisonRow[], locale: string, all: boolean): ComparisonRow[] {
  const byCode = new Map(rows.map(row => [row.code, row]));
  const emitted = new Set<string>();
  const result: ComparisonRow[] = [];
  const label = (row: ComparisonRow) => row.translations?.[locale]?.name?.trim() || row.name?.trim();
  for (const row of rows) {
    const { leftValue, rightValue } = row;
    const prefix = row.code.replace(/\.-?\d+$/, "");
    if (prefix === row.code || leftValue == null || rightValue == null) {
      result.push(row);
      continue;
    }
    const a = byCode.get(`${prefix}.${leftValue}`);
    const b = byCode.get(`${prefix}.${rightValue}`);
    const left = a?.leftEffective ?? a?.left;
    const right = b?.rightEffective ?? b?.right;
    const denied = (row.leftEffective ?? row.left)?.allow === false || (row.rightEffective ?? row.right)?.allow === false;
    if (!all && !denied && !byCode.has(prefix) && a && b && left?.allow && right?.allow &&
      left.code === a.code && right.code === b.code) {
      if (!emitted.has(prefix)) {
        result.push({ code: prefix, name: "", description: "", left, right, leftValue, rightValue,
          leftLabel: label(a), rightLabel: label(b) });
        emitted.add(prefix);
      }
      continue;
    }
    // An unset or lower grant must never claim the effective amount of a different node.
    result.push({ ...row,
      leftValue: row === a ? leftValue : undefined,
      rightValue: row === b ? rightValue : undefined });
  }
  return result;
}
