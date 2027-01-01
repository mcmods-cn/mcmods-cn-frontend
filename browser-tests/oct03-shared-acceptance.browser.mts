import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIReply } from "./fixture.mts";

// Actual standalone production pages; only the declared project API transport
// is deterministic. These assertions do not establish server authorization,
// database persistence, paid provider availability or translation quality.
const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });
async function panel(page: Page, name: string, group: string) {
  await page.goto(`${fixture.origin}/admin`);
  await page.locator('[data-admin-group="workbench"]').waitFor();
  if (await page.locator(`[data-admin-panel="${name}"]`).count() === 0) await page.locator(`[data-admin-group="${group}"]`).click();
  await page.locator(`[data-admin-panel="${name}"]`).click();
}
async function changeLanguage(page: Page, locale: "zh-CN" | "en-US") {
  await page.evaluate(() => {
    if (Reflect.has(window, "oct03LocaleObservations")) return;
    const events: Array<{ eventValue: string | null; cookieLocale?: string }> = [];
    Reflect.set(window, "oct03LocaleObservations", events);
    window.addEventListener("storage", event => { if (event.key === "mcmods-ui-locale-sync") events.push({ eventValue: event.newValue, cookieLocale: document.cookie.match(/(?:^|; )mcmods-ui-locale=([^;]+)/)?.[1] }); });
  });
  const currentLocale = await page.evaluate(() => document.documentElement.lang);
  const languagePage = await page.context().newPage();
  try {
    await languagePage.goto(`${fixture.origin}/login`);
    // Observe a real client state transition before changing the SSR-rendered
    // selector, so an action before React hydration cannot be mistaken for a
    // language-sync failure.
    await languagePage.getByRole("tab", { name: /^(Register|注册)$/, exact: true }).click();
    await languagePage.getByRole("textbox", { name: /^(Username|用户名)$/ }).waitFor();
    await languagePage.waitForFunction(locale => document.documentElement.lang === locale, currentLocale);
    await languagePage.getByRole("combobox", { name: /^(Language|语言)$/, exact: true }).selectOption(locale);
    await languagePage.waitForFunction(locale => document.documentElement.lang === locale, locale);
    await page.waitForFunction(locale => document.documentElement.lang === locale, locale).catch(async error => { console.error("Locale sync diagnostic", { requested: locale, source: await languagePage.evaluate(() => document.documentElement.lang), target: await page.evaluate(() => document.documentElement.lang), url: page.url(), observed: await page.evaluate(() => Reflect.get(window, "oct03LocaleObservations")), cookieLocale: await page.evaluate(() => document.cookie.match(/(?:^|; )mcmods-ui-locale=([^;]+)/)?.[1]) }); throw error; });
  } finally { await languagePage.close(); }
}
async function closeNotice(page: Page) {
  const notice = page.getByRole("alertdialog");
  if (await notice.count()) await notice.getByRole("button", { name: /^(Close|关闭)$/, exact: true }).click();
}
function actor(id: string, permissions: string[] = ["*"]) {
  return { id, username: `Actor ${id}`, email: `${id}@example.invalid`, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: permissions.map(code => ({ code, allow: true, priority: 100 })) };
}
const oss = (bucket: string) => ({ enabled: false, region: "cn-beijing", endpoint: "https://oss-cn-beijing.aliyuncs.com", publicEndpoint: "", bucket, accessKeyId: "", prefix: "fixture", useCName: false, downloadUrlTtlMinutes: 10, downloadUrlMode: "oss_presigned", allowedExtensions: [".png"], hasAccessKeySecret: false, hasSecurityToken: false });

function logReply(id: number, text: string, resetNeeded = false): APIReply {
  return { data: { items: [{ id, createdAt: "2026-10-03T00:00:00Z", level: "info", line: text }], lastId: id, oldestId: id, resetNeeded } };
}
test("OCT03 FS030 slow runtime polling is serial and stale filters cannot publish or reschedule", { timeout: 30_000 }, async () => {
  const initialStarted = Promise.withResolvers<void>();
  const initialRelease = Promise.withResolvers<void>();
  const initialFinished = Promise.withResolvers<void>();
  let reads = 0;
  const requests: Array<{ query: string; after: string | null }> = [];
  const browser = await fixture.page(async ({ path, url }) => {
    if (path === "/api/v1/admin/runtime-logs") {
      reads++;
      requests.push({ query: url.searchParams.get("q") ?? "", after: url.searchParams.get("afterId") });
      if (reads === 1) {
        initialStarted.resolve(); await initialRelease.promise; initialFinished.resolve();
        return logReply(99, "OLD FILTER MUST NOT RETURN");
      }
      if (reads === 2) return logReply(7, "CURRENT FILTER ENTRY");
      return { data: { items: [
        { id: 7, createdAt: "2026-10-03T00:00:00Z", level: "info", line: "CURRENT FILTER ENTRY" },
        { id: 8, createdAt: "2026-10-03T00:00:01Z", level: "info", line: "CURSOR RESPONSE CONSUMED" },
      ], lastId: 8, oldestId: 7, resetNeeded: false } };
    }
  });
  try {
    const { page } = browser;
    await page.clock.install();
    await panel(page, "logs-system", "logs");
    await page.clock.runFor(350);
    await initialStarted.promise;
    await page.clock.fastForward(20_000);
    assert.equal(reads, 1, "a still-pending response must not overlap recurring polls");
    await page.locator('input[name="query"]').fill("current");
    await page.clock.runFor(350);
    await page.getByRole("log").locator("div").filter({ hasText: "CURRENT FILTER ENTRY" }).waitFor();
    initialRelease.resolve(); await initialFinished.promise;
    await page.clock.runFor(100);
    assert.equal(await page.getByText("OLD FILTER MUST NOT RETURN", { exact: false }).count(), 0);
    const continuationResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/v1/admin/runtime-logs" && url.searchParams.get("q") === "current" && url.searchParams.get("afterId") === "7";
    });
    await page.clock.runFor(2600);
    await (await continuationResponse).finished();
    // The previous line remains visible while native transport catches up to
    // the virtual timer. A new marker proves this exact cursor response was
    // actually consumed by React before checking overlap and cleanup.
    await page.getByRole("log").locator("div").filter({ hasText: "CURSOR RESPONSE CONSUMED" }).waitFor();
    assert.deepEqual(requests.slice(0, 3), [{ query: "", after: null }, { query: "current", after: null }, { query: "current", after: "7" }]);
    assert.equal(await page.getByRole("log").locator("div").filter({ hasText: "CURRENT FILTER ENTRY" }).count(), 1, "cursor overlap must deduplicate the visible record");
    await page.locator('[data-admin-panel="overview"]').click();
    await page.getByRole("log").waitFor({ state: "detached" });
    const stoppedAt = reads;
    await page.clock.fastForward(20_000);
    assert.equal(reads, stoppedAt, "unmount must cancel future polling");
  } finally { initialRelease.resolve(); await browser.close(); }
});

test("OCT03 FS023 pack and sticker failures retain state, freeze duplicate writes and retry explicitly", { timeout: 30_000 }, async () => {
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let packStatus = "active";
  let stickerStatus = "active";
  let writes = 0;
  let reads = 0;
  let failDelete = true;
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path === "/api/v1/admin/stickers") {
      reads++;
      return { data: { locales: ["en-US"], packs: [{ code: "fixture", status: packStatus, sortOrder: 0, translations: { "en-US": "Synthetic pack" }, stickers: [{ code: "wave", status: stickerStatus, sortOrder: 0, imageFileId: "image001", mimeType: "image/png", sizeBytes: 1, sha256: "fixture", translations: { "en-US": "Synthetic wave" } }] }] } };
    }
    if (path === "/api/v1/oss/files/image001/content") return { bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64"), contentType: "image/png" };
    if (path === "/api/v1/admin/sticker-packs/fixture" && method === "PUT") {
      writes++;
      if (writes === 1) { pending.resolve(); await release.promise; return { status: 503, error: "Synthetic pack write rejected" }; }
      packStatus = JSON.parse(body).status; return { data: {} };
    }
    if (path === "/api/v1/admin/sticker-packs/fixture/stickers/wave") {
      writes++;
      if (method === "DELETE") return failDelete ? { status: 503, error: "Synthetic sticker delete rejected" } : { data: {} };
      if (stickerStatus === "active") { stickerStatus = "retry-pending"; return { status: 503, error: "Synthetic sticker write rejected" }; }
      stickerStatus = JSON.parse(body).status; return { data: {} };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "stickers", "content");
    const article = page.locator("article").filter({ has: page.getByRole("heading", { name: "Synthetic pack", exact: true }) });
    const packToggle = article.getByRole("button", { name: "Disable · fixture", exact: true }).first();
    await packToggle.evaluate(button => { if (!(button instanceof HTMLButtonElement)) throw new Error("Expected a button"); button.click(); button.click(); });
    await pending.promise;
    assert.equal(writes, 1);
    assert.equal(await packToggle.isDisabled(), true);
    release.resolve();
    await page.getByText("Synthetic pack write rejected", { exact: true }).first().waitFor();
    await closeNotice(page);
    assert.equal(reads, 1, "failed mutations must not replace the original catalog");
    await packToggle.click();
    await article.getByRole("button", { name: "Enable · fixture", exact: true }).waitFor();
    assert.equal(reads, 2);
    await article.getByRole("button", { name: /Show stickers/ }).click();
    const sticker = article.locator('.admin-sticker-row').filter({ has: page.getByText("Synthetic wave", { exact: true }) }).first();
    await sticker.getByRole("button", { name: "Disable · wave", exact: true }).click();
    await page.getByText("Synthetic sticker write rejected", { exact: true }).first().waitFor();
    await closeNotice(page);
    assert.equal(await sticker.getByRole("button", { name: "Disable · wave", exact: true }).count(), 1);
    await sticker.getByRole("button", { name: "Disable · wave", exact: true }).click();
    await sticker.getByRole("button", { name: "Enable · wave", exact: true }).waitFor();
    const beforeDelete = writes;
    await sticker.locator("summary").click();
    page.once("dialog", dialog => void dialog.dismiss());
    await sticker.getByRole("button", { name: "Delete · wave", exact: true }).click();
    assert.equal(writes, beforeDelete);
    page.once("dialog", dialog => void dialog.accept());
    await sticker.getByRole("button", { name: "Delete · wave", exact: true }).click();
    await page.getByText("Synthetic sticker delete rejected", { exact: true }).first().waitFor();
    await closeNotice(page);
    assert.equal(await sticker.getByText("Synthetic wave", { exact: true }).count(), 1);
    assert.equal(writes, beforeDelete + 1);
    failDelete = false;
  } finally { release.resolve(); await browser.close(); }
});

