export function mergeComments<T extends { id: string }>(current: T[], incoming: T[]) {
  const merged = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  return [...merged.values()];
}

export function advanceThreadCursor(used: Set<string>, current: string, next: string) {
  used.add(current);
  return next && !used.has(next) ? next : "";
}
