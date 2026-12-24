import type { AdvancementLayouts } from "./mod-content-layout-render-index.mts";
import { roundGraphCoordinate } from "./advancement-drag.mts";

export function nudge(layouts: AdvancementLayouts, id: string, key: string) {
  const value = layouts[id];
  if (!value || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return layouts;
  const dx = key === "ArrowRight" ? 0.1 : key === "ArrowLeft" ? -0.1 : 0;
  const dy = key === "ArrowDown" ? 0.1 : key === "ArrowUp" ? -0.1 : 0;
  return {
    ...layouts,
    [id]: { ...value, x: roundGraphCoordinate(value.x + dx), y: roundGraphCoordinate(value.y + dy) },
  };
}

export function createsAdvancementCycle(
  layouts: AdvancementLayouts,
  parentResourcePublicId: string,
  childResourcePublicId: string,
) {
  let current = parentResourcePublicId;
  const visited = new Set<string>();
  while (current && !visited.has(current)) {
    if (current === childResourcePublicId) return true;
    visited.add(current);
    current = layouts[current]?.parentResourcePublicId || "";
  }
  return false;
}

export function advancementDescendantIDs(layouts: AdvancementLayouts, rootPublicID: string) {
  const children = new Map<string, string[]>();
  for (const [id, { parentResourcePublicId }] of Object.entries(layouts)) {
    const siblings = children.get(parentResourcePublicId);
    if (siblings) siblings.push(id);
    else children.set(parentResourcePublicId, [id]);
  }
  const result = new Set([rootPublicID]);
  for (const id of result) {
    for (const child of children.get(id) ?? []) result.add(child);
  }
  return result;
}

export function cloneAdvancementLayouts(layouts: AdvancementLayouts): AdvancementLayouts {
  return Object.fromEntries(Object.entries(layouts).map(([publicID, layout]) => [publicID, { ...layout }]));
}

export function sameAdvancementLayouts(left: AdvancementLayouts, right: AdvancementLayouts) {
  const leftIDs = Object.keys(left);
  const rightIDs = Object.keys(right);
  return (
    leftIDs.length === rightIDs.length &&
    leftIDs.every((publicID) => {
      const leftLayout = left[publicID];
      const rightLayout = right[publicID];
      return (
        rightLayout &&
        leftLayout.parentResourcePublicId === rightLayout.parentResourcePublicId &&
        leftLayout.groupId === rightLayout.groupId &&
        leftLayout.x === rightLayout.x &&
        leftLayout.y === rightLayout.y
      );
    })
  );
}
