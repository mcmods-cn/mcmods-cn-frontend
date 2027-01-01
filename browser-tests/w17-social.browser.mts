import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const now = "2026-10-01T00:00:00Z";
const me = "test048u1";
const profile = { publicId: me, id: me, username: "Test reviewer", signature: "", signatureMaxBytes: 1000, avatarUrl: "", profileBackgroundUrl: "",
  timezone: "UTC", messageReceive: true, showOnlineStatus: true, onlineStatus: "offline", publicCardStatSlots: [], cardStatisticOptions: [], canUpdateAvatar: true };
const pageOf = (items: unknown[], nextCursor = "", limit = 20) => ({ items, limit, hasMore: !!nextCursor, nextCursor });
const folder = { id: "folder001", name: "Entry folder", isPublic: false, isDefault: false };
const base: APIHandler = ({ path }) => {
  if (path === "/api/v1/users/me/profile-settings") return { data: profile };
  if (path === "/api/v1/users/me/overview") return { data: { followers: 1, following: 2, blocked: 25, aiBalance: null } };
  if (path === "/api/v1/users/me/favorite-collections") return { data: pageOf([folder]) };
  if (path.endsWith("/folder001/items")) return { data: pageOf([]) };
};
before(() => fixture.start(), { timeout: 60_000 });
after(() => fixture.close());

async function visit(handler: APIHandler, options = mobile) {
  return fixture.page(async request => (await handler(request)) ?? base(request), options);
}

async function fits(page: Page) {
  const screen = await page.evaluate(() => ({
    client: document.documentElement.clientWidth, visual: visualViewport?.width,
    scroll: document.documentElement.scrollWidth, body: document.body.scrollWidth,
  }));
  assert.equal(screen.client, 390);
  assert.equal(screen.visual, 390);
  assert.equal(screen.scroll, screen.client);
  assert.ok(screen.body <= screen.client);
}

test("390 × 844 favorites wrap long bilingual names and retain readable initials for missing and failed images", async t => {
  const titles = ["Mini", "LongUnbrokenEnglishProject".repeat(12), "中文项目名".repeat(50)];
  for (const lang of ["zh-CN", "en-US"]) {
    let broken = false;
    const { page, close } = await visit(({ path }) => {
      if (path === "/broken.png") return { status: 404, error: "Missing avatar" };
      if (path.endsWith("/profile-settings")) return { data: { ...profile, avatarUrl: broken ? "https://api.example.test/broken.png" : "" } };
      if (path.endsWith("/folder001/items")) return { data: pageOf(titles.map((primaryName, i) => ({
        entityType: "mod", entityPublicId: "favitem0" + i, metadata: { primaryName },
      }))) };
    });
    try {
      await page.context().addCookies([{ name: "mcmods-ui-locale", value: lang, url: fixture.origin }]);
      for (const failed of [false, true]) {
        broken = failed;
        await page.goto(fixture.origin + "/user?section=favorites");
        await page.locator("article a[title]").last().waitFor();
        for (const title of titles) {
          const link = page.getByTitle(title, { exact: true });
          await link.waitFor();
          assert.ok(await link.evaluate(el => el.getBoundingClientRect().right <= document.documentElement.clientWidth));
        }
        await fits(page);
        const avatar = page.locator('main span[style*="width: 80px"]');
        await page.waitForFunction(() => document.querySelector('main span[style*="width: 80px"]')?.firstChild?.textContent === "T");
        for (const theme of ["light", "dark"]) {
          const ratio = await avatar.evaluate((el, theme) => {
            document.documentElement.classList.toggle("dark", theme === "dark");
            const style = getComputedStyle(el);
            function y(value: string) {
              const [r, g, b] = value.match(/[\d.]+/g)!.slice(0, 3).map(v => Number(v) / 255)
                .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            }
            const a = y(style.color), b = y(style.backgroundColor);
            return { contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), dark: b < .5 };
          }, theme);
          assert.equal(ratio.dark, theme === "dark");
          assert.ok(ratio.contrast >= 4.5);
          t.diagnostic(lang + " " + theme + " broken=" + failed + " contrast=" + ratio.contrast.toFixed(2));
        }
      }
    } finally { await close(); }
  }
});

test("history and deep links never download, rebuild uses the source folder and failed preflight removes the old preview", async () => {
  const task = { id: "task00001", status: "ready", packName: "Old pack", collectionId: "folder002", createdAt: now, fileSize: 300,
    minecraftVersion: "1.21.1", loader: "fabric", exportedModCount: 1, skippedItemCount: 0, failedItemCount: 0, collectionItemCount: 1, autoDependencyCount: 0 };
  const items = [{ resultType: "exported", sourceProjectType: "mod", sourceProjectName: "Verified mod" }];
  const preview = { ...task, items, previewId: "prev00001", previewHash: "preview-hash", collectionName: "Original folder",
    expiresAt: "2099-01-01T00:00:00Z", rebuildSource: "current_collection" };
  const downloads: string[] = [];
  const writes: string[] = [];
  let stall = false;
  const history = Promise.withResolvers<APIReply>();
  const { page, close } = await visit(({ path, body, method }) => {
    if (path.endsWith("/me/modpack-exports")) return stall ? history.promise : { data: pageOf([task]) };
    if (path.endsWith("/rebuild-preflight")) {
      assert.deepEqual(JSON.parse(body), { source: "current_collection" });
      return { data: preview };
    }
    if (path.endsWith("/download")) { downloads.push(path); return { status: 410, error: "expired" }; }
    if (path.endsWith("/modpack-exports/task00001")) return { data: { task, items, downloadAvailable: true } };
    if (method === "POST" && path.includes("modpack-exports")) {
      writes.push(path);
      return { status: 503, error: "Preflight offline" };
    }
  });
  try {
    await page.goto(fixture.origin + "/user?section=favorites&exportTask=" + task.id);
    const dialog = page.getByRole("dialog");
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    await button("Download .mrpack").waitFor();
    await button("Export history").click();
    await dialog.getByRole("button", { name: /Old pack/ }).click();
    await button("Download .mrpack").waitFor();
    assert.deepEqual(downloads, []);
    await button("Recheck the current collection").click();
    await dialog.getByText("Original folder", { exact: true }).waitFor();
    await button("Create modpack").waitFor();
    await button("Check compatibility").click();
    await dialog.getByText("Preflight offline").waitFor();
    assert.deepEqual(writes, ["/api/v1/users/me/favorite-collections/folder002/modpack-exports/preflight"]);
    assert.equal(await button("Create modpack").count(), 0);
    await button("Return to Entry folder").click();
    await dialog.getByText("Entry folder", { exact: true }).waitFor();
    stall = true;
    await button("Export history").click();
    await button("Close").click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(downloads, []);
  } finally { history.resolve({ data: pageOf([]) }); await close(); }
});