test("OCT03 FS021 limited reviewer, sticker and AI roles bootstrap without forbidden reads or logout", { timeout: 40_000 }, async () => {
  for (const role of [
    { permissions: ["admin.access", "project.review"], panel: "reviews-content", group: "reviews", endpoint: "/api/v1/reviews/content", reply: { total: 0, facets: { categories: [], operations: [], projectTypes: [] }, items: [] } },
    { permissions: ["admin.access", "sticker.manage"], panel: "stickers", group: "content", endpoint: "/api/v1/admin/stickers", reply: { locales: ["en-US"], packs: [] } },
    { permissions: ["admin.access", "ai.read"], panel: "ai-task-logs", group: "ai", endpoint: "/api/v1/admin/ai/tasks", reply: [] },
  ]) {
    const forbidden: string[] = [];
    let authReads = 0;
    const browser = await fixture.page(({ path }) => {
      if (path === "/api/v1/auth/me") { authReads++; return { data: actor("limited001", role.permissions) }; }
      if (["/api/v1/admin/config", "/api/v1/admin/permissions", "/api/v1/admin/users"].includes(path)) { forbidden.push(path); return { status: 403, error: "This role cannot read this endpoint" }; }
      if (path === "/api/v1/admin/ai/config") return { data: { enabled: false, providers: [], models: [], taskModels: [] } };
      if (path === role.endpoint) return { data: role.reply };
    });
    try {
      await panel(browser.page, role.panel, role.group);
      await browser.page.locator(`[data-admin-panel="${role.panel}"]`).waitFor();
      await browser.page.getByText("Actor limited001", { exact: false }).last().waitFor();
      assert.equal(new URL(browser.page.url()).pathname, "/admin");
      assert.deepEqual(forbidden, []);
      assert.equal(authReads, 1, "normal bootstrap should share one authentication lookup");
      assert.equal(await browser.page.locator('[data-admin-panel="general-settings"]').count(), 0);
      assert.equal(await browser.page.locator('[data-admin-panel="users"]').count(), 0);
    } finally { await browser.close(); }
  }
});

const role = { code: "fixture_role", name: "Synthetic role", description: "", weight: 0, parents: [], permissions: [], permissionEntries: [], translations: {} };
const task = { publicId: "task001", code: "original_task", name: "Synthetic task", description: "Synthetic description", icon: "", translations: { "en-US": { name: "Synthetic task", description: "Synthetic description" } }, refreshPeriod: "daily", condition: { action: "edit", metric: "count", target: 1 }, rewards: { experience: 1, currencies: {} }, status: "active" };
test("OCT03 FS003 permission settings wait for every initial snapshot before accepting edits", { timeout: 40_000 }, async () => {
  for (const heldPath of ["/api/v1/admin/permission-defaults", "/api/v1/admin/levels/config", "/api/v1/admin/role-tracks"]) {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const counts = new Map<string, number>();
    const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
    const browser = await fixture.page(async ({ path, method, body }) => {
      if (method === "PUT" && path.startsWith("/api/v1/admin/")) {
        writes.push({ path, body: JSON.parse(body) as Record<string, unknown> });
        return { status: 503, error: "Synthetic permission save rejected" };
      }
      counts.set(path, (counts.get(path) ?? 0) + 1);
      if (path === heldPath) { started.resolve(); await release.promise; }
      if (path === "/api/v1/admin/permissions") return { data: { roles: [role, { ...role, code: "fixture_banned", name: "Synthetic banned role" }], permissions: [] } };
      if (path === "/api/v1/admin/permission-defaults") return { data: { registeredRole: "", bannedRole: "" } };
      if (path === "/api/v1/admin/levels/config") return { data: { roleTrackCode: "", levelThresholds: [], version: 4 } };
      if (path === "/api/v1/admin/role-tracks") return { data: [{ code: "fixture_track", name: "Synthetic track", description: "", roles: [] }] };
    });
    try {
      const { page } = browser;
      await panel(page, "permission-settings", "permission");
      await started.promise;
      const selects = page.locator("select");
      assert.equal(await selects.count(), 3);
      for (let index = 0; index < 3; index++) assert.equal(await selects.nth(index).isDisabled(), true, `${heldPath}: no role field may accept edits before the complete snapshot`);
    assert.deepEqual(await page.getByRole("button", { name: /^(Save|保存) ·/ }).evaluateAll(nodes => nodes.map(el => el.matches(":disabled"))), [true, true]);
      assert.deepEqual(writes, []);
      release.resolve();
      await selects.nth(0).selectOption("fixture_role");
      await selects.nth(1).selectOption("fixture_banned");
      await selects.nth(2).selectOption("fixture_track");
      await changeLanguage(page, "zh-CN");
      assert.deepEqual(await selects.evaluateAll(nodes => nodes.map(node => (node as HTMLSelectElement).value)), ["fixture_role", "fixture_banned", "fixture_track"]);
      await changeLanguage(page, "en-US");
      assert.deepEqual(await selects.evaluateAll(nodes => nodes.map(node => (node as HTMLSelectElement).value)), ["fixture_role", "fixture_banned", "fixture_track"]);
      for (const path of ["/api/v1/admin/permission-defaults", "/api/v1/admin/levels/config", "/api/v1/admin/role-tracks"]) assert.equal(counts.get(path), 1, "UI locale switches must not refetch the editable snapshot");
      await page.getByRole("button", { name: /^Save ·/ }).last().click();
      await page.getByRole("status").filter({ hasText: "Synthetic permission save rejected" }).waitFor();
      assert.deepEqual(await selects.evaluateAll(nodes => nodes.map(node => (node as HTMLSelectElement).value)), ["fixture_role", "fixture_banned", "fixture_track"]);
      assert.deepEqual(writes, [{ path: "/api/v1/admin/levels/config", body: { roleTrackCode: "fixture_track", levelThresholds: [], version: 4 } }], "a failed level write must leave the default roles unchanged");
    } finally { release.resolve(); await browser.close(); }
  }
});

