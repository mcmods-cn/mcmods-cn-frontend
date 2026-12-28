import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start(({path}) => path.endsWith("/site/config")
  ? { data: { revision: 1, siteName: "MCMods", logoUrl: "" } } : { status: 404, error: "Missing" }));
after(() => fixture.close());

async function capture(page: Page, name: string) {
  const directory = process.env.MCMODS_EVIDENCE_DIRECTORY;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled" });
}

const user = { id: "example01", username: "Mapmaker", roleCodes: [], status: "active", email: "map@example.invalid", createdAt: "2026-11-01T00:00:00Z" };
const project = { uniqueId: "r3publicmod", siteId: "synthetic-published-mod", primaryName: "Copper Trails", summary: "Map new trails.", bodyMarkdown: "## Field guide", reviewStatus: "approved", primaryCategory: "utility", environment: "bothRequired", officialStatus: "active", sourceStatus: "open", updatedAt: user.createdAt, compatibilities: [], modIds: [], galleryImages: [], searchKeywords: [], tags: [], authors: [], relationshipGroups: [], links: [], localizations: [] };
const base: APIHandler = ({ path }) => {
  if (path.endsWith("/mods/" + project.siteId)) return { data: project };
  if (path.includes("/content/r3publicmod")) return { data: { resolvedLocale: "en-US", localization: { locale: "en-US", fields: { name: project.primaryName, contentMarkdown: project.bodyMarkdown, summary: project.summary } } } };
  if (path.endsWith("/favorites/summary")) return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
  if (path.includes("/comment-targets/")) return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
  if (path.includes("/content-metrics/")) return { data: { editCount: 1, createdAt: user.createdAt, editors: [], developers: [], recentEditors: [], tutorials: [], issues: [], discussions: [], news: [] } };
  if (path.endsWith("/follow")) return { data: { followed: false } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
  if (/\/(drafts|creators|creator-roles|skins|blueprints|mods)$/.test(path)) return { data: { items: [], total: 0, hasMore: false } };
};

for (const code of ["RECEIPT_ARCHIVED", "BALANCE_CHANGED"]) {
  test("M-380 M-383 " + code + " keeps currency and never synthesizes a new adjustment", async () => {
    const writes: Array<Record<string, unknown>> = [];
    let reads = 0, statusSaved = false;
    const b = await fixture.page(({path, method, body}) => {
      if (path.endsWith("/example01/card")) return { data: user };
      if (path.endsWith("/example01/permissions")) return { data: { ...user, roles: [], permissions: [], roleBindings: [], directPermissions: [] } };
      if (path.endsWith("/admin/users")) return { data: { items: [user], hasMore: false } };
      if (path.endsWith("/users/example01")) return statusSaved ? { status: 503, error: "Detail unavailable" } : { data: { user, rootPermissions: [], oauthProviders: [] } };
      if (path.endsWith("/example01/status")) { statusSaved = true; return { data: { status: "disabled" } }; }
      if (path.endsWith("/balances")) {
        if (method === "GET") return { data: { items: [{ publicId: "c1", code: "a", name: "Gold", balance: 120 }, { publicId: "c2", code: "b", name: "Silver", balance: ++reads === 1 ? 50 : 57 }] } };
        writes.push(JSON.parse(body));
        return { status: 409, code, error: "Reconcile" };
      }
    });
    try {
      const page = b.page;
      await page.goto(fixture.origin + "/admin?panel=users");
      await page.getByRole("button", { name: /Mapmaker/ }).first().click();
      const form = page.locator("dialog form:has(input[type=number])");
      await form.locator("select").first().selectOption("b");
      if (code === "RECEIPT_ARCHIVED") await form.locator("select").last().selectOption("adjust");
      await form.locator("[type=number]").fill(code === "RECEIPT_ARCHIVED" ? "7" : "137");
      await form.locator("input").last().fill("Controlled adjustment");
      page.once("dialog", d => d.dismiss());
      await page.keyboard.press("Escape");
      assert.equal(await form.locator("input").last().inputValue(), "Controlled adjustment");
      const status = page.locator("dialog section").filter({has: page.locator("select option[value=disabled]")}).last();
      await status.locator("select").selectOption("disabled");
      const reload = page.waitForResponse(r => r.url().endsWith("/users/example01") && r.status() === 503);
      await status.locator("button").click();
      await reload;
      assert.equal(await form.locator("input").last().inputValue(), "Controlled adjustment");
      await form.locator("[type=submit]").click();
      await page.locator("dialog strong").filter({ hasText: "57 b" }).waitFor();
      assert.equal(await form.locator("select").first().inputValue(), "b");
      assert.equal(await form.locator("[type=number]").inputValue(), "");
      if (code === "RECEIPT_ARCHIVED") assert.equal(await form.locator("input").last().inputValue(), "");
      assert.ok(await form.locator("[type=submit]").isDisabled());
      assert.deepEqual(writes.map(w => [w.currencyCode, w.amount]), [["b", code === "RECEIPT_ARCHIVED" ? 7 : 137]]);
      if (code === "RECEIPT_ARCHIVED") {
        const notice = page.getByRole("alertdialog");
        await notice.getByRole("button", { name: "Close" }).click();
        await form.scrollIntoViewIfNeeded();
        await capture(page, "balance-reconciled");
      }
    } finally { await b.close(); }
  });
}

test("M-382 M-391 tracks guard selection and retain a chosen user across cursors", async () => {
  const b = await fixture.page(({path, url}) => {
    if (path.endsWith("/role-tracks")) return { data: ["Alpha", "Beta"].map(name => ({ code: name.toLowerCase(), name, description: name, roles: [] })) };
    if (path.endsWith("/admin/users")) return { data: url.searchParams.has("cursor")
      ? { items: [{ ...user, id: "example02", username: "Scout" }], hasMore: false }
      : { items: [user], hasMore: true, nextCursor: "two" } };
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/admin?panel=role-tracks");
    const alpha = page.getByRole("button", { name: /Alpha/ });
    await alpha.click();
    await page.locator("main textarea").fill("Edited Alpha");
    await alpha.click();
    page.once("dialog", d => d.dismiss());
    await page.getByRole("button", { name: /Beta/ }).click();
    assert.equal(await page.locator("main textarea").inputValue(), "Edited Alpha");
    const users = page.locator("select[name=user]");
    await users.selectOption("example01");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await users.locator("option[value=example02]").waitFor({state: "attached"});
    assert.equal(await users.inputValue(), "example01");
    await capture(page, "role-tracks");
  } finally { await b.close(); }
});

test("M-384 the other form keeps its sticker destination after pack creation", async () => {
  const packs = [{ code: "original", sortOrder: 1, status: "active", stickers: [], translations: { "en-US": "Original" } }];
  const b = await fixture.page(({ path, method, body }) => {
    if (path.endsWith("/admin/stickers")) return { data: { locales: ["en-US"], packs, hasMore: false } };
    if (path.endsWith("/admin/sticker-packs") && method === "POST") {
      const pack = JSON.parse(body); packs.push({ ...pack, stickers: [] }); return { data: pack };
    }
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/admin?panel=stickers");
    const select = page.locator("[name=pack]");
    await select.selectOption("original");
    await page.locator("[name=stickerCode]").fill("existing-draft");
    const form = page.locator("form:has([name=packCode])");
    await form.locator("[name=packCode]").fill("newpack");
    await form.locator("input[lang]").fill("New pack");
    await form.locator("button[type=submit]").click();
    await select.locator("option[value=newpack]").waitFor({ state: "attached" });
    assert.equal(await select.inputValue(), "original");
  } finally { await b.close(); }
});

for (const route of ["skins", "blueprints"]) {
  test("M-385 " + route + " navigation prompts and restores only the current author's text", async () => {
    const b = await fixture.page(base);
    try {
      const {page} = b;
      await page.goto(fixture.origin + "/" + route + "/upload");
      const input = page.locator(route === "skins" ? "main textarea" : "main input[id]").first();
      await input.fill("My field notes");
      const prompt = page.waitForEvent("dialog");
      page.once("dialog", d => d.dismiss());
      await page.locator("main header a").first().click();
      assert.equal((await prompt).type(), "confirm");
      assert.equal(await input.inputValue(), "My field notes");
      page.once("dialog", d => d.accept());
      await page.reload();
      await page.getByRole("button", { name: "Use saved copy" }).first().click();
      assert.equal(await input.inputValue(), "My field notes");
    } finally { await b.close(); }
  });
}

for (const kind of ["authors", "teams", "modpacks"]) {
  test("M-406 reject ungranted " + kind + " before imports or forms", async () => {
    let imports = 0;
    const b = await fixture.page(request => {
      if (request.path.includes("/import")) imports++;
      return base(request);
    }, { role: "reader" });
    try {
      await b.page.goto(fixture.origin + "/" + kind + "/new");
      await b.page.locator("main").getByText(kind === "modpacks" ? /modpack.create/ : /creator.create/).waitFor();
      assert.equal(await b.page.locator("main input,main textarea").count(), 0);
      assert.equal(imports, 0);
    } finally { await b.close(); }
  });
}

for (const action of ["PUT", "DELETE"]) {
  test("M-386 M-387 M-410 preserve rating until " + action + " and retire stale values on read failure", async () => {
    let committed = false;
    const b = await fixture.page(request => {
      if (request.path.endsWith("/ratings/mod/r3publicmod")) {
        if (request.method === action) { committed = true; return { data: { updated: true } }; }
        if (committed) return { status: 503, error: "Read unavailable" };
        return { data: { targetType: "mod", targetId: project.uniqueId, ratingCount: 1, overallAverage: 3,
          myRating: { overallScore: 4, scores: {}, message: "Old review" }, heatScore: 0,
          engagement: { favorites: 0, comments: 0, views: 40, downloads: 0 }, dimensions: [], canRate: true, canViewReviews: true } };
      }
      return base(request);
    }, { role: "reader", colorScheme: action === "DELETE" ? "dark" : "light" });
    try {
      const {page} = b;
      await page.goto(fixture.origin + "/mods/" + project.siteId);
      await page.locator("#ratings button.button-primary").first().click();
      assert.equal(await page.locator('#ratings .tracking-wider[aria-hidden=true]').filter({hasText:"☆"}).count(), 1);
      const field = page.locator("dialog textarea");
      await field.fill("Updated review");
      page.once("dialog", dialog => dialog.dismiss());
      await page.keyboard.press("Escape");
      assert.equal(await field.inputValue(), "Updated review");
      if (action === "DELETE") page.once("dialog", d => d.accept());
      await page.locator("dialog").getByRole("button", { name: action === "DELETE" ? "Delete" : "Save", exact: true }).click();
      await page.getByRole("alert").getByRole("button", {name: "Retry"}).waitFor();
      assert.ok(committed);
      assert.equal(await page.locator("#ratings button.button-primary").count(), 0);
    } finally { await b.close(); }
  });
}

test("M-393 failed retention reads provide an in-panel retry", async () => {
  let reads = 0;
  const b = await fixture.page(({ path }) => {
    if (path.endsWith("/activity-logs/retention")) {
      reads++;
      return { status: reads === 1 ? 503 : 403, error: "Settings unavailable" };
    }
  });
  try {
    await b.page.goto(fixture.origin + "/admin?panel=activity-retention");
    const retry = b.page.locator(".admin-workspace").getByRole("alert").getByRole("button");
    await retry.click();
    await retry.waitFor();
    assert.equal(reads, 2);
  } finally { await b.close(); }
});

for (const width of [390, 1280, 1440]) {
  test("M-408 M-409 one project action and reachable dashboard disclosure at " + width, async () => {
    let storageReads = 0;
    const b = await fixture.page(request => {
      if (request.path.endsWith("/admin/dashboard")) {
        const trend = [52, 68, 76, 60, 72, 88, 83, 84, 98, 95, 102, 117, 113, 127].map((activeUsers, i) => ({
          date: new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10),
          activeUsers, views: activeUsers * 20, actions: activeUsers * 5, newUsers: 12, reviewSubmissions: 7,
        }));
        return { data: { cards: [], overview: { onlineUsers: 32, monthlyActiveUsers: 912, totalUsers: 1438, totalProjects: 587,
          approvedProjects: 563, pendingReviews: 24, viewsToday: 2540, actionsToday: 635, trend, updatedAt: new Date().toISOString(),
          oss: { sampledAt: user.createdAt, activeFiles: 982, storedBytes: 10354176, sourceBytes: 12354176,
            pendingScans: 3, quarantinedFiles: 2, uploadsToday: 19 } } } };
      }
      if (request.path.endsWith("/admin/infrastructure/oss-storage")) {
        storageReads++;
        return { data: { observedAt: user.createdAt, basis: "v2", issuedBytes: 512, pendingRawBytes: 1024,
          pendingDeletionBytes: 200, multipartCeilingBytes: 1048576, holdCount: 2, oldestRawDueAt: user.createdAt,
          locations: [{ locationId: "test-region", reservedBytes: 12354176, limitBytes: 33554432, providerBytes: null,
            untrackedBytes: null, sizeConflicts: 0, reconciledAt: null }] } };
      }
      if (request.path.endsWith("/admin/config/features")) return { data: { uploads: true } };
      return base(request);
    }, { viewport: { width, height: width === 390 ? 844 : width === 1280 ? 800 : 900 }, hasTouch: width === 390,
      isMobile: width === 390, colorScheme: width === 390 ? "dark" : "light", locale: width === 1280 ? "zh-CN" : "en-US",
      reducedMotion: width === 390 ? "reduce" : "no-preference" });
    try {
      const {page} = b;
      await page.goto(fixture.origin + "/mods/new");
      const submit = page.locator("main form button[type=submit]");
      await submit.first().waitFor();
      assert.equal(await submit.count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await capture(page, "editor-" + width);
      if (width === 390) {
        await page.setViewportSize({width:390, height:410});
        assert.equal(await page.locator(".editor-actions").evaluate(el => getComputedStyle(el).position), "static");
        await page.setViewportSize({width:390, height:844});
      }
      await page.goto(fixture.origin + "/admin");
      const disclosure = page.locator("main details.surface > summary").first();
      await disclosure.waitFor();
      assert.ok((await disclosure.boundingBox())!.height >= (width === 390 ? 44 : 36));
      await disclosure.press("Enter");
      await page.getByText(/uploads ·/).waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      await capture(page, "dashboard-" + width);
      assert.equal(storageReads, 0);
      await page.locator("main details > summary").filter({ hasText: /Capacity and reconciliation|按存储位置/ }).click();
      await page.getByText("test-region", { exact: true }).waitFor();
      assert.equal(storageReads, 1);
      assert.equal(await page.getByText(/Provider —|云端用量 —/).count(), 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (width === 1280) await capture(page, "storage-inventory");
    } finally { await b.close(); }
  });
}

test("M-392 no user lookup or quick adjustment without user.read", async () => {
  let queries = 0;
  const b = await fixture.page(({ path }) => {
    if (path.endsWith("/auth/me")) return { data: { ...user, permissionVersion: 1, rbacVersion: 1,
      permissionRules: ["admin.access", "permission.read", "permission.write"].map(code => ({ code, priority: 100, allow: true })) } };
    if (path.endsWith("/role-tracks")) return { data: [] };
    if (path.endsWith("/admin/users")) queries++;
  });
  try {
    const { page } = b;
    await page.goto(fixture.origin + "/admin?panel=role-tracks");
    await page.locator(".admin-workspace textarea").waitFor();
    assert.equal(await page.locator("select[name=user]").count(), 0);
    assert.equal(queries, 0);
  } finally { await b.close(); }
});

test("M-393 crawler histories retry independently from an edited configuration", async () => {
  let settings = 0, reads = 0;
  const b = await fixture.page(({ path }) => {
    if (path.endsWith("/admin/seed-crawler")) {
      settings++;
      return { data: { config: { revision: 7, enabled: false, targetLocales: [], projectTypes: ["mod"], batchSize: 10, dailyLimit: 25,
        minimumDownloads: 100, intervalSeconds: 3600, maxConcurrency: 1, aiDailyTokenBudget: 0, autoSubmitReview: false } } };
    }
    if (path.endsWith("/candidates") && ++reads === 1) return { status: 503, error: "Unable to fetch history" };
    if (path.includes("/admin/seed-crawler/")) return { data: { items: [], limit: 30, hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = b;
    await page.goto(fixture.origin + "/admin?panel=seed-crawler");
    const input = page.locator("main form input[type=number]").first();
    await input.fill("12");
    const retry = page.locator("main [role=alert] button").first();
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    assert.equal(await input.inputValue(), "12");
    assert.deepEqual([settings, reads], [1, 2]);
  } finally { await b.close(); }
});

test("M-396 an advancing log cursor may catch up once but a 429 cannot repeat every 100 ms", async () => {
  let calls = 0;
  const b = await fixture.page(({ path }) => {
    if (!path.endsWith("/admin/runtime-logs")) return;
    if (++calls > 1) return { status: 429, retryAfter: 30, error: "Slow down" };
    return { data: { instanceId: "i", bootId: "b", lastId: 3, oldestId: 3, hasMore: true, resetNeeded: false, items: [
      { id: 3, createdAt: user.createdAt, level: "info", line: "Entry" },
    ] } };
  });
  try {
    const {page} = b;
    const rate = page.waitForResponse(response => response.status() === 429);
    await page.goto(fixture.origin + "/admin?panel=logs-system");
    await rate;
    await page.waitForTimeout(550);
    assert.equal(calls, 2);
  } finally { await b.close(); }
});

test("M-404 version and loader changes must be added or explicitly cleared before save", async () => {
  let writes = 0;
  const b = await fixture.page(({ path, method }) => {
    if (path.endsWith("/config/minecraft-versions")) {
      if (method === "PUT") writes++;
      return { data: { versions: [], loaders: [{ code: "fabric", name: "Fabric", versions: [] }] } };
    }
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/admin?panel=minecraft-versions");
    const save = page.getByRole("button", { name: "Save", exact: true });
    const loader = page.locator("input[name=loaderCode]");
    await loader.fill("Fabric");
    assert.ok(await save.isDisabled());
    await loader.locator("xpath=../..").getByRole("button", { name: /Create/ }).click();
    assert.equal(await loader.getAttribute("aria-invalid"), "true");
    await page.locator("main [role=status]").getByRole("button", { name: "Clear", exact: true }).click();
    assert.ok(await save.isEnabled());
    assert.equal(writes, 0);
  } finally { await b.close(); }
});

test("M-402 a failed named creator draft blocks the visible form until an explicit choice", async () => {
  let writes = 0;
  const b = await fixture.page(req => {
    if (req.path.includes("/users/me/drafts/")) return { status: 503, error: "Interrupted" };
    if (req.path.endsWith("/creators") && req.method === "POST") writes++;
    return base(req);
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/authors/new?draft=draft0001");
    const resume = page.getByRole("button", {name: "Continue with published version"});
    await resume.waitFor();
    const submit = page.locator("main form button[type=submit]").last();
    assert.ok(await submit.isDisabled());
    await resume.click();
    await resume.waitFor({state:"hidden"});
    assert.equal(writes, 0);
    assert.ok(await submit.isEnabled());
  } finally { await b.close(); }
});

test("M-394 denial keeps copyable text, retry verifies the partner and a late send cannot label newer text", { timeout: 25000 }, async () => {
  const keys: string[] = [];
  let profiles = 0;
  const gate = Promise.withResolvers<void>();
  const accepted = Promise.withResolvers<void>();
  const chat = { id: "conv00001", partnerId: "peer00001", username: "Partner", lastMessage: "Hello", unreadCount: 0, avatarUrl: "", onlineStatus: "offline", canMessage: true };
  const b = await fixture.page(async ({ path, method, body, headers }) => {
    if (path.endsWith("/profile")) {
      profiles++;
      return { data: { ...user, id: chat.partnerId, canMessage: true } };
    }
    if (path.endsWith("/messages/conversations")) return { data: { items: [chat], hasMore: false } };
    if (path.endsWith("/presence") || path.endsWith("/read")) return { data: {} };
    if (path.endsWith("/conv00001") && method === "POST") {
      keys.push(headers["idempotency-key"]);
      if (keys.length === 1) return { status: 403, error: "Permission unavailable" };
      accepted.resolve();
      await gate.promise;
      return { data: { message: { id: "m1", conversationId: chat.id, body: JSON.parse(body).body, senderId: "test048u1", recipientId: chat.partnerId, createdAt: user.createdAt } } };
    }
    if (path.endsWith("/notifications") || path.endsWith("/conv00001")) return { data: { items: [], hasMore: false, limit: 30 } };
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/messages?tab=chats");
    await page.getByRole("button", { name: /Partner/ }).first().click();
    const text = page.getByPlaceholder("Write a private message");
    await text.fill("Letter A");
    const send = page.getByRole("button", {name: "Send", exact: true});
    await send.click();
    const denied = page.locator("textarea[readonly]");
    await denied.waitFor();
    assert.equal(await denied.inputValue(), "Letter A");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await send.click();
    await accepted.promise;
    await text.fill("Letter B");
    gate.resolve();
    await page.getByText("Letter A", {exact: true}).first().waitFor();
    assert.equal(await text.inputValue(), "Letter B");
    assert.equal(await page.getByText("Sent", {exact:true}).count(), 0);
    assert.ok(profiles > 1);
    assert.equal(keys.length, 2);
    assert.ok(keys[0] && keys[0] === keys[1]);
  } finally { gate.resolve(); await b.close(); }
});

const blueprint = {
  id: "synthbp02", title: "Beacon", description: "On the hill", sourceFormat: "nbt",
  status: "ready", size: [1, 1, 1], blockCount: 1, paletteCount: 1, materials: [], requiredMods: [],
  uploader: user, variants: [{ id: "variant01", originalName: "test.nbt", format: "nbt", status: "ready", sizeBytes: 1024 }],
  assetRevisions: [], canEdit: true, renderAvailable: false, publishedRevisionId: "rev001",
};
const blueprintBase: APIHandler = req => {
  if (req.path.endsWith("/synthbp02/content")) return {data:{defaultLocale:"en-US", resolvedLocale:"en-US", available: [
    { locale: "en-US", fields: {name: "Beacon", summary: "", contentMarkdown:"On the hill"}, editable: true, reviewStatus: "approved", provenance: "human" },
  ]}};
  if (req.path.includes("/synthbp02/") && req.path.includes("applications")) return { data: { items: [] } };
  return base(req);
};

test("M-397 M-398 M-412 one retry through reconciliation, unknown progress, then terminal 404", { timeout: 25000 }, async () => {
  let reads = 0, writes = 0;
  const b = await fixture.page(req => {
    if (req.path.endsWith("/synthbp02/retry")) { writes++; return { data: { status: "queued" } }; }
    if (req.path.endsWith("/blueprints/synthbp02")) {
      if (++reads > 2) return {status:404,error:"No longer visible"};
      return {data:{...blueprint, status: reads === 1 ? "failed" : "queued", variants: []}};
    }
    return blueprintBase(req);
  }, { reducedMotion: "reduce" });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/blueprints/synthbp02");
    const retry = page.locator("main section button.button-primary").first();
    await retry.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    const bar = page.getByRole("progressbar");
    await bar.waitFor();
    assert.ok(await bar.getAttribute("aria-label"));
    assert.equal(await bar.getAttribute("aria-valuenow"), null);
    assert.equal(writes, 1);
    await bar.waitFor({state:"hidden", timeout: 9000});
    await page.waitForTimeout(3250);
    assert.equal(reads, 3);
  } finally { await b.close(); }
});

test("M-381 a blueprint ticket never takes over the current tab and expires in place", async () => {
  let calls = 0;
  const b = await fixture.page(req => {
    if (req.path.endsWith("/blueprints/synthbp02")) return {data:blueprint};
    if (req.path.endsWith("/variant01/download")) return { data: { url: ++calls === 1
      ? "https://unapproved.invalid/" : "https://oss.mcmods.cn/beacon?a=A%2FB&b=x+y", expiresAt: new Date(Date.now() + 1800).toISOString() } };
    return blueprintBase(req);
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/blueprints/synthbp02");
    const download = page.getByRole("button", { name: "Download", exact: true }).first();
    await download.click();
    await page.locator("main aside [role=alert]").first().waitFor();
    assert.equal(await page.locator('a[href*="unapproved"]').count(), 0);
    await download.click();
    const link = page.locator('a[download="test.nbt"]');
    assert.equal(await link.getAttribute("href"), "https://oss.mcmods.cn/beacon?a=A%2FB&b=x+y");
    await link.waitFor({state:"detached"});
    assert.ok(page.url().endsWith("/blueprints/synthbp02"));
  } finally { await b.close(); }
});

test("M-405 same translation key survives Back during a pending locale save", async () => {
  const b = await fixture.page(base);
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/admin?panel=i18n&lang=en-US&q=common.save");
    const english = page.locator('textarea[name="common.save"][lang="en-US"]');
    await english.waitFor();
    await page.locator('[role=tab] span[lang="zh-CN"]').first().click();
    const chinese = page.locator('textarea[name="common.save"][lang="zh-CN"]');
    await chinese.fill("保存本次修改");
    await page.goBack();
    await english.fill("Save changes now");
    await page.waitForFunction(() => {
      const saved = JSON.parse(localStorage.getItem("mcmods-i18n-edit-version") || "{}").values;
      return saved?.["en-US"]?.["common.save"] === "Save changes now" && saved?.["zh-CN"]?.["common.save"] === "保存本次修改";
    }, undefined, {timeout: 6000});
  } finally { await b.close(); }
});

test("M-389 selecting more gallery files keeps failed rows retryable independently", async () => {
  const names: string[] = [];
  const b = await fixture.page(req => {
    if (req.path.endsWith("/oss/uploads/presign")) {
      names.push(JSON.parse(req.body).originalName);
      return { status: 422, code: "OSS_RASTER_INVALID", error: "Invalid" };
    }
    return base(req);
  });
  try {
    const {page} = b;
    await page.goto(fixture.origin + "/mods/new");
    const input = page.locator('input[type="file"][multiple][accept^="image/"]').first();
    const row = (name: string) => page.locator("li").filter({ hasText: name }).getByRole("button", { name: "Retry", exact: true });
    for (const name of ["one.png", "two.png"]) {
      await input.setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from("sample " + name) });
      await row(name).waitFor();
    }
    await row("one.png").click();
    await page.getByRole("button", { name: "Delete one.png" }).click();
    await row("one.png").waitFor({ state: "detached" });
    assert.ok(await row("two.png").isVisible());
    assert.deepEqual(names, ["one.png", "two.png", "one.png"]);
  } finally { await b.close(); }
});

test("F05 a notification collision writes only the chosen canonical translation using the observed version", async () => {
  const translations = { en_US: { title: "Replacement", body: "New body" }, "en-US": { title: "Existing", body: "Old body" } };
  const choice = { code: "sample_notice", version: 12, translations: { "en-US": translations.en_US } };
  const writes: unknown[] = [];
  const b = await fixture.page(req => {
    if (req.path.endsWith("/config/notifications")) {
      if (req.method === "GET") return { status: 409, code: "TEMPLATE_LOCALE_CONFLICT", error: "Choose", details: { ...choice, locale: "en-US", translations } };
      writes.push(JSON.parse(req.body));
      return { data: { templates: [{ ...choice, version: 13 }] } };
    }
    return base(req);
  });
  try {
    await b.page.goto(fixture.origin + "/admin?panel=notification-templates");
    await b.page.getByRole("button", { name: "Save · en_US" }).click();
    assert.equal(await b.page.locator('input[name="targetTitle"][lang="en-US"]').inputValue(), "Replacement");
    assert.deepEqual(writes, [{ templates: [choice] }]);
  } finally { await b.close(); }
});

test("F05 reconcile stale level thresholds explicitly before resubmitting on the observed version", async () => {
  const writes: { version: number; levelThresholds: number[] }[] = [];
  let current = { roleTrackCode: "levels", levelThresholds: [3, 8], version: 1 };
  const b = await fixture.page(req => {
    if (req.path.endsWith("/role-tracks")) return { data: [{ code: "levels", name: "Builder", roles: ["maker", "expert"] }] };
    if (req.path.endsWith("/levels/config")) {
      if (req.method === "GET") return { data: current };
      writes.push(JSON.parse(req.body));
      if (writes.length === 1) {
        current = { ...current, levelThresholds: [5, 8], version: 2 };
        return { status: 409, code: "LEVEL_CONFIG_CHANGED", error: "Changed", details: { current } };
      }
      return { data: { ...current, levelThresholds: [5, 19], version: 3 } };
    }
    return base(req);
  });
  try {
    const { page } = b;
    await page.goto(fixture.origin + "/admin?panel=level-config");
    await page.getByRole("spinbutton").last().fill("19");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    const apply = page.getByRole("button", { name: "Apply my edits" });
    await apply.waitFor();
    assert.ok(await save.isDisabled());
    await apply.click();
    assert.equal(await page.getByRole("spinbutton").first().inputValue(), "5");
    const saved = page.waitForResponse(r => r.url().endsWith("/levels/config") && r.request().method() === "PUT" && r.status() === 200);
    await save.click();
    await saved;
    assert.deepEqual(writes.map(w => [w.version, w.levelThresholds]), [[1, [3, 19]], [2, [5, 19]]]);
  } finally { await b.close(); }
});