test("block page refills the 25th row after each deletion without skipping a user", async () => {
  const users = Array.from({ length: 25 }, (_, i) => ({ id: "user" + String(i).padStart(5, "0"), username: "Blocked " + i }));
  const pages: number[] = [];
  const { page, close } = await visit(({ path, method, url }) => {
    if (path.endsWith("/profile")) return { data: { ...profile, isOwn: true, blocked: users.length } };
    if (path.endsWith("/blocks")) {
      const number = Number(url.searchParams.get("page"));
      pages.push(number);
      return { data: { page: number, pageSize: 24, total: users.length, items: users.slice(24 * (number - 1), 24 * number) } };
    }
    if (path.endsWith("/block") && method === "DELETE") {
      users.splice(users.findIndex(user => path.includes(user.id)), 1);
      return { data: { blocked: false } };
    }
  });
  try {
    await page.goto(fixture.origin + "/user/" + me + "/blocked");
    for (let index = 0; index < 2; index++) {
      const row = page.locator("article").filter({ has: page.getByText("Blocked " + index, { exact: true }) });
      await row.getByRole("button", { name: "Unblock" }).click();
      await row.waitFor({ state: "detached" });
      await page.locator("article").getByText("Blocked 24", { exact: true }).waitFor();
      assert.equal(await page.locator("article").count(), 24 - index);
    }
    assert.deepEqual(pages, [1, 1, 1]);
  } finally { await close(); }
});

test("mobile chats keep the directory tail, per-thread drafts, visible read receipts and scroll anchors against a late deep link", { timeout: 35_000 }, async () => {
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<APIReply>();
  const chats = Array.from({ length: 32 }, (_, i) => ({ id: "conv-" + i, partnerId: "peer000" + String(i).padStart(2, "0"),
    username: "Partner " + i, lastMessage: "Preview", unreadCount: 1, avatarUrl: "", onlineStatus: "offline", canMessage: true }));
  const messages = (conversationId: string, i: number) => ({ id: "m" + i, body: "Line " + i, conversationId, senderId: "peer00030", recipientId: me, createdAt: now });
  const cursors: string[] = [];
  const receipts: string[] = [];
  const sent: string[] = [];
  let refreshes = 0;
  const seen = Promise.withResolvers<void>();
  const { page, close } = await visit(({ path, url, method, body, headers }) => {
    if (path.endsWith("/notifications")) return { data: pageOf([]) };
    if (path.endsWith("/profile")) return { data: { ...profile, id: path.split("/")[4], canMessage: !path.includes("peer00031") } };
    if (path.endsWith("/messages/conversations")) {
      if (method === "POST") { started.resolve(); return late.promise; }
      const cursor = url.searchParams.get("cursor");
      if (cursor) { cursors.push(cursor); return { data: pageOf(cursor === "p2" ? [chats[30]] : [chats[31]], cursor === "p2" ? "p3" : "", 30) }; }
      refreshes++;
      return { data: pageOf(chats.slice(0, 30), "p2", 30) };
    }
    if (path.endsWith("/presence")) return { data: { active: true } };
    if (path.endsWith("/read")) { receipts.push(...JSON.parse(body).messageIds); seen.resolve(); return { data: { updated: 1, readAt: now } }; }
    if (path.includes("/messages/conversations/")) {
      const id = path.split("/").at(-1)!;
      if (method === "POST") {
        sent.push(headers["idempotency-key"]);
        return { data: { message: { ...messages(id, 101), body: JSON.parse(body).body, senderId: me } } };
      }
      if (url.searchParams.has("after")) return { data: pageOf([]) };
      if (url.searchParams.has("cursor")) return { data: pageOf([messages(id, 0)]) };
      return { data: pageOf(Array.from({ length: 100 }, (_, i) => messages(id, i + 1)), "older", 100) };
    }
  });
  try {
    await page.goto(fixture.origin + "/messages?user=deeplink1");
    await started.promise;
    const more = page.getByRole("button", { name: "Load more conversations" });
    const back = page.getByRole("button", { name: "Conversations", exact: true });
    const draft = page.getByPlaceholder("Write a private message");
    const tail = page.getByRole("button", { name: /Partner 30/ });
    await more.click();
    await tail.click();
    await page.getByText("Line 100", { exact: true }).waitFor();
    late.resolve({ data: { id: "late" } });
    await draft.waitFor();
    assert.equal(await page.locator("aside").isVisible(), false);
    assert.equal(new URL(page.url()).searchParams.has("user"), false);
    assert.match(await page.evaluate(() => document.activeElement?.textContent || ""), /Partner 30/);
    await fits(page);
    await page.waitForFunction(() => {
      const log = document.querySelector('[role="log"]')!;
      const box = document.querySelector("main textarea")!.getBoundingClientRect();
      return log.scrollHeight - log.scrollTop - log.clientHeight <= 1 && box.bottom <= visualViewport!.height && box.top > 0;
    });
    await draft.fill("Tail draft");
    await seen.promise;
    assert.ok(receipts.includes("m100"));
    assert.ok(!receipts.includes("m1"));
    const first = page.getByText("Line 1", { exact: true });
    await page.getByRole("log").evaluate(el => { el.scrollTop = 0; });
    const header = (await page.locator(".site-header").boundingBox())!;
    const older = page.getByRole("button", { name: "Load older messages" });
    assert.ok((await back.boundingBox())!.y >= header.y + header.height);
    assert.ok((await older.boundingBox())!.y >= header.y + header.height);
    const composer = (await draft.boundingBox())!;
    assert.ok(composer.y + composer.height <= mobile.viewport.height);
    assert.ok((await page.getByRole("contentinfo").boundingBox())!.y >= mobile.viewport.height);
    const y = (await first.boundingBox())!.y;
    await older.click();
    await page.getByText("Line 0", { exact: true }).waitFor();
    assert.ok(Math.abs((await first.boundingBox())!.y - y) < 2);
    await back.click();
    await page.getByRole("button", { name: /Partner 10/ }).click();
    await draft.fill("Other draft");
    await back.click();
    await tail.click();
    assert.equal(await draft.inputValue(), "Tail draft");
    const prior = refreshes;
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Sent", { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), "");
    assert.match(sent[0], /^[a-f0-9-]{36}$/);
    await back.click();
    await tail.waitFor();
    assert.ok(refreshes > prior);
    await more.click();
    await page.getByRole("button", { name: /Partner 31/ }).click();
    await page.getByText("This conversation isn’t accepting new messages.").waitFor();
    assert.equal(await draft.count(), 0);
    assert.deepEqual(cursors, ["p2", "p3"]);
    await back.click();
    await page.getByRole("button", { name: /Partner 10/ }).click();
    assert.equal(await draft.inputValue(), "Other draft");
  } finally { late.resolve({ data: { id: "late" } }); await close(); }
});