test("OCT03 FS003 failed permission initialization remains read-only until an explicit successful retry", { timeout: 25_000 }, async () => {
  let failRead = true;
  const counts = new Map<string, number>();
  const initialReads = new Set<string>();
  const initialStarted = Promise.withResolvers<void>();
  const retryStarted = Promise.withResolvers<void>();
  const retryRelease = Promise.withResolvers<void>();
  let writes = 0;
  const browser = await fixture.page(async ({ path, method }) => {
    if (method === "PUT" && path.startsWith("/api/v1/admin/")) { writes++; return { data: {} }; }
    counts.set(path, (counts.get(path) ?? 0) + 1);
    if (failRead && ["/api/v1/admin/permission-defaults", "/api/v1/admin/levels/config", "/api/v1/admin/role-tracks"].includes(path)) {
      initialReads.add(path);
      if (initialReads.size === 3) initialStarted.resolve();
    }
    if (path === "/api/v1/admin/permissions") return { data: { roles: [role], permissions: [] } };
    if (path === "/api/v1/admin/permission-defaults") return { data: { registeredRole: "fixture_role", bannedRole: "" } };
    if (path === "/api/v1/admin/levels/config") {
      if (failRead) { await initialStarted.promise; return { status: 503, error: "Synthetic permission initial read rejected" }; }
      retryStarted.resolve(); await retryRelease.promise;
      return { data: { roleTrackCode: "fixture_track", levelThresholds: [] } };
    }
    if (path === "/api/v1/admin/role-tracks") return { data: [{ code: "fixture_track", name: "Synthetic track", description: "", roles: [] }] };
  });
  try {
    const { page } = browser;
    await panel(page, "permission-settings", "permission");
    await page.getByRole("alert").filter({ hasText: "Synthetic permission initial read rejected" }).waitFor();
    await closeNotice(page);
    const selects = page.locator("select");
    for (let index = 0; index < 3; index++) assert.equal(await selects.nth(index).isDisabled(), true, "failed initialization must not expose empty editable defaults");
    assert.deepEqual(await page.getByRole("button", { name: /^(Save|保存) ·/ }).evaluateAll(nodes => nodes.map(el => el.matches(":disabled"))), [true, true]);
    await changeLanguage(page, "zh-CN");
    assert.equal(counts.get("/api/v1/admin/levels/config"), 1);
    failRead = false;
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await retryStarted.promise;
    for (let index = 0; index < 3; index++) assert.equal(await selects.nth(index).isDisabled(), true, "the retry also needs its entire configuration before allowing edits");
    assert.deepEqual(await page.getByRole("button", { name: /^(Save|保存) ·/ }).evaluateAll(nodes => nodes.map(el => el.matches(":disabled"))), [true, true]);
    retryRelease.resolve();
    await page.waitForFunction(() => [...document.querySelectorAll("select")].every(node => !node.disabled));
    assert.deepEqual(await selects.evaluateAll(nodes => nodes.map(node => (node as HTMLSelectElement).value)), ["fixture_role", "", "fixture_track"]);
    for (const path of ["/api/v1/admin/permission-defaults", "/api/v1/admin/levels/config", "/api/v1/admin/role-tracks"]) assert.equal(counts.get(path), 2);
    assert.equal(writes, 0, "read retries must not write permission or level policy");
  } finally { initialStarted.resolve(); retryRelease.resolve(); await browser.close(); }
});

test("OCT03 FS003 a late permission snapshot cannot unlock or overwrite the next actor's form", { timeout: 30_000 }, async () => {
  let identity = "actor001";
  let writes = 0;
  const firstStarted = Promise.withResolvers<void>();
  const firstRelease = Promise.withResolvers<void>();
  const firstFinished = Promise.withResolvers<void>();
  const secondStarted = Promise.withResolvers<void>();
  const secondRelease = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: actor(identity) };
    if (method === "PUT" && path.startsWith("/api/v1/admin/")) { writes++; return { data: {} }; }
    const requestedActor = identity;
    if (path === "/api/v1/admin/permissions") return { data: { roles: [role, { ...role, code: "fixture_b", name: "Synthetic B role" }], permissions: [] } };
    if (path === "/api/v1/admin/permission-defaults") return { data: { registeredRole: requestedActor === "actor001" ? "fixture_role" : "fixture_b", bannedRole: "" } };
    if (path === "/api/v1/admin/levels/config") {
      if (requestedActor === "actor001") { firstStarted.resolve(); await firstRelease.promise; firstFinished.resolve(); }
      else { secondStarted.resolve(); await secondRelease.promise; }
      return { data: { roleTrackCode: "fixture_track", levelThresholds: [] } };
    }
    if (path === "/api/v1/admin/role-tracks") return { data: [{ code: "fixture_track", name: "Synthetic track", description: "", roles: [] }] };
  });
  try {
    const { page } = browser;
    await panel(page, "permission-settings", "permission");
    await firstStarted.promise;
    identity = "actor002";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actor002" })));
    await secondStarted.promise;
    firstRelease.resolve(); await firstFinished.promise;
    await page.getByText(/Actor actor002/).last().waitFor();
    const selects = page.locator("select");
    for (let index = 0; index < 3; index++) assert.equal(await selects.nth(index).isDisabled(), true, "an old actor's late response cannot open the next actor's form");
    assert.deepEqual(await page.getByRole("button", { name: /^(Save|保存) ·/ }).evaluateAll(nodes => nodes.map(el => el.matches(":disabled"))), [true, true]);
    assert.equal(await selects.nth(0).inputValue(), "");
    secondRelease.resolve();
    await page.waitForFunction(() => {
      const field = document.querySelector("select");
      return field instanceof HTMLSelectElement && !field.disabled && field.value === "fixture_b";
    });
    assert.deepEqual(await selects.evaluateAll(nodes => nodes.map(node => (node as HTMLSelectElement).value)), ["fixture_b", "", "fixture_track"]);
    assert.equal(writes, 0);
  } finally { firstRelease.resolve(); secondRelease.resolve(); await browser.close(); }
});

test("OCT03 FS024 economy, task, permission-default and role-track drafts survive two UI language switches", { timeout: 60_000 }, async () => {
  for (const kind of ["economy", "task", "defaults", "track"] as const) {
    const counts = new Map<string, number>();
    const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
    const browser = await fixture.page(({ path, method, body }) => {
      if ((method === "PUT" || method === "POST") && path.startsWith("/api/v1/admin/")) {
        writes.push({ path, body: JSON.parse(body) as Record<string, unknown> });
        return { status: 503, error: "Synthetic save rejection; keep the draft", code: "HTTP_503" };
      }
      counts.set(path, (counts.get(path) ?? 0) + 1);
      if (path === "/api/v1/admin/permissions") return { data: { roles: [role], permissions: [] } };
      if (path === "/api/v1/admin/economy/config") return { data: { checkin: { enabled: true, currency: "gold", amount: 1, minimumHours: 24 }, downloadRewards: [] } };
      if (path === "/api/v1/admin/economy/currencies") return { data: { items: [] } };
      if (path === "/api/v1/admin/tasks") return { data: { items: [task] } };
      if (path === "/api/v1/admin/permission-defaults") return { data: { registeredRole: "", bannedRole: "" } };
      if (path === "/api/v1/admin/levels/config") return { data: { roleTrackCode: "", levelThresholds: [] } };
      if (path === "/api/v1/admin/role-tracks") return { data: [{ code: "fixture_track", name: "Synthetic track", description: "Original", roles: [] }] };
    });
    try {
      const { page } = browser;
      let input;
      let dataPath;
      if (kind === "economy") {
        await panel(page, "economy-config", "economy");
        input = page.locator('input[type="number"]').first();
        await input.fill("37"); dataPath = "/api/v1/admin/economy/config";
      } else if (kind === "task") {
        await panel(page, "tasks", "progression");
        await page.getByRole("button", { name: /Synthetic task/ }).click();
        input = page.locator("input.field.font-mono").first();
        await input.fill("manual_task"); dataPath = "/api/v1/admin/tasks";
      } else if (kind === "defaults") {
        await panel(page, "permission-settings", "permission");
        input = page.locator('select').first();
        await input.selectOption("fixture_role"); dataPath = "/api/v1/admin/permission-defaults";
      } else {
        await panel(page, "role-tracks", "permission");
        await page.getByRole("button", { name: /Synthetic track/ }).click();
        input = page.getByRole("textbox", { name: /^(Track name|线路名称)$/ });
        assert.equal(await input.inputValue(), "Synthetic track");
        await input.fill("Manual track"); dataPath = "/api/v1/admin/role-tracks";
      }
      const expected = kind === "economy" ? "37" : kind === "task" ? "manual_task" : kind === "defaults" ? "fixture_role" : "Manual track";
      await changeLanguage(page, "zh-CN");
      assert.equal(await input.inputValue(), expected, `${kind} must preserve unsaved edits in zh-CN`);
      await changeLanguage(page, "en-US");
      assert.equal(await input.inputValue(), expected, `${kind} must preserve unsaved edits when returning to en-US`);
      assert.equal(counts.get(dataPath), 1, `${kind} must not repeat initialization on UI language changes`);
      assert.equal(writes.length, 0, "Only this form may submit while the preference changes");
      if (kind === "defaults") await page.getByRole("button", { name: /^Save ·/ }).first().click();
      else await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole(kind === "defaults" ? "status" : "alertdialog").filter({ hasText: kind === "economy" || kind === "task" ? "This service is temporarily unavailable. Try again later." : "Synthetic save rejection; keep the draft" }).waitFor();
      if (kind !== "defaults") await closeNotice(page);
      assert.equal(await input.inputValue(), expected, `${kind} must preserve input after the real submit handler fails`);
      assert.equal(writes.length, 1);
      if (kind === "economy") assert.equal((writes[0].body.checkin as { amount: number }).amount, 37);
      if (kind === "task") assert.equal(writes[0].body.code, "manual_task");
      if (kind === "defaults") assert.equal(writes[0].path, "/api/v1/admin/permission-defaults", "a defaults edit must never touch level settings");
      if (kind === "track") {
        assert.equal(writes[0].path, "/api/v1/admin/role-tracks/fixture_track");
        assert.equal(writes[0].body.code, "fixture_track");
        assert.equal(writes[0].body.name, "Manual track");
      }
    } finally { await browser.close(); }
  }
});

