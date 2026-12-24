import { after, before } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

export const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());
export const stamp = "2026-10-03T00:00:00Z";
export const common: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }, { code: "1.21.1", type: "release" }], loaders: [] } };
  if (path === "/api/v1/users/me/content-languages") return { data: { primaryLocale: "en-US", secondaryLocale: "" } };
  if (path === "/api/v1/users/me/profile-settings") return { data: { publicId: "test048u1", username: "Test reviewer", signature: "", signatureMaxBytes: 1000, avatarUrl: "", profileBackgroundUrl: "", timezone: "UTC", messageReceive: true, showOnlineStatus: false, onlineStatus: "hidden", publicCardStatSlots: [], cardStatisticOptions: [], canUpdateAvatar: false, canUseAnimatedAvatar: false } };
  if (path === "/api/v1/users/me/notification-settings") return { data: { emailEnabled: false, projectUpdatesEnabled: true } };
  if (path === "/api/v1/users/me/overview") return { data: { followers: 0, following: 0, blocked: 0, aiBalance: { limitTokens: 0, remainingTokens: 0, usedTokens: 0, reservedTokens: 0, unlimited: false } } };
  if (path === "/api/v1/anti-abuse/form-token") return { data: { token: "owned-fixture-form", fieldName: "website", expiresAt: "2027-01-01T00:00:00Z" } };
};
export const controlled = (handler: APIHandler) => fixture.page(async request => await handler(request) ?? common(request));
export async function panel(page: Page, name: string, group: string) {
  await page.goto(`${fixture.origin}/admin`);
  await page.locator('[data-admin-group="workbench"]').waitFor();
  if (!await page.locator(`[data-admin-panel="${name}"]`).count()) await page.locator(`[data-admin-group="${group}"]`).click();
  await page.locator(`[data-admin-panel="${name}"]`).click();
}
export const settle = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
export const post = { id: "post00001", kind: "discussion", title: "Synthetic discussion", bodyMarkdown: "Synthetic post body", sourceLocale: "en-US", reviewStatus: "approved", canEdit: false, canResolve: false, authorName: "Synthetic author", resources: [], minecraftVersions: [], tags: [], coverUrl: "", createdAt: stamp, updatedAt: stamp };
export const comment = (id: string, body: string) => ({ id, floorNumber: 1, depth: 0, body, deleted: false, author: { id: "other0001", username: "Other commenter", avatarUrl: "", onlineStatus: "hidden" }, reactions: {}, userReactions: [], childCount: 0, descendantCount: 0, heatScore: 0, hasMoreReplies: false, pinned: false, canEdit: false, canDelete: false, canPin: false, canReply: true, canReact: true, canReport: true, canWatch: false, createdAt: stamp, updatedAt: stamp, attachments: [] });
export const comments = (items = [comment("comment01", "Synthetic comment body")]) => ({ items, total: items.length, target: { type: "community_post", key: "post00001", title: post.title, url: "/discussions/post00001" }, nextCursor: "", capabilities: { canCreate: true } });
export const postReads: APIHandler = ({ path }) => {
  if (path === "/api/v1/community/posts/post00001") return { data: post };
  if (path === "/api/v1/projects/post00001/follow") return { data: { following: false, notificationsEnabled: false } };
  if (path === "/api/v1/review-locks/community_post/post00001") return { data: { locked: false, subscribed: false, canSubscribe: false } };
  if (path === "/api/v1/comment-targets/community_post/post00001/comments") return { data: comments() };
};

export const mod = { id: "internal-only", uniqueId: "publicmod01", siteId: "synthetic-mod", primaryName: "Synthetic mod", secondaryName: "", abbreviation: "", summary: "Synthetic summary", modIds: [], defaultLocale: "en-US", localizations: [], environment: "both", primaryCategory: "technology", compatibilities: [], officialStatus: "official", sourceStatus: "open", license: "MIT", iconUrl: "", bodyMarkdown: "", searchKeywords: [], submissionMethod: "manual", reviewStatus: "approved", createdAt: stamp, updatedAt: stamp, tags: [], authors: [], links: [], relationshipGroups: [], galleryImages: [] };
export const publicProfile = (name: string) => ({ id: "actor0001", username: name, status: "active", createdAt: stamp, followers: 1, following: 0, blocked: 0, isOwn: false, isFollowing: false, isBlocked: false, canBlock: false, canFollow: false, canMessage: false, avatarUrl: "", signature: "Synthetic public signature", profileBackgroundUrl: "", onlineStatus: "hidden" });