test("watch rows deep-link to distant floors or dedicated comment threads and support one batch cancellation", async () => {
  const watched = ["watch1", "watch2"].map((id, i) => ({ id, createdAt: now, lastActivityAt: now, watchedReplies: 2, unreadCount: 1,
    target: { title: "Thread " + i, url: "/news/abc#old" }, comment: { id: "comment0" + i, body: "Deep reply", author: { username: "Reader" }, floorNumber: i ? 0 : 984 } }));
  let removed: string[] = [];
  const { page, close } = await visit(({ path, body }) => {
    if (path.endsWith("/comment-watches")) return { data: pageOf(removed.length ? [] : watched) };
    if (path.endsWith("/comment-watches/cancel")) { removed = JSON.parse(body).watchIds; return { data: { cancelled: 2 } }; }
  });
  try {
    await page.goto(fixture.origin + "/user?section=comment-watches");
    assert.equal(await page.getByRole("link", { name: "Thread 0" }).getAttribute("href"), "/news/abc#floor-984");
    assert.equal(await page.getByRole("link", { name: "Thread 1" }).getAttribute("href"), "/comments/comment01#comment-comment01");
    for (const check of await page.locator("article input[type=checkbox]").all()) await check.check();
    await page.getByRole("button", { name: /Unwatch selected/ }).click();
    await page.locator("article[data-watch]").first().waitFor({ state: "detached" });
    assert.deepEqual(removed, ["watch1", "watch2"]);
  } finally { await close(); }
});

test("same character refresh reconciles clean fields, keeps edits by character and submits only changed properties and slots", async () => {
  const skin = { publicId: "skin00001", name: "Skin A", kind: "skin", model: "default", textureUrl: "", visibility: "public" };
  let character = { publicId: "player001", name: "AlexOne", visibility: "public", bio: "Original", isDefault: true, skin };
  const writes: unknown[] = [];
  const { page, close } = await visit(({ path, method, body }) => {
    if (path.endsWith("/skin-service")) return { data: { enabled: true, profileLimit: 5 } };
    if (path.endsWith("/skin-wardrobe")) return { data: { ...pageOf([skin]), total: 1 } };
    if (path.endsWith("/launcher-sessions")) return { data: { items: [] } };
    if (path.includes("/player-profiles") && method === "PUT") {
      writes.push(JSON.parse(body));
      return { data: path.endsWith("/textures") ? { ...character, skin: null } : (character = { ...character, ...JSON.parse(body) }) };
    }
    if (path.endsWith("/player-profiles")) return { data: { items: [character, { ...character, publicId: "player002", name: "OtherTwo", isDefault: false }] } };
  });
  try {
    await page.goto(fixture.origin + "/user?section=players");
    const bio = page.getByLabel("Character bio");
    const refresh = page.locator("main fieldset").getByRole("button", { name: "Refresh", exact: true });
    await bio.fill("Mine");
    await page.getByRole("button", { name: /OtherTwo/ }).click();
    await page.getByRole("button", { name: /AlexOne/ }).click();
    assert.equal(await bio.inputValue(), "Mine");
    character = { ...character, name: "NewName", bio: "Remote" };
    await refresh.click();
    await page.getByRole("button", { name: /NewName/ }).waitFor();
    assert.equal(await page.getByLabel("Character name", { exact: true }).inputValue(), "NewName");
    assert.equal(await bio.inputValue(), "Mine");
    const save = page.getByRole("button", { name: "Save profile" });
    assert.equal(await save.isDisabled(), true);
    await page.getByRole("button", { name: "Keep my changes" }).click();
    await save.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Close" }).click();
    await page.getByLabel("Skin slot").selectOption("");
    await page.getByText("Unsaved preview").waitFor();
    await page.getByRole("button", { name: "Save character appearance" }).click();
    await page.getByRole("alertdialog").waitFor();
    assert.deepEqual(writes, [{ bio: "Mine" }, { skinPublicId: null }]);
  } finally { await close(); }
});

const news = { id: "newspost1", kind: "news", category: "site", title: "Original headline", sourceLocale: "en-US",
  bodyMarkdown: "Original article", minecraftVersions: [], projects: [], resources: [], authorId: "author001", authorName: "Poster",
  severity: "minor", reviewStatus: "approved", createdAt: now, updatedAt: now, canEdit: true, canResolve: false };
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/xksAAAAASUVORK5CYII=", "base64");

