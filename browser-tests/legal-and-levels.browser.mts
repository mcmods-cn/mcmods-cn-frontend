import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { BrowserContextOptions, Page } from "playwright";
import { loadLegalDocuments, sectionIds } from "../app/_lib/legal-documents.mts";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { importSourceSpecs } from "../app/_lib/project-import-source.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture({ channel: "chrome" });
const brand = { siteName: "MCMods-cn", revision: 1, logoUrl: "" };
const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };
const languages = ["zh-CN", "en-US", "ja-JP"] as const;
const output = process.env.MCMODS_UPGRADE_SCREENSHOTS;
const mockOrigin = new URL(process.env.NEXT_PUBLIC_API_BASE_URL || "https://api.example.test").origin;

before(() => fixture.start(({ path, url }) => {
  if (path.endsWith("/site/config")) return { data: brand };
  if (path.startsWith("/api/v1/site-affairs/")) {
    // Exercise a real anonymous server read and the client recovery path separately.
    if (path.endsWith("/about") && url.searchParams.get("locale") === "fr-FR")
      return { data: { code: "about", locale: "fr-FR", title: "Présentation", bodyMarkdown: "## Communauté\n\nContenu publié" } };
    return { status: 503, error: "Retry from browser" };
  }
}));
after(() => fixture.close());

const registered = [
  "modpack.create", "project.create", "project.create.addon",
  "project.create.datapack", "project.create.map", "project.create.plugin",
  "project.create.resource_pack", "project.create.shader_pack",
  "user.draft.retention_seconds.2592000", "user.file.daily_limit.64", "user.file.single_limit.16",
  "user.file.total_limit.256",
  "user.avatar.update", "user.follow.create", "user.follow.receive",
  "user.message.receive", "user.message.send",
  "comment.create", "comment.delete.own", "comment.edit.own",
  "comment.react", "comment.watch", "rating.create",
  "rating.read", "sticker.view",
  "community.discussion.create", "community.issue.create", "community.tutorial.create",
  "report.create", "report.view_own",
  "favorite.modpack_export", "favorite.modpack_export.view_own", "project.follow",
  "project.follow.view_own",
  "creator.claim", "project.editor.apply",
  "economy.checkin", "shop.project_heat_boost.purchase", "shop.project_heat_boost.use",
  "shop.purchase", "shop.read", "shop.server_heat_boost.purchase",
  "shop.server_heat_boost.use", "shop.use",
  "content.translate", "user.ai.daily_token_limit.20000",
  "skin.launcher.login", "skin.library.limit.50", "skin.library.upload",
  "skin.profile.create", "skin.profile.limit.2", "skin.profile.write",
  "security.anti-abuse.rate_multiplier.100",
];
const member = {
  id: "player001", username: "Alex", roleCodes: ["registered", "level_1"], permissionVersion: 1, rbacVersion: 1,
  permissionRules: registered.map(code => ({ code, allow: true, priority: 10 })),
};

async function withPage(options: BrowserContextOptions, run: (page: Page) => Promise<void>, handle?: APIHandler, admin = false) {
  const errors: string[] = [];
  const { page, close } = await fixture.page(async request => {
    const response = await handle?.(request);
    if (response) return response;
    const code = request.path.split("/").at(-1);
    if (request.path.startsWith("/api/v1/site-affairs/") && (code === "terms" || code === "privacy")) {
      const locale = uiLocaleCodes.find(value => value === request.url.searchParams.get("locale"));
      assert(locale);
      const { summary, sections } = (await loadLegalDocuments(locale))[code];
      const title = readMessage((await loadLocaleDictionary(locale)).ownMessages, "footer." + code);
      // Generation 185 stores the h1 and section numbers in the public Markdown.
      const bodyMarkdown = ["# " + title, summary, ...Object.values(sections).flatMap(([heading, ...body], index) =>
        [`## ${index + 1}. ${heading}`, ...body])].join("\n\n").replaceAll("{site}", brand.siteName);
      return { data: { code, locale, title, bodyMarkdown } };
    }
    if (!admin && request.path === "/api/v1/auth/me") return { data: member };
    if (request.path === "/api/v1/users/me/economy") return { data: { level: 1, balances: [] } };
    if (request.path === "/api/v1/site/config") return { data: brand };
  }, { role: admin ? "admin" : "reader", ...options });
  const context = page.context();
  // ProductionBrowserFixture intercepts the configured API before transport. No other origin is permitted.
  context.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === fixture.origin || url.origin === mockOrigin &&
      (url.pathname.startsWith("/api/v1/") || url.pathname === "/ready")) return;
    errors.push("External request " + request.url());
  });
  context.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  context.on("weberror", error => errors.push(String(error.error())));
  await context.route("**/api/v1/realtime/events", async route => {
    if (route.request().method() === "OPTIONS") return route.fallback();
    await route.request().frame().page().waitForEvent("close", { timeout: 0 });
  });
  page.setDefaultTimeout(10000);
  try {
    await run(page);
  } finally {
    await close();
    assert.deepEqual(errors, []);
  }
}

