import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";

const fixture = new ProductionBrowserFixture();
const actor = { id: "test048u1", username: "Reader", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 };
const standard: APIHandler = ({ path }) => {
  if (path === "/api/v1/site/config") return { data: { revision: 1, siteName: "Test site", logoUrl: "" } };
  if (path.endsWith("/community/posts") || path.endsWith("/mods") || path.endsWith("/modpacks") || path.endsWith("/servers") || path.endsWith("/content-projects/plugin")) return { data: { items: [], total: 0 } };
  if (path.includes("/comment-targets/")) return { data: { items: [], total: 0, hasMore: false, capabilities: { canCreate: false } } };
  if (path.startsWith("/api/v1/content/")) return { status: 404, error: "missing" };
};
let metadataProbe: { branded: boolean; seenDetail: boolean; open: boolean; overlap: boolean } | undefined;
before(() => fixture.start(async ({ path }) => {
  if (path === "/api/v1/site-affairs/about") return { status: 503, error: "Retry from browser" };
  const probe = metadataProbe;
  if (probe && (path.endsWith("/mods/metadata1") || path.endsWith("/site/config"))) {
    const brand = path.endsWith("/site/config");
    if (brand) probe.branded = true;
    else probe.seenDetail = true;
    if (probe.open) probe.overlap = true;
    probe.open = true;
    await delay(280);
    probe.open = false;
    if (!brand) return { data: { name: "Demo metadata", visibility: "public", reviewStatus: "approved" } };
  }
  return path === "/api/v1/site/config" ? { data: { revision: 1, siteName: "Test site", logoUrl: "" } } : { status: 404, error: "missing" };
}));
after(() => fixture.close());

for (const mode of ["password", "emailCode", "register"]) {
  test("departing a delayed " + mode + " submission leaves the new page in charge", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let reads = 0;
    const { page, close } = await fixture.page(async request => {
      if (request.path === "/api/v1/auth/me") reads++;
      if (/\/auth\/(login|email-login|register)$/.test(request.path)) {
        started.resolve();
        await release.promise;
        return { data: { user: actor } };
      }
      return standard(request);
    }, { role: "guest" });
    try {
      await page.goto(fixture.origin + "/login?next=%2Fuser&" + (mode === "register" ? "mode=register" : "method=" + mode));
      if (mode !== "emailCode") {
        await page.locator('main input[name="username"]').fill("example");
        await page.locator("#auth-password").fill("A-sample-1234");
      }
      if (mode !== "password") {
        await page.locator('main input[name="email"]').fill("test@example.test");
        await page.locator("#auth-code").fill("123456");
      }
      await page.locator('main form button[type="submit"]').click();
      await Promise.race([started.promise, delay(2500).then(() => { throw new Error("No submission"); })]);
      await page.locator(".header-brand").click();
      await page.waitForURL(fixture.origin + "/");
      release.resolve();
      await page.locator("#home-search").waitFor();
      await delay(250);
      assert.equal(page.url(), fixture.origin + "/");
      assert(reads >= 2, "an ambiguous write reconciles identity");
    } finally { release.resolve(); await close(); }
  });
}

test("a failed language switch stays bounded until explicit retry and retains form input", async () => {
  const { page, close } = await fixture.page(standard, { role: "guest", viewport: { width: 1280, height: 800 },
    expectedFailures: [
      { path: "/api/v1/auth/me", method: "GET", status: 401, count: 1 },
      { path: "/api/ui-messages/zh-CN/login", method: "GET", status: 503, count: 1 },
    ] });
  try {
    let calls = 0;
    await page.route("**/api/ui-messages/zh-CN/login", route => ++calls === 1
      ? route.fulfill({ status: 503, headers: { "Retry-After": "1" } }) : route.continue());
    await page.goto(fixture.origin + "/login");
    await page.locator("#auth-password").fill("temporary");
    await page.locator(".language-picker select:visible").selectOption("zh-CN");
    const button = page.getByRole("alert").getByRole("button", { name: "Retry" });
    await button.waitFor();
    assert(await button.isDisabled());
    await delay(1200);
    assert.equal(calls, 1);
    assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
    await button.click();
    await page.locator('html[lang="zh-CN"]').waitFor();
    assert.equal(calls, 2);
    assert.equal(await page.locator("#auth-password").inputValue(), "temporary");
    const response = await page.request.get(fixture.origin + "/api/ui-messages/zh-CN/login");
    assert.match(response.headers()["cache-control"], /private, no-store/);
  } finally { await close(); }
});