test("restoring a news draft resolves its cover, supports accessible stickers, and freezes all editing until the POST settles", async () => {
  const held = Promise.withResolvers<APIReply>();
  const draft = { ...news, title: "Draft headline", coverFileId: "file00001", bodyMarkdown: "Draft prose" };
  const coverCalls: unknown[] = [];
  const posts: { title: string; bodyMarkdown: string; coverFileId: string }[] = [];
  let categoriesOffline = true;
  let stickerReads = 0;
  let key = "";
  const { page, close } = await visit(({ path, method, headers, body }) => {
    if (path.endsWith("/users/me/drafts/draft0001")) return { data: { draftKey: "community:news:new", updatedAt: now, payload: draft } };
    if (path.endsWith("/post-categories")) return categoriesOffline ? { status: 503, error: "Offline categories" } : { data: { kind: "news", items: ["site"] } };
    if (path.endsWith("/files/presign")) { coverCalls.push(JSON.parse(body)); return { data: { url: "https://api.example.test/cover.png" } }; }
    if (path === "/cover.png") return { contentType: "image/png", bytes: pixel };
    if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
    if (path.endsWith("/stickers")) {
      if (!stickerReads++) return { status: 503, error: "Sticker service busy" };
      return { data: { packs: [{ code: "hello", name: "Faces", stickers: [{ code: "wave", name: "Wave", imageURL: "https://api.example.test/cover.png" }] }] } };
    }
    if (path.endsWith("/community/posts") && method === "POST") { posts.push(JSON.parse(body)); key = headers["idempotency-key"]; return held.promise; }
  });
  try {
    await page.goto(fixture.origin + "/news/new?draft=draft0001");
    await page.locator('img[src="https://api.example.test/cover.png"]').waitFor();
    assert.deepEqual(coverCalls, [{ fileId: "file00001" }]);
    const submit = page.getByRole("button", { name: "Submit", exact: true });
    assert.equal(await submit.isDisabled(), true);
    categoriesOffline = false;
    await page.getByRole("alert").filter({ hasText: "Offline categories" }).getByRole("button").click();
    const trigger = page.getByRole("button", { name: "Stickers", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    const retry = dialog.getByRole("button", { name: "Retry" });
    await retry.or(dialog.getByTitle("Wave")).waitFor();
    if (await retry.isVisible()) await retry.click();
    await dialog.getByTitle("Wave").waitFor();
    assert.ok(await dialog.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().top >= 0));
    await dialog.getByRole("searchbox").fill("Missing");
    await dialog.getByText("No matching stickers").waitFor();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)));
    }
    await page.keyboard.press("Escape");
    assert.ok(await trigger.evaluate(el => el === document.activeElement));
    const title = page.locator("#post-title");
    await title.fill("");
    await submit.click();
    assert.ok(await title.evaluate(el => el === document.activeElement));
    await title.fill(draft.title);
    await submit.click();
    await page.locator("main fieldset[disabled][inert]").first().waitFor();
    assert.equal(await title.isDisabled(), true);
    assert.equal(await trigger.isDisabled(), true);
    assert.ok(await page.locator("#post-body").evaluate(el => !!el.closest("[inert]")));
    held.resolve({ status: 503, error: "Retry this post" });
    await page.getByText("Retry this post").waitFor();
    assert.equal(await title.isEnabled(), true);
    assert.match(key, /^[0-9a-f-]{36}$/);
    assert.equal(posts.length, 1);
    for (const prop of ["title", "coverFileId", "bodyMarkdown"] as const) assert.equal(posts[0][prop], draft[prop]);
  } finally { held.resolve({ status: 503, error: "Retry" }); await close(); }
});