async function fits(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, page.url());
}

async function capture(page: Page, name: string) {
  if (!output) return;
  await mkdir(output, { recursive: true });
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(output, name + ".png"), animations: "disabled", caret: "hide", scale: "css" });
}

for (const locale of languages) for (const viewport of [desktop, { width: 1280, height: 800 }, mobile]) for (const colorScheme of ["light", "dark"] as const) {
  const phone = viewport === mobile;
  test(`Legal pages · ${locale} · ${viewport.width} · ${colorScheme}`, { timeout: 45_000 }, async () => {
    const messages = (await loadLocaleDictionary(locale)).ownMessages;
    const documents = await loadLegalDocuments(locale);
    await withPage({ locale, viewport, colorScheme, isMobile: phone, hasTouch: phone }, async page => {
      for (const kind of ["terms", "privacy"] as const) {
        if (kind === "terms") await page.goto(fixture.origin + "/terms");
        else {
          await page.locator('main header a[href="/site-affairs/privacy"]').click();
          await page.waitForURL(fixture.origin + "/site-affairs/privacy");
        }
        const title = readMessage(messages, "footer." + kind)!;
        await page.getByRole("heading", { name: title, exact: true, level: 1 }).waitFor();
        await page.locator(`link[rel="canonical"][href$="/${kind}"]`).waitFor({ state: "attached" });
        assert((await page.title()).includes(title));
        assert.equal(await page.locator('meta[name="description"]').getAttribute("content"), documents[kind].summary);
        await page.locator("article h2").nth(8).waitFor();
        await page.locator("main nav ol").first().waitFor({ state: "attached" });
        assert.equal(await page.locator("article h2").count(), 9);
        assert.deepEqual(await page.locator("article h2").evaluateAll(nodes => nodes.map(node => node.id)), sectionIds[kind]);
        assert.doesNotMatch(await page.locator("main nav ol a").first().textContent() ?? "", /^01\s*1\. /);
        assert.equal(await page.locator("main time").innerText(), "2026-12-30");
        assert.match(await page.locator("main header").innerText(), /v1\.0/);
        assert.equal(await page.locator('main header [aria-current="page"]').getAttribute("href"), "/site-affairs/" + kind);
        assert((await page.locator("article").innerText()).includes(brand.siteName));
        assert.equal(await page.locator('article a[href="/issues"],article a[href="/site-affairs/about"]').count(), 2);
        assert.equal(await page.locator("html").getAttribute("lang"), locale);
        await fits(page);
        for (const selector of ["h1", "main time", "article aside", "article section p", 'main header [aria-current="page"]']) {
          const sample = await contrast(page.locator(selector).first());
          assert.equal(sample.computedTheme, colorScheme);
          assert(sample.ratio >= 4.5, JSON.stringify(sample));
        }
        const activeLink = page.locator('main header [aria-current="page"]');
        assert(await activeLink.evaluate(link => getComputedStyle(link).backgroundColor !== "rgba(0, 0, 0, 0)"));
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        if (locale === "zh-CN" && viewport === desktop && (kind === "terms" || colorScheme === "light"))
          await capture(page, kind + "-desktop-" + colorScheme);
        if (locale === "zh-CN" && phone && kind === "privacy" && colorScheme === "dark")
          await capture(page, "privacy-mobile-dark");
        if (phone) await page.locator("main summary").tap();
        const target = sectionIds[kind][4];
        const anchor = page.locator(`main nav a[href="#${target}"]:visible`);
        if (phone) await anchor.tap();
        else {
          await page.locator("main nav ol:visible a").nth(3).focus();
          await page.keyboard.press("Tab");
          assert(await anchor.evaluate(el => el === document.activeElement));
          assert.equal(await anchor.evaluate(el => getComputedStyle(el).outlineStyle), "solid");
          await anchor.press("Enter");
        }
        await page.waitForURL(fixture.origin + "/site-affairs/" + kind + "#" + target);
        await page.waitForFunction(id => {
          const y = document.getElementById(id)!.getBoundingClientRect().top;
          return y >= document.querySelector(".site-header")!.getBoundingClientRect().bottom && y <= 180;
        }, target);
        await page.locator(`main nav a[href="#${target}"][aria-current="location"]:visible`).waitFor();
        if (!phone) assert(await anchor.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
        await fits(page);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      }
      await page.locator('main header a[href="/site-affairs/terms"]').click();
      await page.waitForURL(fixture.origin + "/site-affairs/terms");
    });
  });
}

test("Footer navigation, reduced motion, print and live locale changes", { timeout: 65_000 }, async () => {
  await withPage({ viewport: desktop, reducedMotion: "reduce" }, async page => {
    await page.goto(fixture.origin + "/privacy");
    await page.waitForURL(fixture.origin + "/site-affairs/privacy");
    const language = page.locator(".language-picker select:visible");
    for (const locale of uiLocaleCodes) {
      await language.selectOption(locale);
      await page.locator("article aside").getByText((await loadLegalDocuments(locale)).privacy.summary).waitFor();
      await fits(page);
    }
    await language.selectOption("zh-CN");
    await page.locator("main h1").getByText("隐私政策").waitFor();
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), "auto");
    for (const viewport of [desktop, { width: 1280, height: 800 }, { width: 375, height: 812 }]) {
      await page.setViewportSize(viewport);
      for (const kind of ["terms", "privacy"]) {
        const link = page.locator(`footer a[href="/site-affairs/${kind}"]`);
        await link.scrollIntoViewIfNeeded();
        await fits(page);
        assert(await link.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height >= 36));
        if (viewport === desktop && kind === "terms") {
          await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
          await capture(page, "footer-legal-links");
        }
        await link.click();
        await page.waitForURL(fixture.origin + "/site-affairs/" + kind);
        await page.locator(`main header [href="/site-affairs/${kind}"][aria-current="page"]`).waitFor();
      }
    }
    await page.locator("article h2").nth(8).waitFor();
    await page.emulateMedia({ media: "print" });
    assert(!await page.locator("footer").isVisible());
    assert.equal(await page.locator("main nav:visible").count(), 0);
    assert.equal(await page.locator("article h2:visible").count(), 9);
  });
});

