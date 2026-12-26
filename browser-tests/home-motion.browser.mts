import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { supportedUILocales } from "../app/_lib/ui-locale.mts";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone } from "./viewport.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start(({ path }) => {
  if (path === "/api/v1/site/config") return { data: { siteName: "MCMods", logoUrl: "" } };
}));
after(() => fixture.close());

const timestamp = "2026-12-25T05:00:00Z";
const catalog: APIHandler = ({ path, url }) => {
  if (path === "/api/v1/mods" || path === "/api/v1/modpacks" || path === "/api/v1/content-projects/plugin") {
    const names = path.endsWith("mods") ? ["Railcraft", "Waystones", "Deep Lakes", "Sky Trails", "Forest", "Seasons"]
      : path.endsWith("plugin") ? ["Waypoints", "City gates", "Ports"] : ["Sunrise", "Above the clouds", "Treetops"];
    return { data: { items: names.map((primaryName, index) => ({
      primaryName, siteId: "demo-" + index, updatedAt: timestamp, defaultLocale: "en-US",
      localizations: [{ locale: "en-US", name: primaryName, summary: "Manage shared routes on your Paper server." }],
      summary: "Explore the mountains and connect your villages with new railway stations and freight routes.",
      compatibilities: [{ loader: "Fabric", versions: ["1.21.1"] }], loaders: ["paper"], minecraftVersions: ["1.21"],
      stats: { downloads: 1302, favorites: 20 },
    })) } };
  }
  if (path === "/api/v1/servers") return { data: { items: ["Lakeside", "Island", "Moonlight"].map((name, i) => ({
    name, id: "server-" + i, primaryTag: "survival", online: i !== 1, playersOnline: 26, playersMax: 80,
    minecraftVersions: ["1.21"], modded: true, loader: "NeoForge", shortDescription: "Build a town with friends.",
    ...(i === 1 ? { edition: "Java", address: "island.example.test" } : {}),
  })) } };
  if (path === "/api/v1/community/posts") return { data: { items: [{
    kind: url.searchParams.get("kind"), id: "post-1", createdAt: timestamp, authorName: "Alex", title: "A guide to custom terrain",
  }] } };
};

for (const { code: locale } of supportedUILocales) {
  test("F08 Independent discovery feeds, localized metadata and viewport clearance " + locale, async () => {
    const messages = (await loadLocaleDictionary(locale)).default;
    const t = (key: string) => readMessage(messages, key)!;
    const primary = locale === "zh-CN" || locale === "en-US";
    const views = primary ? [[1440, 900], [1280, 800], [390, 844]] : [[390, 844]];
    for (const [width, height] of views) {
      const { page, close } = await fixture.page(catalog, {
        locale, role: "guest", ...(width === 390 ? phone : { viewport: { width, height } }),
      });
      try {
        await page.goto(fixture.origin);
        await page.locator('main a[href="/discussions/post-1"]').waitFor();
        await page.locator('main a[href="/servers/server-0"]').waitFor();
        await page.locator('main section[aria-busy=true]').first().waitFor({ state: "detached" });
        const main = page.locator(".home-hub");
        const region = (key: string) => main.getByRole("region", { name: t("home." + key), exact: true });
        assert.equal(await main.getByRole("navigation").getByRole("link").count(), 9);
        assert.equal(await main.getByRole("heading", { level: 1 }).count(), 1);
        const search = main.getByRole("search");
        const submit = (await search.getByRole("button").boundingBox())!;
        assert.equal(submit.height, 44);
        assert.equal(submit.y, (await search.getByRole("searchbox").boundingBox())!.y);
        assert.equal((await search.getByRole("button").locator("svg").boundingBox())!.width, 18);
        await main.getByRole("link", { name: t("browse.loginToSubmit"), exact: true }).waitFor();
        for (const [key, slug, count] of [
          ["hotTitle", "mods", 6], ["modpacksTitle", "modpacks", 3], ["pluginsTitle", "plugins", 3], ["serversTitle", "servers", 3],
        ] as const) {
          const feed = region(key);
          assert.equal(await feed.getByRole("heading", { level: 2 }).count(), 1, key);
          assert.equal(await feed.locator("h3").count(), count, key);
          assert.equal(await feed.locator('a[href^="/' + slug + '/"]').count(), count, key);
        }
        assert.match(await region("modpacksTitle").innerText(), /Sunrise/);
        assert.doesNotMatch(await region("modpacksTitle").innerText(), /Waypoints/);
        assert.equal(await region("pluginsTitle").getByText("Paper", { exact: true }).count(), 3);
        assert.doesNotMatch(await region("pluginsTitle").innerText(), /Sunrise/);
        assert.match(await region("serversTitle").innerText(), /26 \/ 80/);
        assert.equal(await region("serversTitle").locator('a[href="/servers"]').count(), 1);
        assert.equal(await region("serversTitle").getByText(t("servers.offline")).count(), 1);
        assert.doesNotMatch(await main.innerText(), /(?:home|nav|servers|mods|interaction|browse)\.[a-zA-Z]+|NaN|Invalid Date/);
        for (const theme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: theme });
          await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, theme === "dark");
          await assertViewport(page, width);
          for (const selector of ["h1", "h2", "h3", "p", ".catalog-meta", ".ui-badge", ".button-primary", ".target-link"]) {
            const sample = await contrast(main.locator(selector).first());
            assert(sample.ratio >= 4.5, JSON.stringify(sample));
          }
          if (primary && process.env.P2_SCREENSHOTS) await page.screenshot({
            path: `${process.env.P2_SCREENSHOTS}/home-${locale}-${theme}-${width}.png`, scale: "css", fullPage: true,
          });
        }
      } finally { await close(); }
    }
  });
}

