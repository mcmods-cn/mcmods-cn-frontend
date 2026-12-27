import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

const dirty = (page: Page) => page.locator(".admin-workspace > header [role=status]");
async function fits(page: Page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
}
async function checkDraft(page: Page, edited: boolean) {
  await dirty(page).waitFor({ state: edited ? "visible" : "detached" });
  assert.equal(await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))),
    edited, "the badge and page exit guard must agree on " + page.url());
}

async function checkTrash(header: Locator, input: Locator) {
  const trash = header.locator("button[data-tone=danger]");
  await trash.waitFor();
  const [button, bar, field] = await Promise.all([trash.boundingBox(), header.boundingBox(), input.boundingBox()]);
  assert(button && bar && field);
  assert(Math.abs(button.x + button.width - bar.x - bar.width) <= 1, "trash at the right edge");
  assert(button.y >= bar.y && button.y - bar.y <= 8, "trash belongs on the first header line");
  assert(button.y + button.height <= bar.y + bar.height && bar.y + bar.height < field.y);
}

async function checkSticky(header: Locator) {
  // Scroll through a row, then hit-test every covered column. A transparent
  // header or an exposed strip at the top must fail even if the box is sticky.
  const result = await header.evaluate(async node => {
    const scroller = node.closest(".focus-scroll")!;
    scroller.scrollTop = 157;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = node.getBoundingClientRect(), top = scroller.getBoundingClientRect().top;
    const covered = [...scroller.querySelectorAll("section button")].map(card => card.getBoundingClientRect())
      .filter(rect => rect.top < box.bottom && rect.bottom > top);
    const exposed = covered.filter(rect => {
      const x = rect.left + rect.width / 2;
      for (let y = Math.max(rect.top, top) + 0.5; y < Math.min(rect.bottom, box.bottom); y++) {
        if (document.elementFromPoint(x, y)?.closest("section button")) return true;
      }
      return false;
    });
    return { offset: box.top - top, scroll: scroller.scrollTop, covered: covered.length,
      exposed: exposed.length, background: getComputedStyle(node).backgroundColor };
  });
  assert(result.scroll > 0 && result.covered > 0, "a card must actually pass under the header");
  assert(Math.abs(result.offset) <= 1, JSON.stringify(result));
  assert.equal(result.exposed, 0);
  assert.match(result.background, /^rgb\(/);
}

async function selectPanel(page: Page, group: string, id: string) {
  const toggle = page.locator('[data-admin-group="' + group + '"]');
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.locator('[data-admin-panel="' + id + '"]').click();
}

test("user filters and cleanup criteria stay clean, retained edits survive navigation, receipts clear the guard", async () => {
  const user = { id: "actor0001", username: "builder", displayName: "Builder One", status: "active",
    roleCodes: ["registered"], createdAt: "2026-12-25T04:00:00Z", email: "example@example.invalid" };
  const config = { version: 2, enabled: true, runIntervalMinutes: 60,
    default: { enabled: true, allowDelete: true, retentionDays: 30, batchSize: 200 }, actions: {} };
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/users") return { data: { items: [user,
      { ...user, id: "actor0002", displayName: "Robot", username: "robot", status: "system", avatarUrl: "", directPermissions: [] }] } };
    if (path === "/api/v1/users/actor0001/card") return { data: { id: user.id, avatarUrl: "/favicon.svg" } };
    if (path === "/api/v1/admin/users/actor0001/permissions") return { data: { directPermissions: [{ allow: true, code: "admin.*" }] } };
    if (path === "/api/v1/admin/activity-logs/retention") {
      if (method === "PUT") {
        assert.equal(JSON.parse(body).expectedVersion, 2);
        return { data: { ...config, version: 3, runIntervalMinutes: 90 } };
      }
      return { data: { config, actions: ["view"], objectTypes: ["mod"] } };
    }
  });
  const { page } = browser;
  try {
    const prompts: string[] = [];
    page.on("dialog", dialog => { prompts.push(dialog.message()); void dialog.accept(); });
    await page.goto(fixture.origin + "/admin?panel=users");
    const row = page.getByRole("button", { name: /Builder One.*builder.*actor0001/ });
    await row.locator("img").waitFor();
    await row.locator("img").evaluate(image => (image as HTMLImageElement).decode());
    await row.getByText("registered", { exact: true }).waitFor();
    await row.getByText("Active", { exact: true }).waitFor();
    assert.equal(await page.locator(".admin-workspace [role=group] button[aria-pressed]").count(), 6);
    await row.getByText(/Direct permissions.*1/i).waitFor();
    assert(!((await row.innerText()).includes("@example.invalid")));
    await checkDraft(page, false);
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    const filters = page.locator(".admin-workspace [role=group] button[aria-pressed]");
    const rows = await filters.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
    assert.deepEqual(rows, [rows[0], rows[0], rows[0], rows[3], rows[3], rows[3]]);
    assert(rows[3] > rows[0]);
    await fits(page);
    await page.setViewportSize(desktop);
    await selectPanel(page, "logs", "activity-retention");
    await page.locator('input[min="10"][max="1440"]').waitFor();
    await selectPanel(page, "users", "users");
    await row.waitFor();
    assert.deepEqual(prompts, []);
    await Promise.all([
      page.waitForResponse(response => response.url().includes("/admin/users?q=build")),
      page.locator('input[name="userSearch"]').fill("build"),
    ]);
    await checkDraft(page, false);
    await page.locator(".admin-workspace").getByRole("button", { name: "Active", exact: true }).click();
    await row.waitFor();
    assert.equal(await page.getByRole("button", { name: /Robot/ }).count(), 0);
    assert.equal(await dirty(page).count(), 0);
    await selectPanel(page, "logs", "activity-retention");
    const interval = page.locator('input[min="10"][max="1440"]');
    await interval.waitFor();
    assert.deepEqual(prompts, []);
    await page.setViewportSize({ width: 390, height: 844 });
    const policy = page.locator('input[name="batchSize"]').first();
    assert(await policy.evaluate(input => {
      const table = input.closest("table")!;
      return input.getBoundingClientRect().right <= innerWidth - 4 && table.scrollWidth <= table.clientWidth;
    }), "the last rule field must be reachable without panning the policy table");
    await page.setViewportSize(desktop);
    await page.locator('input[type="datetime-local"]').first().fill("2026-11-01T12:42");
    assert.equal(await dirty(page).count(), 0);
    await interval.fill("91");
    await checkDraft(page, true);
    await selectPanel(page, "users", "users");
    await row.waitFor();
    assert.equal(await dirty(page).count(), 0);
    assert.equal(prompts.length, 1);
    await selectPanel(page, "logs", "activity-retention");
    await dirty(page).waitFor();
    assert.equal(await interval.inputValue(), "91");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await page.getByText("Activity retention configuration saved.", { exact: true }).waitFor();
    assert.equal(await interval.inputValue(), "90");
    await checkDraft(page, false);
    await selectPanel(page, "users", "users");
    await row.waitFor();
    assert.equal(prompts.length, 1);
    await checkDraft(page, false);
  } finally { await browser.close(); }
});

