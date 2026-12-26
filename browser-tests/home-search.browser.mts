import { contrast } from "./contrast.mts";
import { assertViewport, phone, reachable, tabReachable } from "./viewport.mts";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
const empty = { data: { items: [], total: 0, hasMore: false, nextCursor: "" } };

const publicCatalog: APIHandler = ({ path }) => {
  if (path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
  if (["/api/v1/mods", "/api/v1/modpacks", "/api/v1/community/posts", "/api/v1/content-projects/plugin", "/api/v1/servers"].includes(path)) return empty;
};
// Windows GPU raster tiles can round an edge channel by one level between
// paints. Keep exact PNG equality for the repeated search and reset checks.
before(() => fixture.start(undefined, ["--disable-gpu-rasterization"]));
after(() => fixture.close());

test("each home search category passes the original query to its existing catalog", { timeout: 60_000 }, async () => {
  const browser = await fixture.page(publicCatalog, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark" });
  const { page } = browser;
  try {
    for (const [catalog, endpoint] of [["mods", "mods"], ["modpacks", "modpacks"], ["tutorials", "community/posts"], ["servers", "servers"]]) {
      const query = "图 文 & +";
      await page.goto(fixture.origin);
      const form = page.getByRole("search");
      const category = form.getByRole("combobox", { name: "Search category" });
      await category.selectOption("/" + catalog);
      await category.focus();
      await page.keyboard.press("Tab");
      const keywords = form.getByRole("searchbox", { name: "Keywords" });
      assert.equal(await keywords.evaluate((input) => input === document.activeElement), true);
      await keywords.fill("  " + query + "  ");
      await assertViewport(page, page.viewportSize()!.width);
      const observed = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === "/api/v1/" + endpoint && url.searchParams.get("q") === query && (catalog !== "tutorials" || url.searchParams.get("kind") === "tutorial");
      });
      await keywords.press("Enter");
      assert.equal((await observed).status(), 200);
      await page.waitForURL(url => url.pathname === "/" + catalog && url.searchParams.get("q") === query);
      await page.goBack();
      await form.waitFor();
    }
    const form = page.getByRole("search");
    await form.getByRole("combobox").selectOption("/servers");
    await form.getByRole("searchbox").fill("  ");
    await form.getByRole("button").tap();
    await page.waitForURL(url => url.pathname === "/servers" && !url.searchParams.has("q"));
  } finally { await browser.close(); }
});

test("the homepage renders settled sections immediately and retries only failed sources", async () => {
  const delayedNews = Promise.withResolvers<APIReply>();
  let hotReads = 0, pluginReads = 0;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/community/posts" && request.url.searchParams.get("kind") === "news") return delayedNews.promise;
    if (request.path === "/api/v1/content-projects/plugin") {
      pluginReads++;
      return pluginReads === 1 ? { status: 503, error: "Synthetic plugin index outage" } : empty;
    }
    if (request.path === "/api/v1/mods") hotReads++;
    return publicCatalog(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin);
    const hot = page.getByRole("region", { name: "Popular mods" });
    const recent = page.getByRole("region", { name: "Latest plugins" });
    await hot.getByText(/no popular resources/i).waitFor();
    await recent.getByRole("status").waitFor();
    await page.getByRole("region", { name: "Latest modpacks" }).getByText(/no modpacks/i).waitFor();
    assert.equal(await recent.getByText(/no plugins/i).count(), 0);
    assert.equal(await page.getByRole("region", { name: "Latest news" }).getAttribute("aria-busy"), "true");
    const readsBeforeRetry = hotReads;
    await recent.getByRole("button", { name: "Retry" }).click();
    await recent.getByText(/no plugins/i).waitFor();
    assert.equal(pluginReads, 2);
    assert.equal(hotReads, readsBeforeRetry);
    delayedNews.resolve(empty);
    await page.getByRole("region", { name: "Latest news" }).getByText(/no published news/i).waitFor();
  } finally {
    delayedNews.resolve(empty);
    await browser.close();
  }
});

