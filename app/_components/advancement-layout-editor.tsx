import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useEffect,
  useState,
} from "react";
import type { ModContentLayoutSummary } from "../_lib/mod-content-api";
import type { AdvancementLayouts, AdvancementNodeLayout } from "../_lib/mod-content-layout-render-index.mts";
import {
  createsAdvancementCycle,
  advancementDescendantIDs,
  cloneAdvancementLayouts,
  nudge,
} from "../_lib/advancement-commands.mts";
import { useI18n } from "../_lib/i18n-provider";
import {
  advancementBoardLinkPath,
  advancementColumnWidth,
  advancementNodeHeight,
  advancementNodeWidth,
  advancementRowHeight,
  createAdvancementDragPreview,
  dragSelection,
  roundGraphCoordinate,
} from "../_lib/advancement-drag.mts";
import { advancementOrigin } from "../_lib/advancement-graph";

export type DraggedAdvancement = {
  resourcePublicId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPositions: Record<string, { x: number; y: number }>;
};

type AdvancementGroupSelection = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  currentClientX: number;
  currentClientY: number;
};

type AdvancementPortSide = "input" | "output";

type DraggedAdvancementLink = {
  resourcePublicId: string;
  side: AdvancementPortSide;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  currentClientX: number;
  currentClientY: number;
};