for (const role of ["guest", "reader", "admin"] as const) {
  test("public tag reader, continuation, versions and write permission for " + role, async () => {
    const versions = ["1.20", "1.21", "1.22"].map((label, i) => ({ label, publicId: "version0" + i, hasDetail: true,
      names: { "en-US": "Resource " + i }, detailUrl: i === 2 ? "//outside.invalid/" : "/mods/example/resources/member001?version=version0" + i }));
    let edits = 0;
    let pages = 0;
    let requests = 0;
    const { page, close } = await fixture.page(request => {
      const { path, url } = request;
      if (path.endsWith("/edit")) { edits++; return { status: 403, error: "Denied" }; }
      if (path.endsWith("/member001/versions")) { requests++; return { data: { versions } }; }
      if (path.endsWith("/tags/abc123xyz")) {
        pages++;
        const more = !url.searchParams.has("cursor");
        return { data: { publicId: "abc123xyz", registry: "minecraft:item", canonicalId: "demo", reviewStatus: "approved", memberCount: 51,
          localizations: [{ locale: "en-US", name: "Example", reviewStatus: "approved", provenance: "human" }],
          members: more ? Array.from({ length: 50 }, (_, i) => ({ publicId: "member" + String(i + 1).padStart(3, "0"), id: "item" + i,
            versions: i ? [] : versions.slice(0, 1), versionCount: i ? 0 : 3 })) : [{ publicId: "member051", id: "last-item" }],
          hasMore: more, nextCursor: more ? "private-cursor" : "" } };
      }
      return standard(request);
    }, { role });
    try {
      await page.goto(fixture.origin + "/mods-tag?publicId=abc123xyz&fromQ=stone&fromPage=2");
      await page.getByRole("heading", { level: 1, name: "Example" }).waitFor();
      assert.equal(await page.locator('main a[href*="editor=edit"]').count(), Number(role === "admin"));
      assert.equal(requests, 0);
      await page.getByRole("button", { name: /Show all \(3\)/ }).click();
      const version = page.getByRole("button", { name: "1.22" });
      await version.click();
      assert.equal(await version.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator('a[href*="outside.invalid"]').count(), 0);
      await page.getByRole("button", { name: "Load more", exact: true }).first().click();
      await page.getByText("last-item", { exact: true }).first().waitFor();
      assert.equal(pages, 2);
      assert.equal(requests, 1);
      assert.equal(edits, 0);
      assert.equal(await page.locator('main a[href*="q=stone"]').getAttribute("href"), "/mods-tag?q=stone&page=2#catalog-abc123xyz");
    } finally { await close(); }
  });
}

test("history restores page and focus through retry, reload, detail and Back", async () => {
  let reject = true;
  const { page, close } = await fixture.page(request => {
    const { path, url } = request;
    const item = { id: "entry0002", locale: "en-US", title: "Second page", changeDate: "2026-01-01", bodyMarkdown: "Short note" };
    if (path.endsWith("/changelogs/entry0002")) return { data: item };
    if (!path.endsWith("/changelogs")) return standard(request);
    const next = !!url.searchParams.get("cursor");
    if (next && reject) { reject = false; return { status: 429, error: "TRANSPORT_TEXT", retryAfter: 1 }; }
    return { data: { items: [next ? item : { ...item, id: "entry0001", title: "First page" }], nextCursor: next ? "" : "only-on-server", hasMore: !next } };
  }, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/site-affairs/changelogs");
    await page.getByRole("button", { name: "Next" }).click();
    await page.locator("main [role=alert]").waitFor();
    assert.doesNotMatch(await page.locator("main").innerText(), /TRANSPORT_TEXT/);
    assert(await page.getByText("First page").isVisible());
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.locator("#entry-entry0002").waitFor();
    assert.match(page.url(), /\?page=2$/);
    await page.reload();
    await page.locator("#entry-entry0002").click();
    await page.locator('main a[href*="page=2#entry"]').click();
    await page.waitForFunction(() => document.activeElement?.id === "entry-entry0002");
    await page.goBack();
    await page.getByRole("heading", { name: "Second page" }).waitFor();
    assert.doesNotMatch(page.url(), /only-on-server/);
  } finally { await close(); }
});

