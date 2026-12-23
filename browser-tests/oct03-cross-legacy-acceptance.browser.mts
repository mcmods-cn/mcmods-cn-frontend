import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());
const stamp = "2026-10-03T00:00:00Z";
const common: APIHandler = ({ path }) => {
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
const controlled = (handler: APIHandler) => fixture.page(async request => await handler(request) ?? common(request));
async function panel(page: Page, name: string, group: string) {
  await page.goto(`${fixture.origin}/admin`);
  await page.locator('[data-admin-group="workbench"]').waitFor();
  if (!await page.locator(`[data-admin-panel="${name}"]`).count()) await page.locator(`[data-admin-group="${group}"]`).click();
  await page.locator(`[data-admin-panel="${name}"]`).click();
}
const settle = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// Real standalone React pages and native events. API/provider responses below
// are explicit synthetic fixtures: these cases do not prove PG persistence,
// server authorization, commercial OSS behavior or real translation quality.
test("OCT03 BUG139 server queue deduplicates bounded cursors and cancels stale selected details", { timeout: 30_000 }, async () => {
  const held = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const queries: string[] = [];
  let detailReads = 0;
  const row = (id: string) => ({ id, name: `Server ${id}`, address: `${id}.example.invalid`, shortDescription: `Summary ${id}`, minecraftVersions: ["1.21"], dedicatedClient: false, languages: ["en"], primaryTag: "survival", hasWhitelist: false, onlineMode: true, modded: false, loader: "", reviewStatus: "pending", reviewNote: "", submitterId: "user1", submitterUsername: "Synthetic author", proofFileCount: 0, linkCount: 0, modCount: 0, createdAt: stamp });
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/admin/server-reviews") {
      assert.equal(url.searchParams.get("limit"), "50");
      queries.push(url.search);
      if (url.searchParams.get("status") === "approved") return { data: { items: [], hasMore: false, nextCursor: "" } };
      if (url.searchParams.get("cursor")) { assert.equal(url.searchParams.get("cursor"), "opaque+/next"); return { data: { items: [row("b"), row("c")], hasMore: false, nextCursor: "" } }; }
      return { data: { items: [row("a"), row("b")], hasMore: true, nextCursor: "opaque+/next" } };
    }
    if (path === "/api/v1/admin/server-reviews/a") { detailReads++; started.resolve(); return held.promise; }
  });
  try {
    const { page } = browser;
    await panel(page, "reviews-server", "reviews");
    await page.getByRole("heading", { name: "Server a", exact: true }).waitFor();
    assert.equal(detailReads, 0, "queue summaries must not request full bodies eagerly");
    await page.getByRole("button", { name: "Load more server reviews", exact: true }).click();
    await page.getByRole("heading", { name: "Server c", exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Server b", exact: true }).count(), 1);
    await page.locator("article").filter({ has: page.getByRole("heading", { name: "Server a", exact: true }) }).getByRole("button", { name: "Load review details", exact: true }).click();
    await started.promise;
    assert.equal(detailReads, 1);
    await page.locator('select:has(option[value="rejected"])').selectOption("approved");
    await page.getByText("There are no server review records in this state.", { exact: true }).waitFor();
    held.resolve({ data: { ...row("a"), bodyMarkdown: "Late private proof body", proofText: "Late owner evidence", proofFiles: [], links: [], mods: [] } });
    await settle(page);
    assert.equal(await page.getByText("Late private proof body", { exact: true }).count(), 0);
    assert.equal(queries.length, 3);
  } finally { held.resolve({ data: {} }); await browser.close(); }
});

