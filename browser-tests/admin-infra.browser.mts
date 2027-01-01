import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone, reachable, tabReachable } from "./viewport.mts";
import { checkPanel, dirty, sizes } from "./footer-oauth-checks.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

async function open(page: Page, group: string, name: string) {
  await page.goto(fixture.origin + "/admin?panel=" + name);
  await page.locator('[data-admin-group="' + group + '"]').waitFor({ state: "attached" });
  await page.waitForURL(url => url.searchParams.get("panel") === name);
}
const oss = (bucket: string) => ({ enabled: false, region: "cn-beijing", endpoint: "https://oss-cn-beijing.aliyuncs.com", publicEndpoint: "", bucket, accessKeyId: "", prefix: "fixture", useCName: false, downloadUrlTtlMinutes: 10, downloadUrlMode: "oss_presigned", allowedExtensions: [".png"], hasAccessKeySecret: false, hasSecurityToken: false });
const risk = {
    enabled: true, emergencyMode: false,
    logThreshold: 20, moderationThreshold: 40, challengeThreshold: 60, tempBlockThreshold: 80, denyThreshold: 100,
    newAccountDays: 7, trustedAccountDays: 90, trustedMinimumLevel: 5,
    duplicateWindowHours: 24, similarityThreshold: 900, temporaryBlockMinutes: 30,
    policies: { "comment.create": { burstLimit: 4, burstSeconds: 10, hourLimit: 60, dayLimit: 240, objectLimit: 12, objectMinutes: 10, pendingLimit: 0 } },
  };
const ai = {
    revision: "a".repeat(64),
    providers: [{ code: "archive", name: "Catalog translation", protocol: "openai-compatible", enabled: true, baseUrl: "https://translation.example.invalid/v1", hasApiKey: true, notes: "Resource descriptions" }],
    models: [{ provider: "archive", model: "large", displayName: "Model", enabled: true, contextTokens: 4000,
      maxOutputTokens: 1024, inputPricePerMillion: 1, outputPricePerMillion: 3 }], taskModels: [], quotas: [],
    translation: { enabled: false, sourceLocale: "en-US", targetLocales: ["zh-CN"], taskType: "translation", autoSubmit: false, glossary: "" },
  };
const nats = {
    revision: "a".repeat(64), enabled: false, url: "nats://old.example.invalid:4222", username: "worker",
    hasPassword: true, hasToken: true, subjectPrefix: "previous", tasks: [{ code: "task1", enabled: true, subject: "tasks.abc", queueGroup: "primary", maxConcurrent: 4, timeoutSeconds: 30 }], outboxEnabled: true, realtime: false,
    jetStream: { enabled: false, stream: "MCMODS_TASKS", maxDeliver: 8, ackWaitSeconds: 300, publishTimeoutSeconds: 5 },
    status: { enabled: false, connected: false, jetStream: false, url: "", subjectPrefix: "previous", tasks: [] },
  };
const stamp = "2026-10-03T00:00:00Z";
const data: APIHandler = ({ path }) => {
  if (path.endsWith("/config/nats")) return { data: nats };
  if (path.endsWith("/infrastructure/metrics")) return { data: {} };
  if (path.endsWith("/infrastructure/dead-letters")) return { data: { items: [], hasMore: false, limit: 50 } };
  if (path.endsWith("/ai/config")) return { data: ai };
  if (path.endsWith("/role-tracks")) return { data: [{ code: "levels", name: "成长组", roles: ["L1", "L2"] }] };
  if (path.endsWith("/levels/config")) return { data: { version: 1, roleTrackCode: "levels", levelThresholds: [20, 50] } };
  if (path === "/api/v1/users/tester01/card") return { data: { id: "tester01", avatarUrl: "" } };
  if (path === "/api/v1/admin/users/tester01/permissions") return { data: { directPermissions: [] } };
  if (path.endsWith("/admin/users")) return { data: { items: [{ id: "tester01", username: "审计人员", roleCodes: [], status: "active", createdAt: stamp }] } };
  if (path.endsWith("/admin/dashboard")) return { data: { cards: [], overview: {
    onlineUsers: 34, monthlyActiveUsers: 7213, totalUsers: 8213, totalProjects: 3214, approvedProjects: 556, pendingReviews: 80,
    viewsToday: 721, actionsToday: 789, updatedAt: stamp, oss: { activeFiles: 11, storedBytes: 4000, sourceBytes: 8000,
      pendingScans: 3, quarantinedFiles: 1, uploadsToday: 8 },
    trend: Array.from({ length: 7 }, (_, i) => ({ date: "2026-10-0" + (i + 1), newUsers: i, activeUsers: i * 8, reviewSubmissions: i + 5, views: i * 3, actions: i + 7 })) } } };
};
test("settings pairs align on desktop, stack on touch and revert without a navigation warning", { timeout: 60_000 }, async () => {
  for (const touch of [false, true]) {
    const { page, close } = await fixture.page(request => {
      const { path } = request;
      if (path.endsWith("/config/oss")) return { data: oss("resources") };
      if (path.endsWith("/config/mail")) return { data: { revision: 1, enabled: false, host: "", port: 587, username: "", from: "", useTLS: true, hasPassword: false } };
      return data(request);
    }, touch ? { ...phone, locale: "ru-RU", colorScheme: "dark" } : { locale: "zh-CN" });
    try {
      for (const panel of ["mail", "oss-config", "nats", "general-settings", "ai-providers"] as const) {
        await page.goto(fixture.origin + "/admin?panel=" + panel);
        for (const viewport of sizes.filter(size => (size.width === 390) === touch)) {
          await page.setViewportSize(viewport);
          await checkPanel(page, panel);
        }
      }
    } finally { await close(); }
  }
});

test("M-212 a widened layout must fail even when the browser expands its viewport", async () => {
  const session = await fixture.page(data, phone);
  try {
    await session.page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div style="width:640px">overflow</div>');
    await assert.rejects(assertViewport(session.page), /scroll/);
  } finally { await session.close(); }
});