test("Markdown keeps one page title, resolves sticker syntax, reserves media and isolates heavy runtimes", async () => {
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/stickers")) return { data: { packs: [{ code: "demo", stickers: [{ name: "Yay", code: "yay", imageURL: "/favicon.svg" }] }] } };
    if (request.path.endsWith("/about")) return { data: { title: "About", locale: "en-US",
      bodyMarkdown: "# Document\n\n## Field guide\n\n:::details\n[sticker:demo:yay]\n:::\n\n[sticker:demo:unknown]\n\n![Sample](/favicon.svg)\n\n" + "\x60[sticker:demo:yay]\x60" } };
    return standard(request);
  }, { role: "guest", viewport: { width: 390, height: 844 } });
  try {
    await page.goto(fixture.origin + "/site-affairs/about");
    await page.locator(".markdown-sticker").waitFor({ state: "attached" });
    assert.equal(await page.locator("h1").count(), 1);
    assert.equal(await page.getByRole("heading", { level: 2, name: "Document" }).count(), 1);
    assert.equal(await page.locator(".markdown-sticker").getAttribute("alt"), "Yay");
    assert.match(await page.locator("main").innerText(), /Sticker unavailable/);
    assert.equal(await page.locator('img[alt="Sample"]').getAttribute("width"), "640");
    assert.equal(await page.locator("main code").first().innerText(), "[sticker:demo:yay]");
    const urls = await page.evaluate(() => performance.getEntriesByType("resource").map(e => e.name).filter(url => /\/chunks\/[^/]+\.js/.test(url)));
    for (const url of urls) assert.doesNotMatch(await (await page.request.get(url)).text(), /THREE\.WebGLRenderer|KaTeX parse error|hljs-keyword/);
  } finally { await close(); }
});

test("tools honor card press, live reduced motion and responsive shell widths", async () => {
  for (const colorScheme of ["light", "dark"] as const) {
    const { page, close } = await fixture.page(standard, { locale: "ru-RU", role: "guest", colorScheme, reducedMotion: "no-preference" });
    try {
      await page.goto(fixture.origin + "/tools");
      const card = page.locator(".interactive-card").first();
      await card.waitFor();
      for (const width of [390, 768, 1024, 1280, 1440]) {
        await page.setViewportSize({ width, height: 850 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert(await card.locator("span").first().evaluate(el => el.scrollWidth <= el.clientWidth));
      }
      await card.hover();
      await page.mouse.down();
      await delay(200);
      assert.match(await card.evaluate(el => getComputedStyle(el).transform), /0\.98/);
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await card.evaluate(el => getComputedStyle(el).transform), "none");
      await page.mouse.move(0, 0);
      await page.mouse.up();
    } finally { await close(); }
  }
});

test("all eight PlantUML failure labels recover and the mobile preview is addressable", { timeout: 60_000 }, async () => {
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    const { page, close } = await fixture.page(request => request.path === "/api/v1/markdown/config" ? { data: { plantUML: true } } : standard(request),
      { role: "guest", locale, viewport: { width: 390, height: 844 } });
    try {
      let failed = true;
      await page.route("**/plantuml/svg/**", route => route.fulfill({ contentType: "image/svg+xml", body: failed ? "invalid" : '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>' }));
      await page.goto(fixture.origin + "/tools/plantuml");
      const toggle = page.getByRole("button", { name: readMessage(ownMessages, "tools.plantuml.preview")!, exact: true });
      await toggle.click();
      await page.locator("main [role=alert]").waitFor();
      assert((await page.locator("main [role=alert]").innerText()).includes(readMessage(ownMessages, "interaction.diagramError")!));
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      assert.match(page.url(), /view=preview/);
      failed = false;
      await page.locator("main [role=alert] button").click();
      await page.waitForFunction(() => (document.querySelector("main img") as HTMLImageElement)?.naturalWidth > 0);
      await page.reload();
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    } finally { await close(); }
  }
});

test("provider discovery retries once and email throttling survives a form switch and background expiry", async () => {
  let providers = 0;
  let sends = 0;
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/oauth/providers")) return ++providers === 1 ? { status: 503, error: "unavailable" } : { data: { providers: ["github"] } };
    if (request.path.endsWith("/auth/email-code")) { sends++; return { status: 429, error: "wait", retryAfter: 60 }; }
    return standard(request);
  }, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/login?method=emailCode");
    await page.getByRole("button", { name: "Retry" }).click();
    await page.locator('a[href^="/login/provider?provider=github"]').waitFor();
    assert.equal(providers, 2);
    const email = page.locator('main input[name="email"]');
    await email.fill("Case@example.test");
    await page.getByRole("button", { name: "Send code" }).click();
    const resend = page.locator("#auth-code + button");
    await page.locator("#auth-code + button:disabled").waitFor();
    await page.getByRole("tab", { name: "Password login" }).click();
    await page.locator("#auth-password").waitFor();
    await page.goBack();
    await email.fill("another@example.test");
    assert(await resend.isDisabled());
    await email.fill("case@example.test");
    assert(await resend.isDisabled());
    await page.evaluate(() => {
      const now = Date.now();
      Date.now = () => now + 65_000;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.locator("#auth-code + button:enabled").waitFor();
    assert.equal(sends, 1);
  } finally { await close(); }
});

