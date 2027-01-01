import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { contrast } from "./contrast.mts";
import type { Locator, Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const guest = { status: 401, error: "Guest" };
const project = {
  id: "sample001", uniqueId: "sample001", siteId: "sample", primaryName: "Sample", secondaryName: "",
  tags: [], searchKeywords: [], authors: [], modIds: [], defaultLocale: "en-US", abbreviation: "ABC",
  reviewStatus: "approved", summary: "Summary", primaryCategory: "utility", environment: "bothRequired",
  license: "MIT", officialStatus: "active", sourceStatus: "open", hasGallery: true, modrinthProjectId: "sample",
  compatibilities: [{ loader: "Fabric", versions: ["1.20", "1.20.1", "1.20.2", "1.20.3", "1.20.4", "1.21"] }],
  updatedAt: "2026-12-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z",
};
const record = { ...project, links: [], bodyMarkdown: "Base introduction", galleryImages: [], relationshipGroups: [] };
const related: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/projects/sample001/follow") return { data: { followed: false } };
  if (path.startsWith("/api/v1/content-metrics/")) return { data: { id: "sample001", type: "mod", createdAt: project.createdAt, editCount: 0, directViews: 0, childViews: 0, totalViews: 0, recentEditors: [], editors: [], developers: [], tutorials: [], issues: [], news: [], discussions: [] } };
  if (path.startsWith("/api/v1/ratings/")) return { data: {
    targetType: "mod", targetId: project.id, ratingCount: 0, overallAverage: 0, dimensions: [], heatScore: 0,
    engagement: { views: 0, downloads: 0, favorites: 0, comments: 0 }, canRate: false, canViewReviews: false,
  } };
  if (path.startsWith("/api/v1/comment-targets/")) return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
  if (path === "/api/v1/content/sample001") return { data: { available: [], resolution: "missing" } };
};
async function fits(page: Page) {
  assert.deepEqual(await page.evaluate(() => [document.documentElement.clientWidth, window.visualViewport?.width, document.documentElement.scrollWidth, document.body.scrollWidth]), [390, 390, 390, 390]);
}

