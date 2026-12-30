import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes, type UILocale } from "../app/_lib/ui-locale.mts";

const fixture = new ProductionBrowserFixture();
const brand = { revision: 1, siteName: "MCMods", logoUrl: "" };
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const api: APIHandler = ({ path }) => {
  if (path === "/api/v1/site/config") return { data: brand };
  if (path.endsWith("/locale-sample")) return { data: detailRecord(path) };
  if (/^\/api\/v1\/(mods|modpacks|servers|creators|skins|blueprints|tags|recipe-types|community\/posts|community\/post-categories|content-projects\/[a-z_]+)$/.test(path))
    return { data: { items: [], total: 0, limit: 20, hasMore: false, nextCursor: "", categories: [] } };
  if (path.endsWith("/facets/parents")) return { data: { items: [], selectedItems: [], nextCursor: "", hasMore: false } };
  if (path.endsWith("/mod-imports/providers")) return { data: {} };
  if (path.endsWith("/creator-roles") || path.endsWith("/users/me/drafts")) return { data: { items: [] } };
  if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
};
before(() => fixture.start(api));
after(() => fixture.close());

async function fits(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, page.url());
}

const projects = [
  ["mods", "新增模组", "Add Mod"], ["modpacks", "新增整合包", "Add Modpack"],
  ["plugins", "新增插件", "Add Plugin"], ["addons", "新增附属资源", "Add Addon"],
  ["shaders", "新增光影", "Add Shader"], ["resource-packs", "新增材质包", "Add Resource Pack"],
  ["maps", "新增地图", "Add Map"], ["datapacks", "新增数据包", "Add Datapack"],
];

const catalogRoutes = [
  ["mods", "mods", "nav.mods"], ["modpacks", "modpacks", "nav.modpacks"],
  ["plugins", "content-projects/plugin", "nav.plugins"], ["maps", "content-projects/map", "nav.maps"],
  ["shaders", "content-projects/shader_pack", "nav.shaders"], ["addons", "content-projects/addon", "nav.addons"],
  ["datapacks", "content-projects/datapack", "nav.datapacks"], ["resource-packs", "content-projects/resource_pack", "nav.resourcePacks"],
] as const;

const project = {
  id: "localetest", uniqueId: "localetest", siteId: "locale-sample", primaryName: "Base", secondaryName: "默认",
  reviewStatus: "approved", summary: "Base summary", defaultLocale: "zh-CN", tags: [], modIds: [], searchKeywords: [],
  authors: [], compatibilities: [], environment: "bothRequired", primaryCategory: "utility", officialStatus: "active",
  sourceStatus: "open", license: "MIT", updatedAt: "2026-12-29T00:00:00Z", createdAt: "2026-12-01T00:00:00Z",
  stats: { downloads: 1, favorites: 2, comments: 3 }, loaders: [], categories: [], features: [], parentProjects: [], minecraftVersions: [],
};
const translation = (locale: string) => ({ locale, name: "Project " + locale, summary: "Summary " + locale });
function detailRecord(path: string) {
  return { ...project, links: [], galleryImages: [], mods: [], bodyMarkdown: "Base body", relationshipGroups: [],
    projectType: path.split("/").at(-2), localizations: path.includes("/content-projects/")
      ? uiLocaleCodes.map(locale => ({ ...translation(locale), bodyMarkdown: "Article " + locale })) : [] };
}
function localizedCard(path: string, locale: string) {
  const copy = translation(locale);
  return path.includes("/content-projects/")
    ? { ...project, projectType: path.split("/").at(-1), localizations: [copy] }
    : { ...project, [locale.startsWith("zh") ? "secondaryName" : "primaryName"]: copy.name, summary: copy.summary };
}
async function selectLanguage(page: Page, locale: UILocale) {
  await page.locator(".language-picker select:visible").selectOption(locale);
  await page.locator(`html[lang="${locale}"]`).waitFor();
}
async function expectTitle(page: Page, locale: UILocale, key: string) {
  const expected = readMessage((await loadLocaleDictionary(locale)).ownMessages, key) + " | MCMods";
  await page.waitForFunction(value => document.title === value, expected);
  assert.equal(await page.title(), expected);
}