test("registration errors focus their fields and all three pickers return focus after one Escape", async () => {
  const { page, close } = await fixture.page(standard, { role: "guest", viewport: { width: 1280, height: 900 }, timezoneId: "Pacific/Tahiti" });
  try {
    await page.goto(fixture.origin + "/login?mode=register");
    const triggers = page.locator('main form button[aria-haspopup="dialog"]');
    // Wait for hydration before counting. The streamed country button can
    // briefly give way to the lazy field placeholder during startup.
    await page.locator("main canvas[data-cloud-clock]").waitFor();
    await triggers.nth(2).waitFor();
    assert.equal(await triggers.count(), 3);
    assert.equal(await triggers.first().getAttribute("name"), "country");
    for (const index of [0, 1, 2]) {
      const trigger = triggers.nth(index);
      await trigger.click();
      const dialog = page.locator("dialog[open]");
      await dialog.locator("input:focus").waitFor();
      assert.equal(await trigger.getAttribute("aria-expanded"), "true");
      await dialog.locator("section").first().click({ position: { x: 5, y: 10 } });
      if (index === 1) {
        await dialog.getByRole("button", { name: "Use device timezone" }).click();
        const options = dialog.locator("button[aria-pressed]");
        assert((await options.count()) <= 36);
        assert.match(await options.first().innerText(), /Tahiti/);
      }
      await dialog.locator("input").fill("en");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert(await trigger.evaluate(node => node === document.activeElement));
      assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    }
    const username = page.locator('main input[name="username"]');
    await username.fill("bad name");
    await page.locator('main input[name="email"]').fill("test@example.test");
    await page.locator("#auth-code").fill("123456");
    await page.locator("#auth-password").fill("tiny");
    await page.keyboard.press("Enter");
    await page.locator('input[name=username][aria-describedby="auth-validation"]:focus').waitFor();
    await username.fill("goodname");
    await page.keyboard.press("Enter");
    await page.locator('#auth-password[aria-invalid="true"]:focus').waitFor();
    const text = await page.locator("#auth-validation").innerText();
    await page.locator(".language-picker select:visible").selectOption("zh-CN");
    await page.locator('html[lang="zh-CN"]').waitFor();
    assert.notEqual(await page.locator("#auth-validation").innerText(), text);
  } finally { await close(); }
});

test("OAuth choice retries the same flow after 429 and preserves a safe destination on expiry", async () => {
  const flow = "a".repeat(32);
  const attempts: string[] = [];
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/github/create")) {
      attempts.push(JSON.parse(request.body).flow);
      return attempts.length === 1 ? { status: 429, retryAfter: 2, error: "throttle" } : { status: 400, error: "expired", code: "OAUTH_STATE" };
    }
    return standard(request);
  }, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/login?oauth=choose&provider=github&next=%2Fuser&flow=" + flow);
    const button = page.locator('main form button[type="submit"]');
    await button.click();
    await page.locator("#oauth-error").waitFor();
    assert(await button.isDisabled());
    assert.equal(await page.locator('a[href^="/login/provider?provider=github"]').count(), 0);
    await button.click();
    const restart = await page.locator('a[href^="/login/provider?provider=github"]').getAttribute("href");
    assert.equal(new URL(restart!, fixture.origin).searchParams.get("next"), "/user");
    assert.deepEqual(attempts, [flow, flow]);
  } finally { await close(); }
});