for (const locale of languages) test("Registration keeps typed fields while opening both policies · " + locale, { timeout: 40_000 }, async () => {
  const messages = (await loadLocaleDictionary(locale)).ownMessages;
  const phone = locale === "ja-JP";
  await withPage({ locale, viewport: phone ? mobile : desktop, hasTouch: phone, isMobile: phone }, async page => {
    await page.goto(fixture.origin + "/login");
    await page.locator("main canvas[data-scene-mood]").waitFor();
    await page.getByRole("tab", { name: readMessage(messages, "common.register")!, exact: true }).click();
    await page.locator("main form button[name=country]").click();
    await page.locator("dialog.country-picker[open] [data-world-map]").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.country-picker[open]").waitFor({ state: "detached" });
    const field = page.locator("main form input[name=username]");
    await field.fill("Alex");
    const notice = page.locator('main form p:has(a[href="/site-affairs/terms"])');
    assert.equal(await notice.textContent(), readMessage(messages, "login.agreement")!
      .replace("{terms}", readMessage(messages, "footer.terms")!)
      .replace("{privacy}", readMessage(messages, "footer.privacy")!));
    await page.locator('main form button[type="submit"]').scrollIntoViewIfNeeded();
    await fits(page);
    if (locale === "zh-CN") {
      await page.locator("[data-login-card]").evaluate(el => el.scrollIntoView({ block: "end" }));
      await capture(page, "register-legal-notice");
    }
    for (const kind of ["terms", "privacy"]) {
      const link = notice.locator(`a[href="/site-affairs/${kind}"]`);
      assert.equal(await link.getAttribute("target"), "_blank");
      assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
      const opening = page.waitForEvent("popup");
      await link.click();
      const popup = await opening;
      await popup.getByRole("heading", { name: readMessage(messages, "footer." + kind)!, level: 1 }).waitFor();
      assert.equal(await popup.evaluate(() => window.opener === null), true);
      await popup.close();
      assert.equal(await field.inputValue(), "Alex");
    }
  }, ({ path, url }) => {
    if (path !== "/api/v1/auth/me") return;
    assert.equal(url.searchParams.get("optional"), "1");
    return { status: 204, bytes: new Uint8Array() };
  });
});