test("Live locale switches replace populated mod cards and tab titles once without reload, skeletons or console errors", async () => {
  const requests: URL[] = [];
  const holdEnglish = Promise.withResolvers<void>();
  const errors: string[] = [];
  const { page, close } = await fixture.page(async req => {
    if (req.path === "/api/v1/users/me/favorites/summary") return { data: { entityPublicIds: [] } };
    if (req.path !== "/api/v1/mods") return api(req);
    requests.push(req.url);
    const locale = req.url.searchParams.get("locale") || "missing";
    if (locale === "en-US") await holdEnglish.promise;
    return { data: { total: 1, items: [localizedCard(req.path, locale)] } };
  }, { locale: "zh-CN", role: "reader", viewport: { width: 1440, height: 900 } });
  try {
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    page.on("pageerror", error => errors.push(error.message));
    const address = fixture.origin + "/mods?q=test&sort=heat&view=grid&locale=fr-FR";
    await page.goto(address);
    const card = page.locator('main [data-catalog-item="locale-sample"]');
    await card.getByText("Summary zh-CN", { exact: true }).waitFor();
    await expectTitle(page, "zh-CN", "nav.mods");
    await card.evaluate(element => {
      const changes: string[] = [];
      Reflect.set(window, "unexpectedCatalogChanges", changes);
      new MutationObserver(records => {
        if (!element.isConnected) changes.push("card removed");
        for (const record of records) for (const node of record.addedNodes) {
          if (node instanceof Element && (node.matches(".ui-skeleton") || node.querySelector(".ui-skeleton"))) changes.push("skeleton");
        }
      }).observe(document.querySelector("main")!, { childList: true, subtree: true });
    });
    const started = page.waitForRequest(r => r.method() === "GET" && r.url().includes("/api/v1/mods?") && r.url().includes("locale=en-US"));
    await selectLanguage(page, "en-US");
    await started;
    await expectTitle(page, "en-US", "nav.mods");
    await page.locator('.catalog-controls h2[aria-busy="true"]').waitFor();
    assert(await card.isVisible());
    holdEnglish.resolve();
    for (const locale of ["en-US", "ja-JP", "zh-TW", "fr-FR", "de-DE", "es-ES", "ru-RU", "zh-CN"] as const) {
      if (locale !== "en-US") await selectLanguage(page, locale);
      await card.getByText("Summary " + locale, { exact: true }).waitFor();
      assert.equal(await card.locator("h3 a").innerText(), "Project " + locale);
      await expectTitle(page, locale, "nav.mods");
    }
    await page.waitForTimeout(1200);
    assert.deepEqual(requests.map(url => url.searchParams.getAll("locale")), [
      ["zh-CN"], ["en-US"], ["ja-JP"], ["zh-TW"], ["fr-FR"], ["de-DE"], ["es-ES"], ["ru-RU"], ["zh-CN"],
    ]);
    assert(requests.every(url => url.searchParams.get("q") === "test" && url.searchParams.get("sort") === "heat"));
    assert.equal(page.url(), address);
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, "unexpectedCatalogChanges")), []);
    assert.deepEqual(errors, []);
  } finally { holdEnglish.resolve(); await close(); }
});