for (const collection of ["mods", "modpacks"]) {
  test(`the ${collection} catalog shows measured site activity and keeps an absent projection distinct from zero`, async () => {
    const base = {
      secondaryName: "", abbreviation: "CAT", summary: "Synthetic public catalog item", environment: "bothRequired",
      primaryCategory: "technology", officialStatus: "active", sourceStatus: "open", license: "MIT", defaultLocale: "en-US",
      updatedAt: "2026-11-20T12:00:00Z", createdAt: "2026-11-20T12:00:00Z", reviewStatus: "approved",
      modrinthProjectId: "example-provider-id", tags: [], authors: [], compatibilities: [], searchKeywords: [],
      modIds: [], galleryImages: [], relationshipGroups: [], links: [], hasGallery: false,
    };
    const samples = [
      { name: "Measured project", stats: { downloads: 73, views: 10, favorites: 0, comments: 2, rating: 4.5, ratingCount: 2 } },
      { name: "Unrated project", stats: { downloads: 0, views: 0, favorites: 0, comments: 0, rating: null, ratingCount: 0 } },
      { name: "Project without a projection" },
    ];
    const reads: string[] = [];
    const browser = await fixture.page(request => {
      if (request.path.startsWith("/api/v1/content-metrics/")) reads.push(request.path);
      if (request.path !== `/api/v1/${collection}`) return publicCatalog(request);
      return { data: { total: samples.length, items: samples.map(({ name, ...projection }, i) => ({
        ...base, id: `entry000${i}`, uniqueId: `entry000${i}`, siteId: `entry-${i}`, primaryName: name, ...projection,
      })) } };
    }, { viewport: { width: 1366, height: 900 } });
    try {
      const { page } = browser;
      await page.goto(`${fixture.origin}/${collection}`);
      const card = (name: string) => page.locator('article[data-catalog-item]').filter({ has: page.locator("h3 a[href]") }).filter({ hasText: name });
      const measured = card(samples[0].name);
      const unrated = card(samples[1].name);
      const unmeasured = card(samples[2].name);
      await unmeasured.waitFor();
      const evidence = process.env.MCMODS_CATALOG_STATS_SCREENSHOTS;
      if (evidence) {
        await measured.screenshot({ path: `${evidence}/${collection}-desktop.png` });
        await page.setViewportSize({ width: 390, height: 844 });
        await measured.screenshot({ path: `${evidence}/${collection}-mobile.png` });
        await page.setViewportSize({ width: 1366, height: 900 });
      }
      const downloads = measured.getByRole("link", { name: "Downloads", exact: true });
      assert.ok(await downloads.evaluate((link) => {
        const range = document.createRange();
        range.selectNodeContents(link);
        const text = range.getBoundingClientRect();
        const button = link.getBoundingClientRect();
        return text.left >= button.left && text.right <= button.right;
      }), "the desktop download label fits inside its link");
      for (const emptyLabel of ["Versions:", "Loaders:", "Author:"]) {
        assert.equal(await measured.getByText(emptyLabel, { exact: true }).count(), 0);
      }
      // Each term and value belongs to one metric, independent of hidden mobile actions.
      const metric = (row: typeof measured, label: string) => row.locator("dt").filter({ hasText: new RegExp(`^${label}$`) }).locator("+ dd");
      assert.equal(await metric(measured, "On-site downloads").textContent({ timeout: 4000 }), "73");
      assert.equal(await metric(measured, "Favorites").textContent(), "0");
      assert.equal(await metric(measured, "Comments").textContent(), "2");
      assert.equal(await metric(measured, "Rating").textContent(), "4.5");
      assert.equal(await metric(unrated, "On-site downloads").textContent(), "0");
      assert.equal(await unrated.locator("dt").filter({ hasText: /^Rating$/ }).count(), 0);
      assert.equal(await unmeasured.locator("dl, dt").count(), 0);
      assert.equal(await unmeasured.getByText(/Modrinth download count/i).count(), 0);
      assert.deepEqual(reads, []);
    } finally { await browser.close(); }
  });
}

