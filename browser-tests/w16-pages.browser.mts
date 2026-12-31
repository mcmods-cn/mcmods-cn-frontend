import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { gzipSync } from "node:zlib";
import type { Page } from "playwright";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { checkDesktopHeader, checkLocaleEditor } from "./design-system-checks.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
const mobile = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const brand = { siteName: "Wave UI", logoUrl: "" };
const stamp = "2026-12-19T00:00:00Z";
const guest: APIHandler = ({ path }) => {
  if (path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
};
before(() => fixture.start(({ path, headers, url }) => {
  if (path === "/api/v1/site-affairs/about") return { status: 503, error: "Retry from browser" };
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.authorization, undefined);
  if (path === "/api/v1/site/config") return { data: brand };
  if (path === "/api/v1/public-links/oldlink01") return { status: 410, error: "Gone" };
  if (path === "/api/v1/public-links/goodlnk01") return { data: { target: "/mods" } };
  if (path === "/api/v1/community/posts/entry0001") return { data: post };
  if (path === "/api/v1/changelogs/update001") return { data: {
    target: { name: "Example pack" }, item: { projectVersion: "1.3", reviewStatus: "approved", bodyMarkdown: "A published update" },
  } };
  if (path === "/api/v1/creators/author001") return { data: {
    creator: { name: "Example creator", reviewStatus: "approved" }, descriptionMarkdown: "Public profile",
  } };
  if (path === "/api/v1/content-projects/plugin/example") return { data: {
    defaultLocale: "ja-JP", reviewStatus: "approved", localizations: [{ locale: "ja-JP", name: "Example plugin", summary: "Fallback summary" }],
  } };
  if (path === "/api/v1/site-affairs/changelogs/change001") return { data: {
    title: "Site announcement " + url.searchParams.get("locale"), bodyMarkdown: "Published announcement",
  } };
  if (path === "/api/v1/mods/example") return { data: { primaryName: "Example mod", summary: "Published summary", reviewStatus: "approved" } };
  if (path.startsWith("/api/v1/skins/")) return { data: {
    name: "Excluded detail", description: "Exclude description",
    reviewStatus: path.endsWith("pending01") ? "pending" : "approved",
    visibility: path.endsWith("hidden001") ? "unlisted" : path.endsWith("private01") ? "private" : "public",
  } };
  return { status: 404, error: "Missing" };
}));
after(() => fixture.close());
const post = { id: "entry0001", kind: "tutorial", title: "Public article", reviewStatus: "approved", summary: "Article summary", bodyMarkdown: "Read the guide", createdAt: stamp, updatedAt: stamp };

async function fit(page: Page) {
  const widths = await page.evaluate(() => ({
    client: document.documentElement.clientWidth, visual: window.visualViewport?.width,
    layout: document.documentElement.scrollWidth, body: document.body.scrollWidth,
  }));
  assert.equal(widths.client, 390);
  assert.equal(widths.visual, 390);
  assert(widths.layout <= widths.client && widths.body <= widths.client, JSON.stringify(widths));
}

test("whole navigation items, unified menu triggers and anchored account work at both desktop widths", async () => {
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    const { page, close } = await fixture.page(req => {
      if (req.path === "/api/v1/me/unread-summary") return { data: { total: 14, messages: 11, notifications: 3 } };
    }, { viewport: { width, height } });
    try {
      await page.goto(fixture.origin + "/login");
      await checkDesktopHeader(page);
      await page.locator(".account-trigger").click();
      const links = page.locator(".account-popover[data-open=true]");
      await links.locator('a[href="/admin"]').waitFor();
      assert.equal(await links.locator('a[href="/messages"] .unread-count').textContent(), "3");
      assert.equal(await links.locator('a[href="/messages?tab=chats"] .unread-count').textContent(), "11");
      await page.mouse.click(4, 100);
      await links.waitFor({ state: "hidden" });
    } finally { await close(); }
  }
});

test("compact locale tabs preserve a single mobile panel, draft values and focus clearance", async () => {
  const { page, close } = await fixture.page(guest, mobile);
  try {
    await page.goto(fixture.origin + "/login");
    await checkLocaleEditor(page);
  } finally { await close(); }
});

