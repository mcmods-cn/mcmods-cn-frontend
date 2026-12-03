export function advancementConnectedGroups<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  parentIdOf: (item: T) => string,
) {
  const itemByID = new Map(items.map((item) => [idOf(item), item]));
  const neighbors = new Map(items.map((item) => [idOf(item), [] as string[]]));

  for (const item of items) {
    const id = idOf(item);
    const parentID = parentIdOf(item);
    if (!id || !parentID || parentID === id || !itemByID.has(parentID)) continue;
    neighbors.get(id)?.push(parentID);
    neighbors.get(parentID)?.push(id);
  }

  const visited = new Set<string>();
  const groups: T[][] = [];
  for (const item of items) {
    const id = idOf(item);
    if (!id || visited.has(id)) continue;
    const group: T[] = [];
    const pending = [id];
    visited.add(id);
    for (let cursor = 0; cursor < pending.length; cursor += 1) {
      const currentID = pending[cursor];
      const current = itemByID.get(currentID);
      if (current) group.push(current);
      for (const neighborID of neighbors.get(currentID) ?? []) {
        if (visited.has(neighborID)) continue;
        visited.add(neighborID);
        pending.push(neighborID);
      }
    }
    groups.push(group);
  }
  return groups;
}

export function advancementOrigin(points: readonly { x: number; y: number }[]) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x = Math.min(x, point.x);
    y = Math.min(y, point.y);
  }
  return { x, y };
}