test("OCT03 FS027 notification-template read failure, locale drafts and actor replacement preserve the save gate", { timeout: 40_000 }, async () => {
  let identity = "actor001";
  let reads = 0;
  let writes = 0;
  const actorBStarted = Promise.withResolvers<void>();
  const actorBRelease = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: actor(identity) };
    if (path === "/api/v1/admin/config/notifications") {
      if (method === "PUT") { writes++; return { status: 503, error: "Synthetic template save failure" }; }
      reads++;
      if (reads === 1) return { status: 503, error: "Synthetic first template read failure" };
      if (identity === "actor002") { actorBStarted.resolve(); await actorBRelease.promise; }
      return { data: { templates: [{ code: `notice_${identity}`, translations: { "zh-CN": { title: "源文", body: "源正文" }, "en-US": { title: "Original title", body: "Original body" } } }] } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "notification-templates", "notifications");
    await page.getByText("Synthetic first template read failure", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    await closeNotice(page);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    const targetTitle = page.locator('input[name=targetTitle]');
    const targetBody = page.locator('textarea[name=targetBody]');
    await targetTitle.fill("Manual notification title");
    await targetBody.fill("Manual notification body");
    await changeLanguage(page, "zh-CN");
    assert.equal(await targetTitle.inputValue(), "Manual notification title");
    assert.equal(await targetBody.inputValue(), "Manual notification body");
    await changeLanguage(page, "en-US");
    assert.equal(reads, 2);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Synthetic template save failure", { exact: true }).first().waitFor();
    await closeNotice(page);
    assert.equal(await targetTitle.inputValue(), "Manual notification title");
    identity = "actor002";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actor002" })));
    await actorBStarted.promise;
    assert.equal(await page.locator('input[value="Manual notification title"]').count(), 0);
    assert.equal(await page.getByText("notice_actor001", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    assert.equal(writes, 1);
    actorBRelease.resolve();
    await page.locator("select[name=template]").waitFor();
    assert.equal(await page.locator("select[name=template]").inputValue(), "notice_actor002");
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isEnabled(), true);
    assert.equal(await targetTitle.inputValue(), "Original title");
  } finally { actorBRelease.resolve(); await browser.close(); }
});

test("OCT03 FS027 old OSS reads cannot unlock or replace a new actor's configuration", { timeout: 30_000 }, async () => {
  let identity = "actor001";
  let writes = 0;
  const firstStarted = Promise.withResolvers<void>();
  const firstRelease = Promise.withResolvers<void>();
  const secondStarted = Promise.withResolvers<void>();
  const secondRelease = Promise.withResolvers<void>();
  const firstFinished = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: actor(identity) };
    if (path === "/api/v1/admin/config/oss") {
      if (method === "PUT") { writes++; return { data: oss("saved") }; }
      const requestedActor = identity;
      if (requestedActor === "actor001") { firstStarted.resolve(); await firstRelease.promise; firstFinished.resolve(); }
      else { secondStarted.resolve(); await secondRelease.promise; }
      return { data: oss(`bucket_${requestedActor}`) };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "oss-config", "oss");
    await firstStarted.promise;
    const save = page.getByRole("button", { name: "Save OSS config", exact: true });
    assert.equal(await save.isDisabled(), true);
    identity = "actor002";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actor002" })));
    await secondStarted.promise;
    firstRelease.resolve(); await firstFinished.promise;
    await page.getByText(/Actor actor002/).last().waitFor();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await page.locator('input[value="bucket_actor001"]').count(), 0);
    secondRelease.resolve();
    await page.locator('input[value="bucket_actor002"]').waitFor();
    assert.equal(await save.isEnabled(), true);
    assert.equal(writes, 0);
  } finally { firstRelease.resolve(); secondRelease.resolve(); await browser.close(); }
});

test("OCT03 FS029 target switches discard late permissions and failed targets cannot save another user's draft", { timeout: 30_000 }, async () => {
  const firstStarted = Promise.withResolvers<void>();
  const firstRelease = Promise.withResolvers<void>();
  const firstFinished = Promise.withResolvers<void>();
  const secondStarted = Promise.withResolvers<void>();
  const secondRelease = Promise.withResolvers<void>();
  let secondReads = 0;
  const writes: Array<{ path: string; body: unknown }> = [];
  const permissionData = (code: string) => ({ version: 3, roles: [], groupPermissions: [], roleBindings: [], directPermissions: [{ code, allow: true, source: "manual", editable: true }], effectivePermissionRules: [] });
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path === "/api/v1/admin/users") return { data: { items: ["target001", "target002"].map(id => ({ id, username: `Target ${id}`, email: `${id}@example.invalid`, status: "active", roleCodes: [] })), hasMore: false, nextCursor: "" } };
    if (path.endsWith("/permissions") && path.startsWith("/api/v1/admin/users/")) {
      if (method === "PUT") { writes.push({ path, body: JSON.parse(body) }); return { data: { ok: true, version: 4 } }; }
      if (path.includes("target001")) { firstStarted.resolve(); await firstRelease.promise; firstFinished.resolve(); return { data: permissionData("only.first.target") }; }
      if (++secondReads === 1) { secondStarted.resolve(); await secondRelease.promise; return { status: 503, error: "Synthetic target permission read failed" }; }
      return { data: permissionData("only.second.target") };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "user-roles", "permission");
    await firstStarted.promise;
    await page.getByRole("button", { name: /Target target002/ }).click();
    await secondStarted.promise;
    const save = page.getByRole("button", { name: "Save user permissions", exact: true });
    assert.equal(await save.isDisabled(), true);
    firstRelease.resolve(); await firstFinished.promise;
    secondRelease.resolve();
    await page.getByText("Synthetic target permission read failed", { exact: true }).first().waitFor();
    assert.equal(await page.getByText("only.first.target", { exact: true }).count(), 0);
    assert.equal(await page.locator('input[value="only.first.target"]').count(), 0);
    assert.equal(await save.isDisabled(), true);
    assert.equal(writes.length, 0);
    await closeNotice(page);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.locator('input[name="permission"][value="only.second.target"]').waitFor();
    assert.equal(await save.isEnabled(), true);
    await save.evaluate(button => { if (!(button instanceof HTMLButtonElement)) throw new Error("Expected button"); button.click(); button.click(); });
    await page.getByText("User permissions saved.", { exact: true }).waitFor();
    assert.deepEqual(writes, [{ path: "/api/v1/admin/users/target002/permissions", body: { version: 3, permissions: [{ code: "only.second.target", allow: true }] } }]);
  } finally { firstRelease.resolve(); secondRelease.resolve(); await browser.close(); }
});