for (const [group, name] of [["infrastructure", "nats"], ["ai", "ai-models"], ["progression", "level-config"], ["users", "users"]]) {
  test("M-1542 M-368 M-369 M-376 mobile " + name, async () => {
    const { page, close } = await fixture.page(data, { ...phone, locale: "zh-CN" });
    try {
      await open(page, group, name);
      const main = page.locator("main");
      if (name === "nats") await main.locator('input[value="tasks.abc"]').waitFor();
      if (name === "users") await main.getByText("审计人员").first().waitFor();
      const fields = main.locator('input[type="number"]');
      if (name === "ai-models" || name === "level-config") {
        await fields.first().waitFor();
        assert(await fields.count() >= (name === "ai-models" ? 4 : 2));
        for (const input of await fields.all()) {
          assert(await input.evaluate(el => !!el.closest("label")?.innerText.trim()));
          await reachable(input, 32);
        }
        await fields.first().fill(name === "level-config" ? "70" : "3100");
      }
      const save = name === "users" ? main.getByRole("button", { name: "创建用户", exact: true }) : main.locator("button.button-primary:visible").first();
      await reachable(save);
      await tabReachable(save);
      await assertViewport(page);
      if (name === "level-config") {
        await save.tap();
        await main.getByRole("alert").waitFor();
        assert(await fields.nth(1).evaluate(el => document.activeElement === el));
      }
      for (const scroller of await main.locator(".overflow-x-auto:visible").all()) {
        assert(await scroller.evaluate(el => el.getBoundingClientRect().right <= document.documentElement.clientWidth));
      }
    } finally { await close(); }
  });
}
test("M-1542 successful mobile dashboard has real trends and keyboard navigation", async () => {
  const { page, close } = await fixture.page(data, { ...phone, locale: "zh-CN" });
  try {
    await page.goto(fixture.origin + "/admin");
    await page.locator("main").getByText(/8,?213/).first().waitFor();
    await assertViewport(page);
    const menu = page.locator('button[aria-controls="admin-navigation"]');
    await reachable(menu);
    await tabReachable(menu);
    await menu.tap();
    await assertViewport(page);
  } finally { await close(); }
});
test("M-169 M-377 mobile policy fields survive event disposition with no config reread", async () => {
  let reads = 0, reviewed = false;
  const { page, close } = await fixture.page(req => {
    const { path, body } = req;
    if (path.endsWith("/anti-abuse/config")) { reads++; return { data: { ...risk, revision: 2 } }; }
    if (path.endsWith("/anti-abuse/events/event001")) {
      assert.deepEqual(JSON.parse(body), { expectedRevision: 3, disposition: "false_positive", note: "ok" });
      reviewed = true;
      return { data: {} };
    }
    if (path.endsWith("/anti-abuse/events")) return { data: { items: reviewed ? [] : [{ id: "event001", action: "comment.create",
      revision: 3, createdAt: stamp, disposition: "pending", riskScore: 18, username: "reviewer" }] } };
    if (path.includes("/anti-abuse/")) return { data: { items: [], modes: [], actions: [] } };
    return data(req);
  }, { ...phone, locale: "zh-CN" });
  try {
    await open(page, "monitoring", "anti-abuse");
    const fields = page.locator("main fieldset fieldset input");
    await fields.first().fill("9");
    assert.equal(await fields.count(), 7);
    for (const field of await fields.all()) assert(await field.evaluate(el => !!el.closest("label")?.innerText));
    const save = page.locator("main fieldset button.button-primary").first();
    await reachable(save);
    await tabReachable(save);
    await assertViewport(page);
    const disposition = page.locator("main article button").first();
    page.once("dialog", dialog => dialog.accept("ok"));
    await disposition.tap();
    await disposition.waitFor({ state: "detached" });
    assert(reviewed);
    assert.equal(await fields.first().inputValue(), "9");
    assert.equal(reads, 1);
    await assertViewport(page);
  } finally { await close(); }
});

test("OSS shows the private origin and provider failures, then confirms a clean settings save", async () => {
  const path = "/api/v1/admin/config/oss";
  const requestId = "257286f46fb881a8a3ac577bacbd0c91";
  const initial = { ...oss("private"), enabled: true, revision: "a".repeat(64), accessKeyId: "********", hasAccessKeySecret: true };
  let stored = initial;
  const writes: Record<string, unknown>[] = [];
  const { page, close } = await fixture.page(req => {
    if (req.path !== path) return data(req);
    if (req.method === "GET") return { data: stored };
    writes.push(JSON.parse(req.body));
    if (writes.length === 1) return { status: 503, code: "unsafe_storage", error: "private SDK body",
      details: { stage: "lifecycle", reason: "unattested_delivery_origin", operation: "policy", unchanged: true, requestId } };
    if (writes.length === 2) return { status: 503, code: "storage_probe_unavailable", error: "private SDK body",
      details: { stage: "lifecycle", reason: "access_denied", operation: "acl", providerCode: "AccessDenied", providerStatus: 403,
        unchanged: true, requestId: "acl-2", signedURL: "https://test.invalid/?signature=hidden" } };
    stored = { ...initial, revision: "b".repeat(64), prefix: "draft", publicEndpoint: initial.endpoint };
    return { data: stored };
  }, { ...phone, colorScheme: "dark", reducedMotion: "reduce",
    expectedFailures: [{ method: "PUT", path, status: 503, count: 2 }] });
  try {
    await open(page, "oss", "oss-config");
    const origin = page.locator('[name="publicEndpoint"]');
    const save = page.getByRole("button", { name: "Save OSS config" });
    await page.locator('input[name="prefix"][value="fixture"]').fill("draft");
    await origin.fill("https://unverified.example.invalid");
    await save.tap();
    await page.locator('[name="publicEndpoint"][aria-invalid="true"]:focus').waitFor();
    const alert = page.locator("#oss-error");
    const text = await alert.innerText();
    for (const expected of ["MCMODS_OSS_PRIVATE_ORIGINS", "lifecycle / unattested_delivery_origin", "Storage policy", "unchanged", requestId]) {
      assert(text.includes(expected), text);
    }
    assert(await dirty(page));
    assert.equal(await origin.inputValue(), "https://unverified.example.invalid");
    await assertViewport(page);
    // The admin tab follows the public language picker's cross-tab notification.
    for (const locale of ["zh-CN", "en-US"]) {
      await page.evaluate(code => window.dispatchEvent(new StorageEvent("storage", {
        key: "mcmods-ui-locale-sync", newValue: Date.now() + ":" + code,
      })), locale);
      await page.locator(`html[lang="${locale}"]`).waitFor();
      assert((await alert.innerText()).includes(locale === "zh-CN" ? "分发域名尚未通过私有访问确认" : "The delivery domain is unverified"));
      assert((await alert.innerText()).includes(requestId));
      assert.equal(await origin.inputValue(), "https://unverified.example.invalid");
      assert(await dirty(page));
      await assertViewport(page);
    }
    await origin.fill("");
    await save.tap();
    await page.locator("#oss-error:focus").waitFor();
    const denied = await alert.innerText();
    for (const expected of ["acl-2", "lifecycle / access_denied", "Read bucket ACL", "HTTP 403", "AccessDenied"]) assert(denied.includes(expected), denied);
    assert.doesNotMatch(await page.locator("body").innerText(), /private SDK|signature=hidden/);
    assert.equal(await page.locator('[name="prefix"]').inputValue(), "draft");
    await save.tap();
    await page.getByRole("status").filter({ hasText: "OSS config saved" }).waitFor();
    assert.equal(await dirty(page), false);
    assert.equal(await alert.count(), 0);
    assert.equal(await origin.inputValue(), initial.endpoint);
    assert.equal(writes.length, 3);
    assert.equal(writes[2].publicEndpoint, "");
    assert.equal(writes[2].accessKeyId, "********");
    assert.equal(writes[2].accessKeySecret, "");
    assert(writes.every(write => !("provider" in write || "usePathStyle" in write || "initializeIfMissing" in write)));
    await assertViewport(page);
  } finally { await close(); }
});

