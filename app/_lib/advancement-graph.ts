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

// Rank the distinct coordinates so fractional offsets, sparse imports and
// duplicate cells cannot shrink the gap or allocate an unbounded canvas.
export function advancementLayout<T>(coordinates: { entry: T; x: number; y: number }[]) {
  const nodeWidth = 272, nodeHeight = 52, gap = 48, padding = 18;
  const rank = (values: number[]) => new Map([...new Set(values)].sort((a, b) => a - b).map((v, i) => [v, i]));
  const columns = rank(coordinates.map(point => point.x));
  const rows = rank(coordinates.map(point => point.y));
  const nextRow = new Map<number, number>();
  let height = 0;
  const positions = [...coordinates].sort((a, b) => a.y - b.y || a.x - b.x).map(({ entry, x, y }) => {
    const column = columns.get(x)!;
    const row = Math.max(rows.get(y)!, nextRow.get(column) ?? 0);
    nextRow.set(column, row + 1);
    const top = padding + row * (nodeHeight + 24);
    height = Math.max(height, top + nodeHeight + padding);
    return { entry, x: padding + column * (nodeWidth + gap), y: top };
  });
  const width = columns.size ? columns.size * (nodeWidth + gap) - gap + 2 * padding : 0;
  return { positions, width, height, nodeWidth, nodeHeight, gap };
}