test("Live locale switches refresh home feeds and all project catalogs", { timeout: 60_000 }, async () => {
  const reads: string[] = [];
  const { page, close } = await fixture.page(req => {
    if (catalogRoutes.some(([, endpoint]) => req.path === "/api/v1/" + endpoint)) {
      const locale = req.url.searchParams.get("locale") || "missing";
      reads.push(req.path + " " + locale);
      return { data: { total: 1, items: [localizedCard(req.path, locale)] } };
    }
    return api(req);
  }, { locale: "zh-CN", role: "guest", colorScheme: "dark", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + "/");
    const feeds = ["mods", "modpacks", "plugins"];
    for (const locale of ["zh-CN", "en-US"] as const) {
      if (locale === "en-US") await selectLanguage(page, locale);
      await expectTitle(page, locale, "home.heroTitle");
      for (const slug of feeds) {
        const card = page.locator(`main a[href="/${slug}/locale-sample"]`);
        await card.getByText("Summary " + locale).waitFor();
        assert.equal(await card.locator("h3").innerText(), "Project " + locale);
      }
    }
    assert.equal(reads.length, 6);
    let current: UILocale = "en-US";
    for (const [slug, endpoint, key] of catalogRoutes) {
      reads.length = 0;
      await page.goto(fixture.origin + "/" + slug);
      const card = page.locator("main [data-catalog-item]");
      await card.getByText("Summary " + current).waitFor();
      const next: UILocale = current === "zh-CN" ? "en-US" : "zh-CN";
      await selectLanguage(page, next);
      await card.getByText("Summary " + next).waitFor();
      await expectTitle(page, next, key);
      assert.deepEqual(reads, [`/api/v1/${endpoint} ${current}`, `/api/v1/${endpoint} ${next}`]);
      current = next;
    }
  } finally { await close(); }
});

test("Live locale switches resolve published titles, summaries and bodies on every project detail route", { timeout: 60_000 }, async () => {
  const resolved: string[] = [];
  const { page, close } = await fixture.page(req => {
    const { path } = req;
    if (path === "/api/v1/content/localetest") {
      const locale = req.url.searchParams.get("locale") || "missing";
      resolved.push(locale);
      return { data: { resolvedLocale: locale, resolution: "exact", localization: { ...translation(locale),
        contentMarkdown: "Article " + locale, provenance: "human", reviewStatus: "approved" } } };
    }
    if (path === "/api/v1/users/me/content-languages") return { data: { primaryLocale: "zh-CN", secondaryLocale: "en-US" } };
    if (path === "/api/v1/projects/localetest/follow") return { data: { followed: false } };
    if (path.startsWith("/api/v1/content-metrics/")) return { data: { id: project.id, type: "mod", createdAt: project.createdAt,
      editCount: 0, directViews: 0, childViews: 0, totalViews: 0, recentEditors: [], editors: [], developers: [], tutorials: [], issues: [], news: [], discussions: [] } };
    if (path.startsWith("/api/v1/ratings/")) return { data: { targetType: "mod", targetId: project.id, dimensions: [], ratingCount: 0,
      heatScore: 0, overallAverage: 0, engagement: { views: 0, downloads: 0, favorites: 0, comments: 0 }, canRate: false } };
    if (path.startsWith("/api/v1/comment-targets/")) return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
    return api(req);
  }, { locale: "zh-CN", role: "reader" });
  try {
    let current: UILocale = "zh-CN";
    for (const [slug] of catalogRoutes) {
      await page.goto(fixture.origin + "/" + slug + "/locale-sample");
      const next: UILocale = current === "zh-CN" ? "ja-JP" : "zh-CN";
      for (const locale of [current, next]) {
        if (locale === next) await selectLanguage(page, next);
        await page.locator("main header").getByText("Summary " + locale, { exact: true }).waitFor();
        await page.getByText("Article " + locale, { exact: true }).first().waitFor();
        assert.equal(await page.locator("main h1").innerText(), "Project " + locale);
        await page.waitForFunction(name => document.title === name, "Project " + locale + " | MCMods");
      }
      current = next;
    }
    assert.deepEqual(resolved, ["zh-CN", "ja-JP", "ja-JP", "zh-CN"]);
  } finally { await close(); }
});