test("community cursor navigation restores focus, back restores results and translation switches without another request", async () => {
  let translations = 0;
  const { page, close } = await visit(({ path, url }) => {
    if (path.endsWith("/community/posts")) return { data: url.searchParams.has("cursor")
      ? pageOf([{ ...news, title: "Another page", id: "newspost2" }]) : pageOf([news], "news2") };
    if (path.endsWith("/community/posts/newspost1")) return { data: news };
    if (path.endsWith("/translations")) { translations++; return { data: { translation: { title: "Translated headline", bodyMarkdown: "Translated content" } } }; }
    if (path.endsWith("/content-languages")) return { data: { primaryLocale: "zh-CN", secondaryLocale: "en-US", editableLocales: ["zh-CN", "en-US"] } };
    if (path.endsWith("/projects/newspost1/follow")) return { data: { followed: false } };
    if (path.endsWith("/review-locks/community_post/newspost1")) return { data: { locked: false } };
    if (path.endsWith("/comments")) return { data: { ...pageOf([]), capabilities: { canCreate: false } } };
    if (path.endsWith("/stickers")) return { data: { packs: [] } };
    if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
  });
  try {
    await page.goto(fixture.origin + "/news");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Another page").waitFor();
    await page.waitForFunction(() => document.activeElement?.tagName === "H2");
    await page.goBack();
    await page.getByText(news.title).click();
    await page.getByRole("button", { name: "Translate to my primary language" }).click();
    await page.getByText("Translated headline", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Show original" }).click();
    await page.getByRole("heading", { name: news.title }).waitFor();
    await page.getByRole("button", { name: "Show translation" }).click();
    await page.getByText("Translated headline", { exact: true }).waitFor();
    assert.equal(translations, 1);
  } finally { await close(); }
});

test("collection picker keeps close visible and locks stale selections while a failed cursor retries", async () => {
  const cursors: string[] = [];
  const { page, close } = await visit(({ path, url }) => {
    if (path === "/api/v1/mods") return { data: { total: 1, items: [{
      id: "project01", uniqueId: "project01", siteId: "test-mod", primaryName: "Unbroken".repeat(40), secondaryName: "", summary: "Demo",
      defaultLocale: "en-US", environment: "bothRequired", primaryCategory: "utility", officialStatus: "active", sourceStatus: "open", license: "MIT",
      createdAt: now, updatedAt: now, reviewStatus: "approved", iconUrl: "", tags: [], authors: [], compatibilities: [], minecraftVersions: [], localizations: [], modIds: [], galleryImages: [], relationshipGroups: [], links: [],
    }] } };
    if (path.endsWith("/favorites/summary")) return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    if (path.endsWith("/favorite-collections")) {
      const cursor = url.searchParams.get("cursor") || "";
      if (!cursor) return { data: pageOf([folder], "opaque") };
      cursors.push(cursor);
      return cursors.length === 1 ? { status: 503, error: "Retry folder" } : { data: pageOf([{ ...folder, id: "folder004", name: "New page" }]) };
    }
  });
  try {
    await page.goto(fixture.origin + "/mods");
    await page.getByRole("button", { name: "Favorite", exact: true }).click();
    await fits(page);
    const dialog = page.getByRole("dialog");
    const closeButton = dialog.getByRole("button", { name: "Close" });
    assert.ok(await closeButton.evaluate(el => el.getBoundingClientRect().right <= visualViewport!.width));
    const next = dialog.getByRole("button", { name: "Next", exact: true });
    await next.click();
    await dialog.getByText("Failed to load favorites.").waitFor();
    assert.equal(await next.isDisabled(), true);
    assert.equal(await dialog.locator('input[type="checkbox"]:enabled').count(), 0);
    await dialog.getByRole("button", { name: "Retry" }).click();
    await dialog.getByText("New page").waitFor();
    assert.deepEqual(cursors, ["opaque", "opaque"]);
    await closeButton.click();
    await dialog.waitFor({ state: "hidden" });
  } finally { await close(); }
});

test("independent file quota, settings and draft lists use scoped retries and preserve section navigation", async () => {
  const reads = { files: 0, settings: 0, active: 0, completed: 0, quota: 0 };
  const unlimited = { usedBytes: 200, unlimited: true, limitBytes: 0 };
  const name = "example".repeat(25) + ".png";
  let deleted = false;
  const { page, close } = await visit(({ path, url, method }) => {
    if (path.endsWith("/content-languages")) return { data: { primaryLocale: "en-US", secondaryLocale: "zh-CN", editableLocales: ["en-US", "zh-CN"] } };
    if (path.endsWith("/notification-settings")) { reads.settings++; return { data: { emailEnabled: false, projectUpdatesEnabled: true } }; }
    if (path.endsWith("/files/quota")) {
      if (!reads.quota++) return { status: 503, error: "Quota unavailable" };
      return { data: { daily: unlimited, total: { usedBytes: 20, limitBytes: 100, unlimited: false }, single: unlimited,
        storageAvailable: true, allowedExtensions: ["png"] } };
    }
    if (path.endsWith("/files")) {
      if (method === "DELETE") { deleted = true; return { data: { deleted } }; }
      reads.files++;
      return deleted ? { status: 503, error: "File refresh failed" } : { data: pageOf([{ id: "file00001", originalName: name,
        objectKey: "technical-key", source: "community_cover", sizeBytes: 200, createdAt: now, canDownload: false }]) };
    }
    if (path.endsWith("/drafts")) {
      if (url.searchParams.get("category") === "active") {
        if (!reads.active++) return { status: 503, error: "Active unavailable" };
        return { data: pageOf([]) };
      }
      reads.completed++;
      return { data: pageOf([{ id: "old", kind: "community_post", title: "Saved article", status: "completed", projectKey: "post",
        statusAt: now, updatedAt: now, expiresAt: now }]) };
    }
  });
  try {
    await page.goto(fixture.origin + "/user?section=files");
    await page.getByText(name, { exact: true }).waitFor();
    await fits(page);
    const row = page.locator("article").filter({ hasText: name });
    assert.equal(await row.getByRole("button", { name: "Download" }).isDisabled(), true);
    assert.equal(reads.settings, 0);
    await page.getByRole("alert").filter({ hasText: "Quota unavailable" }).getByRole("button").click();
    await page.getByRole("progressbar").waitFor();
    assert.equal(await page.getByRole("progressbar").count(), 1);
    assert.ok(await page.getByRole("progressbar").getAttribute("aria-label"));
    assert.equal(reads.files, 1);
    page.once("dialog", dialog => dialog.accept());
    await row.getByRole("button", { name: "Delete" }).click();
    await page.getByText("Failed to read files").waitFor();
    await page.getByText("File deleted.").waitFor();
    assert.equal(await row.count(), 0);
    await page.locator('main a[href="/user?section=drafts"]').click();
    await page.locator("#drafts-completed h4").getByText("Saved article").waitFor();
    await page.locator("#drafts-active").getByRole("button", { name: "Retry" }).click();
    await page.locator("#drafts-active h3").filter({ hasText: "0 loaded" }).waitFor();
    assert.equal(reads.completed, 1);
    await page.locator('main a[href="/user?section=settings"]').click();
    await page.locator("#profile-username").fill("invalid name");
    await page.locator("#username-error").waitFor();
    assert.equal(await page.locator("#profile-username").getAttribute("aria-describedby"), "username-error");
    assert.equal(reads.settings, 1);
    const leave = page.waitForEvent("dialog");
    page.once("dialog", dialog => dialog.accept());
    await page.goBack();
    assert.equal((await leave).type(), "confirm");
    await page.locator('main a[href="/user?section=drafts"][aria-current=page]').waitFor();
    await page.locator("#drafts-completed h4").waitFor();
    assert.equal(reads.completed, 1);
    assert.equal(reads.active, 2);
  } finally { await close(); }
});

test("visitor preview filters private characters while a failed showcase leaves public favorites available", async () => {
  const pending = Promise.withResolvers<APIReply>();
  let attempts = 0;
  const signature = "Signature".repeat(25);
  const { page, close } = await visit(({ path }) => {
    if (path.endsWith("/profile")) return { data: { ...profile, isOwn: true, followers: 1, following: 1, createdAt: now, signature } };
    if (path.endsWith("/player-profiles")) return pending.promise;
    if (path.endsWith("/showcase")) {
      if (!attempts++) return { status: 503, error: "Showcase offline" };
      return { data: { claimedAuthors: [], developerProjects: [], editorProjects: [], posts: [], uploads: [],
        contributions: { year: 2026, from: "2026-01-30", to: "2026-03-31", years: [2026], days: [{ date: "2026-01-31", count: 4 }], total: 4, recentActivity: [] } } };
    }
    if (path.endsWith("/favorite-collections")) return { data: pageOf([folder]) };
    if (path.endsWith("/folder001/items")) return { data: pageOf([{ entityPublicId: "project01", entityType: "mod", metadata: { primaryName: "Public item" } }]) };
  });
  try {
    await page.goto(fixture.origin + "/user/" + me + "?preview=1");
    await page.getByText(signature, { exact: true }).waitFor();
    await page.getByText("Public item").waitFor();
    await page.getByRole("alert").filter({ hasText: "Showcase offline" }).getByRole("button").click();
    await page.getByText("No public work yet.").waitFor();
    pending.resolve({ data: { items: ["public", "private", "unlisted"].map(visibility => ({ publicId: "profile" + visibility, visibility, name: "Character " + visibility })) } });
    await page.getByText("Character public", { exact: true }).waitFor();
    assert.equal(await page.getByText(/Character (private|unlisted)/).count(), 0);
    await fits(page);
    const chart = page.locator('main [role="region"][aria-busy]');
    assert.equal(await chart.locator("button").count(), 0);
    const labels = await chart.locator("span.absolute").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.ok(labels.length >= 2);
    for (let i = 1; i < labels.length; i++) assert.ok(labels[i].left >= labels[i - 1].right);
  } finally { pending.resolve({ data: pageOf([]) }); await close(); }
});

test("statistics keep cumulative and selected counts distinct and cache visited ranges until refresh", async () => {
  const ranges: string[] = [];
  const refresh = Promise.withResolvers<void>();
  const { page, close } = await visit(async ({ path, url }) => {
    if (path.endsWith("/statistics")) {
      const range = url.searchParams.get("range")!;
      ranges.push(range);
      const updating = ranges.length === 4;
      if (updating) await refresh.promise;
      const actionCount = range === "7d" ? (updating ? 73 : 72) : range === "30d" ? 186 : 343;
      return { data: { range, userId: me, full: true, cumulative: { actionCount: 343 }, selectedRange: { actionCount },
        level: { level: 2, experience: 32, experienceInLevel: 2, experienceToNextLevel: 9, lifetimeExperience: 40, progressPercent: 1 },
        contentCreation: [{ contentType: "mod", total: 51, existing: 45, approved: 43, pending: 2, rejected: 0 }], community: {} } };
    }
  });
  try {
    await page.goto(fixture.origin + "/user?section=statistics");
    await page.getByText("343", { exact: true }).waitFor();
    const range = page.getByLabel("Time range");
    for (const value of ["7d", "30d", "7d"]) {
      await range.selectOption(value);
      await page.getByText(value === "7d" ? "72" : "186", { exact: true }).waitFor();
    }
    assert.deepEqual(ranges, ["all", "7d", "30d"]);
    await page.getByRole("heading", { name: "All-time totals" }).waitFor();
    await page.locator("details summary").filter({ hasText: "51" }).click();
    await page.locator("details[open]").getByText("43", { exact: true }).waitFor();
    await fits(page);
    const action = page.locator("main").getByRole("button", { name: "Refresh", exact: true });
    await action.click();
    await action.and(page.locator(":disabled")).waitFor();
    refresh.resolve();
    await page.getByText("73", { exact: true }).waitFor();
    assert(await action.isEnabled());
    assert.deepEqual(ranges, ["all", "7d", "30d", "7d"]);
  } finally { refresh.resolve(); await close(); }
});

test("transfers lock fields, keep loaded history, refresh only money and show editable heat targets", async () => {
  const reads = { money: 0, xp: 0, overview: 0, shop: 0, currencies: 0, tasks: 0 };
  const coin = { publicId: "currency1", code: "coin", name: "Gold", transferTaxBps: 100, translations: {}, icon: "" };
  const transaction = (index: number) => ({ createdAt: now, referenceKey: "record-" + index, currency: coin, amountDelta: 15,
    balanceAfter: 1000 + index, counterparty: { username: "" }, transactionType: "checkin" });
  const transfer = Promise.withResolvers<APIReply>();
  const writes: { key: string; data: Record<string, string | number> }[] = [];
  const { page, close } = await visit(({ path, url, body, headers }) => {
    if (path.endsWith("/auth/me")) return { data: { id: me, username: profile.username, sessionMarker: "x".repeat(43), permissionVersion: 1, rbacVersion: 1, roleCodes: [],
      permissionRules: ["economy.transfer", "shop.purchase", "shop.use", "project.edit.*"].map(code => ({ code, allow: true, priority: 10 }))
        .concat({ code: "project.edit.denied001", priority: 10, allow: false }) } };
    if (path.endsWith("/me/economy")) {
      reads.overview++;
      return { data: { balances: [{ ...coin, balance: 1000 }], experience: 5, level: 1, timezone: "UTC",
        checkin: { enabled: true, canCheckin: false, amount: 15, currency: "coin" }, inventory: [] } };
    }
    if (path.endsWith("/currencies")) { reads.currencies++; return { data: { items: [coin] } }; }
    if (path.endsWith("/shop/items")) {
      reads.shop++;
      return { data: { items: [{ code: "ticket", publicId: "item00001", itemType: "project_heat_boost", name: "Promote project", description: "Ticket",
        inventoryQuantity: 1, canUse: true, canPurchase: true, icon: "", translations: {}, priceCurrency: "coin", priceAmount: 3 }] } };
    }
    if (path.endsWith("/tasks")) {
      reads.tasks++;
      return { data: { items: [{ publicId: "task00001", name: "Unfinished", description: "Progress", icon: "", condition: { target: 1000 }, progress: 999,
        refreshPeriod: "daily", translations: {}, rewards: { experience: 1 } }] } };
    }
    if (path.endsWith("/economy/transactions")) {
      reads.money++;
      if (url.searchParams.get("cursor") === "97") return { data: pageOf([transaction(96)]) };
      return { data: pageOf((writes.length ? [100, 99, 98] : [99, 98, 97]).map(transaction), writes.length ? "98" : "97") };
    }
    if (path.endsWith("/experience/transactions")) { reads.xp++; return { data: pageOf([]) }; }
    if (path.endsWith("/transfer")) {
      writes.push({ key: headers["idempotency-key"], data: JSON.parse(body) });
      return transfer.promise;
    }
    if (path.endsWith("/mods")) return { data: { total: 2, items: ["allowed01", "denied001"].map(id => ({ id, siteId: id, primaryName: "Mod " + id, modIds: [], localizations: [] })) } };
    if (path.includes("/content-projects/") || path.endsWith("/modpacks")) return { data: { total: 0, items: [] } };
  });
  try {
    await page.goto(fixture.origin + "/user?section=economy");
    const history = page.locator("#payment-history");
    await history.getByText("record-99").waitFor();
    assert.equal(await history.locator("article").count(), 2);
    assert.match(await history.locator("article").first().innerText(), /15 coin/);
    assert.equal(await page.getByRole("button", { name: "Check in", exact: true }).isDisabled(), true);
    const task = page.locator("#economy-task-task00001");
    assert.doesNotMatch(await task.innerText(), /Completed/);
    const progress = task.getByRole("progressbar");
    assert.equal(await progress.getAttribute("aria-valuenow"), "99");
    assert.equal(await progress.locator(".ui-progress").evaluate(el => (el as HTMLElement).style.transform), "scaleX(0.99)");
    await history.getByRole("button", { name: "Full history" }).click();
    await history.getByRole("button", { name: "Load more" }).click();
    await history.getByText("record-96").waitFor();
    const amount = page.getByLabel("Amount", { exact: true });
    const recipient = page.getByLabel("Recipient", { exact: true });
    await recipient.fill("Alice");
    await amount.fill("1");
    await amount.clear();
    assert.equal(await amount.inputValue(), "");
    const send = page.getByRole("button", { name: "Confirm transfer" });
    assert.ok(await send.isDisabled());
    await amount.fill("101");
    await page.getByText("Debit 101 coin, fee 2, estimated receipt 99").waitFor();
    await send.click();
    assert.ok(await amount.isDisabled() && await recipient.isDisabled());
    transfer.resolve({ data: { received: 99, tax: 2 } });
    const receipt = page.getByRole("alertdialog");
    await receipt.getByText(/Alice · coin/).waitFor();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].data.amount, 101);
    assert.equal(writes[0].key, writes[0].data.idempotencyKey);
    await receipt.getByRole("button", { name: "Close" }).click();
    await history.getByText("record-100").waitFor();
    assert.equal(await history.getByText("record-96").count(), 1);
    assert.equal(await history.locator("article").count(), 5);
    assert.deepEqual(reads, { money: 3, xp: 1, overview: 2, shop: 1, currencies: 1, tasks: 1 });
    await page.getByRole("button", { name: "Choose heat boost target" }).click();
    const picker = page.getByRole("dialog");
    await picker.getByText(/allowed01 · Editable/).waitFor();
    assert.doesNotMatch(await picker.innerText(), /denied001/);
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
  } finally { transfer.resolve({ data: {} }); await close(); }
});

