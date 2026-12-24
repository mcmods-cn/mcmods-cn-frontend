"use client";
import { ContentHistory } from "./content-history";

export function ProjectChangelogHistory({ id }: { id: string }) {
  const path = "/changelogs/" + encodeURIComponent(id);
  return (
    <ContentHistory
      backHref={path}
      endpoint={`/api/v1/changelogs/${encodeURIComponent(id)}/history`}
      titleKey="changelog.title"
    />
  );
}