test("touch navigation and account use independent focus-contained, scrollable dialogs", async () => {
  const { page, close } = await fixture.page(() => undefined, mobile);
  try {
    await page.goto(fixture.origin + "/login");
    const menu = page.locator("header button[aria-haspopup=dialog]:visible").first();
    const account = page.locator('header button[title="Test reviewer"]');
    await account.waitFor();
    await fit(page);
    const start = page.url();
    assert((await menu.boundingBox())!.width >= 80);
    await menu.tap();
    const dialog = page.locator("dialog[open]");
    await dialog.waitFor();
    await fit(page);
    assert.equal(page.url(), start);
    assert.equal(await dialog.locator('a[href="/site-affairs/about"]').count(), 1);
    assert.equal(await dialog.locator('a[href="/recipe-types"]').count(), 1);
    assert.equal(await dialog.locator('a[href="/mods"]').count(), 1);
    assert.equal(await dialog.locator('a[href="/mods-tag"]').count(), 1);
    await dialog.locator("input").fill("recipe");
    await dialog.locator('a[href="/recipe-types"]').waitFor();
    await dialog.locator("button").first().focus();
    await page.keyboard.press("Shift+Tab");
    assert(await dialog.evaluate(el => el.contains(document.activeElement)));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert(await menu.evaluate(el => el === document.activeElement));
    await page.setViewportSize({ width: 390, height: 300 });
    await account.tap();
    await dialog.waitFor();
    assert.equal(page.url(), start);
    assert(await dialog.evaluate(el => el.scrollHeight > el.clientHeight));
    await dialog.locator("button").last().scrollIntoViewIfNeeded();
    assert(await dialog.evaluate(el => el.scrollTop > 0));
    await fit(page);
    await page.keyboard.press("Escape");
    await page.locator('header button[aria-label="Search"]:visible').tap();
    await dialog.locator('input[name="q"]').waitFor();
    await fit(page);
  } finally { await close(); }
});

test("switching languages on a phone loads only the login bundle and keeps the login task translated", { timeout: 45000 }, async () => {
  const { page, close } = await fixture.page(guest, mobile);
  try {
    await page.goto(fixture.origin + "/login");
    const settings = page.locator("header summary");
    for (const locale of ["de-DE", "es-ES", "fr-FR", "ja-JP", "ru-RU", "zh-TW", "zh-CN"] as const) {
      const own = (await loadLocaleDictionary(locale)).ownMessages;
      if (!await page.locator("header details").evaluate(el => el.hasAttribute("open"))) await settings.tap();
      const language = page.locator("header details select");
      assert.match(await language.locator('option[value="' + locale + '"]').innerText(), /\b100\s*%/);
      const reply = page.waitForResponse(r => r.url().endsWith("/api/ui-messages/" + locale + "/login"));
      await language.selectOption(locale);
      const messages = await (await reply).json();
      assert.equal(messages.admin, undefined);
      await page.locator('html[lang="' + locale + '"]').waitFor();
      await settings.tap();
      await page.locator("main").getByText(readMessage(own, "common.register")!, { exact: true }).first().waitFor();
      await fit(page);
    }
    assert.equal((await page.request.get(fixture.origin + "/api/ui-messages/de-DE/constructor")).status(), 404);
  } finally { await close(); }
});