const layouts = [
  { width: 1440, height: 900, locale: "zh-CN", colorScheme: "light" },
  { width: 1280, height: 800, locale: "en-US", colorScheme: "dark" },
  { width: 390, height: 844, locale: "zh-CN", colorScheme: "dark" },
  { width: 390, height: 844, locale: "en-US", colorScheme: "light" },
] as const;

for (const { width, height, locale, colorScheme } of layouts) {
  const hasTouch = width === 390;
  const settings = { viewport: { width, height }, hasTouch, locale, colorScheme, reducedMotion: "reduce" as const };
  test("version picker, loader badges, AI headers, profile and password at " + [locale, width, colorScheme].join(" "), { timeout: 60_000 }, async () => {
    const versions = Array.from({ length: 84 }, (_, i) => ({ code: "1.21." + (84 - i), type: "release" }));
    const loaders = ["Fabric", "Forge", "NeoForge", "OtherAuto"].map(code => ({ code, name: code, versions: [] }));
    const loaderSyncs = [" fabric ", "FORGE", "neoforge", "OtherAuto"].map((code, i) => ({
      code, status: ["synced", "pending", "failed", "pending"][i], versionCount: i, sourceUrl: "https://example.invalid",
    }));
    const writes: string[] = [];
    const browser = await fixture.page(({ path, method, body }) => {
      if (path === "/api/v1/admin/config/minecraft-versions") {
        if (method === "PUT") {
          const payload = JSON.parse(body);
          assert.deepEqual(payload.versions, versions);
          assert.deepEqual(payload.loaders.at(-1), { code: "Maple", name: "Maple", versions: [] });
          loaders.push({ ...payload.loaders.at(-1), code: "maple" });
          writes.push("versions");
        }
        return { data: { versions, loaders, loaderSyncs } };
      }
      if (path === "/api/v1/admin/ai/config" && method === "PUT") {
        const payload = JSON.parse(body);
        assert.equal(payload.models[0].contextTokens, 8192);
        writes.push("models");
        return { data: { ...payload, revision: "b".repeat(64) } };
      }
      if (path === "/api/v1/admin/ai/config") return { data: {
        revision: "a".repeat(64), providers: [{ code: "demo", name: "Demo", enabled: true, baseUrl: "https://example.invalid", protocol: "openai-compatible", notes: "" }],
        models: [{ provider: "demo", model: "fixture", displayName: "Fixture model", contextTokens: 4096, maxOutputTokens: 512, inputPricePerMillion: 0, outputPricePerMillion: 0, enabled: true }],
        taskModels: [], quotas: [], translation: { enabled: false, sourceLocale: "en-US", targetLocales: ["zh-CN"], taskType: "translation", autoSubmit: false, glossary: "" },
      } };
      if (path === "/api/v1/users/me/profile-settings") return { data: { publicId: "test048u1", onlineStatus: "hidden" } };
      if (path === "/api/v1/users/me/overview") return { data: { following: 0, followers: 0, blocked: 0 } };
      if (path.endsWith("/favorite-collections")) return { data: { items: [], hasMore: false } };
      if (path.endsWith("/showcase")) return { data: {} };
      if (path === "/api/v1/admin/users") return { data: { items: [{ id: "test048u1", username: "test", status: "active",
        avatarUrl: "", displayName: "Long display name ".repeat(6), roleCodes: ["a".repeat(70)], email: "a***", directPermissions: [] }] } };
    }, settings);
    const { page } = browser;
    try {
      await page.goto(fixture.origin + "/admin?panel=minecraft-versions");
      for (const name of ["versionCode", "loaderCode"]) {
        const input = page.locator('input[name="' + name + '"]');
        await input.waitFor();
        assert.deepEqual(await input.evaluate(node => [node.getBoundingClientRect().height, node.parentElement!.parentElement!.querySelector("button")!.offsetHeight]),
          hasTouch ? [44, 44] : [40, 40]);
      }
      const badges = page.locator(".admin-workspace article .ui-badge");
      assert.deepEqual(await badges.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-tone"))),
        ["accent", "warning", "danger", "warning"]);
      if (locale === "zh-CN") assert.deepEqual(await badges.allTextContents(),
        ["自动维护 · 已同步", "自动维护 · 待同步", "自动维护 · 同步失败", "自动维护 · 待同步"]);
      await fits(page);
      const trigger = page.locator('.admin-workspace article button[aria-haspopup="dialog"]').first();
      if (hasTouch) {
        const actions = page.locator(".admin-workspace article").first().locator("button:not([aria-haspopup])");
        const centers = await actions.evaluateAll(nodes => nodes.map(node => {
          const box = node.getBoundingClientRect();
          return box.top + box.height / 2;
        }));
        assert.equal(centers.length, 3);
        assert(Math.max(...centers) - Math.min(...centers) <= 1, "loader actions share a row");
      }
      await trigger.click();
      const close = page.getByRole("dialog").locator("header button").first();
      assert((await close.boundingBox())!.height <= 44, "the close label must not wrap");
      const sticky = page.getByRole("dialog").locator(".sticky").first();
      await checkSticky(sticky);
      await page.keyboard.press("Escape");
      await sticky.waitFor({ state: "detached" });
      await checkDraft(page, false);
      const loader = page.locator('input[name="loaderCode"]');
      await loader.fill("Maple");
      await loader.locator("../..").getByRole("button").click();
      await checkDraft(page, true);
      await page.locator(".admin-workspace header .button-primary").click();
      await page.locator("article code").filter({ hasText: /^maple$/ }).waitFor();
      await checkDraft(page, false);
      assert.equal(await badges.count(), 5);
      if (locale === "zh-CN") assert.equal(await badges.last().innerText(), "人工维护");
      await page.goto(fixture.origin + "/admin?panel=ai-models");
      const header = page.locator(".admin-workspace header").filter({ hasText: "Fixture model" });
      await header.getByRole("checkbox").waitFor();
      const tokens = page.locator('input[name="contextTokens"]');
      await checkTrash(header, tokens);
      await checkDraft(page, false);
      assert.equal(await page.getByText(/(我未保存的修改|Your unsaved changes) · 0/).count(), 0);
      await tokens.fill("8192");
      await checkDraft(page, true);
      await page.locator(".admin-workspace .button-primary").first().click();
      await page.getByRole("alertdialog").getByRole("button").click();
      await checkDraft(page, false);
      assert.deepEqual(writes, ["versions", "models"]);
      await fits(page);
      await page.goto(fixture.origin + "/admin?panel=users");
      await page.getByText(/Long display name/).waitFor();
      await fits(page);
      await page.goto(fixture.origin + "/user");
      const preview = page.locator('main a[href*="preview=1"]');
      await preview.waitFor();
      assert.equal(await page.locator('main a[href="/tools/playground"]').count(), 0);
      assert.equal(await page.getByText("打开 Markdown 试验场", { exact: true }).count(), 0);
      assert(await preview.evaluate(node => {
        const link = node.getBoundingClientRect(), row = node.parentElement!.getBoundingClientRect();
        const card = node.closest(".surface")!.getBoundingClientRect();
        return Math.abs(link.top - row.top) <= 1 && Math.abs(link.right - row.right) <= 1
          && link.top - card.top <= 26 && card.right - link.right <= 26
          && link.height <= 44 && link.width <= (innerWidth < 640 ? 48 : 160);
      }));
      await fits(page);
    } finally { await browser.close(); }

    const guest = await fixture.page(() => undefined, { ...settings, role: "guest" });
    try {
      const page = guest.page;
      await page.goto(fixture.origin + "/login");
      const input = page.locator("#auth-password");
      const toggle = page.locator('button[aria-controls="auth-password"]');
      assert.equal(await page.getByRole("button", { name: "查看", exact: true }).count(), 0);
      await input.fill("long-synthetic-password-for-layout".repeat(2));
      await input.press("Tab");
      assert(await toggle.evaluate(button => {
        const input = document.querySelector("#auth-password")!;
        const field = input.getBoundingClientRect(), eye = button.getBoundingClientRect();
        return document.activeElement === button && eye.right <= field.right && eye.left >= field.left
          && eye.top >= field.top && eye.bottom <= field.bottom && eye.left >= field.right - parseFloat(getComputedStyle(input).paddingRight)
          && getComputedStyle(button).outlineStyle === "none" && getComputedStyle(input.parentElement!).outlineWidth === "2px";
      }));
      if (hasTouch) await toggle.tap();
      else await toggle.press("Space");
      assert.equal(await input.getAttribute("type"), "text");
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      await toggle.click();
      assert.equal(await input.getAttribute("type"), "password");
      assert.equal(await toggle.getAttribute("aria-pressed"), "false");
      assert.equal(await input.inputValue(), "long-synthetic-password-for-layout".repeat(2));
      await fits(page);
    } finally { await guest.close(); }
  });
}