test("moving and undoing a favorite preserves an existing membership in the destination folder", async () => {
  const target = { ...folder, id: "folder002", name: "Destination" };
  const item = { entityType: "mod", entityPublicId: "project01", metadata: { primaryName: "Portable project" } };
  const updates: { addCollectionIds: string[]; removeCollectionIds: string[] }[] = [];
  const { page, close } = await visit(({ path, method, body }) => {
    if (path.endsWith("/favorite-collections")) return { data: pageOf([folder, target]) };
    if (path.endsWith("/folder001/items")) return { data: pageOf(updates.length === 1 ? [] : [item]) };
    if (path.endsWith("/favorites/summary")) return { data: { entityPublicIds: [item.entityPublicId], collectionIdsByEntity: { project01: [target.id] } } };
    if (path.endsWith("/favorites") && method === "PATCH") { updates.push(JSON.parse(body)); return { data: { selected: true, saved: true } }; }
  });
  try {
    await page.goto(fixture.origin + "/user?section=favorites");
    const row = page.locator("article").filter({ hasText: item.metadata.primaryName });
    assert.equal(await row.locator("details").count(), 0);
    await row.getByRole("button", { name: /Move to/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Destination" }).click();
    await page.getByText("This collection is empty.").waitFor();
    await page.getByRole("button", { name: "Undo" }).click();
    await row.waitFor();
    assert.deepEqual(updates.map(u => [u.addCollectionIds, u.removeCollectionIds]), [[[target.id], [folder.id]], [[folder.id], []]]);
  } finally { await close(); }
});

test("notification retries never show an empty inbox and modified link clicks share one pending receipt", async () => {
  const held = Promise.withResolvers<APIReply>();
  const first = Promise.withResolvers<APIReply>();
  const note = { id: "notice001", kind: "system", title: "Visit home", body: "Read update", data: { url: "/" }, actors: [], read: false, createdAt: now, updatedAt: now };
  let requests = 0, writes = 0, summaries = 0;
  const received = Promise.withResolvers<void>();
  const { page, close } = await visit(({ path }) => {
    if (path.endsWith("/notifications")) return ++requests === 1 ? first.promise : { data: pageOf([note]) };
    if (path.endsWith("/messages/conversations")) return { data: pageOf([]) };
    if (path.endsWith("/me/unread-summary")) { summaries++; return { data: { notifications: 2, total: 2, messages: 0 } }; }
    if (path.endsWith("/notice001/read")) { writes++; received.resolve(); return held.promise; }
  });
  try {
    await page.goto(fixture.origin + "/messages");
    const empty = page.getByText("No notifications in this category.");
    await page.getByRole("button", { name: "Mark all as read" }).waitFor();
    assert.equal(await empty.count(), 0);
    first.resolve({ status: 503, error: "Inbox offline" });
    const error = page.getByRole("alert").filter({ hasText: "Inbox offline" });
    await error.waitFor();
    assert.equal(await empty.count(), 0);
    await error.getByRole("button", { name: "Retry" }).click();
    const link = page.getByRole("link", { name: "Visit home" });
    await link.waitFor();
    assert.equal(await error.count(), 0);
    const before = summaries;
    const request = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/notice001/read"));
    page.context().once("page", tab => void tab.close());
    const native = await link.evaluate(el => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
      const accepted = el.dispatchEvent(event);
      el.closest("article")!.click();
      return accepted;
    });
    await request;
    await received.promise;
    assert.equal(native, true);
    assert.equal(writes, 1);
    const refreshed = page.waitForResponse(r => r.url().endsWith("/me/unread-summary"));
    held.resolve({ data: { read: true } });
    await refreshed;
    assert.ok(summaries > before);
    assert.equal(writes, 1);
  } finally { first.resolve({ data: pageOf([]) }); held.resolve({ data: { read: true } }); await close(); }
});

test("an explicitly created rebuild downloads exactly once and uses the original collection ID", async () => {
  const task = { id: "pack00001", status: "ready", collectionId: "folder002", packName: "Previous build", createdAt: now, fileSize: 32,
    minecraftVersion: "1.21.1", loader: "fabric", exportedModCount: 1, skippedItemCount: 0, failedItemCount: 0, collectionItemCount: 1, autoDependencyCount: 0 };
  const items = [{ resultType: "exported", sourceProjectType: "mod", sourceProjectName: "Pack member" }];
  const preview = { ...task, items, previewId: "prev00001", previewHash: "preview-hash", collectionName: "Archived folder",
    expiresAt: "2099-01-01T00:00:00Z", rebuildSource: "original_snapshot" };
  const downloads: string[] = [];
  const writes: string[] = [];
  const { page, close } = await visit(({ path, body, method }) => {
    if (path.endsWith("/rebuild-preflight")) return { data: preview };
    if (path.endsWith("/download")) { downloads.push(path); return { bytes: pixel, contentType: "application/octet-stream" }; }
    if (path.includes("/me/modpack-exports/pack")) return { data: { task: { ...task, id: path.split("/").at(-1) }, items, downloadAvailable: true } };
    if (method === "POST" && path.endsWith("/modpack-exports")) {
      writes.push(path);
      assert.equal(JSON.parse(body).previewId, preview.previewId);
      return { data: { taskId: "pack00002", preview, status: "ready" } };
    }
  });
  try {
    await page.goto(fixture.origin + "/user?section=favorites&exportTask=pack00001");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Rebuild from the original report" }).click();
    await dialog.getByText("Archived folder", { exact: true }).waitFor();
    const downloaded = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Create modpack" }).click();
    assert.match((await downloaded).suggestedFilename(), /\.mrpack$/);
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.waitForFunction(() => !location.search.includes("exportTask"));
    assert.deepEqual(writes, ["/api/v1/users/me/favorite-collections/folder002/modpack-exports"]);
    assert.deepEqual(downloads, ["/api/v1/users/me/modpack-exports/pack00002/download"]);
  } finally { await close(); }
});

test("related news retains twelve rows on a failed continuation and retries the same cursor once", async () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({ ...news, id: "report00" + i, title: "Related story " + (i + 1) }));
  const cursors: string[] = [];
  const { page, close } = await visit(({ path, url }) => {
    if (path === "/api/v1/auth/me") return { data: { id: me, username: "Reader", email: "reader@example.invalid", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 } };
    if (path === "/api/v1/mods/related-mod") return { data: {
      uniqueId: "w17mod001", siteId: "related-mod", primaryName: "Test related stories", abbreviation: "TRS", summary: "Test", bodyMarkdown: "",
      reviewStatus: "approved", primaryCategory: "utility", environment: "bothRequired", officialStatus: "active", sourceStatus: "open",
      updatedAt: now, compatibilities: [], modIds: [], galleryImages: [], searchKeywords: [], tags: [], authors: [], relationshipGroups: [],
    } };
    if (path === "/api/v1/community/posts" && url.searchParams.get("modId") === "w17mod001" && url.searchParams.get("kind") === "news" && url.searchParams.get("limit") === "12") {
      const cursor = url.searchParams.get("cursor") || "";
      cursors.push(cursor);
      if (!cursor) return { data: pageOf(rows.slice(0, 12), "moreNews", 12) };
      if (cursors.filter(Boolean).length === 1) return { status: 503, error: "Could not read the next stories" };
      return { data: pageOf(rows.slice(11), "", 12) };
    }
    if (path === "/api/v1/projects/w17mod001/follow") return { data: { followed: false } };
    if (path === "/api/v1/comment-targets/mod/w17mod001/comments") return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (["/api/v1/content/w17mod001", "/api/v1/content-metrics/w17mod001", "/api/v1/content-metrics/w17mod001/view", "/api/v1/ratings/mod/w17mod001"].includes(path)) return { status: 404, error: "Not available" };
  });
  try {
    await page.goto(fixture.origin + "/mods/related-mod?tab=news");
    const related = page.locator("section").filter({ has: page.getByRole("heading", { name: "Related news" }) }).last();
    await related.getByRole("button", { name: "Load more", exact: true }).click();
    await related.getByRole("alert").filter({ hasText: "Could not read the next stories" }).waitFor();
    const stories = related.getByRole("heading", { name: /^Related story/ });
    assert.equal(await stories.count(), 12);
    await related.getByRole("button", { name: "Retry" }).click();
    await related.getByText("Related story 13", { exact: true }).waitFor();
    assert.equal(await stories.count(), 13);
    assert.equal(await related.getByRole("alert").count(), 0);
    assert.deepEqual(cursors, ["", "moreNews", "moreNews"]);
  } finally { await close(); }
});

