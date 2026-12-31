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
  const ancestors: string[] = [];
  const paths = groups.map(group => {
    const depth = Math.max(0, group.depth ?? 0);
    ancestors.splice(depth);
    ancestors[depth] = group.label;
    return ancestors.filter(Boolean).join(" › ");
  });
  return <div className="mt-6 divide-y divide-[var(--line)] overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]">
    {groups.map((group, index) => <section className="grid grid-cols-1 lg:grid-cols-[minmax(12rem,25%)_minmax(0,1fr)]" key={group.key}>
      <h2
        title={paths[index]}
        className="min-w-0 [overflow-wrap:anywhere] bg-[var(--panel-subtle)] p-4 font-black text-[var(--accent)]"
        style={{ paddingInlineStart: `${16 + Math.max(0, Math.min(3, group.depth ?? 0)) * 12}px` }}
      >
        {(group.depth ?? 0) > 3 && <small className="block font-normal text-[var(--muted)]">{paths[index]}</small>}
        {group.label}
      </h2>
      <div className="flex flex-wrap content-start gap-x-3 gap-y-2 p-4">
        {clusterSimilarResources(group.entries, (entry) => entry.similarGroupId).map((entries) => entries.length > 1
          ? <div className="flex flex-wrap gap-1 rounded-lg border-2 border-[var(--accent)] bg-[var(--accent-soft)] p-1" key={`similar-${entries[0].similarGroupId}`} role="group">{entries.map((entry) => <CompactResourceLink entry={entry} key={entry.key} openInNewTab={openInNewTab} />)}</div>
          : <CompactResourceLink entry={entries[0]} key={entries[0].key} openInNewTab={openInNewTab} />)}
      </div>
    </section>)}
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