for (const locale of ["en-US", "zh-CN"]) test("M-372 long bilingual catalog fits 390×844, including expanded controls and both layouts in " + locale, async () => {
  const queries: string[] = [];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return guest;
    if (request.path === "/api/v1/mods") {
      queries.push(request.url.search);
      return { data: { total: 83, items: [{ ...project, primaryName: "UnbrokenTitle".repeat(8), secondaryName: "很长的双语名称".repeat(8) + "Unbroken".repeat(9) }] } };
    }
    if (request.path === "/api/v1/mods/sample") return { data: record };
    return related(request);
  }, { ...phone, colorScheme: locale === "en-US" ? "light" : "dark" });
  const { page } = browser;
  try {
    await page.context().addCookies([{ name: "mcmods-ui-locale", value: locale, url: fixture.origin }]);
    await page.goto(fixture.origin + "/mods?q=stone&page=2&view=list");
    const card = page.locator('article[data-catalog-item="sample"]');
    await card.waitFor();
    const initial = queries.length;
    const title = card.locator("h3 a:visible");
    assert.equal(await title.getAttribute("href"), "/mods/sample");
    for (const layout of ["list", "grid"]) {
      if (layout === "grid") {
        await page.locator("main").getByRole("button", { name: /Grid|网格|卡片/, pressed: false }).click();
        await page.waitForURL(url => url.searchParams.get("view") === layout);
        await page.locator(".catalog-views").getByRole("button", { name: /Grid|网格|卡片/, pressed: true }).waitFor();
      }
      assert.equal(new URL(page.url()).searchParams.get("page"), "2");
      assert.equal(queries.length, initial);
      assert.equal(await page.locator("main").getByText(/83/).count(), 1, "one result count for the current query");
      await fits(page);
      assert.equal(await card.locator("p[title]:visible").evaluate(node => getComputedStyle(node).webkitLineClamp), "2");
      const toggles = card.locator("button[aria-expanded]:visible");
      assert.equal(await toggles.count(), 2);
      for (const control of [toggles.last(), card.locator("p[title]:visible"), card.locator("a.button-primary")]) {
        const { ratio } = await contrast(control);
        assert.ok(ratio >= 4.5, "Insufficient contrast " + ratio + " for " + await control.innerText());
      }
      await toggles.first().click();
      assert.deepEqual(await toggles.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-expanded"))), ["true", "false"]);
      await toggles.last().click();
      assert.ok((await toggles.last().boundingBox())!.height >= 44);
      await fits(page);
      const outside = await card.locator("button:visible,a:visible").evaluateAll(nodes => nodes.filter(node => {
        const bounds = node.getBoundingClientRect();
        return bounds.left < 0 || bounds.right > document.documentElement.clientWidth;
      }).map(node => node.textContent));
      assert.deepEqual(outside, []);
      await toggles.last().click();
      await toggles.first().click();
    }
    if (locale === "en-US") {
      const share = card.getByRole("button", { name: "Share" });
      await page.evaluate(() => Object.defineProperty(navigator, "share", { configurable: true, value: async () => undefined }));
      await share.click();
      await card.getByText("Shared through your device").waitFor();
      await page.evaluate(() => Object.defineProperty(navigator, "share", { configurable: true, value: async () => { throw new DOMException("cancel", "AbortError"); } }));
      await share.click();
      await card.getByText("Sharing cancelled").waitFor();
      await page.evaluate(() => {
        Object.defineProperty(navigator, "share", { value: undefined });
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("denied"); } } });
      });
      await share.click();
      assert.equal(await card.getByRole("textbox").inputValue(), fixture.origin + "/mods/sample");
      for (const options of [{ button: "middle" as const }, { modifiers: ["Control" as const] }]) {
        const popup = page.context().waitForEvent("page", { timeout: 5000 });
        await title.scrollIntoViewIfNeeded();
        await title.click(options);
        const opened = await popup;
        await opened.waitForURL(fixture.origin + "/mods/sample");
        assert.equal(new URL(opened.url()).pathname, "/mods/sample");
        await opened.close();
      }
    }
    const search = page.locator("main input[type=search]:visible").first();
    await search.fill("draft");
    await page.getByRole("button", { name: /Reset search and filters|重置搜索|清空搜索/ }).first().click();
    await page.waitForURL(url => !url.searchParams.has("q") && !url.searchParams.has("page"));
    await page.getByRole("heading", { name: locale === "zh-CN" ? "共找到 83 个模组" : "83 mods found", exact: true }).waitFor();
    assert.equal(await search.inputValue(), "");
    await title.focus();
    assert.ok(await title.evaluate(node => document.activeElement === node));
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.pathname === "/mods/sample");
  } finally { await browser.close(); }
});