test("login errors receive focus, changing purpose clears secrets and ignores late email results", async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async req => {
    if (req.path === "/api/v1/auth/login") return { status: 401, code: "INVALID_CREDENTIALS", error: "Denied" };
    if (req.path.includes("email-code")) {
      started.resolve();
      await release.promise;
      return { data: { sent: true, expiresInSeconds: 1234, resendAfterSeconds: 55 } };
    }
    return guest(req);
  }, { ...mobile, timezoneId: "America/Los_Angeles" });
  try {
    const text = (key: string) => readMessage(en, "login." + key)!;
    const en = (await loadLocaleDictionary("en-US")).default;
    await page.goto(fixture.origin + "/login");
    const form = page.locator("main form");
    await form.locator('[autocomplete="username"]').fill("reader");
    await form.locator('[autocomplete="current-password"]').fill("a");
    assert.equal(await page.getByText(text("strengthWeak")).count(), 0);
    await form.locator('[type="submit"]').click();
    await form.locator('[role="alert"]:focus').waitFor();
    await page.getByRole("tab", { name: readMessage(en, "common.register"), exact: true }).click();
    assert.equal(await form.locator('[autocomplete="new-password"]').inputValue(), "");
    assert.equal(await form.locator('[role="alert"]').count(), 0);
    assert.equal(await page.getByRole("tab", { selected: true }).evaluate(el => el === document.activeElement), true);
    assert.match(await form.innerText(), /Los Angeles|Los_Angeles|Pacific/);
    await fit(page);
    const email = form.locator('input[type="email"]');
    await email.fill("old@example.test");
    await form.getByRole("button", { name: text("sendCode") }).click();
    await Promise.race([started.promise, page.waitForTimeout(4000).then(() => { throw new Error("Email request missing"); })]);
    await email.fill("new@example.test");
    release.resolve();
    await form.getByRole("button", { name: text("sendCode") }).waitFor();
    assert.equal(await form.locator('[role="status"]').count(), 0);
    assert.equal(await form.locator("#auth-code").inputValue(), "");
  } finally { release.resolve(); await close(); }
});

test("anonymous HTTP status, canonical article category, translated log titles and crawler rules", async () => {
  const { page, close } = await fixture.page(guest);
  try {
    const get = (path: string, locale = "en-US") => page.request.get(fixture.origin + path,
      { maxRedirects: 0, headers: { cookie: "mcmods-ui-locale=" + locale } });
    for (const path of ["/bad-id", "/oldlink01", "/gone00001"]) {
      const response = await get(path);
      assert.equal(response.status(), 404, path);
      assert.match(await response.text(), /noindex/);
    }
    const redirect = await get("/goodlnk01");
    assert.equal(redirect.status(), 307);
    assert.equal(new URL(redirect.headers().location, fixture.origin).pathname, "/mods");
    const rules = await (await get("/robots.txt")).text();
    for (const path of ["/admin", "/messages", "/api"]) assert(rules.includes("Disallow: " + path + "$"));
    assert.match(rules, /\?q=/);
    assert.match(rules, /&q=/);
    for (const path of ["/discussions/entry0001", "/news/entry0001", "/tutorials/entry0001", "/issues/entry0001"]) {
      const html = await (await get(path)).text();
      assert.match(html, /Public article \| Wave UI/);
      assert.match(html, /rel="canonical"[^>]+\/tutorials\/entry0001/);
    }
    for (const [path, title, summary] of [
      ["/mods/example", "Example mod", "Published summary"],
      ["/changelogs/update001", "Example pack · 1.3", "A published update"],
      ["/authors/author001", "Example creator", "Public profile"],
      ["/plugins/example", "Example plugin", "Fallback summary"],
      ["/site-affairs/changelogs/change001", "Site announcement en-US", "Published announcement"],
    ]) {
      const html = await (await get(path)).text();
      assert(html.includes("<title>" + title + " | Wave UI</title>"), path);
      assert(html.includes('name="description" content="' + summary + '"'), path);
      assert(html.match(/<link rel="canonical"[^>]*>/)?.[0].includes(path), path);
    }
    for (const id of ["pending01", "hidden001", "private01"]) {
      const html = await (await get("/skins/" + id)).text();
      assert.doesNotMatch(html, /Excluded detail|Exclude description|rel="canonical"/);
      assert.match(html, /noindex/);
    }
    for (const path of ["/tools/logs", "/log/s/example01"]) {
      const english = await (await get(path)).text(), chinese = await (await get(path, "zh-CN")).text();
      assert.match(english, /noindex/);
      assert.notEqual(english.match(/<title>(.*?)<\/title>/)?.[1], chinese.match(/<title>(.*?)<\/title>/)?.[1]);
    }
  } finally { await close(); }
});

