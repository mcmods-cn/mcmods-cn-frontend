import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

const locales = ["zh-CN", "zh-TW", "en-US", "ja-JP", "fr-FR", "de-DE", "es-ES", "ru-RU"];

for (const width of [1440, 390]) {
  const phone = width === 390;
  const options = {
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone, hasTouch: phone, locale: phone ? "zh-CN" : "en-US",
    colorScheme: phone ? "dark" : "light", reducedMotion: phone ? "reduce" : "no-preference",
  } as const;

  test(`${width}px sticker editor retains eight names across keyboard, errors, close and save`, async () => {
    const writes: Array<{ code: string; translations: Record<string, string> }> = [];
    const browser = await fixture.page(({ path, method, body }) => {
      if (path.endsWith("/admin/stickers")) return { data: { locales, hasMore: false, packs: writes.length
        ? [{ code: "sample", sortOrder: 0, status: "active", stickers: [], translations: writes.at(-1)!.translations }] : [] } };
      if (path.includes("/admin/sticker-packs") && ["POST", "PUT"].includes(method)) {
        writes.push(JSON.parse(body));
        return { data: { code: "sample" } };
      }
    }, options);
    try {
      const { page } = browser;
      await page.goto(fixture.origin + "/admin?panel=stickers&packLang=en-US");
      const create = page.locator("form:has(input[name=packCode])");
      await create.locator("[name=packCode]").fill("sample");
      const tabs = create.getByRole("tab");
      const input = create.locator('input[name^="name:"]');
      assert.equal(await input.count(), 1);
      assert.equal(await tabs.count(), locales.length);
      await input.fill("English");
      await create.locator("[type=submit]").click();
      await create.locator('input[name="name:zh-CN"]:focus').waitFor();
      assert.equal(writes.length, 0);
      await tabs.first().press("End");
      await tabs.last().press("Home");
      const expected: Record<string, string> = {};
      for (const tab of await tabs.all()) {
        await tab.click();
        const language = (await input.getAttribute("lang"))!;
        expected[language] = "Name " + language;
        await input.fill("  " + expected[language] + "  ");
      }
      await tabs.first().click();
      await input.fill("🌱".repeat(81));
      await tabs.last().click();
      await create.locator("[type=submit]").click();
      await create.locator('input[name="name:zh-CN"]:focus').waitFor();
      assert.equal(writes.length, 0);
      await input.fill(expected["zh-CN"]);
      await create.locator("[type=submit]").click();
      const edit = page.locator('button[aria-controls="sticker-sample"]');
      await edit.waitFor();
      assert.equal(await create.getByRole("alert").count(), 0);
      assert.deepEqual(writes[0].translations, expected);
      await edit.click();
      const editor = page.locator("[data-sticker-editor=sample]");
      await editor.getByRole("tab").first().click();
      const name = editor.locator('input[name="name:zh-CN"]');
      await name.fill("新名称");
      await edit.click();
      await edit.click();
      assert.equal(await name.inputValue(), "新名称");
      await editor.locator("[type=submit]").click();
      await editor.waitFor({ state: "detached" });
      assert.deepEqual(writes[1].translations, { ...expected, "zh-CN": "新名称" });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    } finally { await browser.close(); }
  });

  test(`${width}px catalog filters, node expansion and history keep edits across pages`, async () => {
    const permissions = Array.from({ length: 52 }, (_, index) => ({
      code: "fixture.item" + index, revision: "r" + index, module: "fixture", name: "Permission " + index,
      description: "Purpose", translations: {},
    }));
    const browser = await fixture.page(({ path }) => {
      if (path === "/api/v1/admin/permissions") return { data: { roles: [], permissions } };
    }, options);
    try {
      const { page } = browser;
      await page.goto(fixture.origin + "/admin?panel=permission-list&page=2");
      const workspace = page.locator(".admin-workspace");
      await workspace.locator(".admin-node").first().waitFor();
      assert.equal(await workspace.getByRole("heading", { level: 1 }).count(), 1);
      assert.equal(await page.locator('[data-admin-panel][aria-current=page]').count(), 1);
      assert.equal(await workspace.locator(".admin-node").count(), 16);
      const node = workspace.locator(".admin-node").first();
      const code = await node.locator("code").innerText();
      await node.click();
      const input = workspace.locator("[name=permissionModule]");
      await input.fill("translated");
      assert(await input.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return bounds.left > 4 && bounds.right < innerWidth - 4 && bounds.height <= 48;
      }));
      const changed = workspace.getByRole("checkbox").first();
      await changed.check();
      assert.equal(await workspace.locator(".admin-node").count(), 1);
      assert.equal(await node.locator("code").innerText(), code);
      await page.goBack();
      await input.waitFor();
      assert.equal(await input.inputValue(), "translated");
      assert.equal(await workspace.locator("input,textarea,select").count() < 16, true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    } finally { await browser.close(); }
  });

  test(`${width}px OSS keeps the draft and focuses a safe localized lifecycle error`, async () => {
    const settings = { enabled: false, region: "cn-beijing", bucket: "original", endpoint: "https://oss-cn-beijing.aliyuncs.com",
      publicEndpoint: "", accessKeyId: "", hasAccessKeySecret: false, hasSecurityToken: false, useCName: false, prefix: "test",
      downloadUrlTtlMinutes: 10, downloadUrlMode: "oss_presigned", allowedExtensions: [".png"] };
    let attempts = 0;
    const browser = await fixture.page(({ path, method }) => {
      if (path !== "/api/v1/admin/config/oss") return;
      if (method === "GET") return { data: settings };
      attempts++;
      return { status: 503, error: "Internal host /?signature=never-render", code: "lifecycle_policy_error",
        details: { stage: "lifecycle", reason: "days", unchanged: true, requestId: "local-991" } };
    }, options);
    try {
      const { page } = browser;
      await page.goto(fixture.origin + "/admin?panel=oss-config");
      const bucket = page.locator("input[name=bucket]");
      await page.locator('input[value="original"]').waitFor();
      await bucket.fill("new-bucket");
      await page.locator(".admin-workspace button.button-primary").first().click();
      const error = page.locator("#oss-error:focus");
      await error.waitFor();
      assert.match(await error.innerText(), /local-991/);
      assert.match(await error.innerText(), /lifecycle \/ days/);
      assert.doesNotMatch(await page.locator("body").innerText(), /never-render/);
      assert.equal(await bucket.inputValue(), "new-bucket");
      assert.equal(attempts, 1);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    } finally { await browser.close(); }
  });
}

for (const panel of ["site-about", "site-changelogs"]) {
  test(panel + " history restores the correct long article and scroll offset", async () => {
    const browser = await fixture.page(({ path }) => {
      if (path.endsWith("/site-affairs/changelogs")) return { data: { items: [], limit: 30, hasMore: false, nextCursor: "" } };
      if (path.includes("/site-affairs/about/")) return { data: {
        locale: path.split("/").pop(), title: "", bodyMarkdown: "", status: "draft", revision: 12,
      } };
    });
    try {
      const { page } = browser;
      await page.goto(fixture.origin + "/admin?panel=" + panel);
      const text = page.locator("textarea[name=body]");
      await text.fill("English line of copy.\n".repeat(150));
      await text.evaluate(node => { node.scrollTop = 305; });
      await page.waitForFunction(() => document.querySelector("textarea[name=body]")?.scrollTop === 305);
      await page.getByRole("tab").first().click();
      await text.fill("中文草稿");
      await page.goBack();
      await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("textarea[name=body]")?.value.startsWith("English line"));
      assert.equal(await text.evaluate(node => node.scrollTop), 305);
      await page.goForward();
      await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("textarea[name=body]")?.value === "中文草稿");
    } finally { await browser.close(); }
  });
}
