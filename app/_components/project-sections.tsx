"use client";

import { Icon, type IconName } from "./ui/icon";
import { useRef, useState } from "react";
import { useSlidingIndicator } from "./ui/use-sliding-indicator";
import { useI18n } from "../_lib/i18n-provider";

const icons: Record<string, IconName> = {
  introduction: "file", downloads: "download", changelog: "history", gallery: "image",
  relationships: "link", data: "grid", discussion: "chat", tutorial: "review",
  issues: "flag", news: "bell", mods: "cube",
};

const primary = ["introduction", "downloads", "changelog"];

export function ProjectSections<T extends string>({ tabs, current, onSelect, project }: {
  tabs: readonly T[];
  current: T;
  onSelect: (tab: T) => void;
  project: "mods" | "modpacks" | "largeProjects";
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const track = useRef<HTMLElement>(null);
  useSlidingIndicator(track, current, tabs.length);
  const render = (tab: T) => <button type="button" key={tab} data-project-tab={tab}
    aria-current={current === tab ? "page" : undefined}
    className="project-section"
    onClick={() => onSelect(tab)}><Icon name={icons[tab] ?? "file"} size={16} />{t(`${project}.detail.tabs.${tab}`)}</button>;
  return <nav ref={track} className="project-tabs surface flex flex-wrap gap-1 p-1" aria-label={t(`${project}.detail.sections`)}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const controls = [...event.currentTarget.querySelectorAll("button")].filter(button => button.getClientRects().length);
      const index = controls.indexOf(event.target as HTMLButtonElement);
      const position = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: controls.length - 1 }[event.key];
      if (position === undefined) return;
      event.preventDefault();
      controls[(position + controls.length) % controls.length].focus();
    }}>
    {project === "largeProjects" ? tabs.map(render) : <>
    {primary.map(name => tabs.find(tab => tab === name)).map(tab => tab && render(tab))}
    <button type="button" className="flex min-h-11 w-full items-center justify-center gap-2 border-t border-[var(--line)] text-sm font-semibold lg:hidden" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {t("interaction.otherSections")} {!primary.includes(current) && " · " + t(`${project}.detail.tabs.${current}`)} <Icon name={expanded ? "up" : "down"} size={16} />
    </button>
    <div className={`${expanded ? "grid" : "hidden"} w-full grid-cols-2 gap-1 lg:contents`}>
      {tabs.filter(tab => !primary.includes(tab)).map(render)}
    </div>
    </>}
  </nav>;
}