test("field controls retain locked storage, support custom references and save disabled fields at mobile width", async () => {
  const schema = {
    templatePublicId: "template01", templateCode: "loot_table", templateI18nKey: "",
    defaultLocale: "zh-CN", defaultDisplayMode: "compact", updatedAt: "v1", pageNames: { "zh-CN": "战利品表" }, pageDescriptions: {},
    definition: { resourceKinds: ["minecraft.loot_table"], entryTypes: [{ code: "loot_table", names: { "zh-CN": "战利品表" },
      groups: [{ code: "website_data", names: { "zh-CN": "网站资料" }, fields: [
        { code: "category", names: { "zh-CN": "战利品表分类" }, type: "text", paths: [["category"]], editable: false },
        { code: "nested", names: { "zh-CN": "战利品表引用" }, type: "reference-list", format: "resource", paths: [["nested"]], referenceKind: "loot_table" },
      ] }] }] },
  };
  let writes = 0;
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/mod-content-attribute-templates") return { data: { items: [schema] } };
    if (path.endsWith("/template01") && method === "PUT") {
      const { expectedUpdatedAt, definition } = JSON.parse(body);
      assert.equal(expectedUpdatedAt, "v" + (writes + 1));
      const [first, nested, newField] = definition.entryTypes[0].groups[0].fields;
      assert.equal(first.enabled, writes > 0);
      assert.equal(first.editable, false);
      assert.equal(nested.referenceKind, "loot_table");
      assert.equal(newField.referenceKind, "custom.ore");
      return { data: { ...schema, definition, updatedAt: "v" + (++writes + 1) } };
    }
  }, { viewport: { width: 390, height: 844 }, hasTouch: true, locale: "zh-CN", colorScheme: "dark" });
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/admin?panel=resource-attributes");
    const fields = page.locator("[data-template-field]");
    await fields.first().waitFor();
    await page.locator('.admin-workspace input[name="q"]').fill("loot");
    const search = page.locator('.admin-workspace form button[type="submit"]');
    assert.equal((await search.boundingBox())?.height, 44);
    await search.tap();
    await checkDraft(page, false);
    const toggle = fields.first().locator("header button");
    assert.equal(await toggle.count(), 1);
    assert.equal(await toggle.innerText(), "禁用字段");
    await toggle.tap();
    await checkDraft(page, true);
    assert.equal(await toggle.innerText(), "启用字段");
    await toggle.tap();
    await dirty(page).waitFor({ state: "detached" });
    await toggle.tap();
    assert.equal(await fields.nth(1).locator('select[name="referenceKind"]').isDisabled(), true);
    await page.getByText(/当前分组.*网站资料/).waitFor();
    assert.equal(await page.getByRole("combobox", { name: /所属分组|添加至分组/ }).count(), 0);
    await page.locator('input[name="fieldId"]').fill("ore");
    const picker = page.locator('select[name="referenceKind"]:enabled');
    for (const kind of ["resource", "resource-list"]) {
      await page.locator('select[name="fieldType"]').selectOption(kind);
      await picker.waitFor();
      const add = page.getByRole("button", { name: "新增字段", exact: true });
      assert((await picker.boundingBox())!.y < (await add.boundingBox())!.y, "choose the target before adding");
      assert.match(await picker.locator("..").innerText(), /目标资料类型/);
      assert.match(await picker.innerText(), /维度.*dimension/);
      assert.match(await picker.evaluate(node => document.getElementById(node.getAttribute("aria-describedby")!)!.innerText),
        /战利品表、维度或群系/);
    }
    await picker.selectOption("");
    await page.locator('input[name="customKind"]').fill("custom.ore");
    await page.getByRole("button", { name: "新增字段", exact: true }).tap();
    await checkTrash(fields.last().locator("header"), fields.last().locator("input").first());
    await fits(page);
    const save = page.getByRole("button", { name: "保存", exact: true });
    await save.tap();
    await checkDraft(page, false);
    assert.equal(await fields.last().locator("header button[data-tone=danger]").count(), 0);
    await toggle.tap();
    await checkDraft(page, true);
    await save.tap();
    await checkDraft(page, false);
    assert.equal(await toggle.innerText(), "禁用字段");
    assert.equal(writes, 2);
  } finally { await browser.close(); }
});

