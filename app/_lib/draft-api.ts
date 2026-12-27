import { contentPath } from "./navigation";
import { apiRequest } from "./api";

export type DraftWriteVersion = {
  generation: number;
  baseRevision: number;
  clientSequence: number;
};

export type UserDraftSummary = {
  generation: number;
  revision: number;
  clientSequence: number;
  id: string;
  draftKey: string;
  projectKey: string;
  projectTitle: string;
  kind: string;
  title: string;
  editUrl: string;
  targetUrl: string;
  status: "draft" | "reviewing" | "approved" | "rejected" | "withdrawn" | "conflicted";
  statusAt: string;
  submittedAt?: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export type UserDraftDetail<T extends object> = UserDraftSummary & {
  payload: T;
};

export type UserDraftList = {
  items: UserDraftSummary[];
  category: UserDraftCategory;
  nextCursor: string;
  retentionSeconds: number;
};

export type UserDraftCategory = "active" | "completed";

export function loadUserDrafts(token: string, category: UserDraftCategory, cursor = "", signal?: AbortSignal) {
  const query = new URLSearchParams({ category, limit: "30" });
  if (cursor) query.set("cursor", cursor);
  return apiRequest<UserDraftList>(`/api/v1/users/me/drafts?${query}`, { cache: "no-store", signal }, token);
}

export function loadUserDraft<T extends object>(id: string, token: string, signal?: AbortSignal) {
  return apiRequest<UserDraftDetail<T>>(`/api/v1/users/me/drafts/${encodeURIComponent(id)}`, { cache: "no-store", signal }, token);
}

export function saveUserDraft<T extends object>(request: DraftWriteVersion & {
  draftKey: string;
  projectKey: string;
  kind: string;
  title: string;
  editUrl: string;
  payload: T;
}, token: string, keepalive = false) {
  const body = JSON.stringify(request);
  return apiRequest<UserDraftSummary>("/api/v1/users/me/drafts", {
    method: "POST",
    body,
    keepalive: keepalive && new TextEncoder().encode(body).length <= 60_000,
  }, token);
}

export function completeUserDraft<T extends object>(request: DraftWriteVersion & {
  draftKey: string;
  projectKey: string;
  projectTitle: string;
  kind: string;
  title: string;
  editUrl: string;
  targetUrl: string;
  changeRequestId?: string;
  reviewTargetType?: "server";
  reviewTargetPublicId?: string;
  payload: T;
}, token: string, signal?: AbortSignal) {
  return apiRequest<{ completed: boolean }>("/api/v1/users/me/drafts/complete", {
    method: "POST",
    body: JSON.stringify(request),
    signal,
  }, token);
}

export function deleteUserDraft(id: string, token: string) {
  return apiRequest<{ deleted: boolean }>(`/api/v1/users/me/drafts/${encodeURIComponent(id)}`, { method: "DELETE" }, token);
}

export function draftResumeURL(draft: UserDraftSummary) {
  const edit = contentPath(draft.editUrl);
  if (!edit) return "";
  const separator = edit.includes("?") ? "&" : "?";
  return `${edit}${separator}draft=${encodeURIComponent(draft.id)}`;
}