test("an idle example stays clean and cancelling SPA Back keeps a changed draft recoverable", async () => {
  const { page, close } = await fixture.page(standard, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/tools");
    await page.locator('main a[href="/tools/playground"]').click();
    const editor = page.locator("main textarea").first();
    await editor.waitFor();
    await delay(2100);
    assert.equal(await page.evaluate(() => localStorage.getItem("mcmods-markdown-playground-draft")), null);
    const message = "Unsaved " + "sample\n".repeat(300);
    await editor.fill(message);
    await editor.press("ArrowUp");
    let prompts = 0;
    page.on("dialog", async dialog => { prompts++; await dialog.dismiss(); });
    await page.evaluate(() => history.back());
    await delay(250);
    assert.equal(prompts, 1);
    assert.match(page.url(), /\/tools\/playground$/);
    assert.equal(await editor.inputValue(), message);
    await page.waitForFunction(text => localStorage.getItem("mcmods-markdown-playground-draft") === text, message);
    await page.goBack();
    await page.waitForURL(fixture.origin + "/tools");
    assert.equal(prompts, 1);
  } finally { await close(); }
});

test("a stalled identity keeps the header neutral and exposes one working retry", async () => {
  const resume = Promise.withResolvers<void>();
  let calls = 0;
  const { page, close } = await fixture.page(async request => {
    if (request.path.endsWith("/auth/me") && ++calls === 1) await resume.promise;
    return standard(request);
  }, { role: "guest" });
  try {
    await page.addInitScript(() => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout = ms => timeout(ms === 10000 ? 1100 : ms);
    });
    await page.goto(fixture.origin + "/tools", { waitUntil: "domcontentloaded" });
    await page.locator("header [role=status] .ui-spinner").first().waitFor();
    assert.equal(await page.locator('header a[href^="/login"]').count(), 0);
    await page.locator('[role=status]').getByRole("button", { name: "Retry" }).click();
    await page.locator('header a[href^="/login"]').first().waitFor();
    assert.equal(calls, 2);
  } finally { resume.resolve(); await close(); }
});

test("a transient log failure preserves the link and only 404 and 410 show missing", async () => {
  const { ownMessages } = await loadLocaleDictionary("en-US");
  let status = 429;
  const { page, close } = await fixture.page(request => {
    if (request.path.includes("/log-shares/s/")) return { status, error: "private diagnostic", retryAfter: status === 429 ? 1 : 0 };
    return standard(request);
  }, { role: "guest" });
  try {
    const href = fixture.origin + "/log/s/shares001";
    await page.goto(href);
    const transient = readMessage(ownMessages, "logShare.loadFailed")!;
    const missing = readMessage(ownMessages, "logShare.missing")!;
    await page.getByRole("heading", { name: transient, exact: true }).waitFor();
    assert(await page.locator("main button").isDisabled());
    assert.doesNotMatch(await page.locator("main").innerText(), /private diagnostic/);
    status = 503;
    await page.locator("main button").click();
    await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
    assert.equal(await page.locator("main h1").innerText(), transient);
    status = 410;
    await page.locator("main button").click();
    await page.getByRole("heading", { name: missing, exact: true }).waitFor();
    assert.equal(page.url(), href);
    status = 404;
    await page.reload();
    await page.getByRole("heading", { name: missing, exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0);
    await page.locator('main[data-nf-ready] [data-nf="retry"]').waitFor();
  } finally { await close(); }
});

test("ambiguous public parameters and guest gates have one main and a named route back", async () => {
  const { page, close } = await fixture.page(standard, { role: "guest", viewport: { width: 390, height: 850 } });
  try {
    const resource = "/mods/example/resources/abc123xyz";
    for (const route of [resource + "?version=a&version=b", "/mods/example/compare?before=a&before=b", "/blueprints/upload", "/mods-tag?editor=create"]) {
      await page.goto(fixture.origin + route);
      await page.locator("main a").first().waitFor();
      assert.equal(await page.locator("main").count(), 1, route);
      assert.equal(await page.locator("h1").count(), 1, route);
      if (route.startsWith(resource)) {
        assert.equal(await page.locator('main a[href="/mods/example"]').innerText(), "View project");
        assert.equal(await page.locator('main a[href="' + resource + '"]').count(), 1);
      }
    }
  } finally { await close(); }
});

const account: APIHandler = request => {
  const { path } = request;
  if (path.endsWith("/profile-settings")) return { data: { ...actor, publicId: actor.id, signature: "", signatureMaxBytes: 1000,
    avatarUrl: "", profileBackgroundUrl: "", timezone: "UTC", onlineStatus: "hidden", publicCardStatSlots: [], cardStatisticOptions: [] } };
  if (path.endsWith("/overview")) return { data: { following: 0, followers: 0, blocked: 0, aiBalance: null } };
  if (path.endsWith("/notification-settings")) return { data: { emailEnabled: false } };
  return standard(request);
};

test("watch sorting and a second page survive reload and Back without cursor disclosure", async () => {
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/comment-watches")) {
      const query = request.url.searchParams;
      const more = !query.has("cursor");
      const id = [query.get("filter"), query.get("sort"), more ? "first" : "second"].join("-");
      return { data: { items: [{ id, unavailable: true }], hasMore: more, nextCursor: more ? "confidential" : "" } };
    }
    return account(request);
  });
  try {
    await page.goto(fixture.origin + "/user?section=comment-watches");
    const panel = page.getByRole("heading", { name: "My watches" }).locator("xpath=ancestor::section[1]");
    await panel.locator("select").nth(0).selectOption("muted");
    await panel.locator("select").nth(1).selectOption("created");
    await panel.getByRole("button", { name: "Next", exact: true }).click();
    await page.locator('[data-watch="muted-created-second"]').waitFor();
    assert.match(page.url(), /watchPage=2/);
    assert.doesNotMatch(page.url(), /confidential/);
    await page.reload();
    await page.locator('[data-watch="muted-created-second"]').waitFor();
    await page.goBack();
    await page.locator('[data-watch="muted-created-first"]').waitFor();
  } finally { await close(); }
});