test("M-1088 M-1404 approved details show a usable base record during preferred-language resolution", async () => {
  const pending = Promise.withResolvers<APIReply>();
  const requests: string[] = [];
  const browser = await fixture.page(request => {
    requests.push(request.path);
    if (request.path === "/api/v1/auth/me") return { data: { id: "ordinary1", username: "Ordinary reader", roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (request.path === "/api/v1/users/me/content-languages") return { data: { primaryLocale: "ja-JP", secondaryLocale: "fr-FR" } };
    if (request.path === "/api/v1/mods/sample") return { data: record };
    if (request.path === "/api/v1/content/sample001") {
      // Project detail prioritizes the active UI locale, then the reader's first preference.
      assert.equal(request.url.searchParams.get("locale"), "en-US");
      assert.equal(request.url.searchParams.get("secondaryLocale"), "ja-JP");
      return pending.promise;
    }
    return related(request);
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/mods/sample");
    await page.getByText("Base introduction", { exact: true }).waitFor();
    const download = page.locator('a.button-primary[href="/mods/sample?tab=downloads"]');
    assert.ok((await download.boundingBox())!.y < 844);
    assert.equal(await page.locator("[data-project-tab]:visible").count(), 3);
    await fits(page);
    pending.resolve({ data: { resolution: "secondary", resolvedLocale: "ja-JP", localization: {
      locale: "ja-JP", name: "例", contentMarkdown: "日本語の紹介", reviewStatus: "approved", provenance: "human" } } });
    await page.getByText("日本語の紹介").waitFor();
    await page.getByText("Reading in ja-JP").waitFor();
    for (const prefix of ["content-metrics/", "ratings/", "projects/sample001/follow", "comment-targets/"]) {
      assert.ok(requests.some(path => path.startsWith("/api/v1/" + prefix)), prefix);
    }
  } finally { pending.resolve({ data: {} }); await browser.close(); }
});

for (const language of ["en-US", "zh-CN"]) test("M-754 M-972 M-1692 gallery preview, failed retry and modal focus in " + language, async () => {
  const galleryImages = [
    { publicId: "image1", name: "sunrise.png", url: "/api/v1/mods/sample/gallery/image1" },
    { publicId: "image2", name: "evening.png", url: "/api/v1/mods/sample/gallery/image2" },
  ];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return guest;
    if (request.path === "/api/v1/mods/sample") return { data: { ...record, galleryImages } };
    return related(request);
  }, { ...phone, expectedFailures: [
    { method: "GET", path: "/api/v1/auth/me", status: 401, count: 1 },
    { method: "GET", path: "/_next/image", status: 503, count: 1 },
  ] });
  const { page } = browser;
  const firstImage = Promise.withResolvers<void>();
  let requests = 0;
  try {
    await page.context().addCookies([{ name: "mcmods-ui-locale", value: language, url: fixture.origin }]);
    await page.route("**/_next/image?**", async route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get("url")?.endsWith("/image1") && ++requests === 1) {
        await firstImage.promise;
        return route.fulfill({ status: 503, body: "" });
      }
      return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") });
    });
    await page.goto(fixture.origin + "/mods/sample?tab=gallery", { waitUntil: "domcontentloaded" });
    const figure = page.locator("figure").filter({ hasText: "sunrise.png" });
    await figure.scrollIntoViewIfNeeded();
    const trigger = page.getByRole("button", { name: "sunrise.png" });
    assert.equal(await trigger.count(), 0);
    assert.match(await figure.locator("img").getAttribute("srcset") ?? "", /_next\/image/);
    const loading = await figure.screenshot({ animations: "disabled" });
    firstImage.resolve();
    const retry = figure.getByRole("button");
    await retry.waitFor();
    assert.equal(await trigger.count(), 0);
    const failure = await figure.screenshot({ animations: "disabled" });
    assert.notDeepEqual(loading, failure);
    await retry.click();
    await trigger.waitFor();
    assert.notDeepEqual(failure, await figure.screenshot({ animations: "disabled" }));
    await trigger.focus();
    await page.keyboard.press("Enter");
    const modal = page.getByRole("dialog", { name: "sunrise.png" });
    await modal.waitFor();
    const close = modal.getByRole("button").first();
    await page.waitForFunction(() => document.querySelector("dialog[open] button") === document.activeElement);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await modal.getByRole("link").evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("Tab");
    assert.equal(await close.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("ArrowRight");
    const next = page.getByRole("dialog", { name: "evening.png" });
    await next.waitFor();
    assert.match(await next.getByRole("link").getAttribute("href") ?? "", /\/image2$/);
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
    await fits(page);
    assert.ok(requests >= 2);
  } finally { firstImage.resolve(); await browser.close(); }
});

test("M-1330 M-1482 M-1483 modpack deep links retain side and identifier lookup in a bounded list", async () => {
  const mods = Array.from({ length: 72 }, (_, i) => ({ identifier: "m" + i, modName: "Addon " + i, resolved: false, clientRequired: i === 70, serverRequired: i !== 70 }));
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return guest;
    if (request.path === "/api/v1/modpacks/sample") return { data: { ...record, mods, bodyMarkdown: "# Header\n\n- Item" } };
    return related(request);
  }, phone);
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/modpacks/sample?tab=mods");
    const list = page.locator("[data-mod-list]");
    await list.waitFor();
    assert.equal(await list.locator("article").count(), 24);
    await page.getByRole("button", { name: /More sections.*Mod list/i }).waitFor();
    await list.getByLabel("Side requirements").selectOption("client");
    await list.getByText("Addon 70").waitFor();
    await list.getByRole("searchbox").fill("m71");
    await list.getByText("No matching results").waitFor();
    await list.getByLabel("Side requirements").selectOption("");
    await list.getByText("Addon 71").waitFor();
    await page.locator('[data-project-tab="introduction"]').click();
    await page.locator(".markdown-preview.markdown-preview-grid li").filter({ hasText: "Item" }).waitFor();
    await fits(page);
  } finally { await browser.close(); }
});

