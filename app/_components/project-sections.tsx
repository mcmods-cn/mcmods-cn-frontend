"use client";

import { useState } from "react";
import { useI18n } from "../_lib/i18n-provider";

const primary = ["introduction", "downloads", "changelog"];

export function ProjectSections<T extends string>({ tabs, current, onSelect, project }: {
  tabs: readonly T[];
  current: T;
  onSelect: (tab: T) => void;
  project: "mods" | "modpacks";
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const render = (tab: T) => <button type="button" key={tab} data-project-tab={tab}
    aria-current={current === tab ? "page" : undefined}
    className="focus-ring min-h-11 min-w-0 flex-1 rounded-md border border-transparent px-2 py-2 text-sm font-bold [overflow-wrap:anywhere] hover:border-[var(--line)] aria-current:border-[var(--accent)] aria-current:bg-[var(--accent-soft)] aria-current:text-[var(--accent)] lg:flex-auto"
    onClick={() => onSelect(tab)}>{t(`${project}.detail.tabs.${tab}`)}</button>;
  return <nav className="mt-4 flex flex-wrap gap-1 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1" aria-label={t(`${project}.detail.sections`)}>
    {primary.map(name => tabs.find(tab => tab === name)).map(tab => tab && render(tab))}
    <button type="button" className="focus-ring min-h-11 w-full border-t border-[var(--line)] text-sm font-bold lg:hidden" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {t("interaction.otherSections")} {!primary.includes(current) && " · " + t(`${project}.detail.tabs.${current}`)} {expanded ? "▴" : "▾"}
    </button>
    <div className={`${expanded ? "grid" : "hidden"} w-full grid-cols-2 gap-1 lg:contents`}>
      {tabs.filter(tab => !primary.includes(tab)).map(render)}
    </div>
  </nav>;
}