test("draft deletion isolates concurrent rows, rejects repeated activation and clears a recovered error", async () => {
  const release = Promise.withResolvers<void>();
  const actions: string[] = [];
  const { page, close } = await fixture.page(async request => {
    if (request.path.endsWith("/me/drafts")) {
      const rows = ["first", "second"].map(id => ({ id, title: id, status: "draft", projectTitle: "Example", kind: "mod",
        statusAt: "2026-01-01", expiresAt: "2026-06-01", projectKey: "p", draftKey: "d", editUrl: "https://other.invalid", targetUrl: "" }));
      return { data: { items: request.url.searchParams.get("category") === "active" ? rows : [], nextCursor: "" } };
    }
    if (request.path.includes("/me/drafts/") && request.method === "DELETE") {
      const id = request.path.split("/").at(-1)!;
      actions.push(id);
      if (actions.length === 1) { await release.promise; return { status: 503, error: "failed" }; }
      return { data: { deleted: true } };
    }
    return account(request);
  });
  try {
    page.on("dialog", dialog => void dialog.accept());
    await page.goto(fixture.origin + "/user?section=drafts");
    const row = page.locator("#drafts-active li");
    const first = row.first().getByRole("button", { name: "Delete" });
    await first.click();
    await first.evaluate(node => (node as HTMLButtonElement).click());
    assert(await first.isDisabled());
    await row.nth(1).getByRole("button", { name: "Delete" }).click();
    await row.nth(1).waitFor({ state: "detached" });
    release.resolve();
    await row.locator("[role=alert]").waitFor();
    await first.click();
    await row.waitFor({ state: "detached" });
    assert.equal(await page.locator("#drafts-active [role=alert]").count(), 0);
    assert.deepEqual(actions, ["first", "second", "first"]);
  } finally { release.resolve(); await close(); }
});

test("a delayed launcher session allows profile reads and retry targets only the failed wardrobe", async () => {
  const resume = Promise.withResolvers<void>();
  let profiles = 0;
  let wardrobes = 0;
  const { page, close } = await fixture.page(async request => {
    if (request.path.endsWith("/skin-service")) return { data: { enabled: true, profileLimit: 5 } };
    if (request.path.endsWith("/skin-wardrobe")) return ++wardrobes === 1 ? { status: 503, error: "stalled" } : { data: { items: [], total: 0, hasMore: false } };
    if (request.path.endsWith("/player-profiles")) {
      profiles++;
      return { data: { items: [{ publicId: "player001", name: "AlexOne", visibility: "public", bio: "Ready", isDefault: true }] } };
    }
    if (request.path.endsWith("/launcher-sessions")) { await resume.promise; return { data: { items: [] } }; }
    return account(request);
  });
  try {
    await page.goto(fixture.origin + "/user?section=players");
    await page.getByRole("button", { name: /AlexOne/ }).waitFor();
    const retry = page.locator("main").getByRole("button", { name: "Retry", exact: true });
    await retry.click();
    await retry.waitFor({ state: "detached" });
    await page.waitForLoadState("domcontentloaded");
    assert.equal(wardrobes, 2);
    assert.equal(profiles, 1);
  } finally { resume.resolve(); await close(); }
});