test("M-1394 M-719 plugin cards preserve native navigation, report clipboard success and use responsive gallery sources", async () => {
  const sample = { ...record, projectType: "plugin", minecraftVersions: ["1.21"], loaders: [], categories: [], features: [],
    resolution: "", performance: "", mapSize: "", parentProjects: [], iconUrl: "",
    localizations: [{ locale: "en-US", name: "LongPlugin".repeat(10), summary: "Plugin description", bodyMarkdown: "Introduction" }],
    galleryImages: [{ publicId: "image1", name: "plugin.png", url: "/api/v1/content-projects/plugin/sample/gallery/image1" }],
  };
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return guest;
    if (request.path === "/api/v1/content-projects/plugin") return { data: { items: [sample], total: 61 } };
    if (request.path === "/api/v1/content-projects/plugin/sample") return { data: sample };
    return related(request);
  }, phone);
  const { page } = browser;
  try {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { value: undefined });
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (url: string) => { document.body.dataset.copied = url; } } });
    });
    await page.goto(fixture.origin + "/plugins?page=2&view=grid&q=sample");
    const card = page.locator("article[data-catalog-item=sample]");
    await card.waitFor();
    await fits(page);
    assert.equal(await card.locator("h3 a").getAttribute("href"), "/plugins/sample");
    await card.getByRole("button", { name: "Share" }).click();
    await card.getByRole("status").filter({ hasText: /copied/i }).waitFor();
    assert.equal(await page.locator("body").getAttribute("data-copied"), fixture.origin + "/plugins/sample");
    await page.getByRole("button", { name: "Reset search and filters" }).first().click();
    await page.waitForURL(url => !url.searchParams.has("q") && !url.searchParams.has("page"));
    await card.locator("h3 a").click();
    await page.waitForURL(url => url.pathname === "/plugins/sample");
    await page.route("**/_next/image?**", route => route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") }));
    await page.getByRole("button", { name: "Gallery", exact: true }).click();
    await page.getByRole("button", { name: "plugin.png" }).waitFor();
    assert.match(await page.locator("figure img").getAttribute("srcset") ?? "", /_next\/image/);
    await fits(page);
  } finally { await browser.close(); }
});

test("M-205 global recipe alternatives without coordinates remain discoverable in the ingredients list", async () => {
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return guest;
    if (request.path === "/api/v1/catalog/recipes/missingxy/render") return { data: {
      publicId: "missingxy", recipeId: "example:alt", recipeTypePublicId: "type00001", revisionId: "",
      layout: { canvas: { width: 220, height: 88 }, slots: [
        { role: "input", coordinates_available: false, ingredient_present: true, tag: "forge:gems", alternatives: [
          { id: "gem:one", amount: 7, names: { en_us: "Quartz" } }, { id: "gem:two", amount: 3, names: { en_us: "Jade" } },
        ] },
        { role: "input", ingredient_present: false, alternatives: [{ id: "should:not_appear" }] },
      ] },
    } };
    return related(request);
  }, phone);
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/recipe-types?recipePublicId=missingxy");
    const card = page.locator("#recipe-missingxy");
    const table = card.locator("aside").first();
    await table.getByText("Any member of #forge:gems").waitFor();
    assert.match(await table.innerText(), /Quartz\s*× 7[\s\S]*Jade\s*× 3/);
    assert.doesNotMatch(await card.innerText(), /should:not_appear/);
    assert.equal(await card.locator('[data-recipe-canvas] [tabindex="0"]').count(), 0);
  } finally { await browser.close(); }
});

async function assertReadableSort(page: Page, select: Locator, locale: string, width: number) {
  await select.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const geometry = await select.evaluate(element => {
    if (!(element instanceof HTMLSelectElement)) throw new Error('Expected a native select');
    const style = getComputedStyle(element);
    const canvas = document.createElement("canvas").getContext("2d")!;
    canvas.font = style.font;
    const options = Array.from(element.options, option => ({
      text: option.text, width: Math.ceil(canvas.measureText(option.text).width),
    }));
    const rect = element.getBoundingClientRect();
    const px = (value: string) => parseFloat(value);
    return {
      options,
      end: px(style.paddingInlineEnd),
      innerWidth: element.clientWidth - px(style.paddingInlineStart) - px(style.paddingInlineEnd),
      innerHeight: element.clientHeight - px(style.paddingTop) - px(style.paddingBottom),
      lineHeight: px(style.lineHeight) || px(style.fontSize) * 1.2,
      fontSize: px(style.fontSize),
      height: rect.height,
      inBounds: rect.left >= 0 && rect.right <= document.documentElement.clientWidth,
      accessible: Boolean(element.labels?.length || element.ariaLabel || element.hasAttribute("aria-labelledby")),
    };
  });
  const message = JSON.stringify({ locale, width, geometry });
  assert.ok(geometry.options.length && geometry.accessible && geometry.inBounds, message);
  assert.ok(geometry.end >= 28, message);
  assert.ok(geometry.innerHeight >= geometry.lineHeight, message);
  assert.ok(geometry.height >= (width < 768 ? 44 : 32), message);
  if (width < 768) assert.ok(geometry.fontSize >= 16, message);
  for (const option of geometry.options) assert.ok(option.width <= geometry.innerWidth, message);
}