for (const locale of ["zh-CN", "en-US"]) {
  const zh = locale === "zh-CN";
  test("F02 F03 F05 Guest catalog actions, headings and sort geometry " + locale, { timeout: 60_000 }, async () => {
    const { page, close } = await fixture.page(api, { role: "guest", locale, colorScheme: zh ? "dark" : "light" });
    try {
      const other = ["servers", "authors", "blueprints", "skins", "tutorials", "issues", "discussions", "news", "mods-tag", "recipe-types"];
      for (const section of [...projects.map(([slug]) => slug), ...other]) {
        await page.goto(fixture.origin + "/" + section);
        const guest = page.locator("main").getByRole("link", { name: zh ? "登录后提交" : "Log In to Submit", exact: true });
        await guest.waitFor();
        const next = ["skins", "blueprints"].includes(section) ? "/upload"
          : ["mods-tag", "recipe-types"].includes(section) ? "?editor=create" : "/new";
        const url = new URL((await guest.getAttribute("href"))!, page.url());
        assert.equal(url.pathname, "/login");
        assert.equal(url.searchParams.get("next"), "/" + section + next);
        if (next === "?editor=create") continue;
        if (!other.includes(section)) {
          const eyebrow = page.locator("main header p:has(+ h1)");
          assert.equal(await eyebrow.textContent(), zh ? "Minecraft 资源项目" : "Minecraft Resource Projects");
          const label = (await eyebrow.boundingBox())!;
          const heading = (await page.locator("main h1").boundingBox())!;
          assert.ok(label.height > 0 && label.y + label.height <= heading.y, section);
        }
        for (const [width, height] of [[1440, 900], [1280, 800], [768, 900], [390, 844]]) {
          await page.setViewportSize({ width, height });
          await fits(page);
          const boxes = await page.locator(".catalog-sort select").evaluateAll(fields =>
            fields.map(field => {
              const { x, y, width, height } = field.getBoundingClientRect();
              const style = getComputedStyle(field);
              const ctx = document.createElement("canvas").getContext("2d")!;
              ctx.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
              const space = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
              const clipped = [...(field as HTMLSelectElement).options].filter(o => ctx.measureText(o.text).width > space).map(o => o.text);
              return { name: field.getAttribute("name"), x, y, width, height, clipped };
            }));
          const detail = JSON.stringify({ locale, section, width, boxes });
          assert.equal(boxes.length, 2, detail);
          assert.deepEqual(boxes.map(box => box.name), ["sort", "order"], detail);
          for (const box of boxes) {
            assert.equal(box.height, width >= 768 ? 40 : 44, detail);
            assert.deepEqual(box.clipped, [], detail);
          }
          assert.equal(boxes[0].y, boxes[1].y, detail);
          assert.equal(boxes[1].x - boxes[0].x - boxes[0].width, 8, detail);
          if (width >= 768) {
            for (const el of await page.locator(".catalog-controls h2, .catalog-views").all()) {
              const rect = (await el.boundingBox())!;
              assert.ok(Math.abs(rect.y + rect.height / 2 - boxes[0].y - 20) <= 1, detail);
            }
          }
        }
      }
    } finally { await close(); }
  });

  test("F04 Signed-in authors get the project-specific import dialog " + locale, { timeout: 45_000 }, async () => {
    const { page, close } = await fixture.page(api, { role: "creator", locale, ...(zh ? phone : {}) });
    try {
      for (const [section, chinese, english] of projects) {
        await page.goto(fixture.origin + "/" + section);
        const action = page.locator("main header").getByRole("button", { name: zh ? chinese : english, exact: true });
        await action.click();
        await page.locator("#project-submission-title").waitFor();
        await fits(page);
        await page.keyboard.press("Escape");
        await page.locator("#project-submission-title").waitFor({ state: "detached" });
        assert.ok(await action.evaluate(el => document.activeElement === el), section);
      }
    } finally { await close(); }
  });

  test("F11 F12 Auth tabs, keyboard, navigation history and theme " + locale, async () => {
    const { page, close } = await fixture.page(api, { locale, role: "guest", ...(zh ? phone : {}),
      colorScheme: zh ? "dark" : "light", reducedMotion: zh ? "reduce" : "no-preference" });
    try {
      await page.goto(fixture.origin + "/login?next=%2Fmodpacks%2Fnew");
      await page.locator('[data-mc-scene][data-cloud-clock]').waitFor();
      const logo = page.locator('.header-brand svg[viewBox="0 0 1024 1024"]');
      assert.deepEqual(await logo.locator("path").evaluateAll(paths => paths.map(p => getComputedStyle(p).fill)),
        ["rgb(123, 183, 54)", zh ? "rgb(230, 236, 233)" : "rgb(29, 32, 36)", "rgb(123, 183, 54)"]);
      assert.equal(await page.locator('link[rel="icon"]').last().getAttribute("href"), "/favicon.svg");
      const lists = page.getByRole("tablist");
      const modes = lists.first().getByRole("tab");
      const methods = lists.last().getByRole("tab");
      assert.equal(await lists.count(), 2);
      assert.equal(await modes.locator("svg").count(), 2);
      const [modesTrack, methodsTrack] = await lists.evaluateAll(tracks => tracks.map(el => {
        const marker = getComputedStyle(el, "::before");
        const { x, y, width, bottom } = el.getBoundingClientRect();
        return { x, y, width, bottom, radius: parseFloat(getComputedStyle(el).borderRadius),
          shadow: marker.boxShadow, markerWidth: parseFloat(marker.width), raised: marker.backgroundColor !== getComputedStyle(el).backgroundColor };
      }));
      assert.ok(modesTrack.raised && modesTrack.radius >= 12 && modesTrack.shadow !== "none");
      assert.ok(modesTrack.bottom < methodsTrack.y && modesTrack.x === methodsTrack.x);
      assert.equal(methodsTrack.width, modesTrack.width);
      assert.equal(methodsTrack.markerWidth, methodsTrack.width / 2);
      assert.equal(methodsTrack.shadow, "none");
      for (const list of await lists.all()) {
        assert.equal(await list.locator('[tabindex="0"][aria-selected="true"]').count(), 1);
        for (const tab of await list.getByRole("tab").all()) {
          assert.ok((await contrast(tab)).ratio >= 4.5);
          assert.ok(await tab.evaluate(el => {
            const panel = document.getElementById(el.getAttribute("aria-controls")!);
            return panel?.getAttribute("role") === "tabpanel" && panel.getAttribute("aria-labelledby") === el.id
              && panel.hidden === (el.getAttribute("aria-selected") === "false");
          }));
        }
      }
      const bar = await lists.last().evaluate(el => {
        const indicator = getComputedStyle(el, "::before");
        return [getComputedStyle(el).borderBottomWidth, indicator.height, indicator.transitionDuration];
      });
      assert.deepEqual(bar, ["1px", "2px", zh ? "0s" : "0.16s"]);
      const start = await lists.first().boundingBox();
      const submit = await page.locator('main form button[type="submit"]').boundingBox();
      await page.locator("#auth-password").fill("temporary");
      await methods.first().press("ArrowRight");
      await page.locator("#auth-code").waitFor();
      assert.deepEqual(await page.locator('main form button[type="submit"]').boundingBox(), submit);
      assert.equal(await methods.last().getAttribute("aria-selected"), "true");
      assert.ok(await methods.last().evaluate(n => document.activeElement === n));
      assert.equal(new URL(page.url()).searchParams.get("method"), "emailCode");
      await page.locator("#auth-code").fill("123456");
      await modes.first().press("End");
      await page.locator('[autocomplete="new-password"]').waitFor();
      assert.equal(await lists.count(), 1);
      assert.equal(await page.locator("#auth-code").inputValue(), "");
      assert.deepEqual(await lists.first().boundingBox(), start);
      assert.equal(new URL(page.url()).searchParams.get("next"), "/modpacks/new");
      await fits(page);
      await page.goBack();
      await lists.nth(1).getByRole("tab", { selected: true, name: zh ? "邮箱验证码" : "Email code" }).waitFor();
      await page.goForward();
      await page.reload();
      await page.locator('[autocomplete="new-password"]').waitFor();
      await modes.last().press("Home");
      await page.locator('[autocomplete="current-password"]').waitFor();
      assert.equal(await page.locator("#auth-password").inputValue(), "");
      await methods.first().press("ArrowLeft");
      await page.locator("#auth-code").waitFor();
      await methods.last().press("Home");
      await page.locator("#auth-password").waitFor();
      await fits(page);
    } finally { await close(); }
  });
}