test("crawler and streamed metadata read the brand and anonymous detail concurrently", async () => {
  for (const agent of ["Twitterbot", "Mozilla/5.0"]) {
    const probe = metadataProbe = { branded: false, seenDetail: false, open: false, overlap: false };
    try {
      const response = await fetch(fixture.origin + "/mods/metadata1", { headers: { "User-Agent": agent } });
      const html = await response.text();
      assert(probe.branded && probe.seenDetail && probe.overlap, JSON.stringify(probe));
      assert.match(html, /Demo metadata \| Test site/);
    } finally { metadataProbe = undefined; }
  }
});

test("a notice dismisses only on an exterior press and release and restores keyboard focus", async () => {
  const { page, close } = await fixture.page(standard, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/tools");
    await page.locator('header a[href^="/login"]').first().waitFor();
    const card = page.locator("main a").first();
    await card.focus();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("mcmods-site-notice", { detail: { message: "For testing" } })));
    const dialog = page.getByRole("alertdialog");
    await dialog.waitFor();
    const rect = (await dialog.boundingBox())!;
    await page.mouse.click(rect.x + 12, rect.y + 12);
    assert(await dialog.isVisible());
    await page.mouse.down();
    await page.mouse.move(3, 3);
    await page.mouse.up();
    assert(await dialog.isVisible());
    await page.mouse.click(3, 3);
    await dialog.waitFor({ state: "detached" });
    assert(await card.evaluate(node => node === document.activeElement));
  } finally { await close(); }
});

test("filtered tag labels follow the UI locale and retain their source page", async () => {
  const reads: URL[] = [];
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/tags")) {
      reads.push(request.url);
      return { data: { total: 25, items: [{ publicId: "abc123xyz", canonicalId: "stone", registry: "minecraft:item", memberCount: 2,
        names: { en_us: "Stone", zh_cn: "石头" }, defaultLocale: "en_us", name: "Stale label" }] } };
    }
    return standard(request);
  }, { role: "guest", viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(fixture.origin + "/mods-tag?q=rock&page=2");
    const card = page.locator("#catalog-abc123xyz");
    await card.getByText("Stone", { exact: true }).waitFor();
    const current = page.locator('main header nav a[aria-current="page"]');
    assert.equal(await current.getAttribute("href"), "/mods-tag");
    assert((await current.boundingBox())!.height >= 44);
    await page.locator(".language-picker select:visible").selectOption("zh-CN");
    await card.getByText("石头", { exact: true }).waitFor();
    assert.equal(reads.at(-1)?.searchParams.get("locale"), "zh_cn");
    assert.equal(reads.at(-1)?.searchParams.get("q"), "rock");
    assert.equal(reads.at(-1)?.searchParams.get("offset"), "24");
    assert.match((await card.getAttribute("href"))!, /fromQ=rock&fromPage=2/);
  } finally { await close(); }
});

test("a later server read cannot hide the first page and retry resumes from that page", async () => {
  const release = Promise.withResolvers<void>();
  const reads: string[] = [];
  const { page, close } = await fixture.page(async request => {
    if (request.path.endsWith("/servers")) {
      const cursor = request.url.searchParams.get("cursor") || "";
      reads.push(cursor);
      if (reads.length === 2) { await release.promise; return { status: 503, error: "failed" }; }
      const id = cursor ? "server002" : "server001";
      return { data: { items: [{ id, name: id, languages: ["en_us"], primaryTag: "survival", minecraftVersions: ["1.21"] }],
        hasMore: !cursor, nextCursor: cursor ? "" : "second", limit: 24 } };
    }
    return standard(request);
  }, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/servers?pages=10");
    const first = page.locator("#server-server001");
    await first.waitFor();
    release.resolve();
    const retry = page.locator("main").getByRole("button", { name: "Retry", exact: true });
    await retry.waitFor();
    assert(await first.isVisible());
    await retry.click();
    await page.locator("#server-server002").waitFor();
    assert.deepEqual(reads, ["", "second", "second"]);
  } finally { release.resolve(); await close(); }
});