// Wave 1's member_levels policy, deliberately served out of order.
const thresholds = [
  [0, "Oak Sapling", "橡树苗"],
  [10, "Birch Grove", "白桦林"],
  [30, "Workbench", "工作台"],
  [60, "Stone Pickaxe", "石镐"],
  [100, "Coal Seam", "煤层"],
  [150, "Copper Lantern", "铜灯笼"],
  [210, "Iron Anvil", "铁砧"],
  [280, "Lapis Mosaic", "青金石拼花"],
  [360, "Golden Rail", "金轨道"],
  [450, "Redstone Circuit", "红石电路"],
  [560, "Amethyst Geode", "紫晶洞"],
  [690, "Slime Piston", "黏液活塞"],
  [840, "Emerald Village", "绿宝石村庄"],
  [1010, "Diamond Vein", "钻石矿脉"],
  [1200, "Enchanted Library", "附魔书阁"],
  [1420, "Village Herald", "村庄信使"],
  [1670, "Prismarine Reef", "海晶石礁"],
  [1950, "Ocean Monument", "海底神殿"],
  [2260, "Heart of the Sea", "海洋之心"],
  [2600, "Obsidian Gateway", "黑曜石之门"],
  [2980, "Crimson Forest", "绯红森林"],
  [3400, "Quartz Spire", "石英尖塔"],
  [3860, "Blaze Forge", "烈焰熔炉"],
  [4360, "Netherite Citadel", "下界合金城塞"],
  [4900, "Beacon Summit", "信标之巅"],
  [5500, "Stronghold Library", "要塞藏书阁"],
  [6160, "Eye of Ender", "末影之眼"],
  [6880, "Chorus Garden", "紫颂花园"],
  [7660, "Elytra Flight", "鞘翅凌空"],
  [8500, "Dragon’s Legacy", "龙之传承"],
] as const;
const levels = thresholds.map(([experienceThreshold, name, chinese], i) => ({
  kind: "role", code: "level_" + (i + 1), name: `Lv.${i + 1} · ${name}`, level: i + 1, experienceThreshold,
  translations: { "zh-CN": { name: `Lv.${i + 1} · ${chinese}` }, "en-US": { name: `Lv.${i + 1} · ${name}` } },
}));
const me = { kind: "me", code: "me", name: "Alex" };
const options = [me, ...levels.toReversed()];
const track = { code: "member_levels", name: "Member levels", description: "", roles: levels.map(level => level.code) };

const milestones = [
  [2, "notification.translate"],
  [3, "creator.create"],
  [5, "economy.transfer"],
  [6, "server.create"],
  [8, "shop.profile_background.purchase", "shop.profile_background.use"],
  [12, "user.avatar.animated"],
  [16, "community.news.create"],
] as const;
const quotaNames = [
  "user.file.single_limit",
  "user.file.daily_limit",
  "user.file.total_limit",
  "user.ai.daily_token_limit",
  "user.draft.retention_seconds",
  "skin.library.limit",
  "skin.profile.limit",
  "security.anti-abuse.rate_multiplier",
];
const quotas = [
  [16, 64, 256, 20000, 2592000, 50, 2, 100],
  [16, 80, 320, 20000, 2592000, 50, 2, 100],
  [20, 96, 384, 25000, 2592000, 75, 2, 100],
  [20, 96, 512, 25000, 3888000, 75, 3, 100],
  [24, 128, 640, 30000, 3888000, 100, 3, 110],
  [24, 128, 768, 30000, 5184000, 100, 3, 110],
  [32, 160, 896, 35000, 5184000, 125, 4, 110],
  [32, 160, 1024, 35000, 5184000, 125, 4, 120],
  [32, 192, 1280, 40000, 6480000, 150, 4, 120],
  [40, 192, 1536, 40000, 6480000, 150, 5, 125],
  [40, 224, 1792, 45000, 7776000, 200, 5, 125],
  [48, 256, 2048, 45000, 7776000, 200, 5, 130],
  [48, 256, 2304, 50000, 9072000, 250, 6, 130],
  [64, 320, 2560, 50000, 9072000, 250, 6, 140],
  [64, 320, 3072, 60000, 10368000, 300, 7, 140],
  [64, 384, 3584, 60000, 10368000, 300, 7, 150],
  [80, 384, 4096, 70000, 11664000, 350, 8, 150],
  [80, 448, 4608, 70000, 11664000, 350, 8, 160],
  [96, 448, 5120, 80000, 12960000, 400, 9, 160],
  [96, 512, 5632, 80000, 12960000, 400, 9, 175],
  [112, 512, 6144, 90000, 15552000, 500, 10, 175],
  [112, 640, 7168, 90000, 15552000, 500, 10, 185],
  [128, 640, 8192, 100000, 18144000, 600, 12, 185],
  [128, 768, 9216, 100000, 18144000, 600, 12, 200],
  [160, 768, 10240, 110000, 20736000, 700, 14, 200],
  [160, 896, 11264, 110000, 20736000, 700, 14, 210],
  [192, 896, 12288, 120000, 23328000, 800, 16, 220],
  [192, 1024, 13312, 120000, 25920000, 800, 16, 230],
  [224, 1024, 14336, 140000, 28512000, 900, 18, 240],
  [256, 1280, 16384, 150000, 31536000, 1000, 20, 250],
];