test("OSS lifecycle uses independent credentials, checks first and confirms a typed missing policy separately", async () => {
  const path = "/api/v1/admin/config/oss/lifecycle";
  const posts: Record<string, unknown>[] = [];
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/config/oss") && req.method === "GET") return { data: { ...oss("saved-bucket"), accessKeyId: "********" } };
    if (req.path !== path || req.method !== "POST") return data(req);
    posts.push(JSON.parse(req.body));
    if (posts.length === 1) return { status: 503, code: "lifecycle_policy_error", error: "private",
      details: { stage: "lifecycle", operation: "get_lifecycle", reason: "missing", requestId: "check-1",
        providerStatus: 404, providerCode: "NoSuchLifecycleConfiguration" } };
    return { data: { lifecycleVerified: true, initialized: posts.length === 2, settingsChanged: false } };
  }, { viewport: { width: 1280, height: 800 }, colorScheme: "light",
    expectedFailures: [{ method: "POST", path, status: 503, count: 1 }] });
  try {
    await open(page, "oss", "oss-config");
    const bucket = page.locator('input[name=bucket]');
    await page.locator('input[value="saved-bucket"]').fill("unsaved-bucket");
    await page.getByText("Bucket lifecycle check", { exact: true }).press("Enter");
    const field = (key: string) => page.locator('[name="lifecycle-' + key + '"]');
    const check = page.getByRole("button", { name: "Check rules", exact: true });
    const init = page.getByRole("button", { name: "Create a 7-day rule if missing" });
    assert.equal(await field("accessKeyId").inputValue(), "");
    assert.equal(await field("usePathStyle").count(), 0);
    await field("provider").selectOption("minio");
    await field("usePathStyle").check();
    await field("endpoint").fill("https://gateway.example.org");
    await field("bucket").fill("fixture-bucket");
    await field("prefix").fill("root");
    await field("accessKeyId").fill("********");
    await check.click();
    await page.locator('[name="lifecycle-accessKeyId"]:focus[aria-invalid=true]').waitFor();
    assert.equal(posts.length, 0);
    await field("accessKeyId").fill("separate-id");
    await field("accessKeySecret").fill("separate-secret");
    await check.press("Enter");
    await init.waitFor();
    assert.deepEqual(posts, [{ provider: "minio", usePathStyle: true, region: "us-east-1", endpoint: "https://gateway.example.org",
      bucket: "fixture-bucket", prefix: "root", accessKeyId: "separate-id", accessKeySecret: "separate-secret", securityToken: "", initializeIfMissing: false }]);
    assert.match(await page.locator("#lifecycle-error").innerText(), /NoSuchLifecycleConfiguration/);
    assert.doesNotMatch(await page.locator("#lifecycle-error").innerText(), /save outcome|separate-secret/i);
    page.once("dialog", dialog => dialog.dismiss());
    await init.click();
    assert.equal(posts.length, 1);
    let prompt = "";
    page.once("dialog", dialog => { prompt = dialog.message(); return dialog.accept(); });
    await init.click();
    await page.getByText(/Created and verified the 7-day/).waitFor();
    assert.match(prompt, /fixture-bucket\/root/);
    assert.equal(posts[1].initializeIfMissing, true);
    assert.equal(await field("accessKeySecret").inputValue(), "");
    assert.equal(await init.count(), 0);
    assert.equal(await bucket.inputValue(), "unsaved-bucket");
    assert(await dirty(page));
    await bucket.fill("saved-bucket");
    assert.equal(await dirty(page), false);
    await field("accessKeyId").fill("check-id");
    await field("accessKeySecret").fill("check-secret");
    await check.click();
    await page.getByText(/Lifecycle rules verified/).waitFor();
    assert.equal(posts[2].initializeIfMissing, false);
    assert.equal(await dirty(page), false);
    await assertViewport(page, 1280);
  } finally { await close(); }
});

test("M-180 M-1535 mobile OSS detects concurrent changes and never sends a stale PUT", async () => {
  let reads = 0, writes = 0;
  const { page, close } = await fixture.page(req => {
    if (!req.path.endsWith("/config/oss")) return data(req);
    if (req.method !== "GET") writes++;
    return { data: oss(++reads === 1 ? "bucket-first" : "bucket-latest") };
  }, phone);
  try {
    await open(page, "oss", "oss-config");
    await page.locator('input[value="bucket-first"]').fill("mine");
    await page.locator("main code").first().waitFor();
    await assertViewport(page);
    const save = page.getByRole("button", { name: "Save OSS config" });
    await reachable(save);
    await tabReachable(save);
    await save.tap();
    await page.getByRole("alert").filter({ hasText: "bucket-latest" }).waitFor();
    assert(await save.isDisabled());
    assert.equal(writes, 0);
    await assertViewport(page);
  } finally { await close(); }
});