test("production document and RSC exclude unrelated dictionaries on both entry routes", async t => {
  const { page, close } = await fixture.page(guest);
  try {
    for (const path of ["/", "/login"]) {
      for (const stream of [false, true]) {
        const response = await page.request.get(fixture.origin + path, { headers: stream ? { rsc: "1" } : {} });
        const bytes = await response.body();
        if (stream) assert.match(response.headers()["content-type"], /text\/x-component/);
        assert.match(bytes.toString(), /initialMessages/);
        assert.doesNotMatch(bytes.toString(), /resourceEditor|catalogEditor|Yggdrasil settings saved/);
        assert(bytes.length < (stream ? 30000 : 63000));
        t.diagnostic([path, stream ? "RSC" : "HTML", bytes.length + " B", gzipSync(bytes).length + " B gzip"].join(" "));
      }
    }
  } finally { await close(); }
});

test("retryable site affairs and desktop prose measure, focus contrast and first-paint theme", async () => {
  let about = 0;
  const listing = Promise.withResolvers<void>();
  const body = ["A fairly long paragraph ".repeat(25), "> A quoted line", "| x | y |", "|---|---|", "| one | two |", "", "```text", "a".repeat(300), "```"].join("\n");
  const { page, close } = await fixture.page(async ({ path }) => {
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
    if (path.endsWith("/about")) {
      if (++about === 1) return { status: 503, error: "Temporary failure" };
      return { data: { title: "Site information", bodyMarkdown: body, updatedAt: stamp, locale: "en-US" } };
    }
    if (path.endsWith("/changelogs")) {
      await listing.promise;
      return { data: { items: [{ id: "change001", title: "Announcement", changeDate: "2026-12-19", summary: "a_b * c & D", updatedAt: stamp, createdAt: stamp }], total: 1, page: 1, pageSize: 20 } };
    }
  }, { viewport: { width: 1600, height: 960 }, timezoneId: "America/Los_Angeles" });
  try {
    await page.addInitScript(() => {
      localStorage.setItem("mcmods-theme", "dark");
      const observer = new MutationObserver(() => {
        if (document.body) {
          Reflect.set(window, "darkBeforeBody", document.documentElement.classList.contains("dark"));
          observer.disconnect();
        }
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto(fixture.origin + "/site-affairs/about");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    const paragraph = page.locator(".markdown-preview p").first();
    await paragraph.waitFor();
    assert.equal(about, 2);
    assert(await page.evaluate(() => Reflect.get(window, "darkBeforeBody")));
    const width = await paragraph.evaluate(el => {
      const ruler = document.createElement("span");
      ruler.style.cssText = "display:inline-block;width:1ch";
      el.append(ruler);
      const units = el.getBoundingClientRect().width / ruler.getBoundingClientRect().width;
      ruler.remove();
      return units;
    });
    assert(width >= 65 && width <= 80, String(width));
    assert(await page.locator(".markdown-preview pre").first().evaluate(el => el.scrollWidth > el.clientWidth));
    for (const dark of [true, false]) {
      const ratios = await page.evaluate(dark => {
        document.documentElement.classList.toggle("dark", dark);
        const test = document.createElement("span");
        document.body.append(test);
        const light = (color: string) => {
          test.style.color = color;
          const rgb = getComputedStyle(test).color.match(/[.\d]+/g)!.map(c => Number(c)/255)
            .map(c => c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
          return rgb[0]*0.2126 + rgb[1]*0.7152 + rgb[2]*0.0722;
        };
        const panel = light("var(--panel)");
        const values = ["--focus", "--accent", "--muted"].map(key => {
          const ink = light("var(" + key + ")");
          return (Math.max(panel,ink)+0.05)/(Math.min(panel,ink)+0.05);
        });
        test.remove();
        return values;
      }, dark);
      assert(ratios[0] >= 3 && ratios[1] >= 4.5 && ratios[2] >= 4.5, JSON.stringify(ratios));
    }
    await page.keyboard.press("Tab");
    assert.deepEqual(await page.evaluate(() => {
      const target = document.activeElement!;
      const style = getComputedStyle(target);
      return [target.matches(":focus-visible"), style.outlineStyle, style.outlineWidth, style.outlineOffset, style.boxShadow];
    }), [true, "solid", "2px", "2px", "none"]);
    await page.goto(fixture.origin + "/site-affairs/changelogs");
    await page.locator('main [role="status"]').waitFor();
    listing.resolve();
    await page.getByText("a_b * c & D", { exact: true }).waitFor();
    assert.match(await page.locator("main").innerText(), /12\/19\/2026/);
  } finally { listing.resolve(); await close(); }
});

test("malformed resource, changelog and import inputs offer a clean path before any editor read", async () => {
  const { page, close } = await fixture.page(() => undefined, mobile);
  try {
    const project = "/mods/mod000001/resources/";
    for (const path of ["new", "res000001", "res000001/edit", "res000001/history"]) {
      await page.goto(fixture.origin + project + path + "?version=abc000001&version=abc000002");
      await page.locator('section.surface a[href="/mods/mod000001"]').waitFor();
      await fit(page);
    }
    await page.goto(fixture.origin + "/changelogs/new?targetType=bad&targetId=abc000001");
    await page.locator('section.surface a[href="/mods"]').waitFor();
    for (const key of ["addons","plugins","maps","resource-packs","datapacks","shaders"]) {
      const path = "/" + key + "/new";
      await page.goto(fixture.origin + path + "?provider=bad&provider=bad");
      await page.locator('section.surface a[href="' + path + '"]').waitFor();
      await fit(page);
    }
  } finally { await close(); }
});

test("a failed second recipe page never displays the first, and templates retry independently", { timeout: 30000 }, async () => {
  let templates = 0, second = 0;
  const pageTwo = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async ({ path, url }) => {
    if (path.endsWith("/templates")) return ++templates === 1
      ? { status: 503, error: "Templates unavailable" }
      : { data: { items: [{ publicId: "templ0001", templateKey: "recovered", canvas: { width: 140, height: 72 } }] } };
    if (path.endsWith("/catalog")) {
      const offset = Number(url.searchParams.get("offset"));
      if (offset && ++second === 1) {
        await pageTwo.promise;
        return { status: 503, error: "Read failed on second page" };
      }
      const choices = ["copper", "gold"].map(id => ({ id, detailUrl: "/mods/" + id, names: { "en-US": id } }));
      return { data: { publicId: "method001", canonicalId: "fixture:crafting", catalysts: [], templateCount: 3, names: {},
        total: 25, limit: 24, offset, contentMarkdown: "", recipes: [{
          publicId: offset ? "recipe002" : "recipe001", recipeId: "fixture:" + offset, revisionId: "abc000001",
          layout: { canvas: { width: 130, height: 72 }, slots: [{ role: "input", x: 10, y: 10, width: 16, height: 16, alternatives: choices }] },
        }] } };
    }
    if (path.startsWith("/api/v1/comment-targets/")) return { data: { items: [], total: 0, page: 1, pageSize: 20, hasMore: false } };
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  }, mobile);
  try {
    await page.goto(fixture.origin + "/recipe-types?publicId=method001");
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    const recipe = page.locator("#recipe-recipe001");
    await recipe.waitFor();
    await page.getByText("3 templates", { exact: true }).waitFor();
    assert.doesNotMatch(await page.locator("main").innerText(), /0 templates|No templates have/);
    await retry.click();
    await page.getByText("recovered", { exact: true }).waitFor();
    await fit(page);
    const slot = recipe.locator('a[aria-label][href^="/mods/"]').first();
    await slot.scrollIntoViewIfNeeded();
    await slot.focus();
    const frozen = await slot.getAttribute("href");
    assert(await slot.getAttribute("aria-describedby"));
    const tooltip = page.getByRole("tooltip").first();
    await tooltip.waitFor();
    await page.waitForTimeout(2300);
    assert.equal(await slot.getAttribute("href"), frozen);
    await page.keyboard.press("Escape");
    await tooltip.waitFor({ state: "hidden" });
    await slot.tap();
    await tooltip.waitFor();
    assert.equal(page.context().pages().length, 1);
    await recipe.getByRole("button", { name: "gold", exact: true }).click();
    assert.equal(await slot.getAttribute("href"), "/mods/gold");
    await page.locator('main a[href*="page=2"]').first().click();
    await recipe.waitFor({ state: "detached" });
    pageTwo.resolve();
    await retry.waitFor();
    assert.equal(await recipe.count(), 0);
    assert.equal(new URL(page.url()).searchParams.get("page"), "2");
    await retry.click();
    await page.locator("#recipe-recipe002").waitFor();
    assert.equal(second, 2);
    assert.equal(templates, 2);
  } finally { pageTwo.resolve(); await close(); }
});

test("modpacks and plugins keep independent home sections and tutorial chips are translated", async () => {
  const limits: string[] = [];
  const { page, close } = await fixture.page(({ path, url }) => {
    if (path === "/api/v1/mods" || path === "/api/v1/servers") return { data: { items: [] } };
    if (path === "/api/v1/community/posts") return { data: {
      items: url.searchParams.get("kind") === "tutorial" ? [{ ...post, category: "modding", authorName: "Helper", minecraftVersions: [] }] : [],
      limit: 6, hasMore: false, nextCursor: "",
    } };
    if (path === "/api/v1/modpacks" || path === "/api/v1/content-projects/plugin") {
      limits.push(url.searchParams.get("limit")!);
      const plugin = path.endsWith("plugin");
      return { data: { items: Array.from({ length: 3 }, (_, i) => ({
        siteId: (plugin ? "plug0000" : "pack0000") + i, primaryName: "Old " + i, secondaryName: "", minecraftVersions: [], loaders: [],
        defaultLocale: "en-US", localizations: [{ locale: "en-US", name: "New " + i, summary: "" }],
        publishedAt: plugin ? "2026-12-1" + (9 - i) + "T12:00:00Z" : "2025-01-01T00:00:00Z",
        createdAt: stamp, updatedAt: stamp, summary: "",
      })) } };
    }
  }, mobile);
  try {
    await page.goto(fixture.origin);
    await page.locator('main a[href="/plugins/plug00002"]').waitFor();
    await page.locator('main a[href="/modpacks/pack00002"]').waitFor();
    assert.deepEqual(limits, ["3", "3"]);
    for (const type of ["plugins", "modpacks"]) {
      const region = page.getByRole("region", { name: "Latest " + type });
      assert.equal(await region.locator(`a[href^="/${type}/"]`).count(), 3);
      assert.equal(await region.getByRole("link").count(), 4);
    }
    const label = readMessage((await loadLocaleDictionary("en-US")).default, "communityPosts.categories.tutorial.modding")!;
    await page.getByText(label, { exact: true }).waitFor();
    await fit(page);
  } finally { await close(); }
});

test("only the originating picker receives new author results and pending authors cannot be inserted", async () => {
  const { page, close } = await fixture.page(({ path }) => {
    if (path === "/api/v1/creator-roles" || path === "/api/v1/creators" || path === "/api/v1/users/me/drafts") return { data: { items: [], hasMore: false } };
    if (path === "/api/v1/creators/created01") return { data: { creator: { publicId: "created01", kind: "author", name: "New author", reviewStatus: "approved" } } };
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  });
  try {
    await page.goto(fixture.origin + "/mods/new");
    await page.getByRole("button", { name: /Add author/ }).click();
    const dialog = page.getByRole("dialog");
    const link = dialog.locator('a[href*="#picker="]');
    const key = new URL((await link.getAttribute("href"))!, fixture.origin).hash.slice(8);
    assert.match(key, /^[a-f0-9-]{36}$/);
    const notify = (status: string) => page.evaluate(({ status, key }) => {
      const channel = new BroadcastChannel("creator-picker:" + key);
      channel.postMessage({ publicId: "created01", status });
      channel.close();
    }, { key, status });
    await notify("pending");
    await dialog.getByText(/Submitted for review/).waitFor();
    assert.equal(await dialog.getByRole("button", { name: /New author/ }).count(), 0);
    await notify("approved");
    await dialog.getByRole("button", { name: /New author/ }).waitFor();
    await dialog.getByText(/Confirm the highlighted record/).waitFor();
  } finally { await close(); }
});

test("three visible tabs share one stream and presence budget across reload and owner handoff", { timeout: 25000 }, async () => {
  let streams = 0, touches = 0;
  const reply = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async ({ path }) => {
    if (path === "/api/v1/site/presence") touches++;
    if (path === "/api/v1/realtime/events") {
      streams++;
      // Keep the first response pending until both followers are waiting.
      await reply.promise;
      return { status: 429, code: "REALTIME_CONNECTION_LIMIT", error: "Wait", retryAfter: 30, headers: { "Retry-After": "30" } };
    }
  });
  const owners = async (tab: Page, pending: number) => {
    await tab.waitForFunction(async count => {
      const { held = [], pending = [] } = await navigator.locks.query();
      const stream = (lock: LockInfo) => lock.name?.startsWith("mcmods.realtime:");
      return held.filter(stream).length === 1 && pending.filter(stream).length === count;
    }, pending, { timeout: 5000 });
  };
  try {
    const url = fixture.origin + "/login";
    await page.goto(url);
    await owners(page, 0);
    const second = await page.context().newPage(), third = await page.context().newPage();
    await second.goto(url);
    await third.goto(url);
    await owners(third, 2);
    assert.equal(streams, 1);
    assert.equal(touches, 1);
    reply.resolve();
    await second.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith("mcmods.realtime.next:")));
    const warning = "Reconnecting to live updates";
    assert.equal(await second.getByText(warning, { exact: false }).count(), 0);
    await third.reload();
    await owners(third, 2);
    assert.equal(await third.getByText(warning, { exact: false }).count(), 0);
    await page.goto("about:blank");
    await owners(second, 1);
    await second.close();
    await owners(third, 0);
    assert.equal(streams, 1);
    assert.equal(touches, 1);
  } finally { reply.resolve(); await close(); }
});

test("shell waits for the authenticated identity and does not bypass rate limits on visibility events", async () => {
  const session = Promise.withResolvers<void>(), auth = Promise.withResolvers<void>();
  const presence = Promise.withResolvers<void>();
  let sends = 0;
  const { page, close } = await fixture.page(async ({ path }) => {
    if (path === "/api/v1/auth/me") {
      auth.resolve();
      await session.promise;
      return { data: { id: "reader001", username: "Reader", email: "reader@example.invalid",
        roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1, sessionMarker: "r".repeat(43) } };
    }
    if (path === "/api/v1/site/presence") {
      sends++;
      presence.resolve();
      return { status: 429, error: "Try later", retryAfter: 90, headers: { "Retry-After": "90" } };
    }
  });
  try {
    await page.goto(fixture.origin + "/login");
    await auth.promise;
    const trigger = () => page.evaluate(() => {
      for (let i = 0; i < 8; i++) document.dispatchEvent(new Event("visibilitychange"));
    });
    await trigger();
    assert.equal(sends, 0);
    session.resolve();
    await presence.promise;
    await trigger();
    const group = page.locator("header button[aria-haspopup=menu]").first();
    await group.focus();
    await page.keyboard.press("ArrowDown");
    await page.locator('[role="menuitem"]:focus').waitFor();
    await page.keyboard.press("Escape");
    assert(await group.evaluate(el => document.activeElement === el));
    await trigger();
    assert.equal(sends, 1);
    const url = page.url();
    await page.locator('header button[title="Reader"]').click();
    await page.locator('header [role="region"] a[href="/user/reader001"]').waitFor();
    assert.equal(await page.locator('header [role="region"] a[href="/admin"]').count(), 0);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.equal(page.url(), url);
  } finally { session.resolve(); await close(); }
});

test("draft retention is readable and public article history changes to its owning section", async () => {
  let history = 0;
  const { page, close } = await fixture.page(({ path }) => {
    if (path === "/api/v1/users/me/drafts") return { data: { items: [], nextCursor: "", hasMore: false, retentionSeconds: 2595600 } };
    if (path === "/api/v1/users/me/content-languages") return { data: { primaryLocale: "en-US", secondaryLocale: "", editableLocales: ["en-US"] } };
    if (path === "/api/v1/users/me/notification-settings") return { data: { emailEnabled: false } };
    if (path === "/api/v1/users/me/profile-settings") return { data: {
      publicId: "test048u1", username: "Test reviewer", signature: "", signatureMaxBytes: 1000, avatarUrl: "", profileBackgroundUrl: "",
      timezone: "UTC", messageReceive: true, onlineStatus: "hidden", publicCardStatSlots: [], cardStatisticOptions: [],
    } };
    if (path === "/api/v1/users/me/overview") return { data: { followers: 0, following: 0, blocked: 0, aiBalance: { limitTokens: 0, remainingTokens: 0, usedTokens: 0, reservedTokens: 0, unlimited: false } } };
    if (path === "/api/v1/community/posts/entry0001") return { data: { ...post, authorName: "A", minecraftVersions: [], projects: [], resources: [] } };
    if (path === "/api/v1/community/posts/entry0001/history") {
      history++;
      return { data: { items: [], limit: 20, nextCursor: "", hasMore: false } };
    }
  });
  try {
    await page.goto(fixture.origin + "/user?section=drafts");
    for (const category of ["active", "completed"]) {
      await page.locator("#drafts-" + category).getByText(/30 days, 1 hour/).waitFor();
    }
    await page.goto(fixture.origin + "/issues/entry0001/history");
    await page.waitForURL("**/tutorials/entry0001/history");
    await page.locator('main a[href="/tutorials/entry0001"]').waitFor();
    await page.getByText("No version history yet.", { exact: true }).waitFor();
    assert.equal(history, 1);
  } finally { await close(); }
});

test("signed-in short-link recovery and independent announcement and blackroom detail retries", async () => {
  const reads = new Map<string, number>();
  const { page, close } = await fixture.page(({ path }) => {
    const attempt = (reads.get(path) ?? 0) + 1;
    reads.set(path, attempt);
    if (path === "/api/v1/public-links/limit0001") return { data: { target: "/site-affairs/changelogs/change001" } };
    if (path === "/api/v1/site-affairs/changelogs/change001") return attempt === 1
      ? { status: 502, error: "Announcement read failed" }
      : { data: { id: "change001", title: "Notice detail", changeDate: "2026-12-19", locale: "en-US", bodyMarkdown: "Details" } };
    if (path === "/api/v1/site-affairs/blackroom/record001") return attempt === 1
      ? { status: 502, error: "Record read failed" }
      : { data: { id: "record001", userId: "reader001", username: "Listed player", avatarUrl: "", reasonCode: "rule",
        customReason: "Synthetic reason", status: "permanent", startsAt: stamp, publicRecordMarkdown: "Public note" } };
    if (path === "/api/v1/site-affairs/blackroom") return { data: { items: [], hasMore: false, nextCursor: "", limit: 30 } };
    if (path.startsWith("/api/v1/comment-targets/")) return { data: { items: [], capabilities: { canCreate: false }, hasMore: false, nextCursor: "", total: 0 } };
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  }, { expectedFailures: [
    { method: "GET", path: "/limit0001", status: 404, count: 1 },
    { method: "GET", path: "/api/v1/site-affairs/changelogs/change001", status: 502, count: 1 },
    { method: "GET", path: "/api/v1/site-affairs/blackroom/record001", status: 502, count: 1 },
  ] });
  try {
    await page.goto(fixture.origin + "/limit0001");
    await page.waitForURL("**/site-affairs/changelogs/change001");
    assert.equal(reads.get("/api/v1/public-links/limit0001"), 1);
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByRole("heading", { name: "Notice detail" }).waitFor();
    await page.goto(fixture.origin + "/site-affairs/blackroom");
    await page.getByText("There are no ban records.", { exact: true }).waitFor();
    assert.equal(await page.locator('main [aria-busy="false"]').count(), 1);
    await page.goto(fixture.origin + "/site-affairs/blackroom/record001");
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByRole("heading", { name: "Listed player" }).waitFor();
    assert.equal(reads.get("/api/v1/site-affairs/blackroom/record001"), 2);
  } finally { await close(); }
});