test("OCT03 BUG142 file batch preserves successful IDs through creation failure and partial207", { timeout: 30_000 }, async () => {
  const uploads: string[] = [];
  const creations: string[][] = [];
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/log-shares/me") return { data: { items: [], total: 0, limit: 30, offset: 0 } };
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      const request = JSON.parse(body) as { originalName: string };
      uploads.push(request.originalName);
      if (request.originalName === "broken.log") return { status: 503, error: "Controlled broken upload" };
      return { data: { uploadRequired: false, file: { id: request.originalName, originalName: request.originalName, url: "https://owned.example.invalid/file" } } };
    }
    if (path === "/api/v1/log-shares/files" && method === "POST") {
      const ids = (JSON.parse(body) as { fileIds: string[] }).fileIds;
      creations.push(ids);
      if (creations.length === 1) return { status: 503, error: "Controlled create unavailable" };
      if (creations.length === 2) return { status: 207, data: { items: ids.map(id => id === "first.log" ? { fileId: id, status: "ready", publicCode: "first0001", expiresAt: stamp } : { fileId: id, status: "failed", error: "Controlled last item failure" }) } };
      assert.deepEqual(ids, ["last.log"]);
      return { data: { items: [{ fileId: "last.log", status: "ready", publicCode: "last00001", expiresAt: stamp }] } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/logs`);
    await page.getByRole("button", { name: /Upload files/, exact: false }).click();
    await page.locator('input[type="file"]').setInputFiles(["first.log", "broken.log", "last.log"].map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from(`Synthetic ${name}\n`) })));
    const save = page.getByRole("button", { name: "Redact and save", exact: true });
    await save.click();
    await page.getByText("Controlled create unavailable", { exact: true }).first().waitFor();
    assert.deepEqual(creations[0], ["first.log", "last.log"]);
    await save.click();
    await page.getByRole("link", { name: "Check redacted preview", exact: true }).waitFor();
    await page.getByText("Controlled last item failure", { exact: true }).first().waitFor();
    assert.equal(uploads.filter(name => name === "first.log").length, 1);
    assert.equal(uploads.filter(name => name === "last.log").length, 1);
    await save.click();
    await page.waitForFunction(() => document.querySelectorAll('a[href="/log/s/last00001"]').length === 1);
    assert.deepEqual(creations, [["first.log", "last.log"], ["first.log", "last.log"], ["last.log"]]);
    assert.equal(await page.locator('a[href="/log/s/first0001"]').count(), 1, "ready sibling survives another item's retry");
    assert.equal(uploads.filter(name => name === "first.log").length, 1);
    assert.equal(uploads.filter(name => name === "last.log").length, 1);
  } finally { await browser.close(); }
});

test("OCT03 PERF066 viewer replaces one chunk, navigates cursor history and copies only loaded bytes", { timeout: 30_000 }, async () => {
  const held = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const cursors: string[] = [];
  let firstReads = 0;
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/log-shares/s/chunk0001") return { data: { publicCode: "chunk0001", sourceType: "paste", title: "Synthetic bounded logs", originalName: "", status: "ready", redactionVersion: 2, redactionCounts: {}, createdAt: stamp, expiresAt: "2027-01-01T00:00:00Z", downloadable: false, entries: [0, 1].map(index => ({ index, name: `Entry ${index}`, contentType: "text/plain", byteSize: 40, lineCount: 2, checksum: "synthetic" })) } };
    if (path === "/api/v1/log-shares/s/chunk0001/entries/0/content") {
      const cursor = url.searchParams.get("cursor") || "";
      cursors.push(cursor);
      if (cursor) return { data: { text: "Second visible needle\nSecond remainder", characterOffset: 40, hasMore: false, nextCursor: "" } };
      if (++firstReads === 3) { started.resolve(); return held.promise; }
      return { data: { text: "First visible needle\nFirst remainder", characterOffset: 0, hasMore: true, nextCursor: "next+/opaque" } };
    }
    if (path === "/api/v1/log-shares/s/chunk0001/entries/1/content") return { data: { text: "Other entry only", characterOffset: 0, hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.addInitScript(() => {
      const state = window as Window & { copiedChunk?: string; settleCopy?: () => void };
      let attempts = 0;
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value: string) => {
        if (++attempts === 1) throw new Error("Denied");
        if (attempts === 3) await new Promise<void>(resolve => { state.settleCopy = resolve; });
        state.copiedChunk = value;
      } } });
    });
    await page.goto(`${fixture.origin}/log/s/chunk0001`);
    const pre = page.locator("main pre");
    await pre.filter({ hasText: "First visible needle" }).waitFor();
    await page.getByRole("button", { name: /Next/, exact: false }).last().click();
    await pre.filter({ hasText: "Second visible needle" }).waitFor();
    assert.doesNotMatch(await pre.textContent() || "", /First/);
    await page.getByRole("searchbox").fill("needle");
    assert.equal(await pre.textContent(), "Second visible needle");
    await page.getByRole("button", { name: /Copy/, exact: false }).click();
    await page.getByRole("alert").filter({ hasText: "Copy failed" }).waitFor();
    const copy = page.getByRole("button", { name: /Copy/, exact: false });
    await copy.click();
    const copied = page.getByText("This log chunk was copied.", { exact: true });
    await copied.waitFor();
    assert.equal(await page.getByRole("alert").filter({ hasText: "Copy failed" }).count(), 0);
    await copy.click();
    assert(await copy.isDisabled());
    assert.equal(await page.evaluate(() => (window as Window & { copiedChunk?: string }).copiedChunk), "Second visible needle\nSecond remainder", "copy retains only the current loaded chunk, not earlier pages");
    await page.getByRole("button", { name: /Previous/, exact: false }).last().click();
    await pre.filter({ hasText: "First visible needle" }).waitFor();
    await page.evaluate(() => (window as Window & { settleCopy?: () => void }).settleCopy?.());
    await settle(page);
    assert.equal(await copied.count(), 0);
    assert.deepEqual(cursors, ["", "next+/opaque", ""]);
    await page.getByRole("button", { name: "Entry 1", exact: true }).click();
    await pre.filter({ hasText: "Other entry only" }).waitFor();
    await page.getByRole("button", { name: "Entry 0", exact: true }).click();
    await started.promise;
    await page.getByRole("button", { name: "Entry 1", exact: true }).click();
    await pre.filter({ hasText: "Other entry only" }).waitFor();
    held.resolve({ data: { text: "Stale cancelled entry", characterOffset: 0, hasMore: false, nextCursor: "" } });
    await settle(page);
    assert.equal(await pre.textContent(), "Other entry only");
  } finally { held.resolve({ data: {} }); await browser.close(); }
});

test("OCT03 BUG149 task reward rename rejects occupied currency and preserves both amounts", { timeout: 30_000 }, async () => {
  const writes: Record<string, unknown>[] = [];
  const task = { publicId: "task00001", code: "synthetic-task", name: "Synthetic task", description: "", icon: "", translations: {}, refreshPeriod: "never", condition: { action: "view", objectType: "mod", metric: "count", target: 1, objectPublicId: "" }, rewards: { experience: 0, currencies: { gold: 7, diamond: 11 } }, status: "active" };
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/admin/tasks") return { data: { items: [task] } };
    if (path === "/api/v1/admin/economy/currencies") return { data: { items: ["gold", "diamond", "emerald"].map(code => ({ publicId: code, code, name: code, translations: {}, unit: "unit", precision: 0, status: "active" })) } };
    if (path === "/api/v1/admin/tasks/task00001" && method === "PUT") { writes.push(JSON.parse(body)); return { status: 409, code: "HTTP_409", error: "Controlled task conflict" }; }
  });
  try {
    const { page } = browser;
    await panel(page, "tasks", "progression");
    await page.getByText("Synthetic task", { exact: true }).click();
    const rewards = page.getByRole("heading", { name: "Rewards", exact: true }).locator("..");
    const gold = rewards.locator("select").first();
    assert.equal(await gold.locator('option[value="diamond"]').isDisabled(), true);
    await gold.evaluate(select => { (select as HTMLSelectElement).value = "diamond"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(await gold.inputValue(), "gold");
    const amounts = rewards.locator('input[type="number"]');
    assert.deepEqual(await amounts.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value)), ["0", "7", "11"]);
    if (await page.getByRole("alertdialog").count()) await page.getByRole("alertdialog").getByRole("button", { name: "Close", exact: true }).click();
    await gold.selectOption("emerald");
    await page.getByRole("button", { name: "Save", exact: true }).last().click();
    await page.getByText("This action conflicts with the current state. Reload and try again.", { exact: true }).waitFor();
    assert.deepEqual((writes[0].rewards as { currencies: Record<string, number> }).currencies, { emerald: 7, diamond: 11 });
    assert.deepEqual(await amounts.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value)), ["0", "11", "7"]);
  } finally { await browser.close(); }
});

const post = { id: "post00001", kind: "discussion", title: "Synthetic discussion", bodyMarkdown: "Synthetic post body", sourceLocale: "en-US", reviewStatus: "approved", canEdit: false, canResolve: false, authorName: "Synthetic author", resources: [], minecraftVersions: [], tags: [], coverUrl: "", createdAt: stamp, updatedAt: stamp };
const comment = (id: string, body: string) => ({ id, floorNumber: 1, depth: 0, body, deleted: false, author: { id: "other0001", username: "Other commenter", avatarUrl: "", onlineStatus: "hidden" }, reactions: {}, userReactions: [], childCount: 0, descendantCount: 0, heatScore: 0, hasMoreReplies: false, pinned: false, canEdit: false, canDelete: false, canPin: false, canReply: true, canReact: true, canReport: true, canWatch: false, createdAt: stamp, updatedAt: stamp, attachments: [] });
const comments = (items = [comment("comment01", "Synthetic comment body")]) => ({ items, total: items.length, target: { type: "community_post", key: "post00001", title: post.title, url: "/discussions/post00001" }, nextCursor: "", capabilities: { canCreate: true } });
const postReads: APIHandler = ({ path }) => {
  if (path === "/api/v1/community/posts/post00001") return { data: post };
  if (path === "/api/v1/projects/post00001/follow") return { data: { following: false, notificationsEnabled: false } };
  if (path === "/api/v1/review-locks/community_post/post00001") return { data: { locked: false, subscribed: false, canSubscribe: false } };
  if (path === "/api/v1/comment-targets/community_post/post00001/comments") return { data: comments() };
};

test("comment edits respect the Unicode budget without dropping the existing draft or its selection", async () => {
  const writes: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/stickers") {
      return { data: { locale: "en-US", packs: [{
        code: "test", name: "Test", stickers: [{ code: "leaf", name: "Leaf", imageURL: "/favicon.ico", mimeType: "image/png", width: 16, height: 16 }],
      }] } };
    }
    if (request.method === "POST" && request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      writes.push(JSON.parse(request.body).body);
      return { status: 202, data: { id: "budget01", status: "pending", moderation: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const form = editor.locator("xpath=ancestor::form[1]");
    const submit = form.getByRole("button", { name: "Comment", exact: true });
    const error = form.getByRole("alert").filter({ hasText: "10000" });
    const full = "a".repeat(9999) + "X";
    const selectFirst = () => editor.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(0, 1));
    const assertOriginal = async () => {
      assert.equal(await editor.inputValue(), full);
      assert.deepEqual(await editor.evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd]), [0, 1]);
    };
    await editor.fill(full);
    await selectFirst();
    await form.getByRole("button", { name: "Bold", exact: true }).click();
    await error.waitFor();
    await assertOriginal();
    await form.getByRole("button", { name: "Stickers", exact: true }).click();
    await form.getByRole("button", { name: "Leaf", exact: true }).click();
    await assertOriginal();

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: fixture.origin });
    await page.evaluate(text => navigator.clipboard.writeText(text), "b".repeat(30_000));
    await editor.press("ControlOrMeta+v");
    await assertOriginal();
    await editor.fill(full + "a");
    assert.equal(await editor.inputValue(), full + "a");
    assert.equal(await submit.isDisabled(), true);
    assert.equal(await form.getByRole("button", { name: "Preview", exact: true }).isDisabled(), true);
    assert.deepEqual(writes, []);

    const supplementary = "𠮷".repeat(9999);
    await editor.fill(supplementary);
    // Use the browser's composition path to commit the final emoji.
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.imeSetComposition", { text: "🌿", selectionStart: 2, selectionEnd: 2 });
      await session.send("Input.insertText", { text: "🌿" });
    } finally { await session.detach(); }
    const final = supplementary + "🌿";
    assert.equal(await editor.inputValue(), final);
    assert.equal(await submit.isEnabled(), true);
    assert.equal(await error.count(), 0);
    await submit.click();
    await page.getByText("The comment was submitted for review and will be public after approval.", { exact: true }).waitFor();
    assert.deepEqual(writes, [final]);
  } finally { await browser.close(); }
});

test("OCT03 LEGACY016 actual post and comment report buttons share reasons and unified POST", { timeout: 30_000 }, async () => {
  const reports: Array<Record<string, unknown>> = [];
  const reasonTypes: string[] = [];
  const browser = await controlled(request => {
    const { path, method, body, url } = request;
    if (path === "/api/v1/reports/reasons") { reasonTypes.push(url.searchParams.get("targetType") || ""); return { data: { items: [{ code: "spam", i18nKey: "reports.reasons.spam", requiresCustomText: false }] } }; }
    if (path === "/api/v1/reports" && method === "POST") { reports.push(JSON.parse(body)); return { data: { id: `report${reports.length}` } }; }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    await page.getByText("Synthetic comment body", { exact: true }).waitFor();
    for (const [index, type, id] of [[0, "discussion", "post00001"], [1, "comment", "comment01"]] as const) {
      await page.getByRole("button", { name: "Report", exact: true }).nth(index).click();
      const dialog = page.getByRole("dialog", { name: "Submit report", exact: true });
      await dialog.getByRole("combobox", { name: "Reason", exact: true }).selectOption("spam");
      await dialog.getByRole("button", { name: "Submit report", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(reports.at(-1)?.targetType, type);
      assert.equal(reports.at(-1)?.targetId, id);
      assert.equal(reports.at(-1)?.reasonCode, "spam");
    }
    assert.deepEqual(reasonTypes, ["discussion", "comment"]);
    assert.equal(reports.length, 2);
  } finally { await browser.close(); }
});

const mod = { id: "internal-only", uniqueId: "publicmod01", siteId: "synthetic-mod", primaryName: "Synthetic mod", secondaryName: "", abbreviation: "", summary: "Synthetic summary", modIds: [], defaultLocale: "en-US", localizations: [], environment: "both", primaryCategory: "technology", compatibilities: [], officialStatus: "official", sourceStatus: "open", license: "MIT", iconUrl: "", bodyMarkdown: "", searchKeywords: [], submissionMethod: "manual", reviewStatus: "approved", createdAt: stamp, updatedAt: stamp, tags: [], authors: [], links: [], relationshipGroups: [], galleryImages: [] };
test("OCT03 LEGACY018 FP047 canonical multi-folder retry and cookie actor clear private membership", { timeout: 30_000 }, async () => {
  let actorID = "test048u1";
  const writes: Array<Record<string, unknown>> = [];
  let membershipUnavailable = true;
  const newActorSummary = Promise.withResolvers<APIReply>();
  const newActorStarted = Promise.withResolvers<void>();
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actorID, username: actorID, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/mods") return { data: { items: [mod], total: 1 } };
    if (path === "/api/v1/users/me/favorite-collections") return { data: { items: ["first", "second", "third"].map(id => ({ id, name: `Collection ${id}`, isDefault: false, isPublic: false })), hasMore: false, nextCursor: "", limit: 50 } };
    if (path === "/api/v1/users/me/favorites/summary") {
      assert.equal((JSON.parse(body) as { entityType: string }).entityType, "mod");
      if (JSON.parse(body).collectionIds.length && membershipUnavailable) return { status: 503, error: "Membership unavailable" };
      if (actorID !== "test048u1") { newActorStarted.resolve(); return newActorSummary.promise; }
      return { data: { entityPublicIds: [mod.uniqueId], collectionIdsByEntity: { [mod.uniqueId]: ["first"] } } };
    }
    if (path === "/api/v1/users/me/favorites" && method === "PATCH") { writes.push(JSON.parse(body)); return writes.length === 1 ? { status: 503, error: "Controlled favorite save failure" } : { data: { saved: true, selected: true } }; }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods`);
    const favorite = page.getByRole("button", { name: "Favorited", exact: true });
    await page.getByRole("heading", { name: /Synthetic mod/ }).first().waitFor();
    await favorite.click();
    const dialog = page.getByRole("dialog", { name: "Choose collections", exact: true });
    await dialog.getByRole("alert").filter({ hasText:"Membership unavailable" }).waitFor();
    assert(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled());
    assert.equal(writes.length, 0);
    membershipUnavailable = false;
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    const initial = dialog.getByLabel("Collection first", { exact: true });
    await initial.waitFor();
    assert(await initial.isChecked());
    await initial.uncheck();
    await dialog.getByLabel("Collection second", { exact: true }).check();
    await dialog.getByLabel("Collection third", { exact: true }).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.getByRole("alert").filter({ hasText: "Controlled favorite save failure" }).waitFor();
    assert.equal(await dialog.getByLabel("Collection first", { exact: true }).isChecked(), false);
    assert.equal(await dialog.getByLabel("Collection second", { exact: true }).isChecked(), true);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(writes[0], { entityType: "mod", entityPublicId: "publicmod01", addCollectionIds: ["second", "third"], removeCollectionIds: ["first"] });
    assert.deepEqual(writes[1], writes[0]);
    actorID = "second-actor";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:second-actor" })));
    await newActorStarted.promise;
    assert.equal(await page.getByRole("button", { name: "Favorited", exact: true }).count(), 0, "previous account's private favorite set must clear before the second response");
    newActorSummary.resolve({ data: { entityPublicIds: [], collectionIdsByEntity: {} } });
  } finally { newActorSummary.resolve({ data: { entityPublicIds: [], collectionIdsByEntity: {} } }); await browser.close(); }
});