async function assertFitsViewport(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, page.url());
}

async function assertActionTooltip(page: Page, button: Locator, expected: string) {
  assert.equal(await button.getAttribute("aria-label"), expected);
  await button.hover();
  const tip = page.getByRole("tooltip", { name: expected, exact: true });
  await tip.waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  await page.mouse.move(0,0);
  await page.keyboard.press("Tab");
  await button.focus();
  await tip.waitFor({ state: "visible" });
  const outline = await button.evaluate(el => {
    const style = getComputedStyle(el);
    return [parseFloat(style.outlineWidth), parseFloat(style.outlineOffset), style.outlineStyle];
  });
  assert.ok(Number(outline[0]) >= 2 && Number(outline[1]) >= 0 && outline[2] !== "none");
  await page.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  assert.ok(await button.evaluate(el => el === document.activeElement));
}

for (const [section, endpoint] of [["mods", "mods"], ["plugins", "content-projects/plugin"]]) {
  test("Pending catalog searches never label stale cards with the next query " + section, async () => {
    const pending = Promise.withResolvers<APIReply>();
    const queries: string[] = [];
    const item = { ...record, projectType: "plugin", minecraftVersions: ["1.21"], loaders: [], categories: [],
      features: [], parentProjects: [], localizations: [], hasGallery: false };
    const { page, close } = await fixture.page(request => {
      if (request.path === "/api/v1/auth/me") return guest;
      if (request.path !== "/api/v1/" + endpoint) return related(request);
      if (section === "plugins") assert.deepEqual(request.url.searchParams.getAll("locale"), ["en-US"]);
      const query = request.url.searchParams.get("q") ?? "";
      queries.push(query);
      return query === "next" ? pending.promise : { data: { items: [item], total: 1 } };
    }, phone);
    try {
      await page.goto(fixture.origin + "/" + section);
      const card = page.locator('[data-catalog-item="sample"]');
      await card.waitFor();
      const input = page.locator('main input[name="q"]');
      await input.fill("next");
      await input.press("Enter");
      await page.waitForURL(url => url.searchParams.get("q") === "next");
      await page.locator('.catalog-controls h2[aria-busy="true"]').waitFor();
      assert.equal(await card.count(), 0);
      pending.resolve({ data: { items: [{ ...item, siteId: "new-result" }], total: 1 } });
      await page.locator('[data-catalog-item="new-result"]').waitFor();
      assert.match(await page.locator(".catalog-controls h2").innerText(), /next/);
      await page.goBack();
      await card.waitFor();
      assert.deepEqual(queries, ["", "next", ""]);
    } finally { pending.resolve({ data: { items: [], total: 0 } }); await close(); }
  });
}