test("Copy resolves the public server address once and keeps manual copying available", async () => {
  let reads = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path === "/api/v1/servers/server-0") {
      reads++;
      return { data: { address: "play.example.test:25566" } };
    }
    return catalog(req);
  }, { ...phone, role: "guest", permissions: ["clipboard-read", "clipboard-write"] });
  try {
    await page.goto(fixture.origin);
    const servers = page.getByRole("region", { name: "Popular servers" });
    const copy = servers.getByRole("button", { name: "Copy address" });
    await copy.first().waitFor();
    assert.equal(reads, 0);
    await copy.first().tap();
    await servers.getByText("Copied", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "play.example.test:25566");
    await copy.first().tap();
    assert.equal(reads, 1);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await copy.nth(1).tap();
    await servers.getByText("island.example.test").waitFor();
    const t = (await loadLocaleDictionary("en-US")).default;
    await servers.getByText(readMessage(t, "common.copyFailed")!).waitFor();
    await assertViewport(page);
  } finally { await close(); }
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test("F12 Home, account, menus, tooltips and the admin rail honor " + reducedMotion, async () => {
    const reduced = reducedMotion === "reduce";
    const { page, close } = await fixture.page(catalog, { reducedMotion, viewport: { width: 1440, height: 900 } });
    try {
      // Keep the stream pending for the life of this page. The fixture's
      // default EOF would insert a disconnect notice under a stationary mouse.
      await page.route("**/api/v1/realtime/events", async route => {
        if (route.request().method() === "OPTIONS") return route.fallback();
        await page.waitForEvent("close", { timeout: 0 });
      });
      await page.goto(fixture.origin);
      const card = page.locator('main a[href="/mods/demo-0"]');
      await card.hover();
      // Inspect the production cascade, including media queries and pseudo-elements.
      const violations = await page.evaluate(() => {
        const failures: string[] = [];
        const inspect = (rules: CSSRuleList) => {
          for (const rule of rules) {
            if (rule instanceof CSSStyleRule && rule.style.transitionProperty &&
                !rule.style.transitionProperty.split(",").every(p => ["none", "opacity", "transform"].includes(p.trim()))) {
              failures.push(rule.selectorText + " " + rule.style.transitionProperty);
            }
            if (rule instanceof CSSKeyframeRule && [...rule.style].some(p => !["opacity", "transform"].includes(p))) {
              failures.push(rule.cssText);
            }
            if (rule instanceof CSSGroupingRule || rule instanceof CSSKeyframesRule) inspect(rule.cssRules);
          }
        };
        for (const sheet of document.styleSheets) inspect(sheet.cssRules);
        return failures;
      });
      assert.deepEqual(violations, []);
      const matrix = await card.evaluate(async node => {
        await Promise.all(node.getAnimations().map(animation => animation.finished));
        return getComputedStyle(node).transform;
      });
      assert.equal(matrix, reduced ? "none" : "matrix(1, 0, 0, 1, 0, -2)");
      for (const selector of [".account-trigger", ".desktop-nav button.nav-item"]) {
        const trigger = page.locator(selector).first();
        await trigger.hover();
        const popover = page.locator('.ui-popover[data-open="true"]').last();
        await popover.waitFor();
        assert.equal(await popover.evaluate(node => getComputedStyle(node).transitionProperty), reduced ? "none" : "transform, opacity");
        await page.keyboard.press("Escape");
        await popover.waitFor({ state: "hidden" });
      }
      await page.locator('.site-header a.icon-button[href="/messages"]').hover();
      const tooltip = page.locator(".ui-tooltip:popover-open");
      await tooltip.waitFor();
      assert.equal(await tooltip.evaluate(node => getComputedStyle(node).animationName), reduced ? "none" : "ui-tooltip-in");
      await page.goto(fixture.origin + "/admin");
      const rail = page.locator(".admin-sidebar");
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      assert.equal(await rail.evaluate(node => getComputedStyle(node, "::before").transitionProperty), reduced ? "none" : "transform");
      await page.getByRole("button", { name: "Expand sidebar" }).click();
      const group = rail.locator(".admin-group[aria-expanded=false]").first();
      const id = await group.getAttribute("aria-controls");
      await group.click();
      const panel = page.locator("#" + id);
      await panel.waitFor();
      assert.equal(await panel.evaluate(node => getComputedStyle(node).animationName), reduced ? "none" : "ui-group-in");
      if (reduced) assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    } finally { await close(); }
  });
}