test("OCT03 FS032 registration separates interface language from content preference and admin labels show content languages", { timeout: 30_000 }, async () => {
  let registration: Record<string, unknown> | undefined;
  const user = { id: "target032", avatarUrl: "", directPermissions: [], username: "Language fixture", email: "language@example.invalid", status: "active", roleCodes: [], emailVerified: false };
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/auth/register" && method === "POST") { registration = JSON.parse(body) as Record<string, unknown>; return { status: 503, code: "AUTH_UNAVAILABLE", error: "Synthetic registration rejected" }; }
    if (path === "/api/v1/admin/users") return { data: { items: [user], hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/admin/users/target032") return { data: { user, country: "CN", timezone: "Asia/Shanghai", primaryLanguage: "ja-JP", secondaryLanguage: "de-DE", preferredUILanguage: "fr-FR", registrationIp: "", registrationCountryCode: "", registrationCity: "", oauthProviders: [], rootPermissions: [] } };
    if (path === "/api/v1/admin/users/target032/balances") return { data: { items: [] } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/login`);
    await page.getByRole("tab", { name: "Register", exact: true }).click();
    await page.getByRole("textbox", { name: "Username", exact: true }).fill("synthetic_language");
    await page.getByRole("textbox", { name: "Email", exact: true }).fill("language@example.invalid");
    await page.locator('input[inputmode="numeric"]').fill("123456");
    await page.locator('input[type="password"]').fill("Synthetic-password-032");
    await page.getByRole("combobox", { name: "Interface language", exact: true }).selectOption("fr-FR");
    assert.equal(await page.getByRole("combobox", { name: "Second content language", exact: true }).count(), 0);
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByText("Sign-in is temporarily unavailable.", { exact: true }).waitFor();
    assert.equal(await page.locator('form [role="alert"]:focus').count(), 1);
    assert.equal(registration?.preferredUILanguage, "fr-FR");
    assert.equal(registration?.preferredContentLanguage, "en-US");
    assert.equal(registration?.timezone, await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone));
    assert.equal(Object.hasOwn(registration ?? {}, "secondaryContentLanguage"), false, "UI preference must not masquerade as a second content language");
    await panel(page, "users", "users");
    await page.getByRole("button", { name: /^Language fixture/ }).click();
    const dialog = page.getByRole("dialog");
    const first = dialog.getByText("First content language", { exact: true }).locator("..");
    const second = dialog.getByText("Second content language", { exact: true }).locator("..");
    assert.match(await first.innerText(), /ja-JP/);
    assert.match(await second.innerText(), /de-DE/);
    assert.equal(await second.getByText("fr-FR", { exact: true }).count(), 0);
    await changeLanguage(page, "zh-CN");
    assert.equal(await dialog.getByText("ja-JP", { exact: true }).count(), 1);
    assert.equal(await dialog.getByText("de-DE", { exact: true }).count(), 1);
    assert.equal(await dialog.getByText("fr-FR", { exact: true }).count(), 0);
  } finally { await browser.close(); }
});

test("OCT03 ARCH031 and BUG117 ban-reason failures gate actions, retry locale reads and reset only after creation", { timeout: 30_000 }, async () => {
  let reasons = 0;
  let listReads = 0;
  let writes = 0;
  let createFails = true;
  const bodies: Array<Record<string, unknown>> = [];
  const locales: string[] = [];
  const browser = await fixture.page(({ path, method, body, url }) => {
    if (path === "/api/v1/admin/ban-reasons") {
      reasons++; locales.push(url.searchParams.get("locale") ?? "");
      if (reasons === 1) return { status: 503, error: "Synthetic ban-reason read failed" };
      return { data: { items: [{ code: "harassment", label: url.searchParams.get("locale") === "zh-CN" ? "合成封禁原因" : "Synthetic ban reason", sortOrder: 1 }] } };
    }
    if (path === "/api/v1/admin/bans") {
      if (method === "POST") {
        writes++; bodies.push(JSON.parse(body) as Record<string, unknown>);
        return createFails ? { status: 503, error: "Synthetic ban write failed" } : { data: { id: "ban001" } };
      }
      if (++listReads > 1) return { status: 503, error: "Synthetic list refresh failed after creation" };
      return { data: { items: [], limit: 30, hasMore: false, nextCursor: "" } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "bans", "reviews");
    const submit = page.getByRole("button", { name: "Create ban", exact: true });
    await page.getByRole("alert").filter({ hasText: "Synthetic ban-reason read failed" }).waitFor();
    assert.equal(await submit.isDisabled(), true);
    assert.equal(writes, 0);
    await closeNotice(page);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.locator('select[name="reasonCode"]').selectOption("harassment");
    const userID = page.locator('input[name="userId"]');
    await userID.fill("synthetic-target");
    await page.locator('textarea[name="internalNote"]').fill("Unsaved synthetic note");
    await changeLanguage(page, "zh-CN");
    await page.locator('select[name="reasonCode"] option').filter({ hasText: "合成封禁原因" }).waitFor({ state: "attached" });
    assert.equal(await userID.inputValue(), "synthetic-target");
    await changeLanguage(page, "en-US");
    await page.locator('select[name="reasonCode"]').selectOption("harassment");
    await submit.click();
    await page.getByRole("status").filter({ hasText: "Synthetic ban write failed" }).waitFor();
    assert.equal(await userID.inputValue(), "synthetic-target");
    createFails = false;
    await closeNotice(page);
    await submit.click();
    await page.getByRole("status").filter({ hasText: "Synthetic list refresh failed after creation" }).waitFor();
    assert.equal(await userID.inputValue(), "", "successful create must reset the captured real React form even when the later list read fails");
    assert.equal(await page.locator('textarea[name="internalNote"]').inputValue(), "");
    assert.equal(writes, 2);
    assert.equal(listReads, 2);
    assert.equal(bodies[1].internalNote, "Unsaved synthetic note");
    assert.deepEqual(locales, ["en-US", "en-US", "zh-CN", "en-US"]);
  } finally { await browser.close(); }
});

test("OCT03 locale storage hints carry the validated preference even before another tab sees its cookie", { timeout: 20_000 }, async () => {
  const browser = await fixture.page(() => undefined);
  try {
    const { page } = browser;
    await panel(page, "overview", "workbench");
    await page.getByText(/Test reviewer/).last().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.lang), "en-US");
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-ui-locale-sync", newValue: "1760000000000:fr-FR" })));
    // A valid same-origin preference hint is delivered while this renderer's
    // cookie snapshot is still the previous value. The actual production
    // external-store subscription, React render and lang update must apply it.
    await page.waitForFunction(() => document.documentElement.lang === "fr-FR");
    assert.equal(await page.evaluate(() => document.cookie.match(/(?:^|; )mcmods-ui-locale=([^;]+)/)?.[1]), "fr-FR");
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-ui-locale-sync", newValue: "1760000000001:javascript:alert(1)" })));
    assert.equal(await page.evaluate(() => document.documentElement.lang), "fr-FR");
  } finally { await browser.close(); }
});

function downloadProjectReply(path: string): APIReply | undefined {
  if (path === "/api/v1/mods/upload-notice") return { data: {
    id: "m00000011", uniqueId: "m00000011", siteId: "upload-notice", primaryName: "Synthetic upload notice", secondaryName: "", abbreviation: "SN", summary: "", modIds: [], defaultLocale: "en-US", localizations: [], environment: "bothRequired", primaryCategory: "utility", compatibilities: [{ loader: "fabric", versions: ["1.21"] }], officialStatus: "active", sourceStatus: "closed", license: "MIT", curseforgeProjectId: "", modrinthProjectId: "", githubProjectPath: "", iconUrl: "", bodyMarkdown: "", searchKeywords: [], submissionMethod: "manual", reviewStatus: "approved", createdAt: "2026-10-03T00:00:00Z", updatedAt: "2026-10-03T00:00:00Z", tags: [], authors: [], links: [], relationshipGroups: [], galleryImages: [],
  } };
  if (path === "/api/v1/content/m00000011") return { status: 404, error: "No synthetic localized business content" };
  if (path === "/api/v1/projects/m00000011/follow") return { data: { followed: false, notificationsEnabled: false } };
  if (path === "/api/v1/content-metrics/m00000011" || path === "/api/v1/content-metrics/m00000011/view") return { status: 503, error: "Synthetic metrics unavailable" };
  if (path === "/api/v1/ratings/mod/m00000011") return { status: 503, error: "Synthetic ratings unavailable" };
  if (path === "/api/v1/comment-targets/mod/m00000011/comments") return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
}

test("OCT03 FS011 all six corrected upload notices wait for security scanning and pending files stay disabled", { timeout: 60_000 }, async () => {
  for (const [locale, notice] of [
    ["de-DE", "Die Datei wurde hochgeladen. Nach erfolgreicher Sicherheitsprüfung steht sie zum Download bereit."],
    ["ru-RU", "Файл загружен. Скачивание станет доступно после успешной проверки безопасности."],
    ["ja-JP", "ファイルをアップロードしました。セキュリティスキャンに合格するとダウンロードできるようになります。"],
    ["fr-FR", "Le fichier a été importé. Il sera disponible au téléchargement après validation de l’analyse de sécurité."],
    ["zh-TW", "檔案已上傳，通過安全掃描後將自動開放下載。"],
    ["es-ES", "El archivo se ha subido. Estará disponible para descargar tras superar el análisis de seguridad."],
  ]) {
    let registered = false;
    let presigns = 0;
    let registrations = 0;
    let downloads = 0;
    const file = { id: "download001", status: "processing", source: "internal", displayName: "Synthetic pending file", fileName: "fixture.jar", versionName: "1.0", releaseChannel: "release", gameVersions: ["1.21"], loaders: ["fabric"], publishedAt: "2026-10-03T00:00:00Z", sizeBytes: 9, downloadCount: 0, downloadCountSource: "internal", scanStatus: "pending", downloadPath: "/api/v1/projects/mod/m00000011/files/download001/download" };
    const basePath = "/api/v1/projects/mod/m00000011/files";
    const browser = await fixture.page(({ path, method, url, body }) => {
      if (path === "/api/v1/auth/me") return { data: actor("upload011", ["project.download.upload.m00000011"]) };
      if (path === "/api/v1/my/manageable-file-projects") return { data: { items: [{
        projectId: "m00000011", projectType: "mod", slug: "upload-notice", reviewStatus: "approved",
        uploadPermission: "project.download.upload.m00000011",
      }], hasMore: false } };
      const detail = downloadProjectReply(path);
      if (detail) return detail;
      if (path === basePath && method === "GET") return { data: { items: registered && url.searchParams.get("source") === "internal" ? [file] : [], source: url.searchParams.get("source"), limit: 20, hasMore: false, nextCursor: "", versions: ["1.21"], loaders: ["fabric"], providers: { internal: true, modrinth: false, curseforge: false }, warnings: {}, canUpload: true, uploadPermission: "project.file.upload" } };
      if (path === `${basePath}/uploads/presign`) {
        presigns++;
        assert.equal(JSON.parse(body).originalName, "fixture.jar");
        // Use the declared pre-existing synthetic file/dedup branch. This
        // proves the real form/registration/notice, not object-storage PUT.
        return { data: { uploadRequired: false, file: { id: "oss011", originalName: "fixture.jar", sizeBytes: 9 } } };
      }
      if (path === basePath && method === "POST") {
        registrations++;
        const input = JSON.parse(body);
        assert.equal(input.ossFileId, "oss011");
        assert.equal(input.versionName, "1.0");
        assert.deepEqual(input.gameVersions, ["1.21"]);
        assert.deepEqual(input.loaders, ["fabric"]);
        if (locale === "de-DE" && registrations === 1) return { status: 503, code: "HTTP_503", error: "Registration temporarily unavailable" };
        registered = true;
        return { data: file };
      }
      if (path === file.downloadPath) { downloads++; return { status: 403, error: "Pending files are not downloadable" }; }
    });
    try {
      const { page } = browser;
      await page.context().addCookies([{ name: "mcmods-ui-locale", value: locale, url: fixture.origin }]);
      await page.goto(`${fixture.origin}/mods/upload-notice?tab=downloads`);
      await page.getByRole("heading", { name: "[SN] Synthetic upload notice", exact: true }).waitFor();
      assert.equal(await page.locator('main input[type="file"]').count(), 0);
      await page.locator('main a[href="/manage/files?project=m00000011"]').click();
      const form = page.locator("main form");
      await form.locator('input[type="file"]').setInputFiles({ name: "fixture.jar", mimeType: "application/java-archive", buffer: Buffer.from("synthetic") });
      await form.locator('input[name="version"]').fill("1.0");
      await form.locator('button[type="submit"]').click();
      if (locale === "de-DE") {
        await form.getByRole("alert").waitFor();
        assert.equal(await form.locator('input[type="file"]').evaluate((element: HTMLInputElement) => element.files?.[0]?.name), "fixture.jar");
        await form.locator('button[type="submit"]').click();
      }
      await page.getByText(notice, { exact: true }).waitFor();
      assert.equal(await form.locator('input[type="file"]').inputValue(), "");
      await page.goto(`${fixture.origin}/mods/upload-notice?tab=downloads`);
      const row = page.locator("div.flex.flex-col.gap-3").filter({ has: page.getByText("Synthetic pending file · 1.0", { exact: true }) });
      assert.equal(await row.locator("button.button-primary").isDisabled(), true, `${locale} must keep pending content unavailable`);
      assert.equal(await page.locator("html").getAttribute("lang"), locale);
      assert.equal(presigns, 1); assert.equal(registrations, locale === "de-DE" ? 2 : 1); assert.equal(downloads, 0);
    } finally { await browser.close(); }
  }
});

test("currency icons resolve raw item identifiers by kind and exact resource IDs independently", async () => {
  const currencies = [{ code: "plate", icon: "fixture:copper" }, { code: "fluid", icon: "catalog:fluid00001" }];
  const requests = new Map<string, string | null>();
  const browser = await fixture.page(({ path, url }) => {
    if (path === "/api/v1/auth/me") return { data: actor("reader001", ["admin.access", "economy.read"]) };
    if (path === "/api/v1/admin/economy/currencies") return { data: { items: currencies.map(({ code, icon }) => ({
      publicId: code, code, name: code, icon, description: "", translations: {}, status: "active", transferTaxBps: 0, displayOrder: 0,
    })) } };
    if (path === "/api/v1/catalog/resource-presentation") {
      const ref = url.searchParams.get("ref") ?? "";
      const kind = url.searchParams.get("kind");
      requests.set(ref, kind);
      return { data: { publicId: ref === "fluid00001" ? ref : "item00001", kind: kind || "minecraft.fluid", id: "fixture:copper", name: "Copper", registry: kind ? "items" : "fluids" } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "currencies", "economy");
    for (const { code, icon } of currencies) {
      const ref = icon.replace(/^catalog:/, "");
      const viewed = requests.has(ref) ? Promise.resolve() : page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === "/api/v1/catalog/resource-presentation" && url.searchParams.get("ref") === ref;
      });
      await page.getByRole("button", { name: new RegExp(code) }).click();
      await viewed;
    }
    assert.deepEqual([...requests].sort(), [["fixture:copper", "minecraft.item"], ["fluid00001", null]]);
  } finally { await browser.close(); }
});

test("download source failures preserve other files and resume the exact provider cursor", { timeout: 30_000 }, async () => {
  let available = false;
  const requests = { internal: [] as string[], curseforge: [] as string[], modrinth: [] as string[] };
  const browser = await fixture.page(({ path, url, method }) => {
    if (path === "/api/v1/auth/me") return { status: 401, code: "UNAUTHENTICATED", error: "Guest" };
    const detail = downloadProjectReply(path);
    if (detail) return detail;
    if (path !== "/api/v1/projects/mod/m00000011/files" || method !== "GET") return;
    const source = url.searchParams.get("source");
    assert.ok(source === "internal" || source === "curseforge" || source === "modrinth");
    const cursor = url.searchParams.get("cursor") || "";
    requests[source].push(cursor);
    if (source === "curseforge" && !available) return { status: 503, code: "HTTP_503", error: "Upstream request failed" };
    const warning = source === "modrinth" && cursor === "next-modrinth" && requests.modrinth.length === 2;
    const id = source + (cursor ? "-second" : "-first");
    const file = { id, source, displayName: id, fileName: id + ".jar", versionName: "1.0", releaseChannel: "release", gameVersions: ["1.21"], loaders: ["fabric"], publishedAt: "2026-10-03T00:00:00Z", sizeBytes: 10, downloadCount: 1, downloadCountSource: source, scanStatus: "clean", downloadPath: "/downloads/" + id };
    return { data: { source, items: warning ? [] : [file], limit: 20, hasMore: source === "modrinth" && !cursor, nextCursor: source === "modrinth" && !cursor ? "next-modrinth" : "", versions: ["1.21"], loaders: ["fabric"], providers: { internal: true, modrinth: true, curseforge: true }, warnings: warning ? { modrinth: "Upstream unavailable" } : {}, canUpload: false, uploadPermission: "project.file.upload" } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/upload-notice?tab=downloads`);
    await page.getByText("internal-first · 1.0", { exact: true }).waitFor();
    await page.getByText("modrinth-first · 1.0", { exact: true }).waitFor();
    const retry = (supplier: string) => page.getByRole("alert").filter({ hasText: supplier }).getByRole("button", { name: "Retry", exact: true });
    await retry("CurseForge").waitFor();
    available = true;
    await retry("CurseForge").click();
    await page.getByText("curseforge-first · 1.0", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Load more files", exact: true }).click();
    await page.getByText("Modrinth is temporarily unavailable.", { exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Download source" }).click();
    await page.getByRole("option", { name: "Modrinth", exact: true }).click();
    await page.getByText("modrinth-first · 1.0", { exact: true }).waitFor();
    assert.equal(await page.getByText("No downloadable files match these filters.", { exact: true }).count(), 0);
    await retry("Modrinth").click();
    await page.getByText("modrinth-second · 1.0", { exact: true }).waitFor();
    await page.getByText("modrinth-first · 1.0", { exact: true }).waitFor();
    assert.deepEqual(requests, { internal: [""], curseforge: ["", ""], modrinth: ["", "next-modrinth", "next-modrinth"] });
  } finally { await browser.close(); }
});

test("community read-only panels keep records and translations browsable", { timeout: 40_000 }, async () => {
  const permissions = ["admin.access", "economy.read", "shop.read", "level.read", "task.read"];
  const currency = { publicId: "coin001", code: "coin", name: "Fixture coin", description: "", icon: "", translations: { "en-US": { name: "Fixture coin" } }, status: "active", transferTaxBps: 0, displayOrder: 0 };
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return { data: actor("reader001", permissions) };
    if (path === "/api/v1/admin/economy/config") return { data: { checkin: { enabled: true, currency: "coin", amount: 3, minimumHours: 24 }, downloadRewards: [] } };
    if (path === "/api/v1/admin/economy/currencies") return { data: { items: [currency] } };
    if (path === "/api/v1/admin/shop/items") return { data: { items: [{ ...currency, name: "Shop fixture", translations: {}, itemType: "profile_background", priceCurrency: "coin", priceAmount: 3, config: {}, purchasePermission: "", usePermission: "" }] } };
    if (path === "/api/v1/admin/levels/config") return { data: { roleTrackCode: "levels", levelThresholds: [5, 15] } };
    if (path === "/api/v1/admin/tasks") return { data: { items: [task] } };
  });
  try {
    const page = browser.page;
    for (const [name, group, selected] of [
      ["economy-config", "economy", ""], ["currencies", "economy", "Fixture coin"], ["shop-items", "economy", "Shop fixture"],
      ["level-config", "progression", ""], ["tasks", "progression", "Synthetic task"],
    ]) {
      await panel(page, name, group);
      await page.getByText("You have read-only access.", { exact: true }).waitFor();
      if (selected) {
        await page.getByRole("button", { name: new RegExp(selected) }).click();
        const locale = page.getByRole("tablist", { name: "Target language" });
        await locale.getByRole("tab", { name: /^English/ }).click();
        assert.equal(await page.getByRole("textbox", { name: "en-US Name", exact: true }).isEditable(), false);
      }
      assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
      if (name === "level-config") {
        assert.equal(await page.getByText("levels", { exact: true }).count(), 1);
        const levels = page.getByRole("spinbutton", { name: "Required experience" });
        assert.deepEqual(await levels.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value)), ["5", "15"]);
      }
    }
  } finally { await browser.close(); }
});