test("search and group selection stay clean, adding a reference writes only to its chosen group", async () => {
  const template = {
    templatePublicId: "dimension01", templateCode: "dimension", templateI18nKey: "",
    defaultLocale: "zh-CN", defaultDisplayMode: "compact", updatedAt: "v1", pageNames: { "zh-CN": "维度" }, pageDescriptions: {},
    definition: { resourceKinds: ["minecraft.dimension"], entryTypes: [{ code: "dimension", names: { "zh-CN": "维度" },
      groups: ["basic", "navigation"].map(code => ({ code, names: { "zh-CN": code === "basic" ? "基本信息" : "导航信息" }, fields: [] })),
    }] },
  };
  let writes = 0;
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/mod-content-attribute-templates") return { data: { items: [template] } };
    if (path.endsWith("/dimension01") && method === "PUT") {
      const { definition } = JSON.parse(body);
      const [basic, navigation] = definition.entryTypes[0].groups;
      assert.deepEqual(basic.fields, []);
      assert.equal(navigation.fields[0].code, "destination");
      assert.equal(navigation.fields[0].referenceKind, "dimension");
      writes++;
      return { data: { ...template, definition, updatedAt: "v2" } };
    }
    if (path === "/api/v1/admin/users") return { data: { items: [] } };
  }, { locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  const { page } = browser;
  const prompts: string[] = [];
  page.on("dialog", dialog => { prompts.push(dialog.message()); void dialog.accept(); });
  try {
    await page.goto(fixture.origin + "/admin?panel=resource-attributes");
    const form = page.locator(".admin-workspace form");
    const search = form.getByRole("button", { name: "搜索" });
    const query = form.getByRole("searchbox");
    await query.fill("dimension");
    assert.equal((await search.boundingBox())?.height, 40);
    assert.equal((await query.boundingBox())?.height, 40);
    await search.click();
    const add = page.locator("section").filter({ has: page.locator('input[name="fieldId"]') }).last();
    const group = add.getByRole("combobox", { name: "所属分组" });
    await group.selectOption("navigation");
    assert.match(await group.innerText(), /导航信息 · navigation/);
    await checkDraft(page, false);
    await add.locator('[name="fieldId"]').fill("destination");
    await add.locator('[name="fieldType"]').selectOption("resource");
    await add.locator('[name="referenceKind"]').selectOption("dimension");
    await add.getByRole("button", { name: "新增字段" }).click();
    const card = page.locator("[data-template-field]");
    await checkTrash(card.locator("header"), card.locator("input").first());
    await card.scrollIntoViewIfNeeded();
    const current = page.locator('.admin-workspace aside button[aria-pressed="true"]');
    assert.match(await current.innerText(), /dimension/);
    const position = await current.boundingBox();
    assert(position && position.y >= 4 && position.y + position.height <= 896, "the active template stays visible");
    await checkDraft(page, true);
    await card.locator("header button[data-tone=danger]").click();
    await card.waitFor({ state: "detached" });
    assert.equal(prompts.length, 1);
    await checkDraft(page, false);
    await page.getByRole("button", { name: /destination/ }).click();
    await checkDraft(page, true);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await page.getByText("资料属性定义已保存。").waitFor();
    await checkDraft(page, false);
    assert.equal(writes, 1);
    await selectPanel(page, "users", "users");
    await page.locator('[name="userSearch"]').waitFor();
    assert.equal(prompts.length, 1);
  } finally { await browser.close(); }
});