function effectiveRules(code: string) {
  const level = levels.find(role => role.code === code)?.level ?? 1;
  const source = "level_" + level;
  const inherited = registered.filter(key => !/\.\d+$/.test(key));
  const extra = milestones.filter(([at]) => at <= level).flatMap(([, ...codes]) => codes);
  return new Map([...inherited, ...extra, ...quotaNames].map(key => {
    const value = quotas[level - 1][quotaNames.indexOf(key)];
    return [key, { code: value ? key + "." + value : key, source: inherited.includes(key) ? "registered" : source,
      priority: 10 + level, allow: true, value }];
  }));
}

for (const viewport of [desktop, mobile]) test("All 30 levels drive a two-subject comparison at " + viewport.width, { timeout: 45_000 }, async () => {
  const phone = viewport === mobile;
  const comparisons: string[][] = [];
  await withPage({ locale: "zh-CN", viewport, hasTouch: phone, isMobile: phone, colorScheme: phone ? "dark" : "light" }, async page => {
    await page.goto(fixture.origin + "/permissions/compare");
    const right = page.locator("main select").last();
    await page.locator("main tbody tr").first().waitFor();
    assert.equal(await right.inputValue(), "role:level_2");
    const roadmap = page.locator("section[aria-labelledby=level-roadmap]");
    const cards = roadmap.locator("ol button");
    for (let range = 0; range < 3; range++) {
      const selector = roadmap.getByRole("group").getByRole("button").nth(range);
      if (phone) await selector.tap();
      else await selector.click();
      await cards.first().getByText("Lv." + (range * 10 + 1), { exact: true }).waitFor();
      assert.equal(await cards.count(), 10);
      for (let i = 0; i < 10; i++) {
        const [xp, , name] = thresholds[range * 10 + i];
        const text = await cards.nth(i).innerText();
        assert.equal(text.match(/Lv\.\d+/g)?.length, 1);
        assert(text.includes(name) && text.includes(xp.toLocaleString("zh-CN") + " XP"), text);
      }
      await fits(page);
    }
    await cards.last().click();
    await page.locator("main table thead").getByText("Lv.30 · 龙之传承", { exact: true }).waitFor({ state: "attached" });
    assert.equal(await right.inputValue(), "role:level_30");
    assert.deepEqual(comparisons.at(-1), ["me", "level_30"]);
    assert.equal(await page.locator("main tbody tr").count(), 16);
    if (!phone) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await capture(page, "permissions-compare-30-levels");
    }
    const messages = (await loadLocaleDictionary("zh-CN")).ownMessages;
    await page.locator("main").getByRole("button", { name: readMessage(messages, "permissions.compare.filters.all")!, exact: true }).click();
    assert.equal(await page.locator("main tbody tr").count(), 25);
    const next = readMessage(messages, "common.next")!;
    await page.locator("main nav").getByRole("button", { name: next }).click();
    assert.equal(await page.locator("main tbody tr").count(), 25);
    await page.locator("main input[type=search]").fill("daily_limit");
    await page.locator("main tbody").getByText("user.file.daily_limit.1280", { exact: true }).waitFor();
    assert.equal(await page.locator("main tbody tr").count(), 3);
    await page.locator("main").getByRole("button", { name: readMessage(messages, "permissions.compare.filters.different")!, exact: true }).click();
    await page.locator("main tbody").getByText("user.file.daily_limit", { exact: true }).waitFor();
    assert.equal(await page.locator("main tbody tr").count(), 1);
    assert.match(await page.locator("main tbody").innerText(), /1280/);
    await fits(page);
    await page.reload();
    await page.locator("main tbody tr").first().waitFor();
    assert.equal(await right.inputValue(), "role:level_30");
    assert.equal(await page.locator("main input[type=search]").inputValue(), "daily_limit");
  }, ({ path, method, body }) => {
    if (path.endsWith("/compare/options")) {
      assert.equal(method, "GET");
      return { data: options };
    }
    if (path === "/api/v1/permissions/compare") {
      assert.equal(method, "POST");
      const { left, right } = JSON.parse(body);
      comparisons.push([left.code, right.code]);
      const a = effectiveRules(left.code);
      const b = effectiveRules(right.code);
      const subject = (code: string, permissions: typeof a) => ({ ...options.find(item => item.code === code),
        groups: code === "me" ? member.roleCodes : ["registered", code], permissions: [...permissions.values()] });
      // The API returns one row per concrete leaf, including unrelated catalog
      // amounts. Each limit is repeated across its family, even on unset rows.
      const codes = new Set([...a.values(), ...b.values()].map(rule => rule.code));
      codes.add("user.file.daily_limit.96");
      const rows = [...codes].map(code => {
        const prefix = code.replace(/\.\d+$/, "");
        const l = a.get(prefix), r = b.get(prefix);
        const leftEffective = l?.code === code ? l : undefined;
        const rightEffective = r?.code === code ? r : undefined;
        return {
          code, name: "", description: "", leftEffective, rightEffective,
          leftAllowed: !!leftEffective, rightAllowed: !!rightEffective,
          leftValue: l?.value, rightValue: r?.value,
        };
      });
      return { data: { left: subject(left.code, a), right: subject(right.code, b), rows } };
    }
  });
});