test("shop and task editors display the public currency catalog with domain-specific access", { timeout: 25_000 }, async () => {
  const publicReads: string[] = [];
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return { data: actor("catalog001", ["admin.access", "shop.read", "shop.write", "task.read", "task.write"]) };
    if (path === "/api/v1/economy/currencies") { publicReads.push(path); return { data: { items: [{ publicId: "coin001", code: "coin", name: "Fixture coin", translations: {} }] } }; }
    if (path === "/api/v1/admin/shop/items") return { data: { items: [] } };
    if (path === "/api/v1/admin/tasks") return { data: { items: [task] } };
  });
  try {
    const page = browser.page;
    await panel(page, "shop-items", "economy");
    await page.getByRole("button", { name: "New shop item", exact: true }).click();
    await page.getByRole("combobox", { name: "Price currency", exact: true }).selectOption("coin");
    await panel(page, "tasks", "progression");
    await page.getByRole("button", { name: /Synthetic task/ }).click();
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isEnabled(), true);
    assert.equal(publicReads.length, 2);
  } finally { await browser.close(); }
});

test("activity monitor shows the latest filter, retries failures and omits empty ranges", { timeout: 25_000 }, async () => {
  const initialStarted = Promise.withResolvers<void>();
  const initialRelease = Promise.withResolvers<void>();
  let reads = 0;
  const browser = await fixture.page(async ({ path, url }) => {
    if (path === "/api/v1/auth/me") return { data: actor("activity001", ["admin.access", "activity.read"]) };
    if (path === "/api/v1/admin/activity") {
      reads++;
      if (!url.searchParams.has("userId")) {
        initialStarted.resolve(); await initialRelease.promise;
        return { data: { items: [{ id: "old", username: "Previous filter", action: "view", objectType: "mod", markdownAddedBytes: 0, occurredAt: "2026-10-03T00:00:00Z" }] } };
      }
      assert.equal(url.searchParams.get("objectType"), "rating");
      if (reads === 2) return { status: 503, error: "Activity read unavailable" };
      return { data: { items: [] } };
    }
  });
  try {
    const page = browser.page;
    await panel(page, "activity-monitor", "monitoring");
    await initialStarted.promise;
    const object = page.locator("select").filter({ has: page.locator('option[value="rating"]') });
    assert.equal(await object.locator('option[value="rating"]').textContent(), "Rating");
    assert.equal(await object.locator('option[value="changelog"]').textContent(), "Changelog");
    await object.selectOption("rating");
    await page.getByRole("textbox", { name: "User ID", exact: true }).fill("sample");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Retry", exact: true }) }).waitFor();
    initialRelease.resolve();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("No activity events match the current filters.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Previous filter", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Showing 1-0", { exact: true }).count(), 0);
    assert.equal(reads, 3);
  } finally { initialRelease.resolve(); await browser.close(); }
});

test("user details and account defaults load with their own read capabilities", { timeout: 25_000 }, async () => {
  const account = { id: "u001", avatarUrl: "", directPermissions: [], username: "Account fixture", email: "u@example.invalid", roleCodes: [], status: "active" };
  const reads: string[] = [];
  const browser = await fixture.page(({ path }) => {
    reads.push(path);
    if (path === "/api/v1/auth/me") return { data: actor("observer001", ["admin.access", "user.read", "permission.read"]) };
    if (path === "/api/v1/admin/users") return { data: { items: [account], hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/admin/users/u001") return { data: { user: account, oauthProviders: [], rootPermissions: [], primaryLanguage: "en-US" } };
    if (path === "/api/v1/admin/permissions") return { data: { roles: [role], permissions: [] } };
    if (path === "/api/v1/admin/permission-defaults") return { data: { registeredRole: role.code, bannedRole: "" } };
    if (path === "/api/v1/admin/role-tracks") return { data: [] };
  });
  try {
    const page = browser.page;
    await panel(page, "users", "users");
    await page.getByRole("button", { name: new RegExp("^" + account.username) }).click();
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: account.username, exact: true }) });
    await dialog.getByText("en-US", { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Save", exact: true }).count(), 0);
    await dialog.getByTitle("Close", { exact: true }).click();
    await panel(page, "permission-settings", "permission");
    const registered = page.locator("select").filter({ has: page.locator('option[value="fixture_role"]') }).first();
    await page.waitForFunction(() => [...document.querySelectorAll("select")].some(input => input.value === "fixture_role"));
    assert.equal(await registered.isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: /^Save ·/ }).isDisabled(), true);
    assert.ok(!reads.includes("/api/v1/admin/users/u001/balances"));
    assert.ok(!reads.includes("/api/v1/admin/levels/config"));
  } finally { await browser.close(); }
});