test("F01 The Mods menu opens on hover, pins on click and links directly to all mods", async () => {
  const { page, close } = await fixture.page(api, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/modpacks");
    const trigger = page.locator(".desktop-nav").getByRole("button", { name: "Mods", exact: true });
    assert.equal(await trigger.locator("svg").count(), 1);
    assert.deepEqual(await trigger.evaluate(el => {
      const css = getComputedStyle(el);
      return [css.height, css.fontSize, css.fontWeight, css.lineHeight];
    }), ["44px", "14px", "700", "20px"]);
    const menuGeometry = (button: Locator) => button.evaluate(el => {
      const box = el.getBoundingClientRect();
      const icon = el.querySelector("svg")!.getBoundingClientRect();
      const label = document.createRange();
      label.selectNodeContents(el.firstChild!);
      return { triggers: el.closest(".nav-group")!.querySelectorAll(".nav-item").length, height: box.height,
        gap: Math.round(icon.left - label.getBoundingClientRect().right), size: icon.width,
        centered: icon.top + icon.height / 2 === box.top + box.height / 2 };
    });
    const geometry = await menuGeometry(trigger);
    assert.deepEqual(geometry, { triggers: 1, height: 44, gap: 6, size: 16, centered: true });
    await trigger.press("End");
    const affairs = page.locator(".desktop-nav").getByRole("button", { name: "Site affairs", exact: true });
    await affairs.waitFor();
    assert.deepEqual(await menuGeometry(affairs), geometry);
    await affairs.press("Home");
    await trigger.hover();
    const all = page.getByRole("menuitem", { name: "All Mods" });
    await all.waitFor();
    await trigger.click();
    assert.ok(await all.evaluate(el => el === document.activeElement));
    await trigger.click();
    await all.waitFor({ state: "hidden" });
    await trigger.press("ArrowDown");
    await all.waitFor();
    await all.click();
    await page.waitForURL(fixture.origin + "/mods");
    await trigger.hover();
    await page.locator('[role="menuitem"][href="/mods"][aria-current="page"]').waitFor();
    await page.keyboard.press("Escape");
    await all.waitFor({ state: "hidden" });
    for (const file of ["/icon.svg", "/logo.svg", "/favicon.svg", "/favicon.ico"]) {
      const response = await page.request.get(fixture.origin + file);
      assert.equal(response.status(), 200, file);
      assert.match(response.headers()["content-type"], /image\/svg\+xml/);
      assert.match(await response.text(), /viewBox="0 0 1024 1024"/);
    }
  } finally { await close(); }
});