export function AdvancementLayoutEditor({
  resources,
  layouts,
  dragged,
  canUndo,
  onLayoutsCommit,
  onUndo,
  onDrag,
  onError,
}: {
  resources: ModContentLayoutSummary[];
  layouts: AdvancementLayouts;
  dragged?: DraggedAdvancement;
  canUndo: boolean;
  onLayoutsCommit: (value: AdvancementLayouts, previous?: AdvancementLayouts) => void;
  onUndo: () => void;
  onDrag: (value: DraggedAdvancement | undefined) => void;
  onError: (value: string) => void;
}) {
  const { t } = useI18n();
  const [linkDrag, setLinkDrag] = useState<DraggedAdvancementLink>();
  const [keyboardPort, setKeyboardPort] = useState<{ resourcePublicId: string; side: AdvancementPortSide }>();
  const [selectedGroupIDs, setSelectedGroupIDs] = useState<Set<string>>(new Set());
  const [groupSelection, setGroupSelection] = useState<AdvancementGroupSelection>();
  const groupWorkspaceRef = useRef<HTMLDivElement>(null);
  const positions = resources
    .map((resource) => ({ resource, layout: layouts[resource.resourcePublicId] }))
    .filter((item) => item.layout);
  const groups = advancementLayoutGroups(positions);

  function connect(parentResourcePublicId: string, childResourcePublicId: string) {
    if (
      !parentResourcePublicId ||
      parentResourcePublicId === childResourcePublicId ||
      createsAdvancementCycle(layouts, parentResourcePublicId, childResourcePublicId)
    ) {
      onError(t("modContent.sectionActions.invalidAdvancementLink"));
      return;
    }
    const next = cloneAdvancementLayouts(layouts);
    const parent = next[parentResourcePublicId];
    const child = next[childResourcePublicId];
    if (!parent || !child) {
      setKeyboardPort(undefined);
      onError(t("modContent.sectionActions.invalidAdvancementLink"));
      return;
    }
    if (parent.groupId !== child.groupId) {
      const offsetX = parent.x + 1 - child.x;
      const offsetY = parent.y - child.y;
      for (const publicID of advancementDescendantIDs(layouts, childResourcePublicId)) {
        next[publicID] = {
          ...next[publicID],
          groupId: parent.groupId,
          x: roundGraphCoordinate(next[publicID].x + offsetX),
          y: roundGraphCoordinate(next[publicID].y + offsetY),
        };
      }
    }
    next[childResourcePublicId] = {
      ...next[childResourcePublicId],
      parentResourcePublicId,
    };
    onError("");
    setKeyboardPort(undefined);
    onLayoutsCommit(next);
  }

  function activateKeyboardPort(resourcePublicId: string, side: AdvancementPortSide) {
    if (!keyboardPort || keyboardPort.side === side) {
      setKeyboardPort(
        keyboardPort?.resourcePublicId === resourcePublicId && keyboardPort.side === side
          ? undefined
          : { resourcePublicId, side },
      );
      return;
    }
    const parentResourcePublicId = side === "output" ? resourcePublicId : keyboardPort.resourcePublicId;
    const childResourcePublicId = side === "input" ? resourcePublicId : keyboardPort.resourcePublicId;
    connect(parentResourcePublicId, childResourcePublicId);
  }

  function beginLinkDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    resourcePublicId: string,
    side: AdvancementPortSide,
  ) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const startClientX = bounds.left + bounds.width / 2;
    const startClientY = bounds.top + bounds.height / 2;
    event.currentTarget.setPointerCapture(event.pointerId);
    setKeyboardPort(undefined);
    setLinkDrag({
      resourcePublicId,
      side,
      pointerId: event.pointerId,
      startClientX,
      startClientY,
      currentClientX: event.clientX,
      currentClientY: event.clientY,
    });
  }

  function moveLinkDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!linkDrag || linkDrag.pointerId !== event.pointerId) return;
    setLinkDrag({ ...linkDrag, currentClientX: event.clientX, currentClientY: event.clientY });
  }

  function finishLinkDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!linkDrag || linkDrag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-advancement-port='true']");
    const targetResourcePublicId = target?.dataset.resourcePublicId || "";
    const targetSide = target?.dataset.portSide as AdvancementPortSide | undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setLinkDrag(undefined);
    if (!targetResourcePublicId || !targetSide || targetSide === linkDrag.side) return;
    const parentResourcePublicId = linkDrag.side === "output" ? linkDrag.resourcePublicId : targetResourcePublicId;
    const childResourcePublicId = linkDrag.side === "input" ? linkDrag.resourcePublicId : targetResourcePublicId;
    connect(parentResourcePublicId, childResourcePublicId);
  }

  function cancelLinkDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!linkDrag || linkDrag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setLinkDrag(undefined);
  }

  function beginGroupSelection(event: ReactPointerEvent<HTMLDivElement>) {
    if (
      event.button !== 0 ||
      linkDrag ||
      (event.target instanceof Element && event.target.closest("article,button,input,select"))
    )
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedGroupIDs(new Set());
    setGroupSelection({
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      currentClientX: event.clientX,
      currentClientY: event.clientY,
    });
  }

  function moveGroupSelection(event: ReactPointerEvent<HTMLDivElement>) {
    if (!groupSelection || groupSelection.pointerId !== event.pointerId) return;
    const next = { ...groupSelection, currentClientX: event.clientX, currentClientY: event.clientY };
    setGroupSelection(next);
    const selectionBounds = clientSelectionBounds(next);
    const selected = new Set<string>();
    groupWorkspaceRef.current?.querySelectorAll<HTMLElement>("[data-advancement-group-id]").forEach((element) => {
      if (rectanglesIntersect(selectionBounds, element.getBoundingClientRect()))
        selected.add(element.dataset.advancementGroupId || "");
    });
    selected.delete("");
    setSelectedGroupIDs(selected);
  }

  function finishGroupSelection(event: ReactPointerEvent<HTMLDivElement>) {
    if (!groupSelection || groupSelection.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setGroupSelection(undefined);
  }

  return (
    <div className="mt-5">
      <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3 text-sm">
        <strong className="min-w-0 flex-1">{t("modContent.sectionActions.advancementNodeLinkHint")}</strong>
        <button
          className="button-secondary focus-ring px-3 py-1.5"
          disabled={!canUndo}
          type="button"
          onClick={() => {
            setKeyboardPort(undefined);
            setLinkDrag(undefined);
            onUndo();
          }}
        >
          {t("modContent.sectionActions.undoAdvancementLayout")}
        </button>
      </div>
      <div
        ref={groupWorkspaceRef}
        data-advancement-workspace
        className="relative space-y-4"
        onPointerCancel={finishGroupSelection}
        onPointerDown={beginGroupSelection}
        onPointerMove={moveGroupSelection}
        onPointerUp={finishGroupSelection}
      >
        {groups.map((group) => (
          <AdvancementLayoutBoard
            dragged={dragged}
            group={group}
            keyboardPort={keyboardPort}
            key={group[0]?.layout.groupId}
            layouts={layouts}
            linkDrag={linkDrag}
            selectedGroupIDs={selectedGroupIDs}
            onBeginLinkDrag={beginLinkDrag}
            onCancelLinkDrag={cancelLinkDrag}
            onDrag={onDrag}
            onFinishLinkDrag={finishLinkDrag}
            onKeyboardPort={activateKeyboardPort}
            onLayoutsCommit={onLayoutsCommit}
            onMoveLinkDrag={moveLinkDrag}
            onUnlink={(childResourcePublicId) =>
              onLayoutsCommit({
                ...layouts,
                [childResourcePublicId]: {
                  ...layouts[childResourcePublicId],
                  parentResourcePublicId: "",
                },
              })
            }
          />
        ))}
        {groupSelection ? (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-[90] border border-[var(--accent)] bg-[var(--accent)]/15"
            style={clientSelectionStyle(groupSelection)}
          />
        ) : null}
      </div>
      {linkDrag ? (
        <svg aria-hidden="true" className="pointer-events-none fixed inset-0 z-[100] h-screen w-screen">
          <path
            d={advancementScreenLinkPath(linkDrag)}
            fill="none"
            stroke="#66d9ad"
            strokeDasharray="8 6"
            strokeLinecap="round"
            strokeWidth="4"
          />
        </svg>
      ) : null}
    </div>
  );
}