test("OSS, site settings and permission defaults guard edits, rebase conflicts and leave immediately after save", { timeout: 45_000 }, async () => {
  let site = { revision: 7, siteName: "Original", logoUrl: "" };
  let defaults = { registeredRole: "registered", bannedRole: "" };
  let oss = { revision: "a".repeat(64), enabled: false, region: "", bucket: "", endpoint: "", publicEndpoint: "",
    accessKeyId: "", prefix: "mcmods", useCName: false, downloadUrlTtlMinutes: 10, downloadUrlMode: "oss_presigned",
    allowedExtensions: [".png"], hasAccessKeySecret: false, hasSecurityToken: false };
  const writes: string[] = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/users") return { data: { items: [] } };
    if (path === "/api/v1/admin/permissions") return { data: { roles: [{ code: "registered", name: "Registered", description: "" }], permissions: [] } };
    if (path === "/api/v1/admin/role-tracks") return { data: [] };
    if (path === "/api/v1/admin/levels/config") return { data: { roleTrackCode: "", levelThresholds: [] } };
    if (path === "/api/v1/admin/permission-defaults") {
      if (method === "PUT") {
        defaults = JSON.parse(body);
        assert.equal(defaults.registeredRole, "");
        writes.push("permissions");
      }
      return { data: defaults };
    }
    if (path === "/api/v1/site/config") return { data: site };
    if (path === "/api/v1/admin/config/general" && method === "PUT") {
      const payload = JSON.parse(body);
      assert.equal(payload.siteName, "Maple");
      assert.equal(payload.revision, site.revision);
      writes.push("site");
      if (site.revision === 7) {
        site = { ...site, siteName: "Concurrent", revision: 8 };
        return { status: 409, error: "Conflict", code: "SITE_GENERAL_CONFLICT", details: site };
      }
      site = { ...payload, revision: 9 };
      return { data: site };
    }
    if (path === "/api/v1/admin/config/oss") {
      if (method === "PUT") {
        const payload = JSON.parse(body);
        assert.equal(payload.downloadUrlTtlMinutes, 15);
        assert.equal(payload.revision, oss.revision);
        oss = { ...oss, downloadUrlTtlMinutes: 15, revision: "b".repeat(64) };
        writes.push("oss");
      }
      return { data: oss };
    }
  }, { expectedFailures: [{ path: "/api/v1/admin/config/general", method: "PUT", status: 409, count: 1 }] });
  const { page } = browser;
  const prompts: string[] = [];
  page.on("dialog", dialog => { prompts.push(dialog.message()); void dialog.dismiss(); });
  try {
    await page.goto(fixture.origin + "/admin?panel=users");
    const main = page.locator(".admin-workspace");
    for (const [group, id, selector, value, label] of [
      ["oss", "oss-config", 'input[type=number][max="60"]', "15", "Save OSS config"],
      ["system", "general-settings", 'input[name="siteName"]', "Maple", "Save"],
      ["permission", "permission-settings", "select:enabled", "", "Save · Account permission groups"],
    ]) {
      const field = main.locator(selector).first();
      await selectPanel(page, group, id);
      await field.waitFor();
      await checkDraft(page, false);
      if (group === "permission") await field.selectOption(value);
      else await field.fill(value);
      await checkDraft(page, true);
      await selectPanel(page, "users", "users");
      assert.equal(prompts.length, 1);
      prompts.pop();
      assert.equal(await field.inputValue(), value, "cancelled navigation preserves the edit");
      const save = main.getByRole("button", { name: label, exact: true });
      if (group === "system") {
        await save.click();
        await main.getByRole("alert").getByText(/Concurrent/).waitFor();
        assert(await save.isDisabled());
        assert.equal(await field.inputValue(), value);
        await checkDraft(page, true);
        await main.getByRole("button", { name: "Apply my edits" }).click();
      }
      await save.click();
      await checkDraft(page, false);
      await selectPanel(page, "users", "users");
      await page.locator('input[name="userSearch"]').waitFor();
      assert.deepEqual(prompts, []);
    }
    assert.deepEqual(writes, ["oss", "site", "site", "permissions"]);
  } finally { await browser.close(); }
});