test("F09 Header, authentication and admin use the same three faces as the site icon in both themes", async () => {
  const paths = [
    "M514 59 873 285 515 522 153 286Z",
    "M144 306 504 540V965L401 899V675L366 652V715L287 665V597L245 569V805L144 742Z",
    "M527 540 880 305V443L660 588V753L880 606V740L527 965Z",
  ];
  const { page, close } = await fixture.page(api, { role: "admin" });
  try {
    const icon = await page.request.get(fixture.origin + "/icon.svg");
    assert.equal(icon.status(), 200);
    const svg = await icon.text();
    assert.deepEqual([...svg.matchAll(/<path [^>]*d="(M[^"]+)"/g)].map(match => match[1]), paths);
    assert.equal(svg.match(/fill="#7BB736"/g)?.length, 2);
    assert.match(svg, /prefers-color-scheme:\s*dark[^}]*#E6ECE9/);
    for (const [route, parent] of [["/mods", ".header-brand"], ["/login", ".header-brand"], ["/admin", ".admin-brand"]]) {
      await page.goto(fixture.origin + route);
      if (route === "/login") assert.equal(await page.locator('main svg[viewBox="0 0 1024 1024"]').count(), 0);
      const mark = page.locator(parent + ' svg[viewBox="0 0 1024 1024"]');
      await mark.waitFor();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
        const faces = await mark.locator("path").evaluateAll(nodes => nodes.map(node => ({
          d: node.getAttribute("d"), fill: getComputedStyle(node).fill,
        })));
        assert.deepEqual(faces.map(face => face.d), paths, route);
        assert.deepEqual(faces.map(face => face.fill), [
          "rgb(123, 183, 54)", colorScheme === "dark" ? "rgb(230, 236, 233)" : "rgb(29, 32, 36)", "rgb(123, 183, 54)",
        ], route);
      }
    }
  } finally { await close(); }
});