type AdvancementPosition = {
  resource: ModContentLayoutSummary;
  layout: AdvancementNodeLayout;
};

function AdvancementLayoutBoard({
  group,
  layouts,
  dragged,
  linkDrag,
  keyboardPort,
  selectedGroupIDs,
  onLayoutsCommit,
  onDrag,
  onBeginLinkDrag,
  onMoveLinkDrag,
  onFinishLinkDrag,
  onCancelLinkDrag,
  onKeyboardPort,
  onUnlink,
}: {
  group: AdvancementPosition[];
  layouts: AdvancementLayouts;
  dragged?: DraggedAdvancement;
  linkDrag?: DraggedAdvancementLink;
  keyboardPort?: { resourcePublicId: string; side: AdvancementPortSide };
  selectedGroupIDs: ReadonlySet<string>;
  onLayoutsCommit: (value: AdvancementLayouts, previous?: AdvancementLayouts) => void;
  onDrag: (value: DraggedAdvancement | undefined) => void;
  onBeginLinkDrag: (
    event: ReactPointerEvent<HTMLButtonElement>,
    resourcePublicId: string,
    side: AdvancementPortSide,
  ) => void;
  onMoveLinkDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onFinishLinkDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onCancelLinkDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onKeyboardPort: (resourcePublicId: string, side: AdvancementPortSide) => void;
  onUnlink: (childResourcePublicId: string) => void;
}) {
  const { t } = useI18n();
  const groupId = group[0]?.layout.groupId || "";
  const preview = useRef<ReturnType<typeof createAdvancementDragPreview> | undefined>(undefined);
  function clearPreview() {
    preview.current?.reset();
    preview.current = undefined;
  }
  useEffect(() => {
    const activePreview = preview.current;
    if (dragged && activePreview) return () => activePreview.reset();
  }, [dragged]);
  const { x: minX, y: minY } = advancementOrigin(group.map((item) => item.layout));
  const offsetX = -minX + 0.25;
  const offsetY = -minY + 0.25;
  const pointByID = new Map(
    group.map((item) => [
      item.resource.resourcePublicId,
      {
        x: (item.layout.x + offsetX) * advancementColumnWidth + 24,
        y: (item.layout.y + offsetY) * advancementRowHeight + 24,
        name: resourceName(item.resource),
      },
    ]),
  );
  const width = Math.max(280, ...[...pointByID.values()].map((point) => point.x + advancementNodeWidth + 80));
  const height = Math.max(240, ...[...pointByID.values()].map((point) => point.y + advancementNodeHeight + 60));

  const viewport = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>();
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setAvailable(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const scale = zoom ?? (available ? Math.min(1, available / width) : 1);

  function beginDrag(event: ReactPointerEvent<HTMLDivElement>, resourcePublicId: string) {
    if (event.button !== 0 || linkDrag || dragged) return;
    const layout = layouts[resourcePublicId];
    if (!layout) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const selectedLayouts = selectedGroupIDs.has(groupId)
      ? Object.entries(layouts).filter(([, candidate]) => selectedGroupIDs.has(candidate.groupId))
      : [[resourcePublicId, layout] as const];
    const startPositions = Object.fromEntries(
      selectedLayouts.map(([id, candidate]) => [id, { x: candidate.x, y: candidate.y }]),
    );
    const workspace = event.currentTarget.closest<HTMLElement>("[data-advancement-workspace]");
    if (workspace) preview.current = createAdvancementDragPreview(workspace, startPositions);
    onDrag({
      resourcePublicId,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPositions,
    });
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragged || dragged.pointerId !== event.pointerId) return;
    preview.current?.move(
      (event.clientX - dragged.startClientX) / scale,
      (event.clientY - dragged.startClientY) / scale,
    );
  }

  function finishDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragged || dragged.pointerId !== event.pointerId) return;
    let next = { ...layouts };
    const translate = dragSelection(
      dragged.startPositions,
      (event.clientX - dragged.startClientX) / scale,
      (event.clientY - dragged.startClientY) / scale,
    );
    for (const [id, start] of Object.entries(dragged.startPositions)) {
      const point = translate(start);
      next[id] = { ...layouts[id], ...point };
    }
    const targetGroupID =
      document
        .elementsFromPoint(event.clientX, event.clientY)
        .map((element) => element.closest<HTMLElement>("[data-advancement-group-id]")?.dataset.advancementGroupId || "")
        .find((candidate) => candidate && candidate !== groupId) || groupId;
    if (Object.keys(dragged.startPositions).length === 1 && targetGroupID && targetGroupID !== groupId) {
      const targetLayouts = Object.values(layouts).filter((layout) => layout.groupId === targetGroupID);
      for (const [publicID, layout] of Object.entries(next)) {
        if (layout.parentResourcePublicId === dragged.resourcePublicId && layout.groupId !== targetGroupID) {
          next[publicID] = { ...layout, parentResourcePublicId: "" };
        }
      }
      const parentLayout = next[next[dragged.resourcePublicId].parentResourcePublicId];
      next = {
        ...next,
        [dragged.resourcePublicId]: {
          ...next[dragged.resourcePublicId],
          parentResourcePublicId:
            parentLayout?.groupId === targetGroupID ? next[dragged.resourcePublicId].parentResourcePublicId : "",
          groupId: targetGroupID,
          x: roundGraphCoordinate(Math.max(-1, ...targetLayouts.map((layout) => layout.x)) + 1),
          y: roundGraphCoordinate(targetLayouts.length % 5),
        },
      };
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    onDrag(undefined);
    clearPreview();
    onLayoutsCommit(next, layouts);
  }

  function cancelDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragged || dragged.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    clearPreview();
    onDrag(undefined);
  }

  function unlinkByKeyboard(event: ReactKeyboardEvent<SVGPathElement>, childResourcePublicId: string) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onUnlink(childResourcePublicId);
  }

  return (
    <section className="min-w-0">
      <div className="mb-2 flex flex-wrap gap-2">
        <button className="button-secondary focus-ring" type="button" onClick={() => setZoom(undefined)}>
          {t("editorFlow.fit")}
        </button>
        <button
          type="button"
          className="button-secondary focus-ring"
          onClick={() => setZoom(Math.max(0.05, scale / 1.25))}
        >
          −
        </button>
        <button
          type="button"
          className="button-secondary focus-ring"
          onClick={() => setZoom(Math.min(2, scale * 1.25))}
        >
          +
        </button>
        <select
          aria-label={t("editorFlow.locate")}
          className="field max-w-full"
          value=""
          onChange={(event) => {
            const id = event.target.value;
            if (!id) return;
            setZoom(1);
            requestAnimationFrame(() => {
              const node = viewport.current?.querySelector<HTMLElement>(
                '[data-advancement-node="' + CSS.escape(id) + '"] [tabindex="0"][data-move]',
              );
              node?.focus();
              node?.scrollIntoView({ block: "center", inline: "center" });
            });
          }}
        >
          <option value="">{t("editorFlow.locate")}</option>
          {group.map(({ resource }) => (
            <option key={resource.resourcePublicId} value={resource.resourcePublicId}>
              {resourceName(resource)} · {resource.resourcePublicId}
            </option>
          ))}
        </select>
      </div>
      <div
        ref={viewport}
        className={`max-h-[70dvh] overflow-auto rounded-xl border bg-[#26231e] shadow-inner ${selectedGroupIDs.has(groupId) ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40" : "border-[#4a4335]"}`}
        data-advancement-group-id={groupId}
      >
        <div
          className="relative"
          style={{
            width,
            height,
            zoom: scale,
            backgroundImage:
              "linear-gradient(#ffffff09 1px, transparent 1px), linear-gradient(90deg, #ffffff09 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        >
          <svg className="pointer-events-none absolute inset-0" height={height} width={width}>
            {group.map(({ resource, layout }) => {
              const child = pointByID.get(resource.resourcePublicId);
              const parent = pointByID.get(layout.parentResourcePublicId);
              if (!child || !parent) return null;
              const path = advancementBoardLinkPath(parent, child);
              const parentName = parent.name;
              const childName = resourceName(resource);
              const label = t("modContent.sectionActions.removeAdvancementLink", {
                parent: parentName,
                child: childName,
              });
              return (
                <g
                  className="group"
                  data-advancement-child={resource.resourcePublicId}
                  data-advancement-parent={layout.parentResourcePublicId}
                  key={resource.resourcePublicId}
                >
                  <title>{label}</title>
                  <path
                    aria-label={label}
                    className="cursor-pointer stroke-transparent outline-none"
                    d={path}
                    fill="none"
                    pointerEvents="stroke"
                    role="button"
                    strokeWidth="18"
                    tabIndex={0}
                    onClick={() => onUnlink(resource.resourcePublicId)}
                    onKeyDown={(event) => unlinkByKeyboard(event, resource.resourcePublicId)}
                  />
                  <path
                    className="transition-colors group-hover:stroke-[var(--red)] group-focus-within:stroke-[var(--red)]"
                    d={path}
                    fill="none"
                    pointerEvents="none"
                    stroke="#66d9ad"
                    strokeLinecap="round"
                    strokeWidth="3"
                  />
                </g>
              );
            })}
          </svg>
          {group.map(({ resource }) => {
            const point = pointByID.get(resource.resourcePublicId)!;
            const name = resourceName(resource);
            return (
              <article
                className="absolute rounded-lg border-2 border-[#777064] bg-[var(--panel)] text-[var(--foreground)] shadow-lg"
                data-advancement-node={resource.resourcePublicId}
                key={resource.resourcePublicId}
                style={{ left: point.x, top: point.y, width: advancementNodeWidth, minHeight: advancementNodeHeight }}
              >
                <AdvancementPort
                  active={keyboardPort?.resourcePublicId === resource.resourcePublicId && keyboardPort.side === "input"}
                  label={t("modContent.sectionActions.advancementInputNode", { name })}
                  resourcePublicId={resource.resourcePublicId}
                  side="input"
                  onBeginLinkDrag={onBeginLinkDrag}
                  onCancelLinkDrag={onCancelLinkDrag}
                  onFinishLinkDrag={onFinishLinkDrag}
                  onKeyboardPort={onKeyboardPort}
                  onMoveLinkDrag={onMoveLinkDrag}
                />
                <div
                  className="flex min-h-[92px] touch-none select-none cursor-grab items-center gap-3 overflow-hidden rounded-md px-3 py-3 active:cursor-grabbing"
                  tabIndex={0}
                  data-move
                  title={name + " · " + resource.resourcePublicId}
                  aria-label={name + " · " + resource.resourcePublicId + " · " + t("editorFlow.moveNode")}
                  onKeyDown={(event) => {
                    const next = nudge(layouts, resource.resourcePublicId, event.key);
                    if (next !== layouts) {
                      event.preventDefault();
                      onLayoutsCommit(next, layouts);
                    }
                  }}
                  onPointerDown={(event) => beginDrag(event, resource.resourcePublicId)}
                  onPointerMove={moveDrag}
                  onPointerUp={finishDrag}
                  onPointerCancel={cancelDrag}
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded bg-[var(--panel-subtle)] text-xs font-black"
                    aria-hidden="true"
                  >
                    #
                  </span>
                  <span className="min-w-0">
                    <strong className="block truncate text-sm">{name}</strong>
                    <code className="mt-1 block truncate text-[10px] text-[var(--muted)]">
                      {resource.resourcePublicId}
                    </code>
                  </span>
                </div>
                <AdvancementPort
                  active={
                    keyboardPort?.resourcePublicId === resource.resourcePublicId && keyboardPort.side === "output"
                  }
                  label={t("modContent.sectionActions.advancementOutputNode", { name })}
                  resourcePublicId={resource.resourcePublicId}
                  side="output"
                  onBeginLinkDrag={onBeginLinkDrag}
                  onCancelLinkDrag={onCancelLinkDrag}
                  onFinishLinkDrag={onFinishLinkDrag}
                  onKeyboardPort={onKeyboardPort}
                  onMoveLinkDrag={onMoveLinkDrag}
                />
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function AdvancementPort({
  resourcePublicId,
  side,
  label,
  active,
  onBeginLinkDrag,
  onMoveLinkDrag,
  onFinishLinkDrag,
  onCancelLinkDrag,
  onKeyboardPort,
}: {
  resourcePublicId: string;
  side: AdvancementPortSide;
  label: string;
  active: boolean;
  onBeginLinkDrag: (
    event: ReactPointerEvent<HTMLButtonElement>,
    resourcePublicId: string,
    side: AdvancementPortSide,
  ) => void;
  onMoveLinkDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onFinishLinkDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onCancelLinkDrag: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onKeyboardPort: (resourcePublicId: string, side: AdvancementPortSide) => void;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={`focus-ring absolute top-1/2 z-20 grid h-8 w-8 -translate-y-1/2 touch-none place-items-center rounded-full border-2 shadow-md transition-colors ${side === "input" ? "-left-4" : "-right-4"} ${active ? "border-white bg-[var(--accent)] ring-4 ring-[var(--accent-soft)]" : "border-[#d7d0c2] bg-[#26231e] hover:border-[var(--accent)] hover:bg-[var(--accent)]"}`}
      data-advancement-port="true"
      data-port-side={side}
      data-resource-public-id={resourcePublicId}
      title={label}
      type="button"
      onClick={(event) => {
        if (event.detail === 0) onKeyboardPort(resourcePublicId, side);
      }}
      onPointerCancel={onCancelLinkDrag}
      onPointerDown={(event) => onBeginLinkDrag(event, resourcePublicId, side)}
      onPointerMove={onMoveLinkDrag}
      onPointerUp={onFinishLinkDrag}
    >
      <span className="h-3 w-3 rounded-full bg-[#66d9ad]" />
    </button>
  );
}

function advancementLayoutGroups(positions: AdvancementPosition[]) {
  const grouped = new Map<string, AdvancementPosition[]>();
  for (const position of positions) {
    const group = grouped.get(position.layout.groupId);
    if (group) group.push(position);
    else grouped.set(position.layout.groupId, [position]);
  }
  return [...grouped.values()].sort((left, right) =>
    (left[0]?.layout.groupId || "").localeCompare(right[0]?.layout.groupId || ""),
  );
}

function advancementScreenLinkPath(link: DraggedAdvancementLink) {
  const direction = link.side === "output" ? 1 : -1;
  const distance = Math.max(60, Math.abs(link.currentClientX - link.startClientX) / 2);
  return `M ${link.startClientX} ${link.startClientY} C ${link.startClientX + direction * distance} ${link.startClientY}, ${link.currentClientX - direction * distance} ${link.currentClientY}, ${link.currentClientX} ${link.currentClientY}`;
}

function clientSelectionBounds(selection: AdvancementGroupSelection) {
  const left = Math.min(selection.startClientX, selection.currentClientX);
  const top = Math.min(selection.startClientY, selection.currentClientY);
  return {
    left,
    top,
    right: Math.max(selection.startClientX, selection.currentClientX),
    bottom: Math.max(selection.startClientY, selection.currentClientY),
  };
}

function clientSelectionStyle(selection: AdvancementGroupSelection) {
  const bounds = clientSelectionBounds(selection);
  return { left: bounds.left, top: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top };
}

function rectanglesIntersect(left: { left: number; top: number; right: number; bottom: number }, right: DOMRect) {
  return left.left <= right.right && left.right >= right.left && left.top <= right.bottom && left.bottom >= right.top;
}

function resourceName(resource: ModContentLayoutSummary) {
  return resource.label || resource.resourcePublicId;
}