test("ordinary reviewers and sticker managers see only their available actions", { timeout: 30_000 }, async () => {
  let reasonReads = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return { data: actor("catalog-reviewer", ["admin.access", "report.review", "ban.view_internal", "sticker.manage"]) };
    if (path === "/api/v1/admin/bans") return { data: { items: [{ id: "banA", username: "Listed account", status: "active", reasonCode: "fixture" }], nextCursor: "", hasMore: false } };
    if (path === "/api/v1/admin/reports") return { data: { items: [{ id: "reportA", targetType: "mod", reasonCode: "fixture", createdAt: "2026-11-24T00:00:00Z" }], nextCursor: "", hasMore: false } };
    if (path === "/api/v1/admin/reports/reportA") return { data: { id: "reportA", targetType: "mod", targetId: "Mod fixture", status: "in_review", claimedByCurrentUser: true, lockVersion: 1, detail: "Report fixture", evidence: [] } };
    if (path === "/api/v1/admin/stickers") return { data: { locales: ["en-US"], packs: [] } };
    if (path === "/api/v1/admin/ban-reasons") { reasonReads++; return { data: { items: [] } }; }
  });
  try {
    const page = browser.page;
    await panel(page, "bans", "reviews");
    await page.getByText(/^Listed account ·/).waitFor();
    assert.equal(await page.locator('input[name="userId"]').count(), 0);
    assert.equal(await page.getByRole("button", { name: "Revoke", exact: true }).count(), 0);
    await panel(page, "reports", "reviews");
    await page.getByRole("button", { name: /mod · fixture/ }).click();
    await page.getByText("Report fixture", { exact: true }).waitFor();
    assert.equal(await page.locator('form select[name="conclusion"]').isEnabled(), true);
    assert.equal(await page.locator('input[name="banUserId"], input[name="deleteTarget"]').count(), 0);
    await panel(page, "stickers", "content");
    await page.locator('form input[name="packCode"]').waitFor();
    assert.equal(await page.locator('input[type="file"]').count(), 0);
    assert.equal(reasonReads, 0);
  } finally { await browser.close(); }
});