const task = { publicId: "task001", code: "original_task", name: "Synthetic task", description: "Synthetic description", icon: "", translations: { "en-US": { name: "Synthetic task", description: "Synthetic description" } }, refreshPeriod: "daily", condition: { action: "edit", metric: "count", target: 1 }, rewards: { experience: 1, currencies: {} }, status: "active" };
for (const [panel, endpoint] of [["currencies", "economy/currencies"], ["shop-items", "shop/items"], ["tasks", "tasks"]]) {
  test("M-173 M-175 M-176 pending receipt preserves the newly selected " + panel + " draft", async () => {
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const items = ["First", "Second"].map((name, i) => ({
      ...task, publicId: "entry00" + i, code: "code" + i, name, translations: { "en-US": { name, description: name } },
      transferTaxBps: 0, displayOrder: i, priceCurrency: "diamond", priceAmount: 10, config: { marker: i },
      itemType: "profile_background", purchasePermission: "", usePermission: "",
    }));
    const writes: Record<string, unknown>[] = [];
    const { page, close } = await fixture.page(async req => {
      if (req.path.endsWith("/" + endpoint + "/entry000")) {
        const body = JSON.parse(req.body);
        writes.push(body);
        started.resolve();
        await release.promise;
        return { data: { ...items[0], ...body } };
      }
      if (req.path.endsWith("/" + endpoint)) {
        if (panel === "tasks") return { data: { items } };
        if (!req.url.searchParams.has("limit")) return { status: 422, code: "PAGE_TOO_LARGE", error: "Reduce limit" };
        const offset = Number(req.url.searchParams.get("offset"));
        assert.equal(req.url.searchParams.get("limit"), "25");
        return { data: { items: [items[offset]], offset, limit: 25, hasMore: offset === 0, nextOffset: offset + 1 } };
      }
      if (req.path.endsWith("/economy/currencies")) return { data: { items: [{ ...items[0], code: "diamond" }] } };
      return data(req);
    });
    try {
      await open(page, panel === "tasks" ? "progression" : "economy", panel);
      const row = (name: string) => page.getByRole("button", { name: new RegExp(name) }).first();
      const code = page.locator("input.field.font-mono").first();
      const json = page.locator("textarea.font-mono");
      await row("First").click();
      if (panel === "tasks") {
      assert.equal(await page.locator('select:has(option[value="purchase"]) option[value="view"]').count(), 0);
      await page.locator('select:has(option[value="purchase"])').selectOption("purchase");
    }
    await code.fill("first_edit");
      if (panel === "shop-items") await json.fill('{"edit":1}');
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await started.promise;
      assert(await code.isDisabled());
      await row("Second").click();
      await code.fill("second_edit");
      if (panel === "shop-items") {
        assert.equal(JSON.parse(await json.inputValue()).marker, 1);
        await json.fill('{"edit":2}');
      }
      release.resolve();
      const notice = page.getByRole("alertdialog");
      await notice.getByRole("button", { name: "Close" }).click();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].code, "first_edit");
      assert.equal(await code.inputValue(), "second_edit");
      if (panel === "shop-items") {
        assert.deepEqual(writes[0].config, { edit: 1 });
        assert.equal(Object.hasOwn(writes[0], "configText"), false);
        assert.equal(await json.inputValue(), '{"edit":2}');
      }
      await row("First").click();
      await row("Second").click();
      assert.equal(await code.inputValue(), "second_edit");
    } finally { release.resolve(); await close(); }
  });
}

test("M-174 M-1368 the economy save locks the complete draft and new rewards choose unused pairs", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const config = { checkin: { enabled: true, amount: 1, minimumHours: 24, currency: "diamond" },
    downloadRewards: [{ objectType: "mod", currency: "diamond", amount: 2, downloadsPerReward: 10 }] };
  const { page, close } = await fixture.page(async req => {
    if (req.path.endsWith("/economy/currencies")) return { data: { items: [{ code: "diamond", publicId: "coin01", name: "Diamond", status: "active" }] } };
    if (req.path.endsWith("/economy/config")) {
      if (req.method === "PUT") { started.resolve(); await release.promise; return { data: JSON.parse(req.body) }; }
      return { data: config };
    }
    return data(req);
  });
  try {
    await open(page, "economy", "economy-config");
    await page.locator("main form input[type=number]").first().fill("8");
    for (const input of await page.locator("main form input[type=number]").all()) assert(await input.evaluate(el => !!el.closest("label")?.innerText.trim()));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await started.promise;
    assert.equal(await page.locator("main form :is(input,select,button):enabled").count(), 0);
    release.resolve();
    await page.getByRole("alertdialog").waitFor();
    assert.equal(await page.locator("main form input[type=number]").first().inputValue(), "8");
  } finally { release.resolve(); await close(); }
});

test("M-171 ban captures one request and freezes the submitted form until receipt", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let writes = 0;
  const { page, close } = await fixture.page(async req => {
    if (req.path.endsWith("/admin/bans")) {
      if (req.method === "POST") { writes++; started.resolve(); await release.promise; return { data: { publicId: "ban00001" } }; }
      return { data: { items: [], hasMore: false, nextCursor: "" } };
    }
    return data(req);
  });
  try {
    await open(page, "reviews", "bans");
    const uid = page.locator('[name="userId"]');
    await uid.fill("testuser1");
    await page.locator('select[name="reasonCode"]').selectOption("harassment");
    await page.locator('form:has([name="userId"])').evaluate(form => {
      (form as HTMLFormElement).requestSubmit();
      (form as HTMLFormElement).requestSubmit();
    });
    await started.promise;
    assert(await uid.isDisabled());
    assert(await page.locator('[name="endsAt"]').isDisabled());
    release.resolve();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[name="userId"]')?.value === "");
    assert.equal(writes, 1);
  } finally { release.resolve(); await close(); }
});

test("M-187 unresolved references retry a failed cursor and commit history once", async () => {
  const reads: string[] = [];
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/unresolved-reference-types")) return { data: { items: [] } };
    if (req.path.endsWith("/unresolved-references")) {
      const cursor = req.url.searchParams.get("cursor") ?? "";
      reads.push(cursor);
      if (reads.length === 2) return { status: 503, error: "Unavailable" };
      return { data: { items: [], hasMore: !cursor, nextCursor: cursor ? "" : "next/+" } };
    }
    return data(req);
  }, { expectedFailures: [{ path: "/api/v1/admin/unresolved-references", method: "GET", status: 503, count: 1 }] });
  try {
    await open(page, "content", "unresolved-references");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Next").click();
    await button("Retry").waitFor();
    await button("Next").click();
    await button("Previous").click();
    await page.locator("main button:enabled").filter({ hasText: /^Next$/ }).waitFor();
    assert.deepEqual(reads, ["", "next/+", "next/+", ""]);
  } finally { await close(); }
});

test("M-181 M-699 dead letters serialize replays and block stale rows after failed pagination", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let writes = 0;
  const { page, close } = await fixture.page(async req => {
    if (req.path.endsWith("/replay")) { writes++; started.resolve(); await release.promise; return { data: { eventId: "e1", deliveryId: "delivery1" } }; }
    if (req.path.endsWith("/dead-letters")) {
      if (req.url.searchParams.has("cursor")) return { status: 503, error: "Failure" };
      return { data: { items: [1, 2].map(id => ({ id, eventId: "e" + id, eventType: "work", failedAt: stamp, attempts: 3,
        status: "unresolved", failureStage: "publish", lastError: "test" })), limit: 50, hasMore: true, nextCursor: "older" } };
    }
    return data(req);
  });
  try {
    await open(page, "infrastructure", "nats");
    const replay = page.getByRole("button", { name: "Replay", exact: true });
    page.on("dialog", dialog => dialog.accept());
    await replay.first().click();
    await started.promise;
    assert(await replay.last().isDisabled());
    release.resolve();
    await page.getByText(/delivery1/).waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
    assert(await replay.first().isDisabled());
    assert.equal(writes, 1);
  } finally { release.resolve(); await close(); }
});

