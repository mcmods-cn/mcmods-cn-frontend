import { apiRequest } from "./api";
import type { OnlineStatus } from "./user-api";

export type CommentTargetType = "mod" | "modpack" | "plugin" | "map" | "resource_pack" | "shader_pack" | "datapack" | "addon" | "mod_resource" | "blueprint" | "skin" | "creator" | "player_profile" | "tag" | "recipe_type" | "community_post" | "ban_record";

export type CommentTarget = {
  type: CommentTargetType;
  key: string;
  title: string;
  url: string;
};

export type CommentWatchState = {
  id?: string;
  active: boolean;
  mutedUntil?: string;
  mutedForever: boolean;
  unreadCount: number;
  watchedReplies: number;
};

export type CommentItem = {
  id: string;
  floorNumber: number | null;
  parentId?: string;
  rootId?: string;
  depth: number;
  body: string;
  deleted: boolean;
  author: {
    id: string;
    username: string;
    avatarUrl: string;
	    onlineStatus: OnlineStatus;
    projectRole?: "developer" | "editor";
  };
  parent?: { id: string; authorName: string; bodySummary: string; deleted: boolean };
  reactions: Record<string, number>;
  userReactions: string[];
  childCount: number;
  descendantCount: number;
  heatScore: number;
  hasMoreReplies: boolean;
  currentUserWatch?: CommentWatchState;
  pinned: boolean;
  pinnedAt?: string;
  canEdit: boolean;
  canDelete: boolean;
  canPin: boolean;
  canReply: boolean;
  canReact: boolean;
  canReport: boolean;
  canWatch: boolean;
  createdAt: string;
  updatedAt: string;
  attachments: Array<{
    fileId: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    kind: "file" | "log";
    status: string;
    url?: string;
  }>;
};

export type CommentPage = {
  items: CommentItem[];
  total: number;
  target: CommentTarget;
  nextCursor: string;
  capabilities: { canCreate: boolean };
};

export type CommentWatchListItem = { id: string; unavailable: true } | {
  id: string;
  unavailable?: false;
  comment: CommentItem;
  target: CommentTarget;
  mutedUntil?: string;
  mutedForever: boolean;
  unreadCount: number;
  watchedReplies: number;
  createdAt: string;
  lastActivityAt: string;
};

export type CommentEditConflict = {
  body: string;
  updatedAt: string;
  deleted: boolean;
};

export function targetCommentsPath(targetType: CommentTargetType, targetKey: string) {
  return `/api/v1/comment-targets/${encodeURIComponent(targetType)}/${encodeURIComponent(targetKey)}/comments`;
}

export function loadComments(
  targetType: CommentTargetType,
  targetKey: string,
  options: { sort?: string; cursor?: string; limit?: number; signal?: AbortSignal },
  token?: string,
) {
  const query = new URLSearchParams();
  query.set("sort", options.sort || "latest");
  query.set("limit", String(options.limit || 20));
  if (options.cursor) query.set("cursor", options.cursor);
  return apiRequest<CommentPage>(`${targetCommentsPath(targetType, targetKey)}?${query}`, { signal: options.signal }, token);
}

export function loadCommentFloor(targetType: CommentTargetType, targetKey: string, floor: number, token?: string, signal?: AbortSignal) {
  return apiRequest<{ comment: CommentItem; target: CommentTarget }>(
    `${targetCommentsPath(targetType, targetKey)}/floors/${floor}`,
    { signal },
    token,
  );
}

type CommentSubmission =
  | CommentItem
  | { watchOnly: true; watch: CommentWatchState }
  | { id: string; status: "pending"; moderation: true }
  | { id: string; status: "published" | "hidden" | "deleted" | "spam"; moderation: false; detailsUnavailable: true };

export async function createComment(
  targetType: CommentTargetType,
  targetKey: string,
  body: string,
  parentId: string | undefined,
  token: string,
  antiAbuse: { idempotencyKey: string; formToken?: string; honeypot?: string; challengeProof?: string },
  attachmentFileIds: string[] = [],
  signal?: AbortSignal,
) {
  const result = await apiRequest<CommentSubmission | null>(
    targetCommentsPath(targetType, targetKey),
    {
      method: "POST",
      signal,
      headers: {
        "Idempotency-Key": antiAbuse.idempotencyKey,
        ...(antiAbuse.formToken ? { "X-Anti-Abuse-Form": antiAbuse.formToken } : {}),
        ...(antiAbuse.honeypot ? { "X-Anti-Abuse-Trap": antiAbuse.honeypot } : {}),
        ...(antiAbuse.challengeProof ? { "X-Anti-Abuse-Challenge": antiAbuse.challengeProof } : {}),
      },
      body: JSON.stringify({ body, parentId, idempotencyKey: antiAbuse.idempotencyKey, attachmentFileIds }),
    },
    token,
  );
  if (!result || typeof result !== "object") return null;
  if ("watchOnly" in result) return result.watchOnly === true && result.watch?.active === true ? result : null;
  if (typeof result.id !== "string" || !result.id) return null;
  if ("status" in result) {
    if (result.status === "pending") return result.moderation === true ? result : null;
    return result.detailsUnavailable === true && result.moderation === false &&
      ["published", "hidden", "deleted", "spam"].includes(result.status) ? result : null;
  }
  if (!result.author || typeof result.author.username !== "string" || typeof result.body !== "string" ||
      typeof result.createdAt !== "string" || Number.isNaN(Date.parse(result.createdAt)) ||
      !result.reactions || typeof result.reactions !== "object" || !Array.isArray(result.userReactions)) return null;
  return result;
}

