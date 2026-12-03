import { appendUniquePage } from "./append-unique-page.mts";

export function serverReviewPagePath(status: string, limit: number, cursor = "") {
  const query = new URLSearchParams({ status, limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return `/api/v1/admin/server-reviews?${query.toString()}`;
}

export function mergeServerReviewPage<T extends { id: string }>(current: T[], incoming: T[]) {
  return appendUniquePage(current, incoming, (item) => item.id);
}