test("Lv.1 reaches all eight editors with a moderation notice, independently of server grants", { timeout: 90_000 }, async () => {
  const messages = (await loadLocaleDictionary("en-US")).ownMessages;
  await withPage({ viewport: desktop }, async page => {
    for (const [type, { basePath }] of Object.entries(importSourceSpecs)) {
      await page.goto(fixture.origin + basePath);
      await page.locator("main header").getByRole("button", { name: readMessage(messages, "largeProjects.create." + type)!, exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: /manual/i }).click();
      await page.waitForURL(fixture.origin + basePath + "/new?method=manual");
      await page.getByText(readMessage(messages, "projectSubmission.moderation")!, { exact: true }).waitFor();
      await page.locator('main form button[type="submit"]').first().waitFor();
      await fits(page);
    }
    await page.goto(fixture.origin + "/servers/new");
    await page.locator("main").getByText(readMessage(messages, "servers.permissionRequired")!).waitFor();
  }, ({ path }) => {
    if (/^\/api\/v1\/(mods|modpacks|creators|tags|content-projects\/[a-z_]+)$/.test(path))
      return { data: { items: [], total: 0, limit: 20, hasMore: false, nextCursor: "", categories: [] } };
    if (path.endsWith("/facets/parents")) return { data: { items: [], selectedItems: [], nextCursor: "", hasMore: false } };
    if (path.endsWith("/mod-imports/providers")) return { data: {} };
    if (path.endsWith("/creator-roles") || path.endsWith("/users/me/drafts")) return { data: { items: [] } };
    if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
    if (path.endsWith("/stickers")) return { data: { packs: [] } };
  });
});