export function loadCommentReplies(commentId: string, cursor: string | undefined, token?: string, signal?: AbortSignal) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<{ items: CommentItem[]; nextCursor: string }>(
    `/api/v1/comments/${encodeURIComponent(commentId)}/replies${query}`,
    { signal },
    token,
  );
}

export function loadCommentThread(commentId: string, cursor: string | undefined, token?: string) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<{ items: CommentItem[]; focusId: string; target: CommentTarget; nextCursor: string; pathTruncated: boolean }>(
    `/api/v1/comments/${encodeURIComponent(commentId)}/thread${query}`,
    {},
    token,
  );
}

export function setCommentReaction(commentId: string, reaction: string, active: boolean, token: string) {
  return apiRequest(
    `/api/v1/comments/${encodeURIComponent(commentId)}/reaction${active ? "" : `?reaction=${encodeURIComponent(reaction)}`}`,
    active
      ? { method: "PUT", body: JSON.stringify({ reaction }) }
      : { method: "DELETE" },
    token,
  );
}

export async function setCommentWatch(commentId: string, active: boolean, token: string): Promise<CommentWatchState> {
  const path = `/api/v1/comments/${encodeURIComponent(commentId)}/watch`;
  if (active) return apiRequest<CommentWatchState>(path, { method: "PUT" }, token);
  const receipt = await apiRequest<{ active: false }>(path, { method: "DELETE" }, token);
  return { active: receipt.active, mutedForever: false, unreadCount: 0, watchedReplies: 0 };
}

export function deleteComment(commentId: string, token: string) {
  return apiRequest(`/api/v1/comments/${encodeURIComponent(commentId)}`, { method: "DELETE" }, token);
}

type CommentEditReceipt = Pick<CommentItem, "id" | "body" | "updatedAt"> & { detailsUnavailable: true };

export function updateComment(commentId: string, body: string, baseUpdatedAt: string, token: string) {
  return apiRequest<CommentItem | CommentEditReceipt>(
    `/api/v1/comments/${encodeURIComponent(commentId)}`,
    { method: "PATCH", body: JSON.stringify({ body, baseUpdatedAt }) },
    token,
  );
}

export function parseCommentEditConflict(value: unknown): CommentEditConflict | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Partial<CommentEditConflict>;
  if (typeof candidate.body !== "string" || typeof candidate.updatedAt !== "string" ||
      Number.isNaN(Date.parse(candidate.updatedAt)) || typeof candidate.deleted !== "boolean") return undefined;
  return { body: candidate.body, updatedAt: candidate.updatedAt, deleted: candidate.deleted };
}

export function setCommentPinned(commentId: string, pinned: boolean, token: string) {
  return apiRequest<Pick<CommentItem, "id" | "pinned" | "pinnedAt" | "updatedAt"> & Partial<CommentItem>>(
    `/api/v1/comments/${encodeURIComponent(commentId)}/pin`,
    { method: pinned ? "PUT" : "DELETE" },
    token,
  );
}

export function loadMyCommentWatches(
  token: string,
  options: { sort?: string; filter?: string; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({
    sort: options.sort || "activity",
    filter: options.filter || "all",
    limit: String(options.limit || 30),
  });
  if (options.cursor) query.set("cursor", options.cursor);
  return apiRequest<{ items: CommentWatchListItem[]; nextCursor: string }>(
    `/api/v1/users/me/comment-watches?${query}`,
    { signal },
    token,
  );
}

export function markCommentWatchRead(watchId: string, token: string) {
  return apiRequest(`/api/v1/comment-watches/${encodeURIComponent(watchId)}/read`, { method: "POST" }, token);
}

export function updateCommentWatchMute(watchId: string, mute: "none" | "1h" | "24h" | "7d" | "forever", token: string) {
  return apiRequest(
    `/api/v1/comment-watches/${encodeURIComponent(watchId)}`,
    { method: "PATCH", body: JSON.stringify({ mute }) },
    token,
  );
}