test("M-192 M-1383 About retains each locale and rebases only edited fields", async () => {
  const writes: { baseRevision: number; title: string; bodyMarkdown: string }[] = [];
  const { page, close } = await fixture.page(req => {
    if (req.path.includes("/site-affairs/about/")) {
      const locale = req.path.split("/").pop();
      if (req.method === "PUT") {
        writes.push(JSON.parse(req.body));
        if (writes.length === 1) return { status: 409, code: "SITE_PAGE_EDIT_CONFLICT", error: "Changed elsewhere" };
      }
      return { data: { locale, title: "Server " + locale, bodyMarkdown: writes.length ? "Colleague" : "Original", revision: writes.length + 1 } };
    }
    return data(req);
  });
  try {
    await open(page, "site-affairs", "site-about");
    const title = page.getByRole("textbox", { name: "Title", exact: true });
    await title.fill("My English");
    await page.getByRole("tab", { name: /^简体中文/ }).click();
    await page.locator('input[value="Server zh-CN"]').waitFor();
    await title.fill("我的草稿");
    await page.getByRole("tab", { name: /^English/ }).click();
    await page.locator('input[value="My English"]').waitFor();
    const save = page.getByRole("button", { name: "Save draft", exact: true });
    await save.click();
    await page.getByRole("button", { name: "Compare with the latest settings" }).click();
    await page.getByRole("button", { name: "Apply my edits" }).click();
    assert.equal(await title.inputValue(), "My English");
    assert.equal(await page.locator("main textarea").inputValue(), "Colleague");
    await save.click();
    await page.getByRole("tab", { name: /^简体中文/ }).click();
    await page.locator('input[value="我的草稿"]').waitFor();
    assert.deepEqual(writes.map(item => [item.title, item.baseRevision, item.bodyMarkdown]),
      [["My English", 1, "Original"], ["My English", 2, "Colleague"]]);
  } finally { await close(); }
});

test("M-193 changelog isolates an unsaved new entry, date, languages and two existing records", async () => {
  const entries = ["Item A", "Item B"].map((title, i) => ({
    id: "entry000" + i, changeDate: "2026-11-0" + (i + 1), status: "draft", updatedAt: stamp,
    translations: { "en-US": { title, status: "draft", bodyMarkdown: "English" } },
  }));
  const { page, close } = await fixture.page(req => req.path.endsWith("/site-affairs/changelogs")
    ? { data: { items: entries, hasMore: false, nextCursor: "", limit: 30 } } : data(req));
  try {
    await open(page, "site-affairs", "site-changelogs");
    const title = page.getByRole("textbox", { name: "Title", exact: true });
    const row = (name: string) => page.getByRole("button", { name: new RegExp(name) });
    await title.fill("New draft");
    await row("Item A").click();
    await title.fill("First draft");
    const date = page.locator('form input[type="date"]');
    await date.fill("2026-11-09");
    await page.getByRole("tab", { name: /^简体中文/ }).click();
    await title.fill("第一条");
    await row("Item B").click();
    await title.fill("Second draft");
    await row("Item A").click();
    assert.equal(await title.inputValue(), "第一条");
    assert.equal(await date.inputValue(), "2026-11-09");
    await page.getByRole("tab", { name: /^English/ }).click();
    assert.equal(await title.inputValue(), "First draft");
    await page.getByRole("button", { name: /^Create/ }).first().click();
    assert.equal(await title.inputValue(), "New draft");
    await row("Item B").click();
    assert.equal(await title.inputValue(), "Second draft");
  } finally { await close(); }
});

test("M-370 M-1515 15-column audit record preserves long values and purges sensitive details on close", async () => {
  const long = "long-value-".repeat(42), payload = { nested: { value: long } };
  let requests = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/logs")) return { data: { items: [{ id: 17, action: "Published", category: "admin_operation",
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["field" + i, i])), created_at: stamp, user_agent: long, payload }],
      hasMore: false, nextCursor: "", limit: 100 } };
    if (req.path.endsWith("/logs/detail")) {
      assert.equal(req.method, "POST");
      assert.deepEqual(JSON.parse(req.body), { category: "admin_operation", id: 17, purpose: "Support ticket" });
      requests++;
      return { data: { value: "Authorized raw details" } };
    }
    return data(req);
  });
  try {
    await open(page, "logs", "logs-admin");
    await page.getByText("Published", { exact: true }).waitFor();
    const headers = await page.locator("main th").allTextContents();
    const cell = (name: string) => page.locator("main tbody tr").first().locator("td").nth(headers.indexOf(name));
    assert(headers.length >= 18 && headers.includes("user_agent") && headers.includes("payload"));
    await cell("payload").locator("summary").click();
    assert.deepEqual(JSON.parse(await cell("payload").locator("pre").innerText()), payload);
    assert.match(await cell("created_at").locator("summary").innerText(), /\d+:\d+:\d+/);
    const details = page.locator('details:has(input[name="purpose"])');
    await details.locator("summary").click();
    await details.locator("input").fill("Support ticket");
    await details.getByRole("button").click();
    await details.getByText(/Authorized raw details/).waitFor();
    await details.locator("summary").click();
    await details.locator("pre").waitFor({ state: "detached" });
    assert.equal(requests, 1);
  } finally { await close(); }
});

test("M-753 console failures and missing negative cases fail at fixture teardown", async () => {
  const first = await fixture.page(data);
  await first.page.evaluate(() => console.error("Intentional console sentinel"));
  await assert.rejects(first.close(), /Intentional console sentinel/);
  const missing = await fixture.page(data, { expectedFailures: [{ path: "/api/v1/admin/users", method: "GET", status: 403, count: 1 }] });
  await assert.rejects(missing.close(), /Missing expected responses/);
});

test("M-690 M-1507 repeat search updates the mobile activity card with its actor", async () => {
  let reads = 0;
  const { page, close } = await fixture.page(req => {
    if (!req.path.endsWith("/admin/activity")) return data(req);
    return { data: { items: [{ id: "event", userId: "actor0001", username: "Contributor", action: "create", objectType: "mod",
      occurredAt: stamp, objectPublicId: "object".repeat(30), markdownAddedBytes: 100 + ++reads }], hasMore: false, nextCursor: "" } };
  }, phone);
  try {
    await open(page, "monitoring", "activity-monitor");
    const card = page.getByRole("article").filter({ hasText: "Contributor" });
    await card.getByText(/101$/).waitFor();
    await page.locator('main form button[type="submit"]').tap();
    await card.getByText(/102$/).waitFor();
    assert.match(await card.innerText(), /actor0001/);
    assert.equal(reads, 2);
    await assertViewport(page);
  } finally { await close(); }
});