for (const locale of ["zh-CN", "en-US"]) {
  for (const width of [1440, 390]) test("W04 catalog text, keyboard and filter focus " + locale + " " + width, async () => {
    const mobile = width === 390;
    const { page, close } = await fixture.page(request => {
      if (request.path === "/api/v1/auth/me") return guest;
      if (request.path === "/api/v1/mods") return { data: { total: 1, items: [project] } };
      if (request.path === "/api/v1/modpacks") return { data: { total: 0, items: [] } };
      return related(request);
    }, { ...(mobile ? phone : { viewport: { width, height: 900 } }), colorScheme: locale === "zh-CN" ? "dark" : "light" });
    try {
      await page.context().addCookies([{ name: "mcmods-ui-locale", value: locale, url: fixture.origin }]);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(fixture.origin + "/mods");
      const card = page.locator('[data-catalog-item="sample"]');
      await card.waitFor();
      const sort = page.locator('select[name="sort"]');
      const order = page.locator('select[name="order"]');
      await assertFitsViewport(page);
      await assertReadableSort(page, sort, locale, width);
      await assertReadableSort(page, order, locale, width);
      assert.equal(await sort.locator("option:checked").innerText(), locale === "zh-CN" ? "相关度" : "Relevance");
      const placeholder = await page.locator('input[name="q"]:visible').first().getAttribute("placeholder");
      assert.ok(placeholder?.endsWith("…"));
      await sort.press("End");
      await page.waitForURL(url => url.searchParams.get("sort") === "name");
      await page.goBack();
      await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('select[name="sort"]')?.value === "relevance");
      const views = page.locator(".catalog-views");
      const grid = views.getByRole("button", { name: /Grid|网格|卡片/ });
      assert.equal(await grid.getAttribute("aria-pressed"), "false");
      if (!mobile) {
        const label = await grid.getAttribute("aria-label");
        assert.match(label ?? "", /Grid|网格|卡片/);
        await assertActionTooltip(page, grid, label!);
        await card.hover();
        assert.equal(await card.evaluate(el => getComputedStyle(el).transform), "none");
      }
      await grid.click();
      await page.waitForURL(url => url.searchParams.get("view") === "grid");
      // pushState updates the URL ahead of the useSearchParams render.
      await views.getByRole("button", { name: /Grid|网格|卡片/, pressed: true }).waitFor();
      assert.equal(await grid.getAttribute("aria-pressed"), "true");
      assert.equal(await views.getByRole("button", { pressed: true }).count(), 1);
      assert.equal(await card.evaluate(el => getComputedStyle(el).flexDirection), "column");
      assert.equal(await card.locator("button.icon-button:not([aria-label])").count(), 0);
      await page.goBack();
      await views.getByRole("button", { name: /Grid|网格|卡片/, pressed: false }).waitFor();
      assert.equal(await card.evaluate(el => getComputedStyle(el).display), "grid");
      await page.goForward();
      await views.getByRole("button", { name: /Grid|网格|卡片/, pressed: true }).waitFor();
      await page.goto(fixture.origin + "/modpacks?q=stone");
      const heading = page.locator('.catalog-controls h2:not([aria-busy="true"])');
      await heading.waitFor();
      assert.match(await heading.innerText(), locale === "zh-CN" ? /整合包/ : /0 modpacks/);
      assert.match(await heading.innerText(), /stone/);
      if (mobile) {
        const toggle = page.locator('.catalog-controls button[aria-haspopup="dialog"]');
        await toggle.click();
        const drawer = page.getByRole("dialog", { name: locale === "zh-CN" ? /整合包/ : /Filter modpacks/ });
        await drawer.waitFor();
        await assertFitsViewport(page);
        await page.keyboard.press("Escape");
        await drawer.waitFor({ state: "hidden" });
        assert.ok(await toggle.evaluate(el => document.activeElement === el));
      } else {
        await page.getByRole("heading", { name: locale === "zh-CN" ? /筛选整合包/ : /Filter modpacks/ }).waitFor();
      }
      await assertFitsViewport(page);
    } finally { await close(); }
  });
}

test("W04 unknown favorite status recovers with one page read and never presents a failed read as unselected", async () => {
  let reads = 0;
  const { page, close } = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return { data: { id: "owner001", username: "Owner", roleCodes: [],
      permissionVersion: 1, rbacVersion: 1, sessionMarker: "f".repeat(43), permissionRules: [{ code: "*", priority: 100, allow: true }] } };
    if (request.path === "/api/v1/mods") return { data: { total: 1, items: [project] } };
    if (request.path === "/api/v1/users/me/favorites/summary") {
      assert.deepEqual(JSON.parse(request.body).entityPublicIds, ["sample001"]);
      if (++reads === 1) return { status: 503, error: "Transient failure" };
      return { data: { entityPublicIds: ["sample001"], collectionIds: [] } };
    }
    return related(request);
  }, phone);
  try {
    await page.goto(fixture.origin + "/mods");
    await page.getByText(/Favorite status unavailable/).waitFor();
    const card = page.locator('[data-catalog-item="sample"]');
    const unknown = card.getByRole("button", { name: "Check favorite status", exact: true });
    assert.equal(await unknown.getAttribute("aria-pressed"), null);
    await page.getByRole("button", { name: "Grid", exact: true }).click();
    await card.getByRole("button", { pressed: true }).waitFor();
    await page.getByText(/Favorite status unavailable/).waitFor({ state: "hidden" });
    assert.equal(reads, 2);
    await fits(page);
  } finally { await close(); }
});
