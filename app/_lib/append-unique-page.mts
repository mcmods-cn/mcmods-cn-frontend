export function appendUniquePage<T>(current: readonly T[], incoming: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set(current.map(keyOf));
  const rows = [...current];
  for (const item of incoming) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(item);
  }
  return rows;
}