for (const locale of ["zh-CN", "en-US"]) for (const theme of ["light", "dark"] as const) {
  test("M-1541 M-1543 mobile bilingual result, reset and empty state " + locale + " " + theme, async () => {
    const base = {
      secondaryName: "", abbreviation: "CAT", summary: "Synthetic public catalog item", environment: "bothRequired",
      primaryCategory: "technology", officialStatus: "active", sourceStatus: "open", license: "MIT", defaultLocale: "en-US",
      updatedAt: "2026-11-20T12:00:00Z", createdAt: "2026-11-20T12:00:00Z", reviewStatus: "approved",
      modrinthProjectId: "example-provider-id", tags: [], authors: [], compatibilities: [], searchKeywords: [],
      modIds: [], galleryImages: [], relationshipGroups: [], links: [], hasGallery: false,
    };
    const title = "星河铁路扩展与货运网络 " + "IntercontinentalFreightNetwork".repeat(3);
    const item = { ...base, id: "longcard01", uniqueId: "longcard01", siteId: "railway", primaryName: title,
      secondaryName: "跨模组物流、列车控制及线路规划工具 · Interoperable Railway Scheduling and Route Planner",
      tags: ["newCategory", "adventure", "magic", "decoration", "equipment"], updatedAt: "2026-10-01T00:00:00Z" };
    const { page, close } = await fixture.page(req => {
      if (req.path === "/api/v1/mods") return req.url.searchParams.get("q") === "missing" ? empty :
        { data: { items: [item], total: 1, nextCursor: "", hasMore: false } };
      return publicCatalog(req);
    }, { ...phone, locale, colorScheme: theme, reducedMotion: "reduce" });
    try {
      await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
      await page.addInitScript(value => localStorage.setItem("mcmods-theme", value), theme);
      await page.goto(fixture.origin);
      const search = page.getByRole("search");
      await search.getByRole("combobox").selectOption("/mods");
      await search.getByRole("searchbox").fill("railway");
      await search.getByRole("searchbox").press("Enter");
      await page.waitForURL(url => url.pathname === "/mods" && url.searchParams.get("q") === "railway");
      const card = page.locator('[data-catalog-item="railway"]');
      const details = card.locator("a.button-primary");
      const screenshot = async (target: typeof details) => {
        await page.mouse.move(0, 0);
        await target.evaluate(async el => {
          (document.activeElement as HTMLElement)?.blur();
          await document.fonts.ready;
          el.scrollIntoView({ block: "center", behavior: "instant" });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        // Compare only settled frames. A continuously changing component or
        // any difference between equivalent states still fails the test.
        // Compare native DPR pixels. Resampling to CSS pixels can round the
        // antialiased corners differently even when both source rasters match.
        const capture = () => target.screenshot({ animations: "disabled", caret: "hide", scale: "device" });
        let previous = await capture();
        for (let i = 0; i < 4; i++) {
          const current = await capture();
          if (current.equals(previous)) return current;
          previous = current;
        }
        throw new Error("Search result did not settle");
      };
      await details.waitFor();
      assert.equal(await page.locator("html").getAttribute("lang"), locale);
      assert.equal(await page.locator("html").evaluate(el => el.classList.contains("dark")), theme === "dark");
      await assertViewport(page);
      await reachable(details);
      await tabReachable(details);
      for (const label of [card.locator("h3 a:visible").first(), card.locator("p:visible").first(), details, card.locator("button[aria-pressed]")]) {
        const sample = await contrast(label);
        assert(sample.ratio >= 4.5, JSON.stringify({ theme, locale, ...sample }));
      }
      assert.doesNotMatch(await card.innerText(), /mods\.(tags|categories)\./);
      assert.match(await card.innerText(), /newCategory/);
      const titleTarget = await card.locator("h3 a:visible").first().boundingBox();
      assert(titleTarget && titleTarget.height >= 44 && titleTarget.width >= 44);
      assert.equal(await card.locator("h3 a:visible").first().textContent(), "[CAT] " + (locale === "zh-CN" ? item.secondaryName : title));
      const queriedPixels = await screenshot(card);
      let resetPixels: Buffer | undefined;
      let emptyPixels: Buffer | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const input = page.locator("main form input").first();
        await input.fill("missing");
        await input.press("Enter");
        await page.waitForURL(url => url.searchParams.get("q") === "missing");
        // The filter toolbar has an identically named reset even before the response.
        const emptyTitle = page.getByRole("heading", {
          name: locale === "zh-CN" ? "没有找到符合当前条件的模组" : "No mods match the current filters", exact: true,
        });
        const reset = emptyTitle.locator("..").getByRole("button", { name: /^(Reset search and filters|重置搜索和筛选)$/ });
        await reset.waitFor();
        assert.equal(await card.count(), 0);
        assert.match(await page.locator(".catalog-controls h2").innerText(), /missing/);
        await assertViewport(page);
        await reachable(reset);
        const pixels = await screenshot(reset.locator(".."));
        if (emptyPixels) assert(pixels.equals(emptyPixels), "Empty state changed between identical queries");
        emptyPixels = pixels;
        await reset.tap();
        await page.waitForURL(url => url.pathname === "/mods" && !url.searchParams.has("q"));
        await details.waitFor();
        assert.equal(await emptyTitle.count(), 0);
        assert.equal(await input.inputValue(), "");
        assert.equal(await page.locator("[data-catalog-item]").count(), 1);
        await assertViewport(page);
        await tabReachable(details);
        const settled = await screenshot(card);
        if (resetPixels) assert(settled.equals(resetPixels), "Result card changed after resetting filters");
        resetPixels = settled;
      }
      await page.locator("main form input").first().fill("railway");
      await page.locator("main form input").first().press("Enter");
      await page.waitForURL(url => url.searchParams.get("q") === "railway");
      await page.locator(".catalog-controls h2").filter({ hasText: "railway" }).waitFor();
      await reachable(details);
      await tabReachable(details);
      assert((await screenshot(card)).equals(queriedPixels), "Result card changed on returning to the original query");
    } finally { await close(); }
  });
}
