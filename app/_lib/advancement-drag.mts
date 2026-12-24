export const advancementColumnWidth = 280;
export const advancementRowHeight = 132;
export const advancementNodeWidth = 240;
export const advancementNodeHeight = 96;

type Point = { x: number; y: number };

const limit = 1000; // maxModContentLayoutCoordinate

export function roundGraphCoordinate(value: number) {
  return Math.round(Math.max(-limit, Math.min(limit, value)) * 10) / 10;
}

export function advancementBoardLinkPath(parent: Point, child: Point) {
  const parentX = parent.x + advancementNodeWidth;
  const parentY = parent.y + advancementNodeHeight / 2;
  const childX = child.x;
  const childY = child.y + advancementNodeHeight / 2;
  const middleX = (parentX + childX) / 2;
  return `M ${parentX} ${parentY} C ${middleX} ${parentY}, ${middleX} ${childY}, ${childX} ${childY}`;
}

export function dragSelection(starts: Record<string, Point>, dx: number, dy: number) {
  let x = Math.round(dx / advancementColumnWidth * 10) / 10;
  let y = Math.round(dy / advancementRowHeight * 10) / 10;
  for (const point of Object.values(starts)) {
    x = Math.max(-limit - point.x, Math.min(limit - point.x, x));
    y = Math.max(-limit - point.y, Math.min(limit - point.y, y));
  }
  return (start: Point): Point => ({
    x: x ? Number((start.x + x).toFixed(10)) : start.x,
    y: y ? Number((start.y + y).toFixed(10)) : start.y,
  });
}

export function draggedCoordinates(start: Point, dx: number, dy: number) {
  return dragSelection({ start }, dx, dy)(start);
}

// Capture DOM references once at pointer down so each frame only touches
// selected nodes and the visible connections incident on those nodes.
export function createAdvancementDragPreview(workspace: HTMLElement, starts: Record<string, Point>) {
  const points = new Map<string, Point>();
  const nodes: { id: string; element: HTMLElement; start: Point }[] = [];
  for (const element of workspace.querySelectorAll<HTMLElement>("[data-advancement-node]")) {
    const id = element.dataset.advancementNode!;
    points.set(id, { x: parseFloat(element.style.left), y: parseFloat(element.style.top) });
    if (Object.hasOwn(starts, id)) nodes.push({ id, element, start: starts[id] });
  }
  const edges: { parent: string; child: string; paths: SVGPathElement[] }[] = [];
  for (const group of workspace.querySelectorAll<SVGGElement>("[data-advancement-child]")) {
    const parent = group.dataset.advancementParent!;
    const child = group.dataset.advancementChild!;
    if (Object.hasOwn(starts, parent) || Object.hasOwn(starts, child)) {
      edges.push({ parent, child, paths: Array.from(group.querySelectorAll("path")) });
    }
  }

  let frame: number | undefined;
  let dx = 0;
  let dy = 0;
  function draw(reset = false) {
    const translate = dragSelection(starts, dx, dy);
    const moved = new Map<string, Point>();
    for (const { id, element, start } of nodes) {
      const next = reset ? start : translate(start);
      const x = (next.x - start.x) * advancementColumnWidth;
      const y = (next.y - start.y) * advancementRowHeight;
      element.style.transform = reset ? "" : `translate(${x}px, ${y}px)`;
      const origin = points.get(id)!;
      moved.set(id, { x: origin.x + x, y: origin.y + y });
    }
    for (const { parent, child, paths } of edges) {
      const from = moved.get(parent) ?? points.get(parent)!;
      const to = moved.get(child) ?? points.get(child)!;
      const d = advancementBoardLinkPath(from, to);
      for (const path of paths) path.setAttribute("d", d);
    }
  }

  let active = true;
  return {
    move(x: number, y: number) {
      if (!active) return;
      dx = x;
      dy = y;
      frame ??= requestAnimationFrame(() => { frame = undefined; draw(); });
    },
    reset() {
      if (!active) return;
      active = false;
      if (frame !== undefined) cancelAnimationFrame(frame);
      draw(true);
    },
  };
}