test("Verified email opens registration once without including credentials in history", async () => {
  const registrationToken = "v".repeat(32);
  const { page, close } = await fixture.page(request => request.path === "/api/v1/auth/email-login"
    ? { status: 409, code: "REGISTRATION_REQUIRED", error: "Register first", details: { registrationToken, expiresInSeconds: 600 } }
    : api(request), { role: "guest" });
  try {
    await page.goto(fixture.origin + "/login?method=emailCode&next=%2Fmods%2Fnew");
    const email = page.locator('main input[type="email"]');
    await email.fill("new@example.test");
    await page.locator("#auth-code").fill("123456");
    await page.locator('main form button[type="submit"]').click();
    const register = page.getByRole("tab", { name: "Register", selected: true });
    await register.waitFor();
    assert.equal(await email.inputValue(), "new@example.test");
    assert.equal(await page.locator("#auth-code").count(), 0);
    assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { mode: "register", next: "/mods/new" });
    await page.goBack();
    await page.locator("#auth-code").waitFor();
    assert.equal(await page.locator("#auth-code").inputValue(), "");
    await page.goForward();
    await register.waitFor();
    await page.locator("#auth-code").waitFor();
    assert.ok(!page.url().includes(registrationToken));
  } finally { await close(); }
});

test("F06 Home search and catalog filters never offer unlisted IDs", async () => {
  const { page, close } = await fixture.page(api, { locale: "zh-CN", role: "guest", ...phone });
  try {
    await page.goto(fixture.origin + "/");
    await page.locator("#home-category").selectOption("/modpacks");
    await page.locator("#home-search").fill("stone");
    assert.equal(await page.getByText("没有我寻找的模组？").count(), 0);
    await page.locator("#home-search").press("Enter");
    await page.waitForURL("**/modpacks?q=stone");
    const manual = page.getByText("没有我寻找的模组？");
    for (const path of ["modpacks", "servers"]) {
      if (path === "servers") await page.goto(fixture.origin + "/servers");
      await page.locator('.catalog-controls button[aria-haspopup="dialog"]').tap();
      await page.getByRole("button", { name: "选择模组", exact: true }).tap();
      const picker = page.getByRole("dialog", { name: "选择模组", exact: true });
      await picker.getByText("没有找到符合条件的模组。").waitFor();
      assert.equal(await manual.count(), 0);
      assert.doesNotMatch(await picker.innerText(), /尚未收录/);
      await fits(page);
      await page.keyboard.press("Escape");
      await picker.waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");
    }
  } finally { await close(); }
});