for (const status of [409, 428] as const) {
  test(`mod import settings preserve edits across ${status} and send only the reviewed credentials`, { timeout: 30_000 }, async () => {
    const original = {
      revision: "a".repeat(64), userAgent: "Original", requestTimeoutSeconds: 20,
      modrinth: { enabled: true, baseUrl: "https://api.modrinth.com/v2", hasToken: true },
      curseforge: { enabled: false, baseUrl: "https://api.curseforge.com/v1", hasApiKey: true },
      github: { enabled: true, baseUrl: "https://api.github.com", hasToken: true },
    };
    const latest = { ...original, revision: "b".repeat(64), requestTimeoutSeconds: 60,
      github: { ...original.github, baseUrl: "https://catalog.example.invalid", hasToken: false } };
    const revisions: string[] = [];
    let reads = 0;
    const browser = await fixture.page(({ path, method, body }) => {
      if (path !== "/api/v1/admin/config/mod-imports") return;
      if (method === "GET") {
        if (++reads === 2) return { status: 503, error: "Read temporarily unavailable" };
        return { data: reads === 1 ? original : latest };
      }
      const update = JSON.parse(body);
      revisions.push(update.revision);
      assert.equal(update.modrinth.hasToken, undefined);
      assert.equal(update.curseforge.hasApiKey, undefined);
      assert.equal(update.modrinth.token, undefined);
      assert.equal(update.curseforge.clearApiKey, true);
      if (revisions.length === 1) {
        assert.equal(update.github.token, "new-test-value");
        return { status, code: status === 409 ? "MOD_IMPORT_CONFIG_CONFLICT" : "MOD_IMPORT_CONFIG_REVISION_REQUIRED", error: "Read the latest settings" };
      }
      assert.equal(update.github.token, undefined);
      assert.equal(update.github.baseUrl, latest.github.baseUrl);
      assert.equal(update.userAgent, "Local");
      assert.equal(update.requestTimeoutSeconds, 60);
      return { data: { ...latest, revision: "c".repeat(64), userAgent: "Local", curseforge: { ...latest.curseforge, hasApiKey: false } } };
    });
    try {
      const { page } = browser;
      await panel(page, "mod-import-settings", "automation");
      const userAgent = page.getByRole("textbox", { name: "API User-Agent" });
      await userAgent.fill("Local");
      await page.getByLabel("Access token (optional)").last().fill("new-test-value");
      const clear = page.getByRole("checkbox", { name: "Clear saved credential" }).nth(1);
      await clear.check();
      const save = page.getByRole("button", { name: "Save source settings" });
      await save.click();
      const compare = page.getByRole("button", { name: "Compare with the latest settings" });
      await compare.waitFor();
      assert.equal(await save.isDisabled(), true);
      assert.equal(await page.getByLabel("Access token (optional)").last().inputValue(), "new-test-value");
      await compare.click();
      await page.getByText("Read temporarily unavailable", { exact: true }).waitFor();
      await compare.click();
      await page.getByRole("button", { name: "Apply my edits" }).click();
      await page.getByText(/The provider address changed/).waitFor();
      assert.equal(await userAgent.inputValue(), "Local");
      assert.equal(await page.getByRole("spinbutton", { name: "Request timeout (seconds)" }).inputValue(), "60");
      assert.equal(await page.getByLabel("Access token (optional)").last().inputValue(), "");
      assert.equal(await clear.isChecked(), true);
      assert.equal(revisions.length, 1);
      await save.click();
      await page.getByText("Mod source settings saved.", { exact: true }).waitFor();
      assert.equal(await clear.isChecked(), false);
      assert.deepEqual(revisions, [original.revision, latest.revision]);
    } finally { await browser.close(); }
  });
}

test("mod import settings load again after a read failure and stay read-only for viewers", { timeout: 25_000 }, async () => {
  let reads = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return { data: actor("importviewer", ["admin.access", "admin.config.read"]) };
    if (path !== "/api/v1/admin/config/mod-imports") return;
    if (++reads === 1) return { status: 503, error: "Settings briefly unavailable" };
    const provider = { baseUrl: "https://catalog.example.invalid", enabled: false };
    return { data: { revision: "c".repeat(64), userAgent: "Read only", requestTimeoutSeconds: 30, modrinth: provider, curseforge: provider, github: provider } };
  });
  try {
    await panel(browser.page, "mod-import-settings", "automation");
    await browser.page.getByRole("button", { name: "Retry", exact: true }).click();
    const field = browser.page.getByRole("textbox", { name: "API User-Agent" });
    await field.waitFor();
    assert.equal(await field.inputValue(), "Read only");
    assert.equal(await field.isDisabled(), true);
    assert.equal(await browser.page.getByRole("button", { name: "Save source settings" }).isDisabled(), true);
    assert.equal(reads, 2);
  } finally { await browser.close(); }
});

test("different project downloads keep independent ticket locks through out-of-order completion", { timeout: 30_000 }, async () => {
  const ids = ["first-file", "second-file"];
  const tickets = ids.map(() => Promise.withResolvers<void>());
  const started = ids.map(() => Promise.withResolvers<void>());
  const calls = [0, 0];
  const browser = await fixture.page(async ({ path, method, url }) => {
    if (path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
    const detail = downloadProjectReply(path);
    if (detail) return detail;
    if (path === "/api/v1/projects/mod/m00000011/files") {
      const source = url.searchParams.get("source");
      const items = source === "internal" ? ids.map(id => ({
        id, source, displayName: id, fileName: id + ".jar", versionName: "1", releaseChannel: "release", gameVersions: ["1.21"],
        loaders: ["fabric"], publishedAt: "2026-12-03T00:00:00Z", sizeBytes: 10, downloadCount: 0, scanStatus: "clean", downloadPath: "/downloads/" + id,
      })) : [];
      return { data: { source, items, limit: 20, hasMore: false, nextCursor: "", versions: ["1.21"], loaders: ["fabric"], providers: { internal: true }, warnings: {}, canUpload: false } };
    }
    const index = ids.findIndex(id => path === "/downloads/" + id);
    if (index >= 0 && method === "POST") {
      calls[index]++;
      started[index].resolve();
      await tickets[index].promise;
      return { data: { filename: ids[index] + ".jar", url: index === 0 ? "https://api.example.test/d/first-file" : "data:application/octet-stream;base64,QQ==" } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/upload-notice?tab=downloads`);
    const containers = ids.map(id => page.getByText(id + " · 1", { exact: true }).locator("xpath=../../.."));
    const rows = containers.map(row => row.locator("button[aria-busy]"));
    await rows[0].click();
    await rows[1].click();
    await Promise.all(started.map(item => item.promise));
    assert.equal(await rows[0].isDisabled(), true);
    assert.equal(await rows[1].isDisabled(), true);
    tickets[0].resolve();
    const approved = containers[0].locator('a[download="first-file.jar"]');
    assert.equal(await approved.getAttribute("href"), "https://api.example.test/d/first-file");
    assert.equal(await rows[1].isDisabled(), true);
    tickets[1].resolve();
    await containers[1].getByRole("alert").waitFor();
    assert.equal(await containers[1].locator("a[download]").count(), 0);
    assert.ok(await rows[1].isEnabled());
    assert.ok(await approved.isVisible());
    assert.deepEqual(calls, [1, 1]);
  } finally { for (const ticket of tickets) ticket.resolve(); await browser.close(); }
});

test("a cookie-selected dictionary hydrates the same login heading and resource binding labels follow the UI locale", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/admin/global-resources") return { data: {
      items: [{ publicId: "resource1", id: "fixture:stone", kind: "item", names: {}, bindingCount: 3 }], total: 1, limit: 36, offset: 0,
    } };
    if (path === "/api/v1/auth/oauth/providers") return { data: { providers: [] } };
  });
  try {
    const { page } = browser;
    await page.context().addCookies([{ name: "mcmods-ui-locale", value: "de-DE", url: fixture.origin }]);
    const response = await page.goto(`${fixture.origin}/login`);
    assert.ok(response);
    const serverHTML = await response.text();
    const serverHeading = await page.evaluate(html => new DOMParser().parseFromString(html, "text/html").querySelector("h1")?.textContent, serverHTML);
    assert.ok(serverHeading);
    assert.equal(await page.locator("h1").first().textContent(), serverHeading);
    assert.equal(await page.locator("html").getAttribute("lang"), "de-DE");
    await page.goto(`${fixture.origin}/admin/global-resources`);
    await page.getByText("Verknüpfungen: 3", { exact: true }).waitFor();
    assert.ok(await page.getByText("Ressourcenverknüpfungen", { exact: true }).isVisible());
  } finally { await browser.close(); }
});

test("W05 pack name validation selects the first missing translation and saves all eight names", async () => {
  const locales = ["zh-CN", "zh-TW", "en-US", "ja-JP", "fr-FR", "de-DE", "es-ES", "ru-RU"];
  const names = Object.fromEntries(locales.map(code => [code, "Name " + code]));
  let writes = 0;
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/stickers") return { data: { locales, packs: [] } };
    if (path.endsWith("/admin/sticker-packs") && method === "POST") {
      assert.deepEqual(JSON.parse(body).translations, names);
      writes++;
      return { status: 201, data: {} };
    }
  }, { viewport: { width: 390, height: 844 }, locale: "zh-CN", isMobile: true, hasTouch: true });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/admin?panel=stickers");
    const form = page.locator("form:has([name=packCode])");
    await form.locator("[name=packCode]").fill("wave");
    const input = form.locator('input[name^="name:"]:visible');
    const tabs = form.getByRole("tab");
    assert.equal(await page.locator("h1").count(), 1);
    assert.equal(await input.count(), 1);
    assert.equal(await tabs.count(), 8);
    await input.fill(names["zh-CN"]);
    await form.locator("[type=submit]").click();
    await form.locator('input[name="name:zh-TW"]:focus').waitFor();
    assert.equal(writes, 0);
    for (const [i, code] of locales.entries()) {
      await tabs.nth(i).click();
      if (i) await input.fill(names[code]);
      else assert.equal(await input.inputValue(), names[code]);
    }
    assert.equal(await form.locator("[data-complete=true]").count(), 8);
    const post = page.waitForResponse(q => q.request().method() === "POST" && q.url().endsWith("/admin/sticker-packs"));
    await form.locator("[type=submit]").click();
    assert.equal((await post).status(), 201);
    assert.equal(writes, 1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await browser.close(); }
});