test("a restored comment editor can submit after its earlier upload was cancelled", { timeout: 30_000 }, async () => {
  const uploadStarted = Promise.withResolvers<void>();
  const upload = Promise.withResolvers<APIReply>();
  const writes: string[] = [];
  const browser = await controlled(request => {
    const { path, method, url, body } = request;
    if (path === "/api/v1/comment-targets/community_post/post00001/comments") {
      if (method === "POST") {
        const content = JSON.parse(body).body;
        writes.push(content);
        return { data: comment("comment02", content) };
      }
      return { data: { ...comments(), capabilities: { canCreate: url.searchParams.get("sort") !== "oldest" } } };
    }
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      uploadStarted.resolve();
      return upload.promise;
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const input = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const draft = "Keep this draft through the permission refresh";
    await input.fill(draft);
    await page.locator('input[type="file"]').first().setInputFiles({ name: "cancelled.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await uploadStarted.promise;
    const sort = page.getByRole("combobox", { name: "Sort", exact: true });
    await sort.selectOption("oldest");
    await page.getByText("This account does not have permission to comment.", { exact: true }).waitFor();
    await sort.selectOption("latest");
    await input.waitFor();
    assert.equal(await input.inputValue(), draft);
    upload.resolve({ data: { uploadRequired: false, file: { id: "cancelled.txt", originalName: "cancelled.txt", sizeBytes: 9, contentType: "text/plain" } } });
    assert.deepEqual(writes, []);
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.locator('[data-comment-id="comment02"]').waitFor();
    assert.deepEqual(writes, [draft]);
    assert.equal(await page.getByText("cancelled.txt", { exact: true }).count(), 0);
  } finally {
    upload.resolve({ status: 503, error: "Fixture closed" });
    await browser.close();
  }
});

test("OCT03 FP055 pending comment and reply preserve newly typed input; reaction guards same tick and actor scope", { timeout: 30_000 }, async () => {
  const submitted = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const reaction = Promise.withResolvers<APIReply>();
  const reacted = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<APIReply>();
  const replied = Promise.withResolvers<void>();
  const delayedReply = Promise.withResolvers<APIReply>();
  const delayedReplyStarted = Promise.withResolvers<void>();
  const attachmentReply = Promise.withResolvers<APIReply>();
  const attachmentReplyStarted = Promise.withResolvers<void>();
  const draftUpload = Promise.withResolvers<APIReply>();
  const draftUploadStarted = Promise.withResolvers<void>();
  const watch = Promise.withResolvers<APIReply>();
  const watched = Promise.withResolvers<void>();
  const oldSort = Promise.withResolvers<APIReply>();
  const oldSortStarted = Promise.withResolvers<void>();
  const writes: Array<{ body: string; parentId?: string; attachmentFileIds: string[] }> = [];
  let reactionWrites = 0;
  let watchWrites = 0;
  let actor = "test048u1";
  const browser = await controlled(request => {
    const { path, method, body, url } = request;
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/comment-targets/community_post/post00001/comments") {
      if (method === "POST") {
        const request = JSON.parse(body) as { body: string; parentId?: string; attachmentFileIds: string[] };
        writes.push(request);
        if (request.parentId) {
          if (request.body === "Matching text for separate replies") {
            delayedReplyStarted.resolve();
            return delayedReply.promise;
          }
          if (request.body === "Keep the next pending attachment") {
            attachmentReplyStarted.resolve();
            return attachmentReply.promise;
          }
          replied.resolve();
          return reply.promise;
        }
        if (writes.length > 2) return { data: comment("comment06", request.body) };
        started.resolve(); return submitted.promise;
      }
      assert.equal(url.searchParams.get("limit"), "20");
      if (url.searchParams.get("sort") === "oldest") { oldSortStarted.resolve(); return oldSort.promise; }
      if (url.searchParams.get("sort") === "hot") return { data: comments([comment("comment04", "Current hot ordering")]) };
      return { data: comments([{ ...comment("comment01", "Synthetic comment body"), reactions: { thumbs_up: 1 }, canWatch: true }]) };
    }
    if (path === "/api/v1/comments/comment01/reaction") { reactionWrites++; reacted.resolve(); return reaction.promise; }
    if (path === "/api/v1/comments/comment01/watch") { watchWrites++; watched.resolve(); return watch.promise; }
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      const upload = JSON.parse(body) as { originalName: string };
      if (upload.originalName === "pending-reply.txt") {
        draftUploadStarted.resolve();
        return draftUpload.promise;
      }
      return { data: { uploadRequired: false, file: { id: upload.originalName, originalName: upload.originalName, sizeBytes: 8, contentType: "text/plain" } } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const input = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const attachmentInput = page.locator('input[type="file"]').first();
    await attachmentInput.setInputFiles({ name: "submitted.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await page.getByText("submitted.txt", { exact: true }).waitFor();
    await input.fill("Submitted snapshot");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await started.promise;
    await input.fill("New unsent draft");
    await attachmentInput.setInputFiles({ name: "unsent.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await page.getByText("unsent.txt", { exact: true }).waitFor();
    submitted.resolve({ data: comment("comment02", "Submitted snapshot") });
    await page.getByText("Submitted snapshot", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "New unsent draft");
    assert.equal(writes[0].body, "Submitted snapshot");
    assert.deepEqual(writes[0].attachmentFileIds, ["submitted.txt"]);
    assert.equal(await page.getByText("submitted.txt", { exact: true }).count(), 0);
    assert.equal(await page.getByText("unsent.txt", { exact: true }).count(), 1);
    const parent = page.locator('[data-comment-id="comment01"]');
    await parent.getByRole("button", { name: "Reply", exact: true }).click();
    const replyForm = page.locator('form').filter({ has: page.getByText("Replying to Other commenter", { exact: true }) });
    const replyInput = replyForm.getByPlaceholder("Write a comment. Markdown is supported.");
    await replyInput.fill("Submitted reply snapshot");
    await replyForm.getByRole("button", { name: "Reply", exact: true }).click();
    await replied.promise;
    await replyInput.fill("New unsent reply");
    reply.resolve({ data: { ...comment("comment03", "Submitted reply snapshot"), parentId: "comment01", rootId: "comment01", depth: 1 } });
    await page.getByText("Submitted reply snapshot", { exact: true }).waitFor();
    assert.equal(await replyInput.inputValue(), "New unsent reply");
    assert.equal(writes[1].parentId, "comment01");
    await replyForm.getByRole("button", { name: "Cancel", exact: true }).click();
    await parent.getByRole("button", { name: "Reply", exact: true }).click();
    await replyInput.fill("Matching text for separate replies");
    await replyForm.getByRole("button", { name: "Reply", exact: true }).click();
    await delayedReplyStarted.promise;
    const nextParent = page.locator('[data-comment-id="comment02"]');
    await nextParent.getByRole("button", { name: "Reply", exact: true }).click();
    const nextInput = nextParent.getByPlaceholder("Write a comment. Markdown is supported.");
    await nextInput.fill("Matching text for separate replies");
    delayedReply.resolve({ data: { ...comment("comment07", "Matching text for separate replies"), parentId: "comment01", rootId: "comment01", depth: 1 } });
    await page.locator('[data-comment-id="comment07"]').waitFor();
    assert.equal(await nextInput.inputValue(), "Matching text for separate replies");
    await nextParent.getByRole("button", { name: "Cancel", exact: true }).click();
    await parent.getByRole("button", { name: "Reply", exact: true }).click();
    await replyInput.fill("Keep the next pending attachment");
    await replyForm.getByRole("button", { name: "Reply", exact: true }).click();
    await attachmentReplyStarted.promise;
    await replyForm.locator('input[type="file"]').setInputFiles({ name: "pending-reply.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await draftUploadStarted.promise;
    attachmentReply.resolve({ data: { ...comment("comment08", "Keep the next pending attachment"), parentId: "comment01", rootId: "comment01", depth: 1 } });
    await page.locator('[data-comment-id="comment08"]').waitFor();
    assert.equal(await replyInput.inputValue(), "Keep the next pending attachment");
    draftUpload.resolve({ data: { uploadRequired: false, file: { id: "pending-reply.txt", originalName: "pending-reply.txt", sizeBytes: 9, contentType: "text/plain" } } });
    await replyForm.getByRole("button", { name: "Reply", exact: true }).waitFor();
    await replyForm.getByText("pending-reply.txt", { exact: true }).waitFor();
    await replyForm.getByRole("button", { name: "Cancel", exact: true }).click();
    const thumb = page.getByRole("button", { name: "👍 1", exact: true });
    await thumb.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await reacted.promise;
    assert.equal(reactionWrites, 1, "same-tick native clicks share the in-flight mutation guard");
    await parent.getByRole("button", { name: "Watch", exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await watched.promise;
    assert.equal(watchWrites, 1);
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.getByText("New unsent draft", { exact: true }).waitFor();
    watch.resolve({ data: { active: true, mutedForever: false, unreadCount: 0, watchedReplies: 0 } });
    await parent.getByRole("button", { name: "Watching", exact: true }).waitFor();
    assert.equal(await page.getByText("New unsent draft", { exact: true }).count(), 1, "watch acknowledgement must preserve a concurrently published comment");
    actor = "second-commenter";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:second-commenter" })));
    await page.getByText("Submitted snapshot", { exact: true }).waitFor({ state: "detached" });
    await thumb.waitFor();
    reaction.resolve({ data: {} });
    await settle(page);
    assert.equal(await page.getByRole("button", { name: "👍 2", exact: true }).count(), 0, "the old actor's acknowledgement cannot update the new actor's list");
    assert.equal(await page.getByRole("button", { name: "Watching", exact: true }).count(), 0);
    await page.getByRole("combobox", { name: "Sort", exact: true }).selectOption("oldest");
    await oldSortStarted.promise;
    await page.getByRole("combobox", { name: "Sort", exact: true }).selectOption("hot");
    await page.getByText("Current hot ordering", { exact: true }).waitFor();
    oldSort.resolve({ data: comments([comment("comment05", "Late old ordering")]) });
    await settle(page);
    assert.equal(await page.getByText("Late old ordering", { exact: true }).count(), 0);
  } finally { submitted.resolve({ data: comment("comment02", "Submitted snapshot") }); reply.resolve({ data: comment("comment03", "Submitted reply snapshot") }); delayedReply.resolve({ data: comment("comment07", "Matching text for separate replies") }); attachmentReply.resolve({ data: comment("comment08", "Keep the next pending attachment") }); draftUpload.resolve({ status: 503, error: "Fixture closed" }); reaction.resolve({ data: {} }); watch.resolve({ data: {} }); oldSort.resolve({ data: comments([]) }); await browser.close(); }
});

const publicProfile = (name: string) => ({ id: "actor0001", username: name, status: "active", createdAt: stamp, followers: 1, following: 0, blocked: 0, isOwn: false, isFollowing: false, isBlocked: false, canBlock: false, canFollow: false, canMessage: false, avatarUrl: "", signature: "Synthetic public signature", profileBackgroundUrl: "", onlineStatus: "hidden" });

test("OCT03 FP047 public profile identity reload clears old actor's relationship snapshot", { timeout: 30_000 }, async () => {
  let actor = "test048u1";
  const delayed = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/users/actor0001/profile") {
      if (actor === "test048u1") return { data: { ...publicProfile("Public identity"), isFollowing: true } };
      started.resolve(); return delayed.promise;
    }
    if (path === "/api/v1/users/actor0001/player-profiles") return { data: { items: [] } };
    if (path === "/api/v1/users/actor0001/showcase") return { data: { claimedAuthors: [], developerProjects: [], editorProjects: [], uploads: [], posts: [], contributions: { year: 2026, from: stamp, to: stamp, total: 0, days: [], years: [2026], recentActivity: [], recentActivityTruncated: false } } };
    if (path === "/api/v1/users/actor0001/favorite-collections") return { data: { items: [], limit: 20, hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user/actor0001`);
    await page.getByRole("heading", { name: "Public identity", exact: true }).waitFor();
    await page.getByRole("button", { name: "Unfollow", exact: true }).waitFor();
    actor = "profile-second-actor";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:profile-second-actor" })));
    await started.promise;
    assert.equal(await page.getByRole("button", { name: "Unfollow", exact: true }).count(), 0);
    assert.equal(await page.getByRole("heading", { name: "Public identity", exact: true }).count(), 0);
    delayed.resolve({ data: publicProfile("Public identity") });
    await page.getByRole("heading", { name: "Public identity", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Unfollow", exact: true }).count(), 0);
  } finally { delayed.resolve({ data: publicProfile("Public identity") }); await browser.close(); }
});

test("OCT03 FP035 translation polling stops after90s and explicit refresh never submits another translation", { timeout: 30_000 }, async () => {
  let requests = 0;
  let contentReads = 0;
  let taskReads = 0;
  const browser = await controlled(({ path, method }) => {
    if (path === "/api/v1/tags/tag000001") return { data: { publicId: "tag000001", canonicalId: "synthetic:tag", registry: "minecraft:item", defaultLocale: "zh-CN", reviewStatus: "approved", localizations: [], members: [] } };
    if (path === "/api/v1/comment-targets/tag/tag000001/comments") return { data: { ...comments([]), target: { type: "tag", key: "tag000001", title: "Synthetic tag", url: "/mods-tag?publicId=tag000001" } } };
    if (path === "/api/v1/content/tag000001/translations" && method === "POST") { requests++; return { status: 202, data: { taskId: "task-one", status: "queued", countsTowardDailyTokenQuota: true } }; }
    if (path === "/api/v1/content/tag000001") {
      contentReads++;
      if (requests && !taskReads) return { status: 503, error: "Content read unavailable after translation was accepted" };
      return { data: { publicId: "tag000001", entityType: "tag", requestedLocale: "en-US", resolvedLocale: "zh-CN", defaultLocale: "zh-CN", resolution: "missing", available: [], editableLocales: [], translation: requests ? { status: "queued", taskId: "task-one", automatic: true, canRequest: true } : { status: "request_required", automatic: false, canRequest: true } } };
    }
    if (path === "/api/v1/content/translations/task-one") { taskReads++; return { data: { taskId: "task-one", status: "queued" } }; }
  });
  try {
    const { page } = browser;
    const initial = new Date("2026-10-03T01:00:00Z");
    await page.clock.install({ time: initial });
    await page.goto(`${fixture.origin}/mods-tag?publicId=tag000001`);
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await page.getByText("AI translation in progress · uses your daily token allowance", { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole("button", { name: "Translate", exact: true }).count(), 0);
    const firstTaskResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/content/translations/task-one");
    await page.clock.runFor(1801);
    await firstTaskResponse;
    assert.equal(taskReads, 1);
    await page.clock.setSystemTime(new Date(initial.getTime() + 90_001));
    await page.clock.runFor(1801);
    await page.getByRole("alert").filter({ hasText: "Automatic status checks stopped" }).waitFor();
    const stoppedReads = taskReads;
    await page.clock.runFor(10_000);
    assert.equal(taskReads, stoppedReads);
    const previousContentReads = contentReads;
    await page.getByRole("button", { name: "Refresh status", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Automatic status checks stopped" }).waitFor({ state: "detached" });
    assert.equal(contentReads, previousContentReads + 1);
    assert.equal(requests, 1, "refresh is a status GET, not a billable POST retry");
  } finally { await browser.close(); }
});

test("OCT03 FP035 network clears old account and locale payload while replacement is pending", { timeout: 30_000 }, async () => {
  let actor = "test048u1";
  let stage = 0;
  const actorPage = Promise.withResolvers<APIReply>();
  const actorStarted = Promise.withResolvers<void>();
  const localePage = Promise.withResolvers<APIReply>();
  const localeStarted = Promise.withResolvers<void>();
  const payload = (name: string) => ({ items: [{ id: "follower01", username: name, signature: "", avatarUrl: "" }], hasMore: false, nextCursor: "", limit: 24 });
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/users/actor0001/profile") return { data: publicProfile("Network owner") };
    if (path === "/api/v1/users/actor0001/followers") {
      assert.equal(url.searchParams.get("limit"), "24");
      if (stage === 0) return { data: payload("Previous viewer payload") };
      if (stage === 1) { actorStarted.resolve(); return actorPage.promise; }
      localeStarted.resolve(); return localePage.promise;
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user/actor0001/followers`);
    await page.getByText("Previous viewer payload", { exact: true }).waitFor();
    stage = 1; actor = "network-second-actor";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:network-second-actor" })));
    await actorStarted.promise;
    assert.equal(await page.getByText("Previous viewer payload", { exact: true }).count(), 0);
    actorPage.resolve({ data: payload("Second viewer payload") });
    await page.getByText("Second viewer payload", { exact: true }).waitFor();
    stage = 2;
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await localeStarted.promise;
    assert.equal(await page.getByText("Second viewer payload", { exact: true }).count(), 0);
    localePage.resolve({ data: payload("新语言受控结果") });
    await page.getByText("新语言受控结果", { exact: true }).waitFor();
  } finally { actorPage.resolve({ data: payload("Second viewer payload") }); localePage.resolve({ data: payload("新语言受控结果") }); await browser.close(); }
});

test("OCT03 FP061 export preview is bound to version and loader, busy modal retains focus and failed polling is visible", { timeout: 30_000 }, async () => {
  const firstPreview = Promise.withResolvers<APIReply>();
  const inspectStarted = Promise.withResolvers<void>();
  let inspections = 0;
  const automaticDownload = Promise.withResolvers<APIReply>();
  let downloads = 0;
  let creations = 0;
  let detailReads = 0;
  let history = false;
  let historyReads = 0;
  const item = { sourceProjectType: "mod", sourceProjectName: "Synthetic export mod", resultType: "exported", selectedFileName: "synthetic.jar" };
  const preview = (loader: string) => ({ previewId: `preview-${loader}`, previewHash: `hash-${loader}`, expiresAt: "2099-01-01T00:00:00Z", collectionId: "collection01", collectionName: "Synthetic collection", minecraftVersion: "1.21", loader, loaderVersion: "1.0", allowCompatibleOnly: false, reportVersion: 1, rebuildSource: "current_collection", collectionItemCount: 1, exportedModCount: 1, autoDependencyCount: 0, skippedItemCount: 0, failedItemCount: 0, items: [item] });
  const task = (status: string) => ({ id: "task-one", collectionId: "collection01", packName: "Synthetic historical pack", packVersion: "1.0", minecraftVersion: "1.21", loader: "fabric", loaderVersion: "1.0", allowCompatibleOnly: false, reportVersion: 1, status, collectionItemCount: 1, exportedModCount: 1, autoDependencyCount: 0, skippedItemCount: 0, failedItemCount: 0, finalFileCount: 1, fileSize: 128, createdAt: stamp });
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/users/me/favorite-collections") return { data: { items: [{ id: "collection01", name: "Synthetic collection", isPublic: false, isDefault: false }], limit: 20, hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/users/me/favorite-collections/collection01/items") return { data: { items: [], limit: 20, hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/users/me/favorite-collections/collection01/modpack-exports/preflight") {
      inspections++;
      const request = JSON.parse(body) as { minecraftVersion: string; loader: string };
      assert.equal(request.minecraftVersion, "1.21");
      if (inspections === 1) { assert.equal(request.loader, "neoforge"); inspectStarted.resolve(); return firstPreview.promise; }
      assert.equal(request.loader, "fabric"); return { data: preview("fabric") };
    }
    if (path === "/api/v1/users/me/favorite-collections/collection01/modpack-exports" && method === "POST") {
      creations++; const request = JSON.parse(body) as Record<string, unknown>;
      assert.equal(request.loader, "fabric"); assert.equal(request.previewId, "preview-fabric");
      return { data: { taskId: "task-one", status: "pending", preview: preview("fabric") } };
    }
    if (path === "/api/v1/users/me/modpack-exports/task-one/download") return ++downloads === 1 ? automaticDownload.promise : { data: "fixture archive" };
    if (path === "/api/v1/users/me/modpack-exports/task-one") {
      detailReads++;
      if (history) return { data: { task: task("ready"), items: [item], downloadAvailable: false } };
      if (detailReads === 1) return { status: 503, error: "First export receipt unavailable" };
      if (detailReads === 2) return { data: { task: task("pending"), items: [], downloadAvailable: false } };
      if (detailReads === 3) return { status: 503, error: "Controlled export status unavailable" };
      return { data: { task: task("ready"), items: [item], downloadAvailable: true } };
    }
    if (path === "/api/v1/users/me/modpack-exports" && ++historyReads === 1) return { status: 503, error: "First history read unavailable" };
    if (path === "/api/v1/users/me/modpack-exports") { history = true; return { data: { items: [task("ready")], limit: 30, hasMore: false, nextCursor: "" } }; }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user?section=favorites`);
    const trigger = page.getByRole("button", { name: "Export as Modrinth modpack", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Export Modrinth modpack", exact: true });
    await dialog.locator('button[aria-haspopup="dialog"]').click();
    await page.getByRole("dialog", { name: "Select Minecraft versions", exact: true }).getByRole("button", { name: /^1\.21\s/ }).click();
    await dialog.getByRole("button", { name: "Check compatibility", exact: true }).click();
    await inspectStarted.promise;
    assert.equal(await dialog.getByRole("button", { name: "Close", exact: true }).isDisabled(), true);
    await page.keyboard.press("Escape");
    assert.equal(await dialog.count(), 1);
    assert.equal(await dialog.evaluate(node => (node as HTMLDialogElement).open), true, "busy Escape must retain the native modal");
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => ({ inside: Boolean(document.querySelector("dialog[open]")?.contains(document.activeElement)), activeTag: document.activeElement?.tagName, nativeModalOpen: Boolean(document.querySelector("dialog[open]")) }));
    assert.equal(focus.inside, true, `busy modal focus: ${JSON.stringify(focus)}`);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true, "busy reverse Tab also remains in the dialog");
    firstPreview.resolve({ data: preview("neoforge") });
    await dialog.getByRole("button", { name: "Create modpack", exact: true }).waitFor();
    await dialog.locator('button[aria-haspopup="dialog"]').click();
    await page.getByRole("dialog", { name: "Select Minecraft versions", exact: true }).getByRole("button", { name: /^1\.21\.1\s/ }).click();
    assert.equal(await dialog.getByRole("button", { name: "Create modpack", exact: true }).count(), 0, "changing Minecraft version invalidates the previous preview");
    await dialog.locator('button[aria-haspopup="dialog"]').click();
    await page.getByRole("dialog", { name: "Select Minecraft versions", exact: true }).getByRole("button", { name: /^1\.21\s/ }).click();
    await dialog.getByRole("combobox", { name: "Mod loader", exact: true }).selectOption("fabric");
    assert.equal(await dialog.getByRole("button", { name: "Create modpack", exact: true }).count(), 0);
    assert.equal(creations, 0);
    await dialog.getByRole("button", { name: "Check compatibility", exact: true }).click();
    await dialog.getByRole("button", { name: "Create modpack", exact: true }).click();
    await dialog.getByText("First export receipt unavailable", { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Create modpack", exact: true }).count(), 0);
    await dialog.getByRole("button", { name: "Export history", exact: true }).click();
    await dialog.getByText("First history read unavailable", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Close", exact: true }).click(); await trigger.click();
    await dialog.getByText("Export task task-one is saved.", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    await dialog.getByText("Waiting", { exact: true }).waitFor();
    await dialog.getByText("Controlled export status unavailable", { exact: true }).waitFor();
    assert.equal(creations, 1);
    assert.equal(inspections, 2);
    const download = dialog.getByRole("button", { name: "Download .mrpack", exact: true });
    await download.waitFor();
    assert.equal(downloads, 0, "reopening a closed task must not resume an automatic download");
    assert.ok(await download.isEnabled());
    await download.click();
    assert(await download.isDisabled());
    assert.equal(await dialog.getByText("Controlled export status unavailable", { exact: true }).count(), 0);
    automaticDownload.resolve({ status: 503, error: "Controlled download failure" });
    const failure = dialog.getByText("The modpack download could not be started.", { exact: true });
    await failure.waitFor();
    const file = page.waitForEvent("download");
    await download.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    assert.match((await file).suggestedFilename(), /\.mrpack$/);
    await failure.waitFor({ state: "detached" });
    assert.equal(downloads, 2);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
    await trigger.click();
    await dialog.getByRole("button", { name: "Export history", exact: true }).click();
    await dialog.getByRole("button", { name: /Synthetic historical pack/, exact: false }).click();
    await dialog.getByText("Export ready", { exact: true }).waitFor();
    assert.equal(creations, 1, "opening a historical task only reads persisted results");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
  } finally { automaticDownload.resolve({ status: 503 }); firstPreview.resolve({ data: preview("neoforge") }); await browser.close(); }
});

test("a committed comment edit receipt preserves its author and advances the next edit version", { timeout: 30_000 }, async () => {
  const edits: Array<{ baseUpdatedAt: string; body: string }> = [];
  const versions = ["2026-10-03T01:01:00Z", "2026-10-03T01:02:00Z"];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: comments([{ ...comment("comment01", "Synthetic editable remark"), canEdit: true }]) };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      const edit = JSON.parse(request.body) as { baseUpdatedAt: string; body: string };
      edits.push(edit);
      return { data: { id: "comment01", body: edit.body, updatedAt: versions[edits.length - 1], detailsUnavailable: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const card = page.locator('[data-comment-id="comment01"]');
    for (const body of ["First saved remark", "Second saved remark"]) {
      page.once("dialog", dialog => dialog.accept(body));
      await card.getByRole("button", { name: "Edit", exact: true }).click();
      await card.getByText(body, { exact: true }).waitFor();
      await card.getByText("Other commenter", { exact: true }).first().waitFor();
    }
    assert.deepEqual(edits.map(edit => edit.baseUpdatedAt), [stamp, versions[0]]);
  } finally { await browser.close(); }
});

test("comment edits send the rendered version and require a new action after a conflict", async () => {
  const updatedAt = "2026-10-03T01:15:00Z";
  const latest = "Concurrent published edit";
  const writes: Array<{ body: string; baseUpdatedAt: string }> = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: comments([{ ...comment("comment01", "Initial published edit"), canEdit: true }]) };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      const payload = JSON.parse(request.body);
      writes.push(payload);
      return writes.length === 1
        ? { status: 409, code: "COMMENT_EDIT_CONFLICT", error: "Version changed", details: { body: latest, updatedAt, deleted: false } }
        : { data: { ...comment("comment01", payload.body), canEdit: true, updatedAt: "2026-10-03T01:30:00Z" } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const card = page.locator('[data-comment-id="comment01"]');
    const edit = card.getByRole("button", { name: "Edit", exact: true });
    page.once("dialog", dialog => dialog.accept("\u0085First proposal\u3000"));
    await edit.click();
    await card.getByText(latest, { exact: true }).waitFor();
    await page.getByText("The comment changed elsewhere. The latest content is loaded; review it and try again.", { exact: true }).waitFor();
    assert.deepEqual(writes, [{ body: "First proposal", baseUpdatedAt: stamp }]);
    const alerted = page.waitForEvent("dialog");
    const click = edit.click();
    const dialog = await alerted;
    const initial = dialog.defaultValue();
    await dialog.accept("Second proposal");
    await click;
    assert.equal(initial, latest);
    await card.getByText("Second proposal", { exact: true }).waitFor();
    assert.deepEqual(writes[1], { body: "Second proposal", baseUpdatedAt: updatedAt });
    assert.equal(writes.length, 2);
  } finally { await browser.close(); }
});

test("a failed edit from the first visible thread action retains the authorized user's draft", { timeout: 20_000 }, async () => {
  const original = "Original thread comment";
  const attempt = "First visible action draft";
  let writes = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comments/comment01/thread") {
      const { target, items } = comments([{ ...comment("comment01", original), canEdit: true }]);
      return { data: { target, items, focusId: "comment01", nextCursor: "", pathTruncated: false } };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      writes++;
      return { status: 503, code: "HTTP_503", error: "Temporary failure" };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    const initial = Promise.withResolvers<string>();
    page.once("dialog", async dialog => {
      const current = dialog.defaultValue();
      await dialog.accept(attempt);
      initial.resolve(current);
    });
    // Activate the real action as soon as the authorized thread renders.
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const card = document.querySelector('[data-comment-id="comment01"]');
        const action = Array.from(card?.querySelectorAll("button") ?? []).find(button => button.textContent?.trim() === "Edit" && !button.disabled);
        if (action) { observer.disconnect(); action.click(); }
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto(fixture.origin + "/comments/comment01");
    assert.equal(await initial.promise, original);
    await page.getByText("This service is temporarily unavailable. Try again later.", { exact: true }).waitFor();
    const next = page.waitForEvent("dialog");
    const click = page.locator('[data-comment-id="comment01"]').getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = await next;
    const retained = dialog.defaultValue();
    await dialog.dismiss();
    await click;
    assert.equal(retained, attempt);
    assert.equal(writes, 1);
  } finally { await browser.close(); }
});

test("a failed comment edit keeps the latest corrected draft for its original version", async () => {
  const original = "Published comment";
  const corrected = "Corrected comment draft";
  const writes: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: comments([{ ...comment("comment01", original), canEdit: true }]) };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      writes.push(JSON.parse(request.body).body);
      return writes.length === 1 ? { status: 503, code: "HTTP_503", error: "Temporary failure" }
        : { data: { ...comment("comment01", corrected), canEdit: true, updatedAt: "2026-10-03T01:01:00Z" } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const card = page.locator('[data-comment-id="comment01"]');
    const button = card.getByRole("button", { name: "Edit", exact: true });
    const tooLong = "a".repeat(10001);
    const edit = async (input: string) => {
      const prompted = page.waitForEvent("dialog");
      const click = button.click();
      const dialog = await prompted;
      const initial = dialog.defaultValue();
      await dialog.accept(input);
      await click;
      return initial;
    };
    assert.equal(await edit(tooLong), original);
    await page.getByText(/Comments can contain up to 10000/).waitFor();
    assert.deepEqual(writes, []);
    assert.equal(await edit(corrected), tooLong);
    await page.getByText("This service is temporarily unavailable. Try again later.", { exact: true }).waitFor();
    assert.equal(await edit(corrected), corrected);
    await card.getByText(corrected, { exact: true }).waitFor();
    assert.deepEqual(writes, [corrected, corrected]);
  } finally { await browser.close(); }
});

test("a committed comment deletion clears attachments, actions and loaded reply previews", { timeout: 30_000 }, async () => {
  const parentBody = "Deletion fixture parent";
  const childBody = "Reply stays visible";
  let deletes = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: { ...comments(), items: [
        { ...comment("comment01", parentBody), canDelete: true, canEdit: true, pinned: true, childCount: 1,
          attachments: [{ fileId: "testfile1", fileName: "fixture.txt", contentType: "text/plain", sizeBytes: 7, kind: "file", status: "ready", url: "/test-file" }] },
        { ...comment("comment02", childBody), parentId: "comment01", depth: 1, floorNumber: 2,
          parent: { id: "comment01", authorName: "Other commenter", bodySummary: parentBody, deleted: false } },
      ] } };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "DELETE") {
      deletes++;
      return { data: { deleted: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const parent = page.locator('[data-comment-id="comment01"]');
    const child = page.locator('[data-comment-id="comment02"]');
    await parent.getByRole("link", { name: /fixture\.txt/ }).waitFor();
    await child.getByRole("button", { name: new RegExp(parentBody) }).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await parent.getByRole("button", { name: "Delete", exact: true }).click();
    await parent.getByText(parentBody, { exact: true }).waitFor({ state: "detached" });
    assert.equal(await parent.getByRole("link", { name: /fixture\.txt/ }).count(), 0);
    assert.equal(await parent.getByRole("button", { name: "Edit", exact: true }).count(), 0);
    assert.equal(await child.getByRole("button", { name: new RegExp(parentBody) }).count(), 0);
    await child.getByText(childBody, { exact: true }).waitFor();
    assert.equal(deletes, 1);
  } finally { await browser.close(); }
});

test("comment submission receipts distinguish published, pending review and no longer visible", { timeout: 30_000 }, async () => {
  const statuses = ["published", "pending", "hidden"] as const;
  let writes = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments" && request.method === "POST") {
      const status = statuses[writes++];
      return status === "pending"
        ? { status: 202, data: { id: "receipt02", status, moderation: true } }
        : { status: status === "published" ? 201 : 200, data: { id: "receipt01", status, moderation: false, detailsUnavailable: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    for (const [index, message] of [
      "Comment published. Its details are temporarily unavailable.",
      "The comment was submitted for review and will be public after approval.",
      "This submission has already been processed. The comment is no longer visible.",
    ].entries()) {
      await editor.fill(`Synthetic submitted text ${index}`);
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      await page.getByText(message, { exact: true }).waitFor({ timeout: 6000 });
      assert.equal(await editor.inputValue(), "");
      assert.equal(await page.locator("[data-comment-id]").count(), 1);
      assert.equal(writes, index + 1);
    }
  } finally { await browser.close(); }
});

test("an unconfirmed comment response keeps the draft and its idempotency key for retry", { timeout: 30_000 }, async () => {
  const keys: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments" && request.method === "POST") {
      const { idempotencyKey } = JSON.parse(request.body) as { idempotencyKey: string };
      assert.ok(idempotencyKey);
      assert.equal(request.headers["idempotency-key"], idempotencyKey);
      keys.push(idempotencyKey);
      return { status: 200, data: keys.length === 1 ? { moderation: true } : { id: "receipt02", status: "pending", moderation: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const submit = page.getByRole("button", { name: "Comment", exact: true });
    await editor.fill("Synthetic retry draft");
    await submit.click();
    await page.getByText("The submission could not be confirmed. Your draft is still here. You can retry.", { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), "Synthetic retry draft");
    assert.equal(keys.length, 1);
    assert.equal(await page.locator("[data-comment-id]").count(), 1);
    await submit.click();
    await page.getByText("The comment was submitted for review and will be public after approval.", { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), "");
    assert.deepEqual(keys, [keys[0], keys[0]]);
    await editor.fill("Synthetic new submission");
    await submit.click();
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
    assert.equal(keys.length, 3);
    assert.notEqual(keys[2], keys[0]);
  } finally { await browser.close(); }
});

for (const purpose of ["comment", "report"] as const) test(`switching accounts cancels the open ${purpose} attachment batch`, { timeout: 20_000 }, async () => {
  let actorId = "account01";
  const firstTicket = Promise.withResolvers<APIReply>();
  const ticketPath = purpose === "comment" ? "/api/v1/users/me/oss/uploads/presign" : "/api/v1/reports/evidence/uploads";
  const requested: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/auth/me") return { data: { id: actorId, username: actorId, roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 } };
    if (request.path === "/api/v1/reports/reasons") return { data: { items: [{ code: "spam", i18nKey: "reports.reasons.spam", requiresCustomText: false }] } };
    if (request.path === ticketPath) {
      requested.push(JSON.parse(request.body).originalName);
      return firstTicket.promise;
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    await editor.waitFor();
    const names = ["first.txt", "second.txt"];
    if (purpose === "report") {
      // A native file selection can reach the newly opened dialog before a
      // second auth subscription has rendered. Select at its first open state.
      await page.evaluate(fileNames => {
        const observer = new MutationObserver(() => {
          const input = document.querySelector<HTMLInputElement>('dialog[open] input[type="file"]');
          if (!input) return;
          observer.disconnect();
          const transfer = new DataTransfer();
          for (const name of fileNames) transfer.items.add(new File(["synthetic " + name], name, { type: "text/plain" }));
          input.files = transfer.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
      }, names);
    }
    const [ticket] = await Promise.all([
      page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === ticketPath),
      purpose === "report"
        ? page.locator("article > header").getByRole("button", { name: "Report", exact: true }).click()
        : editor.locator("xpath=ancestor::form[1]").locator('input[type="file"]').setInputFiles(
          names.map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from("synthetic " + name) })),
        ),
    ]);
    assert.equal(ticket.postDataJSON().originalName, names[0]);
    if (purpose === "report") {
      const dialog = page.getByRole("dialog", { name: "Submit report", exact: true });
      await dialog.locator("fieldset:disabled").waitFor({ state: "attached" });
      const screenshot = process.env.MCMODS_REPORT_EVIDENCE_SCREENSHOT;
      if (screenshot) await dialog.screenshot({ path: screenshot });
    }
    const cancelled = page.waitForEvent("requestfailed", { predicate: req => req === ticket, timeout: 6000 });
    void cancelled.catch(() => {});
    actorId = "account02";
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:attachment-change" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    firstTicket.resolve({ data: { uploadRequired: false, file: { id: "fixture01", originalName: "first.txt", sizeBytes: 7 } } });
    await settle(page);
    await page.getByRole("link", { name: actorId, exact: true }).first().waitFor();
    if (purpose === "report") assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(requested, [names[0]]);
  } finally {
    firstTicket.resolve({ status: 503, error: "Fixture closed" });
    await browser.close();
  }
});

for (const collection of ["mods", "modpacks", "plugins"]) test(`the ${collection} gallery retires its upload batch when the editor switches accounts`, { timeout: 20_000 }, async () => {
  const ticketPath = "/api/v1/users/me/oss/uploads/presign";
  const held = Promise.withResolvers<APIReply>();
  const uploads: string[] = [];
  let actorId = "editor001";
  const browser = await controlled(({ path, body }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actorId, username: actorId, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/creator-roles") return { data: { items: [] } };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
    if (path === ticketPath) { uploads.push(JSON.parse(body).originalName); return held.promise; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/" + collection + "/new");
    if (collection !== "plugins") {
      const primary = page.getByRole("textbox", { name: /^Primary name/ });
      const summary = page.getByRole("textbox", { name: /^List summary|^Short summary|^Summary/ }).first();
      await primary.fill("𠮷".repeat(160));
      await summary.fill("😀".repeat(500));
      assert.equal(await primary.inputValue(), "𠮷".repeat(160));
      assert.equal(await summary.inputValue(), "😀".repeat(500));
    }
    const input = page.locator('input[type="file"][multiple][accept^="image/"]').first();
    const first = page.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
    await input.setInputFiles(["one", "two"].map(name => ({ name: name + ".png", mimeType: "image/png", buffer: Buffer.from("synthetic " + name) })));
    await first;
    const cancelled = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === ticketPath, timeout: 4000 });
    void cancelled.catch(() => {});
    actorId = "editor002";
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:gallery-fixture" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    held.resolve({ data: { uploadRequired: false, file: { id: "gallery01", originalName: "one.png" } } });
    await settle(page);
    assert.deepEqual(uploads, ["one.png"]);
  } finally { held.resolve({ status: 503, error: "Fixture closed" }); await browser.close(); }
});

test("community edits remove one unresolved resource and retire a pending save with its actor", { timeout: 20_000 }, async () => {
  const path = "/api/v1/community/posts/post00001";
  const held = Promise.withResolvers<APIReply>();
  const requests: { baseRevisionId: string; resources: { identifier: string }[] }[] = [];
  let actorId = "editor001";
  const browser = await controlled(request => {
    if (request.path === "/api/v1/auth/me") return { data: { id: actorId, username: actorId, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (request.path === path && request.method === "PUT") { requests.push(JSON.parse(request.body));
      return requests.length === 1 ? { status: 409, code: "COMMUNITY_POST_EDIT_CONFLICT", error: "Synthetic edit conflict" } : held.promise; }
    if (request.path === path) return { data: { ...post, publishedRevisionId: "published-before-edit", category: "help", projects: null, minecraftVersions: null,
      resources: ["fixture:first", "fixture:second"].map(identifier => ({ identifier, kind: "minecraft.item", unresolved: true })) } };
    if (request.path === "/api/v1/community/post-categories") return { data: { items: ["help"] } };
    if (request.path === "/api/v1/economy/currencies") return { data: { items: [] } };
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001/edit");
    const first = page.locator("div.flex.items-center.gap-3.p-3").filter({ has: page.locator("code", { hasText: "fixture:first" }) });
    await first.getByRole("button", { name: "Delete", exact: true }).click();
    assert.equal(await first.count(), 0);
    await page.locator("code", { hasText: "fixture:second" }).waitFor();
    const submit = page.getByRole("button", { name: "Submit", exact: true });
    await submit.click();
    await page.getByText(/This post changed after you opened the editor/).waitFor();
    assert.deepEqual(requests.map(item => item.baseRevisionId), ["published-before-edit"]);
    assert.equal(await first.count(), 0);
    assert.equal(await page.locator("code", { hasText: "fixture:second" }).count(), 1);
    const started = page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "PUT");
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await started;
    assert.deepEqual(requests.map(item => item.resources.map(resource => resource.identifier)), [["fixture:second"], ["fixture:second"]]);
    const cancelled = page.waitForEvent("requestfailed", { predicate: req => new URL(req.url()).pathname === path && req.method() === "PUT", timeout: 4000 });
    void cancelled.catch(() => {});
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    actorId = "editor002";
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:community-fixture" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    held.resolve({ data: { ...post, changeRequestId: "review001" } });
    await settle(page);
    assert.equal(new URL(page.url()).pathname, "/discussions/post00001/edit");
  } finally { held.resolve({ status: 503, error: "Fixture closed" }); await browser.close(); }
});

test("changing a community catalog query starts at its own first page", { timeout: 20_000 }, async () => {
  const queries: string[] = [];
  const browser = await controlled(({ path, url }) => {
    if (path !== "/api/v1/community/posts") return;
    const q = url.searchParams.get("q") || "", cursor = url.searchParams.get("cursor") || "";
    if (q) queries.push(cursor);
    return { data: { items: [{ ...post, minecraftVersions: null, projects: null, resources: null, title: q || (cursor ? "Second ordinary page" : "First ordinary page") }],
      categories: ["help"], nextCursor: cursor || q ? "" : "page-two", hasMore: !q && !cursor } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions");
    await page.getByRole("heading", { name: "First ordinary page", exact: true }).waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("heading", { name: "Second ordinary page", exact: true }).waitFor();
    const input = page.locator('main input[type="search"]').first();
    await input.fill("A new filter");
    await input.press("Enter");
    await page.getByRole("heading", { name: "A new filter", exact: true }).waitFor();
    assert.deepEqual(queries, [""]);
  } finally { await browser.close(); }
});

test("a concurrent pin reloads the deleted placeholder and only its owner's existing reaction can be withdrawn", { timeout: 30_000 }, async () => {
  const initial = { ...comment("comment01", "Before deletion"), canPin: true, reactions: { heart: 1, laugh: 1 }, userReactions: ["heart"] };
  let withdrawn = 0;
  const browser = await controlled(request => {
    const { path, method } = request;
    if (path === "/api/v1/auth/me") return { data: { id: "actor00001", username: "Reviewer", permissionVersion: 1, rbacVersion: 1, permissionRules: [{ code: "comment.react", allow: true, priority: 1 }], roleCodes: [] } };
    if (path === "/api/v1/comment-targets/community_post/post00001/comments") return { data: { ...comments(), items: [initial] } };
    if (path === "/api/v1/comments/comment01/pin" && method === "PUT") return { status: 409, code: "HTTP_409", error: "Comment changed" };
    if (path === "/api/v1/comments/comment01/thread") return { data: { focusId: initial.id, items: [{ ...initial, deleted: true, body: "", canPin: false, canReact: false, canReply: false, canReport: false }] } };
    if (path === "/api/v1/comments/comment01/reaction" && method === "DELETE") { withdrawn++; return { data: { active: false } }; }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    await page.getByRole("button", { name: "Pin", exact: true }).click();
    await page.getByText("This comment has been deleted.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Pin", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: /😄 1/ }).isDisabled(), true);
    const heart = page.getByRole("button", { name: /❤️ 1/ });
    await heart.click();
    await heart.waitFor({ state: "hidden" });
    assert.equal(withdrawn, 1);
  } finally { await browser.close(); }
});

test("independent comment reactions finish out of order and copying a branch can recover from denial", async () => {
  const first=Promise.withResolvers<APIReply>(), started=Promise.withResolvers<void>();
  const writes:string[]=[];
  const browser=await controlled(request=>{
    if(request.path.endsWith("/comment01/reaction")){
      const {reaction}=JSON.parse(request.body);writes.push(reaction);
      if(reaction==="thumbs_up"){started.resolve();return first.promise;}
      return {data:{}};
    }
    if(request.path==="/api/v1/comment-targets/community_post/post00001/comments")return {data:comments([{...comment("comment01","Independent reactions"),reactions:{thumbs_up:1,heart:1}}])};
    return postReads(request);
  });
  try {
    const {page}=browser;
    await page.addInitScript(()=>{let copies=0;Object.defineProperty(navigator,"clipboard",{value:{writeText:async()=>{if(!copies++)throw Error("Clipboard denied");}}});});
    await page.goto(fixture.origin+"/discussions/post00001");
    await page.getByRole("button",{name:"👍 1",exact:true}).click();await started.promise;
    await page.getByRole("button",{name:"❤️ 1",exact:true}).click();
    await page.getByRole("button",{name:"❤️ 2",exact:true}).waitFor();
    first.resolve({data:{}});
    await page.getByRole("button",{name:"👍 2",exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"❤️ 2",exact:true}).count(),1);
    assert.deepEqual(writes,["thumbs_up","heart"]);
    const share=page.getByRole("button",{name:"Share branch",exact:true});
    await share.click();
    await page.getByText("Copy failed. Please copy the text manually.",{exact:true}).waitFor();
    assert.equal(await page.getByText("Branch link copied.",{exact:true}).count(),0);
    await share.click();await page.getByText("Branch link copied.",{exact:true}).waitFor();
  } finally {first.resolve({data:{}});await browser.close();}
});
