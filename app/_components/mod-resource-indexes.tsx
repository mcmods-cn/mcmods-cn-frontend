"use client";

import Link from "next/link";
import { useMemo } from "react";
import { advancementConnectedGroups, advancementLayout } from "../_lib/advancement-graph";
import { clusterSimilarResources } from "../_lib/similar-resource-groups";
import { SectionResourceIcon } from "./resource-icons";

export type ResourceIndexEntry = {
  key: string;
  id: string;
  name: string;
  iconURL: string;
  iconURLs?: string[];
  href: string;
  parentId?: string;
  x?: number;
  y?: number;
  frame?: string;
  groupId?: string;
  similarGroupId?: string;
};

export type CompactResourceGroup = {
  key: string;
  label: string;
  entries: ResourceIndexEntry[];
  depth?: number;
};

export function CompactResourceIndex({ groups, openInNewTab = false }: { groups: CompactResourceGroup[]; openInNewTab?: boolean }) {
  return <ResourceGroups groups={groups} renderEntries={entries => (
    <div className="flex min-w-0 flex-wrap content-start gap-x-3 gap-y-2 p-3 sm:p-4">
      {clusterSimilarResources(entries, entry => entry.similarGroupId).map(group => group.length > 1
        ? <div className="flex min-w-0 flex-wrap gap-1 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-1"
            key={group[0].key} role="group">{group.map(entry =>
              <CompactResourceLink entry={entry} key={entry.key} openInNewTab={openInNewTab} />)}</div>
        : <CompactResourceLink entry={group[0]} key={group[0].key} openInNewTab={openInNewTab} />)}
    </div>
  )} />;
}

type Group<T> = { key: string; label: string; entries: T[]; depth?: number };
type Branch<T> = Group<T> & { children: Branch<T>[]; path: string };

// Groups arrive in tree order. Keep ancestors with no direct hits so filtering
// and pagination never promote a grandchild to the top of the page.
export function ResourceGroups<T>({ groups, collapsible, renderEntries }: {
  groups: Group<T>[];
  collapsible?: boolean;
  renderEntries: (items: T[]) => React.ReactNode;
}) {
  const roots: Branch<T>[] = [];
  const stack: Branch<T>[] = [];
  for (const group of groups) {
    stack.length = Math.min(stack.length, group.depth ?? 0);
    const parent = stack.at(-1);
    const node = { ...group, children: [], path: parent ? parent.path + " › " + group.label : group.label };
    (parent?.children ?? roots).push(node);
    stack.push(node);
  }

  function branch(node: Branch<T>, depth: number): React.ReactNode {
    const Heading = (["h2", "h3", "h4", "h5", "h6"] as const)[Math.min(depth, 4)];
    const heading = <Heading title={node.path}
      className={`inline min-w-0 font-bold [overflow-wrap:anywhere] ${depth ? "text-base" : "text-lg text-[var(--accent)]"}`}>
      {node.label}
    </Heading>;
    const body = <>
      {node.entries.length > 0 && renderEntries(node.entries)}
      {node.children.length > 0 && <div className={depth < 4
        ? "ms-2 grid min-w-0 gap-3 border-s border-[var(--control-line)] ps-2 sm:ms-4 sm:ps-4"
        : "grid min-w-0 gap-3"}>
        {node.children.map(child => branch(child, depth + 1))}
      </div>}
    </>;
    const header = "min-w-0 rounded-lg bg-[var(--panel-subtle)] px-3 py-2 [overflow-wrap:anywhere]";
    return <section key={node.key} data-section-id={node.key} className="min-w-0">
      {collapsible ? <details open>
        <summary className={header + " focus-ring min-h-11 cursor-pointer hover:text-[var(--accent)]"}>{heading}</summary>
        {body}
      </details> : <>
        <div className={header}>{heading}</div>
        {body}
      </>}
    </section>;
  }

  return <div className="mt-6 grid min-w-0 gap-4 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-2 sm:p-4">
    {roots.map(root => branch(root, 0))}
  </div>;
}

export function AdvancementResourceIndex({ entries, openInNewTab = false }: { entries: ResourceIndexEntry[]; openInNewTab?: boolean }) {
  const groups = useMemo(() => advancementGroups(entries), [entries]);
  return <div className="mt-6 space-y-5">{groups.map((group) => <AdvancementBoard entries={group} key={group[0]?.key} openInNewTab={openInNewTab} />)}</div>;
}

