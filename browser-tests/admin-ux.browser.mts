import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

const dirty = (page: Page) => page.locator(".admin-workspace > header [role=status]");
async function fits(page: Page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
}
async function selectPanel(page: Page, group: string, id: string) {
  const toggle = page.locator('[data-admin-group="' + group + '"]');
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.locator('[data-admin-panel="' + id + '"]').click();
}

test("user filters and cleanup criteria stay clean, retained edits survive navigation, receipts clear the guard", async () => {
  const user = { id: "actor0001", username: "builder", displayName: "Builder One", status: "active",
    roleCodes: [], createdAt: "2026-12-25T04:00:00Z", email: "example@example.invalid" };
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
    await row.getByText(/Direct permissions.*1/i).waitFor();
    assert(!((await row.innerText()).includes("@example.invalid")));
    assert.equal(await dirty(page).count(), 0);
    await page.locator('input[name="userSearch"]').fill("build");
    await page.waitForResponse(response => response.url().includes("/admin/users?q=build"));
    await page.locator(".admin-workspace").getByRole("button", { name: "Active", exact: true }).click();
    await row.waitFor();
    assert.equal(await page.getByRole("button", { name: /Robot/ }).count(), 0);
    assert.equal(await dirty(page).count(), 0);
    await selectPanel(page, "logs", "activity-retention");
    const interval = page.locator('input[min="10"][max="1440"]');
    await interval.waitFor();
    await page.locator('input[type="datetime-local"]').first().fill("2026-11-01T12:42");
    assert.equal(await dirty(page).count(), 0);
    await interval.fill("91");
    await dirty(page).waitFor();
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
    assert.equal(await dirty(page).count(), 0);
    await selectPanel(page, "users", "users");
    await row.waitFor();
    assert.equal(prompts.length, 1);
    assert.equal(await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))), true);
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
    const loaders = ["Fabric", "Forge", "NeoForge", "OtherAuto", "Custom"].map(code => ({ code, name: code, versions: [] }));
    const loaderSyncs = [" fabric ", "FORGE", "neoforge", "OtherAuto"].map((code, i) => ({
      code, status: ["synced", "pending", "failed", "pending"][i], versionCount: i, sourceUrl: "https://example.invalid",
    }));
    const browser = await fixture.page(({ path }) => {
      if (path === "/api/v1/admin/config/minecraft-versions") return { data: { versions, loaders, loaderSyncs } };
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
        ["accent", "warning", "danger", "warning", null]);
      if (locale === "zh-CN") assert.deepEqual(await badges.allTextContents(),
        ["自动维护 · 已同步", "自动维护 · 待同步", "自动维护 · 同步失败", "自动维护 · 待同步", "人工维护"]);
      await fits(page);
      const trigger = page.locator('.admin-workspace article button[aria-haspopup="dialog"]').first();
      await trigger.click();
      const sticky = page.getByRole("dialog").locator(".sticky").first();
      assert(await sticky.evaluate(async node => {
        const scroller = node.closest(".focus-scroll")!;
        scroller.scrollTop = 157;
        await new Promise(resolve => requestAnimationFrame(resolve));
        const box = node.getBoundingClientRect();
        return scroller.scrollTop > 0 && Math.abs(box.top - scroller.getBoundingClientRect().top) < 1
          && getComputedStyle(node).backgroundColor !== "rgba(0, 0, 0, 0)";
      }));
      await page.keyboard.press("Escape");
      await sticky.waitFor({ state: "detached" });
      assert.equal(await dirty(page).count(), 0);
      await page.goto(fixture.origin + "/admin?panel=ai-models");
      const header = page.locator(".admin-workspace header").filter({ hasText: "Fixture model" });
      await header.getByRole("checkbox").waitFor();
      assert(await header.evaluate(node => Math.abs(node.getBoundingClientRect().right - node.querySelector("button")!.getBoundingClientRect().right) < 1));
      await fits(page);
      await page.goto(fixture.origin + "/admin?panel=users");
      await page.getByText(/Long display name/).waitFor();
      await fits(page);
      await page.goto(fixture.origin + "/user");
      const preview = page.locator('main a[href*="preview=1"]');
      await preview.waitFor();
      assert.equal(await page.locator('main a[href="/tools/playground"]').count(), 0);
      assert(await preview.evaluate(node => Math.abs(node.getBoundingClientRect().top - node.parentElement!.getBoundingClientRect().top) < 1));
      await fits(page);
    } finally { await browser.close(); }

    const guest = await fixture.page(() => undefined, { ...settings, role: "guest" });
    try {
      const page = guest.page;
      await page.goto(fixture.origin + "/login");
      const input = page.locator("#auth-password");
      const toggle = page.locator('button[aria-controls="auth-password"]');
      await input.fill("long-synthetic-password-for-layout".repeat(2));
      await input.press("Tab");
      assert(await toggle.evaluate(button => {
        const input = document.querySelector("#auth-password")!;
        const field = input.getBoundingClientRect(), eye = button.getBoundingClientRect();
        return document.activeElement === button && eye.right <= field.right && eye.left >= field.right - parseFloat(getComputedStyle(input).paddingRight)
          && getComputedStyle(button).outlineStyle === "none" && getComputedStyle(input.parentElement!).outlineWidth === "2px";
      }));
      if (hasTouch) await toggle.tap();
      else await toggle.press("Space");
      assert.equal(await input.getAttribute("type"), "text");
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      await toggle.click();
      assert.equal(await input.getAttribute("type"), "password");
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
    assert.equal(await dirty(page).count(), 0);
    const toggle = fields.first().locator("header button");
    assert.equal(await toggle.count(), 1);
    await toggle.tap();
    await dirty(page).waitFor();
    await toggle.tap();
    await dirty(page).waitFor({ state: "detached" });
    await toggle.tap();
    assert.equal(await fields.nth(1).locator('select[name="referenceKind"]').isDisabled(), true);
    await page.getByText(/当前分组.*网站资料/).waitFor();
    await page.locator('input[name="fieldId"]').fill("ore");
    await page.locator('select[name="fieldType"]').selectOption("resource-list");
    const picker = page.locator('select[name="referenceKind"]:enabled');
    assert.match(await picker.innerText(), /维度.*dimension/);
    await picker.selectOption("");
    await page.locator('input[name="customKind"]').fill("custom.ore");
    await page.getByRole("button", { name: "新增字段", exact: true }).tap();
    await fields.last().locator("header button[data-tone=danger]").waitFor();
    await fits(page);
    const save = page.getByRole("button", { name: "保存", exact: true });
    await save.tap();
    await dirty(page).waitFor({ state: "detached" });
    assert.equal(await fields.last().locator("header button[data-tone=danger]").count(), 0);
    await toggle.tap();
    await save.tap();
    await dirty(page).waitFor({ state: "detached" });
    assert.equal(writes, 2);
  } finally { await browser.close(); }
});