test("inline sticker reads stop at a hit and denied copying leaves a visible code alert", async () => {
  for (const colorScheme of ["light", "dark"] as const) {
    let count = 0;
    const { page, close } = await fixture.page(request => {
      if (request.path.endsWith("/stickers")) {
        count++;
        return { data: { hasMore: true, limit: 50, nextCursor: String(count), packs: [{ code: "demo",
          stickers: [{ code: "one", name: "One", imageURL: "/favicon.svg" }] }] } };
      }
      if (request.path.endsWith("/about")) return { data: { title: "About", locale: "en-US",
        bodyMarkdown: "[sticker:demo:one]\n\n~~~text\nKeep this code\n~~~" } };
      return standard(request);
    }, { colorScheme, role: "guest" });
    try {
      await page.addInitScript(theme => {
        localStorage.setItem("mcmods-theme", theme);
        Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) } });
      }, colorScheme);
      await page.goto(fixture.origin + "/site-affairs/about");
      await page.locator(".markdown-sticker").waitFor();
      await page.locator(".markdown-codeblock button").click();
      const alert = page.locator(".markdown-codeblock [role=alert]");
      await alert.waitFor();
      const ratio = await alert.evaluate(el => {
        const light = (color: string) => (color.match(/\d+/g) ?? []).slice(0, 3).reduce((value, channel, i) => {
          const n = Number(channel) / 255;
          return value + [0.2126, 0.7152, 0.0722][i] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
        }, 0);
        const style = getComputedStyle(el);
        const [a, b] = [light(style.color), light(style.backgroundColor)].sort((l, r) => r - l);
        return (a + .05) / (b + .05);
      });
      assert(ratio >= 4.5, colorScheme + " " + ratio);
      assert.equal(count, 1);
    } finally { await close(); }
  }
});

test("network navigation names the current tab, restores the page and keeps private continuations out of history", async () => {
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/actor0001/profile")) return { data: { username: "Owner", followers: 25, following: 2, isOwn: true, blocked: 1 } };
    if (request.path.endsWith("/actor0001/followers")) {
      const more = !request.url.searchParams.has("cursor");
      return { data: { items: [{ id: "actor0002", username: more ? "First person" : "Second person" }], hasMore: more, nextCursor: more ? "opaque-secret" : "" } };
    }
    return account(request);
  }, { viewport: { width: 390, height: 844 }, locale: "de-DE", forcedColors: "active" });
  try {
    await page.goto(fixture.origin + "/user/actor0001/followers?networkPage=2");
    await page.getByText("Second person").waitFor();
    const nav = page.locator("main nav.focus-scroll");
    assert.equal(await nav.locator('a[aria-current="page"]').getAttribute("href"), "/user/actor0001/followers");
    assert.equal(await nav.evaluate(el => getComputedStyle(el).paddingInlineStart), "4px");
    await nav.locator("a").last().focus();
    await page.reload();
    await page.getByText("Second person").waitFor();
    assert.doesNotMatch(page.url(), /opaque-secret/);
  } finally { await close(); }
});

test("missing multi-segment pages return a localized 404 with one home action", async () => {
  const path = "/absent/nested/not-here";
  const { page, close } = await fixture.page(standard, { role: "guest", locale: "fr-FR",
    expectedFailures: [{ path, method: "GET", status: 404, count: 1 }, { path: "/api/v1/auth/me", method: "GET", status: 401, count: 1 }] });
  try {
    const result = await page.goto(fixture.origin + path);
    assert.equal(result?.status(), 404);
    await page.locator('header a[href^="/login"]').first().waitFor();
    assert.equal(await page.locator("h1").innerText(), "Page introuvable");
    assert.equal(await page.locator('main a[href="/"]').count(), 1);
  } finally { await close(); }
});

test("skin upload checks account availability separately from support and preserves server limits", async () => {
  let checks = 0;
  const { page, close } = await fixture.page(request => {
    if (request.path === "/api/v1/skin-service") return { data: {
      enabled: true, textureUploadSupported: true, textureUploadEnabled: ++checks > 1, maxUploadBytes: 16,
    } };
    return standard(request);
  });
  try {
    await page.goto(fixture.origin + "/skins/upload");
    await page.getByRole("heading", { name: "Texture uploads are currently unavailable for this account." }).waitFor();
    assert.equal(await page.locator('input[type="file"]').count(), 0);
    await page.getByRole("button", { name: "Retry" }).click();
    const image = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      return canvas.toDataURL().split(",")[1];
    }), "base64");
    await page.locator('main input[type=file]').setInputFiles({ name: "skin.png", mimeType: "image/png", buffer: image });
    const { ownMessages } = await loadLocaleDictionary("en-US");
    await page.getByText(readMessage(ownMessages, "skins.invalidPng")!, { exact: true }).waitFor();
    assert(await page.getByRole("button", { name: "Submit texture" }).isDisabled());
    assert.equal(checks, 2);
  } finally { await close(); }
});