test("M-697 M-1375 M-1514 parser writes freeze all switches and long notices contain and return focus", async () => {
  const release = Promise.withResolvers<void>();
  const config = {
    core: true, abbreviations: true, emoji: true, footnotes: true, subscript: true, superscript: true, taskLists: true,
    katex: true, expandTabs: true, imageSize: true, plantUML: false, codeHighlight: true, enhancedTables: true,
    collapsibleBlocks: true, alertBlocks: true, toc: true, tabSize: 2, plantUMLServer: "/plantuml", tocMinDepth: 2, tocMaxDepth: 3,
  };
  const { page, close } = await fixture.page(async req => {
    if (!req.path.endsWith("/admin/config/markdown")) return data(req);
    if (req.method === "GET") return { data: config };
    await release.promise;
    return { data: JSON.parse(req.body) };
  }, phone);
  try {
    await open(page, "system", "markdown");
    const save = page.getByRole("button", { name: "Save Markdown settings" });
    const inputs = page.locator("main input[type=checkbox]");
    await inputs.first().uncheck();
    const write = page.waitForRequest(r => r.method() === "PUT" && r.url().endsWith("/config/markdown"));
    await save.tap();
    assert.equal((await write).postDataJSON().core, false);
    assert(await inputs.last().isDisabled());
    release.resolve();
    await save.waitFor();
    assert(!await inputs.first().isChecked());
    assert.equal(await page.getByRole("alertdialog").count(), 0);
    await save.focus();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("mcmods-admin-notice",
      { detail: { title: "Long notice", message: "Diagnostic".repeat(500) } })));
    const notice = page.getByRole("alertdialog", { name: "Long notice" });
    await notice.waitFor();
    assert(await notice.locator("p").evaluate(node => node.scrollHeight > node.clientHeight));
    await reachable(notice.getByRole("button"));
    await notice.getByRole("button").focus();
    for (const key of ["Tab", "Shift+Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      assert(await notice.evaluate(node => node.contains(document.activeElement)));
    }
    await page.keyboard.press("Escape");
    await notice.waitFor({ state: "detached" });
    assert(await save.evaluate(node => node === document.activeElement));
    await assertViewport(page);
  } finally { release.resolve(); await close(); }
});

test("M-696 logo cannot be removed while an upload is pending", async () => {
  const release = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async req => {
    if (req.path === "/api/v1/site/config") return { data: { revision: 1, siteName: "Site", logoUrl: "/favicon.ico" } };
    if (req.path.endsWith("logo-upload-authorization")) {
      await release.promise;
      return { data: { authorization: "SiteLogo controlled" } };
    }
    return data(req);
  });
  try {
    await page.route("**/api/site-logo", route => route.fulfill({ json: { url: "/favicon.ico" } }));
    await open(page, "system", "general-settings");
    const remove = page.getByRole("button", { name: "Remove logo" });
    await remove.waitFor();
    const start = page.waitForRequest(r => r.url().endsWith("logo-upload-authorization"));
    await page.locator('main input[type=file]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("test") });
    await start;
    assert(await remove.isDisabled());
    assert(await page.locator("main input[type=file]").isDisabled());
    const finish = page.waitForResponse(r => r.url().endsWith("/api/site-logo"));
    release.resolve();
    await finish;
    await remove.click();
    await remove.waitFor({ state: "detached" });
  } finally { release.resolve(); await close(); }
});

test("M-1512 M-1168 OAuth copies the edited and default redirect targets from a single row and imports have a dedicated editor", async () => {
  const redirectUri = "https://callback.example.test/" + "token".repeat(24);
  const providers = Object.fromEntries(["wechat", "qq", "google", "github"].map(key =>
    [key, { enabled: false, clientId: "", hasClientSecret: false, redirectUri: key === "qq" ? redirectUri : "" }]));
  const provider = { enabled: false, baseUrl: "https://provider.example.test" };
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/admin/config/auth")) return { data: { auth: { allowRegistration: true, emailPasswordLogin: true,
      usernamePasswordLogin: true, userIDPasswordLogin: true, emailCodeLogin: false, requireEmailVerification: true, passwordMinLength: 8,
      tokenTTLHours: 24 }, oauth: { providers } } };
    if (req.path.endsWith("/admin/config/mod-imports")) return { data: { revision: "a".repeat(64), userAgent: "Catalog browser",
      requestTimeoutSeconds: 20, modrinth: provider, curseforge: provider, github: provider } };
    return data(req);
  }, phone);
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: (url: string) => Reflect.set(window, "copied", url) },
    }));
    await open(page, "system", "auth");
    const input = page.locator('[name="qq.redirectUri"]');
    assert.equal(await input.inputValue(), redirectUri);
    const row = input.locator("../..");
    assert.equal(await row.locator("code").count(), 0);
    assert.equal(await row.getByRole("button").count(), 2);
    for (const [index, url] of [redirectUri, "https://api.example.test/api/v1/auth/oauth/qq/callback"].entries()) {
      await row.getByRole("button").nth(index).tap();
      assert.equal(await page.evaluate(() => Reflect.get(window, "copied")), url);
    }
    await assertViewport(page);
    await open(page, "automation", "mod-import-settings");
    await page.locator('input[value="Catalog browser"]').waitFor();
    await assertViewport(page);
  } finally { await close(); }
});

test("M-1427 fixture identities give edit access only to the chosen project", async () => {
  for (const role of ["guest", "reader", "editor", "creator", "admin"] as const) {
    const { page, close } = await fixture.page(() => undefined, { role, projectId: "catalog01",
      expectedFailures: role === "guest" ? [{ method: "GET", path: "/api/v1/auth/me", status: 401, count: 1 }] : [] });
    try {
      await page.goto(fixture.origin + "/api/live");
      const result = await page.evaluate(async () => {
        const api = "https://api.example.test/api/v1/";
        const me = await fetch(api + "auth/me");
        const project = await fetch(api + "mods/catalog01");
        return { status: me.status, rules: (await me.json()).data?.permissionRules, project: (await project.json()).data };
      });
      assert.equal(result.status, role === "guest" ? 401 : 200);
      const codes = role === "admin" ? ["*"] : role === "editor" ? ["project.edit.catalog01"] :
        role === "creator" ? ["project.create", "project.create.mod"] : [];
      assert.deepEqual((result.rules ?? []).map((rule: { code: string }) => rule.code), codes);
      assert.equal(result.project.canEdit, role === "admin" || role === "editor");
    } finally { await close(); }
  }
});