test("Admin edits the final threshold and keeps zero XP, with all track positions reachable", { timeout: 45_000 }, async () => {
  const writes: number[][] = [];
  await withPage({ viewport: desktop }, async page => {
    await page.goto(fixture.origin + "/admin?panel=level-config");
    const fields = page.getByRole("spinbutton");
    await fields.first().waitFor();
    assert.equal(await fields.count(), 30);
    assert.equal(await fields.first().getAttribute("min"), "0");
    assert.equal(await fields.first().inputValue(), "0");
    await fields.last().fill("7660");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    assert.equal(writes.length, 0);
    assert.equal(await fields.last().getAttribute("aria-invalid"), "true");
    await fields.last().fill("8501");
    await fits(page);
    const done = page.waitForResponse(r => r.url().endsWith("/levels/config") && r.request().method() === "PUT");
    await save.click();
    await done;
    assert.deepEqual(writes, [[...levels.slice(0, -1).map(item => item.experienceThreshold), 8501]]);
    await page.goto(fixture.origin + "/admin?panel=role-tracks");
    await page.getByRole("button", { name: /Member levels/ }).click();
    const roles = page.locator('main [role="region"] select');
    await roles.last().waitFor();
    assert.equal(await roles.count(), 30);
    assert.equal(await roles.last().inputValue(), "level_30");
    for (const viewport of [desktop, mobile]) {
      await page.setViewportSize(viewport);
      await roles.first().focus();
      await roles.last().focus();
      await fits(page);
      const position = await roles.last().evaluate(el => {
        const box = el.getBoundingClientRect();
        const region = el.closest('[role="region"]')!.getBoundingClientRect();
        return { y: box.y, bottom: box.bottom, height: innerHeight, regionTop: region.y, regionBottom: region.bottom };
      });
      assert(position.y >= Math.max(0, position.regionTop) + 3 && position.bottom <= Math.min(position.height, position.regionBottom) - 3,
        JSON.stringify(position));
    }
    await page.goto(fixture.origin + "/admin?panel=level-config");
    await fields.last().focus();
    assert.equal(await fields.last().inputValue(), "8501");
    await fits(page);
    await page.setViewportSize(desktop);
    await fields.last().focus();
    const clearance = await fields.last().evaluate(field => {
      const region = field.closest('[role="region"]')!;
      const top = region.getBoundingClientRect().top + region.clientTop;
      const header = region.firstElementChild!.getBoundingClientRect();
      return { gap: header.top - top, focus: field.getBoundingClientRect().top - header.bottom };
    });
    assert(Math.abs(clearance.gap) < 1 && clearance.focus >= 4, JSON.stringify(clearance));
  }, ({ path, method, body }) => {
    if (path.endsWith("/role-tracks")) return { data: [track] };
    if (path.endsWith("/levels/config")) {
      if (method === "PUT") writes.push(JSON.parse(body).levelThresholds);
      return { data: { roleTrackCode: track.code, levelThresholds: writes.at(-1) ?? levels.map(l => l.experienceThreshold), version: 1 + writes.length } };
    }
    if (path.endsWith("/admin/permissions")) return { data: { roles: levels.map(level => ({
      ...level, description: "", weight: 10 + level.level, parents: ["registered"], permissionEntries: [], permissions: [],
    })), permissions: [] } };
  }, true);
});

test("Account progress distinguishes a new level, partial XP and the end of the track", { timeout: 35_000 }, async () => {
  let level = 1;
  await withPage({ viewport: mobile, hasTouch: true, isMobile: true }, async page => {
    for (const [rank, percent, text] of [[1, 0, "10 XP to next level"], [29, 50, "420 XP to next level"], [30, 100, "Highest level reached"]] as const) {
      level = rank;
      await page.goto(fixture.origin + "/user?section=statistics");
      const progress = page.getByRole("progressbar", { name: "Level and experience" });
      await progress.waitFor();
      assert.equal(await progress.getAttribute("aria-valuenow"), String(percent));
      await page.getByText(text, { exact: true }).waitFor();
      await page.locator('main a[href="/permissions/compare"]').waitFor();
      await fits(page);
    }
  }, ({ path }) => {
    if (path.endsWith("/profile-settings")) return { data: { publicId: member.id, username: member.username,
      signature: "", signatureMaxBytes: 1000, avatarUrl: "", profileBackgroundUrl: "", timezone: "UTC", messageReceive: true,
      showOnlineStatus: false, onlineStatus: "hidden", publicCardStatSlots: [], cardStatisticOptions: [] } };
    if (path.endsWith("/notification-settings")) return { data: { emailEnabled: false, projectUpdatesEnabled: true } };
    if (path.endsWith("/overview")) return { data: { followers: 0, following: 0, blocked: 0,
      aiBalance: { limitTokens: 20000, remainingTokens: 20000, usedTokens: 0, reservedTokens: 0, unlimited: false } } };
    if (path.endsWith("/statistics")) {
      const experience = level === 30 ? 8500 : level === 29 ? 8080 : 0;
      return { data: { range: "all", selectedRange: { actionCount: 0 }, contentCreation: [], community: {},
        level: { level, experience, experienceInLevel: level === 29 ? 420 : 0, experienceToNextLevel: level === 1 ? 10 : level === 29 ? 420 : 0,
          lifetimeExperience: experience, progressPercent: level === 29 ? 50 : 0 } } };
    }
  });
});

