import { contentPath } from "./navigation.ts";
import type { UserDraftSummary } from "./draft-api.ts";

export function modDraftProject(publicId: string, publishedSiteId: string) {
  return {
    projectKey: `mod:${publicId || publishedSiteId}`,
    targetUrl: publicId ? `/${encodeURIComponent(publicId)}` : `/mods/${encodeURIComponent(publishedSiteId)}`,
  };
}

export function draftProjectURL(draft: Pick<UserDraftSummary, "kind" | "status" | "targetUrl" | "editUrl">) {
  // Before stable mod links were recorded, pending renames pointed at the proposed slug.
  if (draft.kind === "mod" && (draft.status === "reviewing" || draft.status === "rejected")
    && draft.targetUrl.startsWith("/mods/")) {
    const original = /^(\/mods\/[a-z0-9_-]+)\/edit(?:[?#]|$)/.exec(draft.editUrl);
    if (original) return original[1];
  }
  return contentPath(draft.targetUrl);
}