test("M-1371 M-968 M-969 OSS copy failure reuses one ticket, scan rereads the file and pending upload can stop", async () => {
  const id = "ossfile01";
  const file = { id, originalName: "evidence.png", objectKey: "synthetic/example.png", source: "admin", category: "project",
    status: "active", scanStatus: "clean", storedSha256: "b".repeat(64), sha256: "a".repeat(64), sizeBytes: 22, createdAt: stamp, updatedAt: stamp };
  const url = "https://media.example.test/download?id=owned";
  let signs = 0, reads = 0, writes = 0, completions = 0;
  const release = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async req => {
    if (req.path.endsWith("/config/oss")) return { data: oss("bucket-first") };
    if (req.path.endsWith("/oss/files")) {
      if (req.url.searchParams.get("fileId") === id) reads++;
      return { data: { items: [file], hasMore: false, nextCursor: "" } };
    }
    if (req.path.endsWith("/oss/files/presign")) {
      assert.deepEqual(JSON.parse(req.body), { fileId: id });
      signs++;
      return { data: { url, expiresAt: new Date(Date.now() + 60_000).toISOString() } };
    }
    if (req.path.endsWith("/oss/files/" + id + "/scan")) {
      assert.equal(req.method, "PATCH");
      assert.deepEqual(JSON.parse(req.body), { status: "rejected", note: "Manual review", expectedStoredSha256: file.storedSha256 });
      writes++;
      file.scanStatus = "rejected";
      file.status = "quarantined";
      return { data: { id, scanStatus: file.scanStatus, status: file.status } };
    }
    if (req.path.endsWith("/oss/uploads/presign")) {
      await release.promise;
      return { data: { uploadRequired: false, file } };
    }
    if (req.path.endsWith("/oss/uploads/complete")) completions++;
    return data(req);
  }, phone);
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => { throw new Error("Denied"); } },
    }));
    await open(page, "oss", "oss-files");
    const row = page.getByRole("row").filter({ hasText: file.originalName });
    const copy = row.getByRole("button", { name: "Copy temporary URL" });
    await copy.tap();
    await row.locator("input[readonly]").waitFor();
    await copy.tap();
    assert.equal(await row.locator("input[readonly]").inputValue(), url);
    assert.equal(signs, 1);
    await row.locator("summary").tap();
    await row.locator("select").selectOption("rejected");
    await row.locator("textarea").fill("Manual review");
    page.once("dialog", dialog => dialog.accept());
    await row.getByRole("button", { name: "Save", exact: true }).tap();
    await page.getByText("Manual review", { exact: true }).first().waitFor();
    await page.getByText("currentStatus", { exact: true }).waitFor();
    assert.equal(reads, 1);
    assert.equal(writes, 1);
    assert.equal(await row.locator("input[readonly]").count(), 0);
    assert(await copy.isDisabled());
    const input = page.locator("main input[name=file]");
    await input.setInputFiles({ name: "stopped.png", mimeType: "image/png", buffer: Buffer.from("Synthetic") });
    const start = page.waitForRequest(r => r.url().endsWith("/oss/uploads/presign"));
    await input.locator("xpath=ancestor::form[1]").locator('button[type="submit"]').tap();
    const request = await start;
    const cancelled = page.waitForEvent("requestfailed", { predicate: r => r === request });
    await page.getByRole("button", { name: "Cancel", exact: true }).tap();
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    release.resolve();
    await page.locator("main progress").waitFor({ state: "detached" });
    assert.equal(completions, 0);
    await assertViewport(page);
  } finally { release.resolve(); await close(); }
});

test("M-1363 M-1364 cleanup honors the published delete permission and expires its confirmation", async () => {
  let attempts = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/activity-logs/retention")) return { data: { config: { version: 5, enabled: true, runIntervalMinutes: 60,
      default: { enabled: true, allowDelete: true, retentionDays: 365, batchSize: 1000 }, actions: {} }, actions: ["view"], objectTypes: ["mod"] } };
    if (req.path.endsWith("/cleanup/preview")) return { data: { previewId: "preview01", confirmationToken: "only-valid-briefly", confirmationText: "DELETE 1",
      dangerous: false, matchedCount: 1, byAction: { view: 1 }, byObjectType: { mod: 1 }, byUser: {}, samples: [], snapshotBefore: stamp, expiresInSeconds: 1 } };
    if (req.path.endsWith("/cleanup/execute")) attempts++;
    return data(req);
  });
  try {
    await open(page, "logs", "activity-retention");
    await page.locator('main tbody tr').first().getByRole("checkbox").nth(1).uncheck();
    const action = page.getByRole("checkbox", { name: "view", exact: true });
    assert(await action.isEnabled());
    assert(await action.isChecked());
    await page.getByRole("button", { name: "Preview cleanup", exact: true }).click();
    const field = page.getByRole("textbox", { name: "Type DELETE 1 to confirm" });
    await field.fill("DELETE 1");
    const submit = page.getByRole("button", { name: "Delete in batches" });
    assert(await submit.isEnabled());
    await submit.waitFor({ state: "detached" });
    assert.equal(await field.count(), 0);
    assert.equal(attempts, 0);
  } finally { await close(); }
});

test("M-180 OSS 409 cannot replay a replacement secret after rebasing", async () => {
  let attempts = 0;
  const { page, close } = await fixture.page(req => {
    if (!req.path.endsWith("/config/oss")) return data(req);
    if (req.method === "PUT") {
      attempts++;
      return { status: 409, code: "OSS_CONFIG_CHANGED", error: "Configuration changed" };
    }
    return { data: { ...oss(attempts ? "updated-bucket" : "original-bucket"), hasSecurityToken: true } };
  }, { expectedFailures: [{ method: "PUT", path: "/api/v1/admin/config/oss", status: 409, count: 1 }] });
  try {
    await open(page, "oss", "oss-config");
    await page.locator('input[value="original-bucket"]').waitFor();
    await page.locator('input[value="fixture"]').fill("mine");
    const secrets = page.locator('main input[type="password"]');
    await secrets.first().fill("synthetic-secret");
    await secrets.last().fill("synthetic-token");
    await page.getByRole("button", { name: "Save OSS config" }).click();
    await page.getByRole("button", { name: "Apply my edits" }).click();
    await page.locator('input[value="updated-bucket"]').waitFor();
    assert.equal(await page.locator('input[value="mine"]').count(), 1);
    assert.deepEqual(await secrets.evaluateAll(nodes => nodes.map(n => (n as HTMLInputElement).value)), ["", ""]);
    assert.equal(attempts, 1);
  } finally { await close(); }
});

