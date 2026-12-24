import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });

test("M-1069 M-1479 asset editor reads concurrently, identifies an invalid translation and refuses to replace unread language versions and retries the read", { timeout: 30_000 }, async () => {
  let failed = true;
  let writes = 0;
  const contentStarted = Promise.withResolvers<void>();
  const releaseBase = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: { id: "asset-owner", username: "asset-owner", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 } };
    if (path === "/api/v1/review-locks/skin/skin0001") return { data: { locked: false, subscribed: false, canSubscribe: false } };
    if (path === "/api/v1/skins/skin0001") {
      if (method === "PUT") { writes++; return { data: {} }; }
      if (!failed) await releaseBase.promise;
      return { data: { publicId: "skin0001", kind: "skin", model: "default", name: "Synthetic original", description: "Original description", tags: [], visibility: "public", reviewStatus: "approved", canEdit: true } };
    }
    if (path === "/api/v1/skins/skin0001/content") {
      if (failed) return { status: 503, error: "Synthetic content read unavailable" };
      contentStarted.resolve();
      return { data: { defaultLocale: "en-US", resolvedLocale: "en-US", available: [
        { locale: "en-US", name: "Original English", summary: "English description", contentMarkdown: "", provenance: "human", reviewStatus: "approved", editable: true },
        { locale: "zh-CN", name: "中文原稿", summary: "中文描述", contentMarkdown: "", provenance: "human", reviewStatus: "approved", editable: true },
      ] } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/skins/skin0001/edit`);
    await page.getByRole("heading", { name: "Edit skin", exact: true }).or(page.getByText("Failed to load editor data.", { exact: true })).waitFor();
    assert.equal(await page.getByRole("button", { name: "Submit changes", exact: true }).count(), 0, "a failed localization read must not expose a writable fallback snapshot");
    assert.equal(writes, 0);
    if (await page.getByRole("alertdialog").count()) await page.getByRole("alertdialog").getByRole("button", { name: "Close", exact: true }).click();
    failed = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await contentStarted.promise;
    assert.equal(await page.locator("#asset-name").count(), 0);
    releaseBase.resolve();
    await page.getByRole("textbox", { name: "Name (en-US)", exact: true }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Name (en-US)", exact: true }).inputValue(), "Original English");
    assert.equal(writes, 0, "retry must only re-read the existing content");
    const english = page.getByRole("button", { name: "English (US)" });
    await page.getByRole("button", { name: "简体中文" }).click();
    const translated = page.getByRole("textbox", { name: "Name (zh-CN)", exact: true });
    await translated.fill("汉".repeat(171));
    await english.click();
    const submit = page.getByRole("button", { name: "Submit changes", exact: true });
    assert(await submit.isDisabled());
    const tab = page.getByRole("button", { name: "简体中文" });
    assert.equal(await tab.getAttribute("aria-describedby"), "asset-name-error-zh-CN");
    assert.match(await page.locator("#asset-name-error-zh-CN").innerText(), /512 bytes/);
    await page.getByRole("button", { name: /zh-CN.*512 bytes/ }).click();
    await page.locator("#asset-name:focus").waitFor();
    assert.equal(await translated.getAttribute("aria-invalid"), "true");
    assert.equal(await translated.getAttribute("aria-describedby"), "asset-name-error-zh-CN");
    await translated.fill("汉".repeat(170));
    assert(await submit.isEnabled());
    assert.equal(await tab.getAttribute("aria-describedby"), null);
    assert.equal(writes, 0);
  } finally { releaseBase.resolve(); await browser.close(); }
});

test("skin list retry preserves the submitted filter and only re-reads the list", { timeout: 30_000 }, async () => {
  let failed = false;
  const searches: string[] = [];
  const browser = await fixture.page(({ path, method, url }) => {
    if (path !== "/api/v1/skins") return;
    assert.equal(method, "GET");
    searches.push(url.searchParams.get("q") || "");
    return failed ? { status: 503, error: "Synthetic skin list unavailable" } : { data: { items: [], hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/skins`);
    const query = page.getByRole("searchbox");
    await query.fill("synthetic retry filter");
    failed = true;
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Synthetic skin list unavailable" }).waitFor();
    if (await page.getByRole("alertdialog").count()) await page.getByRole("alertdialog").getByRole("button", { name: "Close", exact: true }).click();
    failed = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("No textures match these filters.", { exact: true }).waitFor();
    assert.equal(await query.inputValue(), "synthetic retry filter");
    assert.equal(searches.at(-1), "synthetic retry filter");
    assert.equal(searches.filter(value => value === "synthetic retry filter").length, 2);
  } finally { await browser.close(); }
});

test("skin filters stay disabled until identity settles, then keep the submitted query", { timeout: 30_000 }, async () => {
  const auth = Promise.withResolvers<APIReply>();
  const authStarted = Promise.withResolvers<void>();
  const searches: string[] = [];
  const authenticatedUser = { id: "delayed-skin-reader", username: "delayed-skin-reader", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 };
  const browser = await fixture.page(({ path, method, url }) => {
    if (path === "/api/v1/auth/me") { authStarted.resolve(); return auth.promise; }
    if (path === "/api/v1/skins") {
      assert.equal(method, "GET");
      searches.push(url.searchParams.get("q") || "");
      return { data: { items: [], hasMore: false, nextCursor: "" } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/skins`);
    const query = page.getByRole("searchbox");
    await query.waitFor();
    await authStarted.promise;
    const form = query.locator("xpath=ancestor::form[1]");
    assert.equal(await query.isDisabled(), true, "unresolved identity must not expose an input that will be remounted");
    for (const select of await form.getByRole("combobox").all()) assert.equal(await select.isDisabled(), true);
    for (const button of await form.getByRole("button").all()) assert.equal(await button.isDisabled(), true);
    const submit = form.getByRole("button", { name: "Search", exact: true });
    assert.equal(await submit.isDisabled(), true);
    await query.evaluate(node => node.focus());
    await page.keyboard.type("input before identity settles");
    await submit.evaluate(node => (node as HTMLButtonElement).click());
    assert.equal(await query.inputValue(), "", "native disabled controls reject input before authentication completes");
    assert.deepEqual(searches, [], "no skin query may be sent with unresolved identity");
    auth.resolve({ data: authenticatedUser });
    await page.waitForFunction(() => {
      const input = document.querySelector('input[type="search"]');
      return input !== null && !input.matches(":disabled");
    });
    await query.fill("filter after identity settles");
    const submitted = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/skins" && new URL(response.url()).searchParams.get("q") === "filter after identity settles");
    await submit.click();
    await submitted;
    await page.getByText("No textures match these filters.", { exact: true }).waitFor();
    assert.equal(await query.inputValue(), "filter after identity settles");
    assert.equal(searches.at(-1), "filter after identity settles");
    assert.equal(searches.filter(value => value === "filter after identity settles").length, 1);
  } finally { auth.resolve({ data: authenticatedUser }); await browser.close(); }
});