test("Both documents arrive in server HTML and remain readable in forced colors", async () => {
  await withPage({ locale: "en-US", viewport: { width: 320, height: 650 }, forcedColors: "active" }, async page => {
    for (const kind of ["terms", "privacy"] as const) {
      const response = await page.goto(fixture.origin + "/site-affairs/" + kind);
      assert(response && response.ok());
      const raw = await response.text();
      const article = raw.match(/<article\b[\s\S]*?<\/article>/)?.[0];
      assert(article, "Missing server-rendered article");
      assert.equal(article.match(/<h2\b/g)?.length, sectionIds[kind].length);
      assert(article.includes((await loadLegalDocuments("en-US"))[kind].summary));
      assert.equal(await page.locator("article h2:visible").count(), sectionIds[kind].length);
      assert(await page.evaluate(() => matchMedia("(forced-colors: active)").matches));
      await fits(page);
    }
  });
});

test("Scoped denial blocks direct imports and project.no-review suppresses the default notice", async () => {
  let imports = 0;
  await withPage({ viewport: desktop }, async page => {
    await page.goto(fixture.origin + "/plugins/new?method=modrinth&url=https://modrinth.com/plugin/sample");
    await page.locator("main").getByText(/project\.create\.plugin/).waitFor();
    assert.equal(await page.locator("main form").count(), 0);
    assert.equal(imports, 0);
    await page.goto(fixture.origin + "/maps/new");
    await page.locator("main form").waitFor();
    assert.equal(await page.locator("main").getByText(/goes to moderation/).count(), 0);
  }, ({ path }) => {
    if (path === "/api/v1/auth/me") return { data: { ...member, roleCodes: [], permissionRules: [
      { code: "project.create.*", allow: true, priority: 10 }, { code: "project.no-review", allow: true, priority: 10 },
      { code: "project.create.plugin", allow: false, priority: 11 },
    ] } };
    if (path.includes("project-imports")) imports++;
    if (path.endsWith("/creator-roles") || path.endsWith("/users/me/drafts")) return { data: { items: [] } };
    if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
    if (path.endsWith("/stickers")) return { data: { packs: [] } };
  });
});

test("Managed site documents render new Markdown and unique anchors, with a localized offline fallback", async () => {
  const { page, close } = await fixture.page(({ path, url }) => {
    if (path === "/api/v1/site/config") return { data: brand };
    if (path === "/api/v1/site-affairs/privacy") return { status: 404, error: "Unavailable" };
    if (/^\/api\/v1\/site-affairs\/(about|terms)$/.test(path)) {
      assert.equal(url.searchParams.get("locale"), "zh-CN");
      const code = path.split("/").at(-1);
      return { data: { code, locale: "zh-CN", title: "在线版本 " + code, updatedAt: "2026-12-31T00:00:00Z",
        bodyMarkdown: "## Changes\n\n**生效**\n\n## Changes\n\n正文\n\n```\n## Not a heading\n```" } };
    }
  }, { locale: "zh-CN", role: "reader", forcedColors: "active", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + "/site-affairs");
    for (const code of ["about", "terms", "privacy"]) {
      const path = "/site-affairs/" + code;
      await page.locator('main nav a[href="' + path + '"]').first().click();
      await page.waitForURL(fixture.origin + path);
      if (code === "privacy") {
        await page.locator("article #sharing").waitFor();
        await page.getByText("当前显示基础版本。").waitFor();
        assert.equal(await page.locator("article h2").count(), 9);
        continue;
      }
      await page.getByRole("heading", { level: 1, name: "在线版本 " + code }).waitFor();
      assert.equal(await page.locator("main time").innerText(), "2026-12-31");
      await page.locator("article strong").getByText("生效").first().waitFor();
      await page.locator('main nav a[href="#changes-1"]:visible').click();
      assert.equal(await page.locator("article h2").count(), 2);
      assert.equal(new URL(page.url()).hash, "#changes-1");
    }
  } finally { await close(); }
});

test("Server-rendered About uses published Markdown without a duplicate browser read", async () => {
  let reads = 0;
  await withPage({ locale: "fr-FR", viewport: desktop }, async page => {
    const response = await page.goto(fixture.origin + "/site-affairs/about");
    const html = await response!.text();
    assert.match(html, /<article\b[^]*?<h2\b[^>]+>Communauté<\/h2>[^]*?Contenu publié[^]*?<\/article>/);
    await page.locator("main nav ol:visible a").first().waitFor();
    await page.getByRole("heading", { level: 1, name: "Présentation" }).waitFor();
    assert.equal(reads, 0);
  }, ({ path }) => {
    if (path.endsWith("/site-affairs/about")) { reads++; return { status: 500, error: "Unexpected read" }; }
  });
});
