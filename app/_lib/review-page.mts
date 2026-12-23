import { appendUniquePage } from "./append-unique-page.mts";

export function reviewPagePath(path: string) {
  return (status: string, limit: number, cursor = "") => {
    const query = new URLSearchParams({ status, limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    return `${path}?${query.toString()}`;
  };
}

export function mergeReviewPage<T extends { id: string }>(current: T[], incoming: T[]) {
  return appendUniquePage(current, incoming, (item) => item.id);
}