test("creation respects character visibility, removing an unsaved skin restores the slot and password rotation retires sessions", async () => {
  const characters: { name: string; visibility: string }[] = [];
  const skins = Array.from({ length: 13 }, (_, i) => ({ publicId: "skin0000" + i, name: "Candidate " + i, kind: "skin", model: "default", textureUrl: "", visibility: "public" }));
  let sessionReads = 0;
  let rotated = false;
  const { page, close } = await visit(({ path, method, url, body }) => {
    if (path.endsWith("/skin-service")) return { data: { enabled: true, profileLimit: 5 } };
    if (path.endsWith("/player-profiles") && method === "POST") {
      characters.push(JSON.parse(body));
      return { data: { ...characters.at(-1), publicId: "player00" + characters.length, bio: "", isDefault: characters.length === 1 } };
    }
    if (path.endsWith("/player-profiles")) return { data: { items: [] } };
    if (path.endsWith("/skin-wardrobe") && url.searchParams.get("limit") === "12") {
      const next = url.searchParams.get("cursor") === "last";
      return { data: { ...pageOf(next ? skins.slice(12) : skins.slice(0, 12), next ? "" : "last", 12), total: skins.length } };
    }
    if (path.endsWith("/skin-wardrobe/skin00000") && method === "DELETE") return { data: { removed: true } };
    if (path.endsWith("/launcher-sessions")) {
      sessionReads++;
      return { data: { items: rotated ? [] : [{ id: 1, deviceName: "Old launcher", createdAt: now }] } };
    }
    if (path.endsWith("/launcher-credential") && method === "PUT") {
      rotated = JSON.parse(body).password === "synthetic-credential";
      return { data: { enabled: true } };
    }
  });
  try {
    await page.goto(fixture.origin + "/user?section=players");
    const panel = page.locator("main fieldset");
    const create = panel.locator("aside");
    const name = create.getByPlaceholder("Character name");
    const visibility = create.getByRole("combobox");
    const dismiss = () => page.getByRole("alertdialog").getByRole("button", { name: "Close" }).click();
    await name.fill("PrivateOne");
    assert.equal(await visibility.inputValue(), "private");
    await name.press("Enter");
    await dismiss();
    await visibility.selectOption("unlisted");
    await name.fill("UnlistedTwo");
    await create.getByRole("button", { name: "Create", exact: true }).click();
    await dismiss();
    assert.deepEqual(characters, [{ name: "PrivateOne", visibility: "private" }, { name: "UnlistedTwo", visibility: "unlisted" }]);
    await panel.getByLabel("Skin slot").selectOption(skins[0].publicId);
    await panel.getByText("Unsaved preview").waitFor();
    await panel.getByRole("button", { name: "My wardrobe" }).click();
    const loadMore = panel.getByRole("button", { name: "Load more wardrobe items" });
    await loadMore.waitFor();
    const items = panel.locator("article");
    assert.equal(await items.count(), 12);
    await loadMore.click();
    await panel.getByText("Candidate 12", { exact: true }).waitFor();
    assert.equal(await items.count(), 13);
    page.once("dialog", dialog => dialog.accept());
    await panel.locator("article").filter({ hasText: "Candidate 0" }).getByRole("button", { name: "Delete" }).click();
    await dismiss();
    await panel.getByText(/The preview texture was removed/).waitFor();
    await panel.getByRole("button", { name: "Player profiles" }).click();
    assert.equal(await panel.getByLabel("Skin slot").inputValue(), "");
    assert.ok(await panel.getByRole("button", { name: "Save character appearance" }).isDisabled());
    await panel.getByRole("button", { name: "Third-party launcher login" }).click();
    await panel.getByText("Old launcher").waitFor();
    const password = panel.locator("input[autocomplete=new-password]");
    await password.fill("synthetic-credential");
    await panel.getByRole("button", { name: "Set / rotate password" }).click();
    await dismiss();
    await panel.getByText("There are no active launcher sessions.").waitFor();
    assert.equal(await panel.getByText("Old launcher").count(), 0);
    assert.equal(sessionReads, 2);
    assert.equal(await password.inputValue(), "");
  } finally { await close(); }
});
