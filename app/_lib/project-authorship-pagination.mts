import { appendUniquePage } from "./append-unique-page.mts";

export function projectAuthorshipPagePath(status: string, limit: number, cursor = "") {
  const query = new URLSearchParams({ status, limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return `/api/v1/admin/project-authorship-relations?${query.toString()}`;
}

export function mergeProjectAuthorshipPage<T extends { id: string }>(current: T[], incoming: T[]) {
  return appendUniquePage(current, incoming, (item) => item.id);
}