test("M-691 M-917 M-1079 task search debounces text and pages exact filters with CNY costs", async () => {
  const queries: URLSearchParams[] = [];
  const { page, close } = await fixture.page(req => {
    if (!req.path.endsWith("/admin/ai/tasks")) return data(req);
    const query = req.url.searchParams;
    queries.push(query);
    const next = query.has("cursor");
    return { data: [{ id: next ? 2 : 1, task_uid: next ? "ai_next" : "ai_current", status: "completed", cost_micros: 1250000, created_at: stamp }],
      headers: next || query.has("taskUid") ? { "X-Has-More": "false" } : { "X-Has-More": "true", "X-Next-Cursor": "fixture-cursor" } };
  }, phone);
  try {
    await open(page, "ai", "ai-task-logs");
    const row = page.getByRole("row").filter({ hasText: "ai_current" });
    await row.waitFor();
    assert.match(await row.innerText(), /1\.250000/);
    const form = page.locator("main form").filter({ hasText: "Task UID" });
    const query = form.locator("input[placeholder]");
    const searched = page.waitForResponse(r => new URL(r.url()).searchParams.get("q") === "archive");
    await query.pressSequentially("archive");
    await searched;
    assert.equal(queries.length, 2);
    await form.locator("input[type=text]").nth(0).fill("ai_current");
    await form.locator("input[type=text]").nth(1).fill("translation");
    await form.locator("input[type=date]").first().fill("2026-10-01");
    const response = page.waitForResponse(r => new URL(r.url()).searchParams.get("taskUid") === "ai_current");
    await form.locator("button[type=submit]").tap();
    await response;
    const more = page.getByRole("button", { name: "Load more", exact: true });
    await more.waitFor({ state: "detached" });
    assert.equal(queries[2].get("taskUid"), "ai_current");
    await form.locator("input[type=text]").first().clear();
    await form.locator("button[type=submit]").tap();
    await more.tap();
    await page.getByText("ai_next", { exact: true }).waitFor();
    assert.equal(queries.length, 5);
    assert.equal(queries[4].get("cursor"), "fixture-cursor");
    assert(!queries[4].has("taskUid"));
    for (const [key, value] of Object.entries({ from: "2026-10-01", taskType: "translation", q: "archive" }))
      assert.equal(queries[4].get(key), value);
    await assertViewport(page);
  } finally { await close(); }
});

test("M-403 scan conflicts keep the note and require rebasing against the reread digest", async () => {
  const file = { id: "file00001", originalName: "review.png", objectKey: "private/example.png", source: "admin", category: "project",
    status: "active", scanStatus: "clean", storedSha256: "a".repeat(64), sizeBytes: 22, createdAt: stamp, updatedAt: stamp };
  const writes: Array<{ expectedStoredSha256: string; note: string }> = [];
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/config/oss")) return { data: oss("private") };
    if (req.path.endsWith("/oss/files")) return { data: { items: [file], hasMore: false } };
    if (req.path.endsWith("/files/file00001/scan")) {
      writes.push(JSON.parse(req.body));
      if (writes.length === 1) {
        file.scanStatus = "pending";
        file.storedSha256 = "b".repeat(64);
        return { status: 409, error: "Changed proof" };
      }
      file.scanStatus = "rejected";
      return { data: { ...file } };
    }
    return data(req);
  }, phone);
  try {
    await open(page, "oss", "oss-files");
    const row = page.getByRole("row").filter({ hasText: file.originalName });
    await row.locator("summary").tap();
    await row.locator("select").selectOption("rejected");
    await row.locator("textarea").fill("Compare both hashes");
    const save = row.getByRole("button", { name: "Save", exact: true });
    page.once("dialog", dialog => dialog.accept());
    await save.tap();
    const apply = row.getByRole("button", { name: "Apply my edits" });
    await apply.waitFor();
    assert.ok(await save.isDisabled());
    assert.equal(await row.locator("textarea").inputValue(), "Compare both hashes");
    await apply.tap();
    page.once("dialog", dialog => dialog.accept());
    await save.tap();
    await page.getByText("currentStatus", { exact: true }).waitFor();
    assert.deepEqual(writes.map(w => w.expectedStoredSha256), ["a".repeat(64), "b".repeat(64)]);
    assert.equal(writes[1].note, "Compare both hashes");
  } finally { await close(); }
});

test("Site documents keep page and locale drafts separate and publish only the selected revision", async () => {
  const writes: Array<{ path: string; title: string; baseRevision: number; publish: boolean }> = [];
  const { page, close } = await fixture.page(request => {
    const match = request.path.match(/\/admin\/site-affairs\/(about|terms|privacy)\/([^/]+)$/);
    if (!match) return data(request);
    const [, code, locale] = match;
    if (request.method === "PUT") writes.push({ path: request.path, ...JSON.parse(request.body) });
    return { data: { code, locale, revision: code === "terms" ? 42 : 13, title: code + " " + locale, bodyMarkdown: "**" + code + " preview**" } };
  });
  try {
    await open(page, "site-affairs", "site-about");
    const title = page.getByRole("textbox", { name: "Title", exact: true });
    const select = (name: string) => page.getByRole("radio", { name, exact: true }).check();
    await title.fill("About draft");
    await select("Terms of Service");
    await page.locator('input[value="terms en-US"]').waitFor();
    await title.fill("Terms draft");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.locator(".markdown-preview strong").getByText("terms preview").first().waitFor();
    await select("Privacy Policy");
    await page.locator('input[value="privacy en-US"]').waitFor();
    await page.getByRole("tab", { name: /^简体中文/ }).click();
    await page.locator('input[value="privacy zh-CN"]').waitFor();
    await title.fill("隐私政策草稿");
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await page.locator('input[value="privacy zh-CN"]').waitFor();
    await select("Terms of Service");
    await page.getByRole("tab", { name: /^English/ }).click();
    await page.locator('input[value="Terms draft"]').waitFor();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.locator('input[value="terms en-US"]').waitFor();
    await select("About");
    await page.locator('input[value="About draft"]').waitFor();
    assert.deepEqual(writes.map(item => [item.path, item.baseRevision, item.publish, item.title]), [
      ["/api/v1/admin/site-affairs/privacy/zh-CN", 13, false, "隐私政策草稿"],
      ["/api/v1/admin/site-affairs/terms/en-US", 42, true, "Terms draft"],
    ]);
  } finally { await close(); }
});