for (const pack of [true, false]) test("F06 Authoring accepts an unlisted mod in " + (pack ? "a modpack" : "a relationship"), async () => {
  const { page, close } = await fixture.page(request => pack && request.path === "/api/v1/auth/me"
    ? { data: { id: "test048u1", username: "Pack author", roleCodes: [], permissionVersion: 1, rbacVersion: 1,
      permissionRules: [{ code: "modpack.create", allow: true, priority: 100 }] } }
    : api(request), { locale: "zh-CN", role: "creator" });
  try {
    await page.goto(fixture.origin + (pack ? "/modpacks/new" : "/mods/new"));
    if (pack) await page.getByRole("button", { name: /选择.*Mod/ }).click();
    else {
      await page.getByRole("button", { name: /添加条件组/ }).click();
      await page.getByRole("button", { name: /选择网站已有模组/ }).first().click();
    }
    const picker = page.getByRole("dialog", { name: "选择模组" });
    await picker.getByRole("button", { name: "没有我寻找的模组？" }).click();
    await picker.getByPlaceholder("MODID", { exact: true }).fill("local_unlisted");
    await picker.getByRole("button", { name: "加入已选" }).click();
    await picker.getByRole("button", { name: "插入", exact: true }).click();
    await page.locator("main").getByText("local_unlisted", { exact: true }).first().waitFor();
  } finally { await close(); }
});

test("F10 Admin home link respects drafts, has a rail tooltip and works in the mobile drawer", async () => {
  const { page, close } = await fixture.page(api, { role: "admin" });
  try {
    // As in the motion tests, keep the stream open during the hover. Repeated
    // immediate EOFs insert a reconnect banner that moves the link off the pointer.
    await page.route("**/api/v1/realtime/events", async route => {
      if (route.request().method() === "OPTIONS") return route.fallback();
      await page.waitForEvent("close", { timeout: 0 });
    });
    await page.goto(fixture.origin + "/admin?panel=general-settings");
    const home = page.locator(".admin-tools").getByRole("link", { name: "Back to Home" });
    await home.waitFor();
    assert.equal(await home.getAttribute("href"), "/");
    assert.equal(await page.locator(".admin-tools button").count(), 3);
    const action = (await home.boundingBox())!;
    assert.ok(action.height >= 36);
    for (const control of await page.locator(".admin-tools button").all()) {
      const box = (await control.boundingBox())!;
      assert.equal(box.y + box.height / 2, action.y + action.height / 2);
    }
    const field = page.getByLabel("Site name", { exact: true });
    const saved = await field.inputValue();
    await field.fill("Unsaved draft");
    const warning = page.waitForEvent("dialog").then(d => d.dismiss());
    await home.click();
    await warning;
    assert.equal(await field.inputValue(), "Unsaved draft");
    await field.fill(saved);
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    // The expanded text link and its replacement have the same accessible
    // name. Only the compact icon link owns the hover tooltip.
    const railHome = page.locator('.admin-console[data-compact="true"] .admin-tools a.icon-button')
      .and(home);
    await railHome.waitFor();
    assert.equal(await railHome.getAttribute("href"), "/");
    await railHome.hover();
    assert.ok(await railHome.evaluate(link => link.matches(":hover")));
    await page.getByRole("tooltip", { name: "Back to Home" }).waitFor();
    await railHome.click();
    await page.waitForURL(fixture.origin + "/");
  } finally { await close(); }
  const mobile = await fixture.page(api, { role: "admin", locale: "zh-CN", ...phone });
  try {
    await mobile.page.goto(fixture.origin + "/admin");
    await mobile.page.locator(".admin-brand button").tap();
    const home = mobile.page.getByRole("dialog").getByRole("link", { name: "返回主页" });
    assert.ok((await home.boundingBox())!.height >= 44);
    await fits(mobile.page);
    await home.tap();
    await mobile.page.waitForURL(fixture.origin + "/");
  } finally { await mobile.close(); }
});
