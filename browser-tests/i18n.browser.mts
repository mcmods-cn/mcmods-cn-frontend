import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { loadLocaleDictionary, readMessage, type Messages } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes, type UILocale } from "../app/_lib/ui-locale.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone } from "./viewport.mts";

const fixture = new ProductionBrowserFixture();
const api: APIHandler = ({ path }) => {
  if (path === "/api/v1/site/config") return { data: { siteName: "Mcmods-cn", logoUrl: "" } };
  if (["/api/v1/mods", "/api/v1/modpacks", "/api/v1/community/posts", "/api/v1/content-projects/plugin", "/api/v1/servers"].includes(path)) {
    return { data: { items: [], total: 0, hasMore: false, nextCursor: "" } };
  }
};

before(() => fixture.start(api));
after(() => fixture.close());

const pages = {
  "/": ["home.heroTitle", "home.heroDescription"],
  "/mods": ["mods.title", "mods.empty.title"],
  "/login": ["login.title", "login.emailCodeLogin"],
  "/admin": ["admin.overview", "admin.dashboard.onlineUsers"],
};

async function verifyPage(page: Page, locale: UILocale, messages: Messages, width: number) {
  const path = new URL(page.url()).pathname;
  const [title, detail] = pages[path as keyof typeof pages];
  const context = `${locale} ${path} ${width}px`;
  await page.locator(`html[lang="${locale}"]`).waitFor();
  const main = page.getByRole("main");
  await main.getByRole("heading", { level: 1, name: readMessage(messages, title)!, exact: true }).waitFor();
  await main.getByText(readMessage(messages, detail)!, { exact: true }).first().waitFor();
  await assertViewport(page, width);

  const { text, clipped } = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("[aria-label], [placeholder], [title], [alt], option")].flatMap(el =>
      [el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("title"), el.getAttribute("alt"),
        el instanceof HTMLOptionElement ? el.text : ""]);
    const controls = document.querySelectorAll<HTMLElement>([
      "main h1", "main h2", "main [role=tab]", "main .button-primary", "main .button-secondary",
      ".home-hub nav a", ".admin-tools a", ".admin-brand a > span", ".catalog-filters button[aria-haspopup=dialog] > span",
    ].join(","));
    const clipped = [...controls].filter(el => el.clientWidth && (el.scrollWidth > el.clientWidth + 1 ||
      el.getBoundingClientRect().left < 0 || el.getBoundingClientRect().right > innerWidth)).map(el => el.innerText);
    const canvas = document.createElement("canvas").getContext("2d")!;
    for (const field of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("#home-search, .catalog-sort select")) {
      const style = getComputedStyle(field);
      canvas.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      const available = field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const values = field instanceof HTMLSelectElement ? [...field.options].map(option => option.text) : [field.placeholder];
      for (const value of values) if (canvas.measureText(value).width > available) clipped.push(value);
    }
    return {
      text: [document.body.innerText, ...labels].join("\n"),
      clipped,
    };
  });
  const rawKey = new RegExp(`\\b(?:${Object.keys(messages).join("|")})\\.[\\w.-]+`);
  assert.doesNotMatch(text, rawKey, context);
  assert.deepEqual(clipped, [], context);
}

async function verifyVersionPicker(page: Page, locale: UILocale, ownMessages: Messages, width: number) {
  const mobile = width === phone.viewport.width;
  const filters = page.locator(".catalog-controls button[aria-haspopup=dialog]");
  if (mobile) await filters.tap();
  const versions = page.locator(".catalog-filters button[aria-haspopup=dialog]:visible").first();
  await versions.waitFor();
  const prompt = versions.locator("span").first();
  assert.equal(await prompt.innerText(), readMessage(ownMessages, "minecraftVersionPicker.select"));
  assert.ok(await prompt.evaluate(el => el.scrollWidth <= el.clientWidth), locale);
  if (mobile) await versions.tap();
  else await versions.press("Enter");

  const dialog = page.getByRole("dialog", { name: readMessage(ownMessages, "minecraftVersionPicker.title")!, exact: true });
  await dialog.waitFor();
  await assertViewport(page, width);
  // The version dialog sits inside the mobile filters. Escape closes one layer at a time.
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await versions.and(page.locator(":focus")).waitFor();
  if (mobile) {
    await page.keyboard.press("Escape");
    await filters.and(page.locator(":focus")).waitFor();
  }
}

for (const options of [{ viewport: { width: 1440, height: 900 } }, phone]) {
  const { width } = options.viewport;
  const mobile = width === phone.viewport.width;
  for (const route of ["/", "/mods", "/login"]) {
    test(`all eight locales switch without key leaks or overflow on ${route}${route === "/" ? " and /admin" : ""} at ${width}px`,
      { timeout: 60_000 }, async () => {
        const { page, close } = await fixture.page(api, {
          ...options, role: route === "/" ? "admin" : "guest",
          colorScheme: mobile ? "dark" : "light", reducedMotion: mobile ? "reduce" : "no-preference",
        });
        try {
          await page.goto(fixture.origin + route);
          // Admin has no site header. Its open tab follows the public picker's storage event.
          const admin = route === "/" ? await page.context().newPage() : undefined;
          if (admin) {
            await admin.goto(fixture.origin + "/admin");
            await admin.locator("#admin-title").waitFor();
            await page.bringToFront();
          }
          const settings = page.locator(".site-header summary");
          const picker = page.locator(".language-picker select:visible");
          for (const locale of uiLocaleCodes) {
            const { ownMessages } = await loadLocaleDictionary(locale);
            if (mobile) await settings.tap();
            assert.match(await picker.locator(`option[value="${locale}"]`).innerText(), /\b100\s*%/);
            await picker.selectOption(locale);
            await page.locator(`html[lang="${locale}"]`).waitFor();
            assert.equal(await picker.getAttribute("aria-label"), readMessage(ownMessages, "common.language"));
            if (mobile) {
              await page.keyboard.press("Escape");
              assert.ok(await settings.evaluate(el => el === document.activeElement));
            }
            await verifyPage(page, locale, ownMessages, width);
            if (admin) await verifyPage(admin, locale, ownMessages, width);
            if (route === "/mods") await verifyVersionPicker(page, locale, ownMessages, width);
          }
        } finally { await close(); }
      });
  }
}

test("the production translation manager lists no missing entries in any target language", { timeout: 60_000 }, async () => {
  const { page, close } = await fixture.page(api);
  try {
    await page.goto(fixture.origin + "/admin?panel=i18n");
    const tabs = page.getByRole("tablist", { name: "Target language" });
    const missing = page.getByRole("checkbox", { name: "Only missing translations" });
    for (const locale of uiLocaleCodes) {
      const tab = tabs.getByRole("tab").filter({ has: page.locator(`[lang="${locale}"]`) });
      assert.match(await tab.getAttribute("aria-label") ?? "", /Complete · 100% translated/);
      await tab.click();
      await page.locator(`tbody textarea[lang="${locale}"]`).first().waitFor();
      await missing.check();
      await page.getByText("Submitting 0 entries (maximum 100 per request)", { exact: true }).waitFor();
      assert.equal(await page.locator("tbody tr").count(), 0, locale);
      await missing.uncheck();
    }
  } finally { await close(); }
});