function AdvancementBoard({ entries, openInNewTab }: { entries: ResourceIndexEntry[]; openInNewTab: boolean }) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const coordinates = entries.map((entry, index) => ({
    entry,
    x: entry.x ?? advancementDepth(entry, byId),
    y: entry.y ?? index,
  }));
  const { positions, width, height, nodeWidth, nodeHeight, gap } = advancementLayout(coordinates);
  const points = new Map(positions.map((item) => [item.entry.id, item]));

  return <section className="@container min-w-0 overflow-auto rounded-lg border border-[#4a4335] bg-[#2b261f] shadow-inner">
    <ul className="grid gap-3 p-3 @min-[620px]:hidden">
      {positions.map(({ entry }) => <li className="min-w-0 text-sm text-white [overflow-wrap:anywhere]" key={entry.key}>
        {entry.parentId && <span>{byId.get(entry.parentId)?.name || entry.parentId} → </span>}
        <CompactResourceLink entry={entry} openInNewTab={openInNewTab} />
      </li>)}
    </ul>
    <div className="relative hidden @min-[620px]:block" style={{ width, height, backgroundImage: "linear-gradient(#ffffff08 1px, transparent 1px), linear-gradient(90deg, #ffffff08 1px, transparent 1px)", backgroundSize: "24px 24px" }}>
      <svg className="pointer-events-none absolute inset-0" height={height} width={width}>{positions.map(({ entry, x, y }) => {
        const parent = entry.parentId ? points.get(entry.parentId) : undefined;
        return parent ? <path d={`M ${parent.x + nodeWidth} ${parent.y + nodeHeight / 2} H ${x - gap / 2} V ${y + nodeHeight / 2} H ${x}`} fill="none" key={entry.key} stroke="#8b8b8b" strokeWidth="3" /> : null;
      })}</svg>
      {positions.map(({ entry, x, y }) => <div className="absolute [&>a]:h-full [&>a]:w-full [&>a]:max-w-none" key={entry.key} style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}>
        <CompactResourceLink entry={entry} openInNewTab={openInNewTab} />
        <span className={`pointer-events-none absolute -inset-1 rounded border-2 ${entry.frame === "challenge" ? "border-fuchsia-500" : entry.frame === "goal" ? "border-amber-400" : "border-slate-400"}`} />
      </div>)}
    </div>
  </section>;
}

function CompactResourceLink({ entry, openInNewTab }: { entry: ResourceIndexEntry; openInNewTab: boolean }) {
  return <Link prefetch={false}
    className="focus-ring flex min-w-0 max-w-[min(100%,18rem)] items-center gap-2 rounded bg-[var(--panel)] px-1.5 py-1 text-left text-[var(--accent)] hover:bg-[var(--panel-subtle)]"
    href={entry.href}
    rel={openInNewTab ? "noopener noreferrer" : undefined}
    target={openInNewTab ? "_blank" : undefined}
    title={`${entry.name}\n${entry.id}`}
  >
    <SectionResourceIcon compact sources={entry.iconURLs?.length ? entry.iconURLs : entry.iconURL ? [entry.iconURL] : []} />
    <strong className="min-w-0 truncate">{entry.name}</strong>
  </Link>;
}

function advancementGroups(entries: ResourceIndexEntry[]) {
  const groups = new Map<string, ResourceIndexEntry[]>();
  const ungrouped: ResourceIndexEntry[] = [];
  for (const entry of entries) {
    if (!entry.groupId) { ungrouped.push(entry); continue; }
    const group = groups.get(entry.groupId) ?? [];
    group.push(entry);
    groups.set(entry.groupId, group);
  }
  return [...groups.values(), ...advancementConnectedGroups(ungrouped, entry => entry.id, entry => entry.parentId ?? "")];
}

function advancementDepth(entry: ResourceIndexEntry, entries: Map<string, ResourceIndexEntry>) {
  let depth = 0;
  let current = entry;
  const visited = new Set<string>();
  while (current.parentId && entries.has(current.parentId) && !visited.has(current.id)) {
    visited.add(current.id);
    current = entries.get(current.parentId)!;
    depth += 1;
  }
  return depth;
}
