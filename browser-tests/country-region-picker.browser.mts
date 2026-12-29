import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright";
import { countries, findNearbyCountries, formatCountryDisplay, getCountry, unprojectPoint } from "../app/_lib/countries.mts";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { checkFocusRing, checkMotionCSS, homeAPI } from "./scene-checks.mts";
import { assertViewport, phone } from "./viewport.mts";

// Use the repository's browser channel (MCMODS_BROWSER_CHANNEL=chrome for UX review).
const fixture = new ProductionBrowserFixture();
const api: APIHandler = request => {
  if (request.path === "/api/v1/site/config") return { data: { revision: 1, siteName: "MCMods", logoUrl: "" } };
  if (request.path === "/api/v1/auth/oauth/providers") return { data: { providers: [] } };
  return homeAPI(request);
};
before(() => fixture.start(api));
after(() => fixture.close());

const trigger = "main form button[name=country]";
const dialog = "dialog.country-picker[open]";
const surface = dialog + " [data-world-map]";
const nearby = dialog + ' [data-country-list="nearby"]';
const all = dialog + ' [data-country-list="all"]';
const results = dialog + ' [data-country-list="results"]';
const row = (code: string) => `[data-country="${code}"]`;

async function capture(page: Page, name: string) {
  const directory = process.env.MCMODS_UPGRADE_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled", caret: "hide", scale: "css" });
}

async function open(page: Page, touch = false) {
  const images: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "image") images.push(request.url());
  });
  await page.goto(fixture.origin + "/login?mode=register");
  await page.locator("main canvas[data-cloud-clock]").waitFor();
  const field = page.locator(trigger);
  if (touch) await field.tap();
  else await field.click();
  await page.locator(surface).waitFor();
  await page.locator(dialog).evaluate(async node => {
    await Promise.allSettled(node.getAnimations().map(a => a.finished));
    await document.fonts.ready;
  });
  return images;
}

async function inspectLayout(page: Page, width: number) {
  await assertViewport(page, width);
  const desktop = width >= 1024;
  const info = await page.locator(dialog).evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const map = el.querySelector("[data-world-map]")!.getBoundingClientRect();
    const search = el.querySelector("input")!.getBoundingClientRect();
    const left = el.querySelector('[data-country-list="all"]')?.getBoundingClientRect();
    const overflow = [el, ...el.querySelectorAll(".country-panes, .country-map, .country-results, .country-list, header, footer")]
      .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className);
    const small = [...el.querySelectorAll("button, input")].filter(node => {
      const { width, height } = node.getBoundingClientRect();
      return width && (width < 44 || height < 44);
    }).map(node => node.getAttribute("aria-label") || node.className);
    return { overflow, small, inside: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 &&
      bounds.bottom <= innerHeight && el.scrollHeight <= el.clientHeight,
      mapWidth: map.width, mapHeight: map.height,
      panes: left ? left.right < map.left && map.right < search.left : map.bottom < search.top };
  });
  assert.deepEqual(info.overflow, []);
  assert(info.inside && info.panes && info.mapWidth >= (desktop ? 560 : 300), JSON.stringify(info));
  assert(Math.abs(info.mapWidth - info.mapHeight * 2) < 2);
  if (!desktop) assert.deepEqual(info.small, []);
  assert.equal(await page.locator(surface + " [data-country-pin]").count(), countries.length);
  assert.equal(await page.locator(dialog + " img, " + dialog + " image").count(), 0);
  assert.equal(await page.locator(all + " [role=option]").count(), desktop ? countries.length : 0);
  assert.equal(await page.locator(nearby).count(), 1);
  return info;
}

async function prcFlags(list: Locator) {
  const shapes = [];
  for (const code of ["CN", "HK", "MO", "TW"]) {
    const flag = list.locator(row(code) + " svg[data-flag-code]");
    assert.equal(await flag.getAttribute("data-flag-code"), "CN");
    assert.equal(await flag.locator("rect").getAttribute("fill"), "#DE2910");
    assert.equal(await flag.locator('g[fill="#FFDE00"] polygon').count(), 5);
    const stars = await flag.locator("polygon").evaluateAll(nodes => nodes.map(el => {
      const transforms = (el as SVGPolygonElement).transform.baseVal;
      const m = transforms.getItem(0).matrix.multiply(transforms.getItem(1).matrix);
      return [m.e, m.f, Math.hypot(m.a, m.b), m.c, m.d];
    }));
    assert.deepEqual(stars.map(([x, y]) => [x, y]), [[5, 5], [10, 2], [12, 4], [12, 7], [10, 9]]);
    assert.equal(stars[0][2], 3);
    for (const [x, y, radius, c, d] of stars.slice(1)) {
      const length = Math.hypot(x - 5, y - 5);
      assert(Math.abs(radius - 1) < 1e-5 && Math.abs(x - c * length - 5) < 1e-5 && Math.abs(y - d * length - 5) < 1e-5);
    }
    shapes.push(await flag.innerHTML());
  }
  assert.equal(new Set(shapes).size, 1);
}

async function pointAtEastAsia(page: Page, touch: boolean) {
  const map = page.locator(surface);
  const rect = (await map.boundingBox())!;
  const x = rect.x + rect.width * (115 + 180) / 360;
  const y = rect.y + rect.height * (90 - 29) / 180;
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  const center = await map.locator("[data-map-point]").evaluate(el => {
    const { e, f } = (el as SVGGElement).transform.baseVal.getItem(0).matrix;
    return { x: e, y: f };
  });
  const point = unprojectPoint(center.x, center.y, 3600, 1800);
  assert(Math.abs(point.lat - 29) < 1.2 && Math.abs(point.lng - 115) < 1.2, JSON.stringify(point));
  const codes = await page.locator(nearby + " [role=option]").evaluateAll(rows => rows.map(el => el.getAttribute("data-country")));
  assert.deepEqual(codes, findNearbyCountries(point.lat, point.lng).map(c => c.code));
  assert.deepEqual(new Set(codes.slice(0, 4)), new Set(["CN", "HK", "MO", "TW"]));
  assert.equal(await map.locator("[data-nearby=true]").count(), codes.length);
  await prcFlags(page.locator(nearby));
  assert.equal(await page.locator(nearby + " .country-distance").count(), codes.length);
  return codes;
}

for (const [width, height] of [[1440, 900], [1280, 800], [768, 1024], [390, 844]]) {
  for (const locale of ["zh-CN", "en-US"]) for (const colorScheme of ["light", "dark"] as const) {
    test(`country picker · ${locale} ${colorScheme} ${width}×${height} · geography, touch and local artwork`, async context => {
      const touch = width < 1024;
      const { page, close } = await fixture.page(api, {
        ...(touch ? phone : {}), viewport: { width, height }, role: "guest", locale, colorScheme,
        reducedMotion: colorScheme === "dark" ? "reduce" : "no-preference",
      });
      try {
        const images = await open(page, touch);
        const info = await inspectLayout(page, width);
        const code = new Intl.Locale(locale).region!;
        assert.equal(await page.locator(trigger).getAttribute("value"), code);
        assert.equal(await page.locator(nearby + " [role=option]").first().getAttribute("data-country"), code);
        const paint = await page.locator(surface).evaluate(el => [
          getComputedStyle(el.parentElement!).backgroundColor, getComputedStyle(el.querySelector("path")!).fill,
          getComputedStyle(el.querySelector("[data-nearby=true]")!).fill,
        ]);
        assert.deepEqual(paint, colorScheme === "dark"
          ? ["rgb(18, 25, 29)", "rgb(36, 49, 45)", "rgb(106, 210, 162)"]
          : ["rgb(237, 243, 248)", "rgb(216, 228, 223)", "rgb(20, 106, 74)"]);
        if (touch) {
          const tabs = page.locator(dialog).getByRole("tab");
          await tabs.last().tap();
          assert.equal(await page.locator(all + " [role=option]").count(), countries.length);
          await tabs.first().tap();
        } else {
          assert(await page.locator(dialog + " input").evaluate(el => document.activeElement === el));
          await prcFlags(page.locator(all));
          const flags = await page.locator(all + " [role=option]").evaluateAll(rows => rows.map(node => ({
            code: node.getAttribute("data-country"), flag: node.querySelector("svg")?.getAttribute("data-flag-code"),
            drawn: !!node.querySelector("svg path, svg polygon"),
          })));
          for (const { code, flag, drawn } of flags) assert(drawn && flag === getCountry(code!)?.flagCode, code!);
        }
        const codes = await pointAtEastAsia(page, touch);
        if (locale === "zh-CN" && width === 1440) {
          await capture(page, colorScheme === "dark" ? "country-picker-night-1440" : "country-picker-day-1440");
        }
        if (locale === "zh-CN" && width === 390 && colorScheme === "light") await capture(page, "country-picker-mobile-390");
        if (!touch) {
          await page.locator(all + " " + row("HK")).click();
          await page.locator('[data-country-preview="HK"]').waitFor();
          assert.equal(await page.locator(nearby + " [role=option]").first().getAttribute("data-country"), "HK");
        }
        const us = page.locator(surface + ' [data-country-pin="US"]');
        if (touch) await us.tap();
        else {
          await us.hover();
          await page.locator(".country-map-label").getByText(formatCountryDisplay("US", locale)).waitFor();
          await us.click();
        }
        await page.locator('[data-country-preview="US"]').waitFor();
        assert.equal(await page.locator(nearby + " [role=option]").first().getAttribute("data-country"), "US");
        await page.keyboard.press("Escape");
        await page.locator(trigger + ":focus").waitFor();
        assert.equal(await page.locator(trigger).getAttribute("value"), code);
        assert.deepEqual(images, []);
        context.diagnostic(`Map ${Math.round(info.mapWidth)}×${Math.round(info.mapHeight)}, nearest ${codes.slice(0, 4).join(", ")}, images ${images.length}`);
      } finally { await close(); }
    });
  }
}

test("global name, pinyin and ISO search, preview and exact registration POST values", { timeout: 30_000 }, async () => {
  const sent: string[] = [];
  const { page, close } = await fixture.page(request => {
    if (request.method === "POST" && request.path === "/api/v1/auth/register") {
      sent.push(JSON.parse(request.body).country);
      return { status: 409, code: "REGISTRATION_CONFLICT", error: "Synthetic account conflict" };
    }
    return api(request);
  }, { viewport: { width: 1440, height: 900 }, role: "guest", locale: "zh-CN", colorScheme: "light" });
  try {
    const images = await open(page);
    const search = page.locator(dialog).getByRole("searchbox");
    await search.fill("中国");
    await prcFlags(page.locator(results));
    await capture(page, "country-picker-search-1440");
    await search.fill("no matches here");
    await page.locator(dialog).getByRole("status").waitFor();
    await page.locator(".country-search button").click();
    await page.locator(nearby).waitFor();
    const cases = [["香港", "HK"], ["aomen", "MO"], ["台湾", "TW"], ["日本", "JP"], ["US", "US"]];
    for (const [query, code] of cases) {
      if (sent.length) await page.locator(trigger).click();
      await search.fill(query);
      const option = page.locator(results + " [role=option]").first();
      assert.equal(await option.getAttribute("data-country"), code);
      await option.click();
      const name = formatCountryDisplay(code, "zh-CN");
      await page.locator(`[data-country-preview="${code}"]`).getByText(name, { exact: true }).waitFor();
      await page.locator(".country-map-label").getByText(name, { exact: true }).waitFor();
      await page.locator(dialog + " footer .button-primary").click();
      const field = page.locator(trigger + ":focus");
      await field.waitFor();
      assert.equal(await field.getAttribute("value"), code);
      assert((await field.innerText()).includes(name));
      assert.equal(await field.locator("[data-flag-code]").getAttribute("data-flag-code"), getCountry(code)?.flagCode);
      if (!sent.length) {
        await page.locator("main input[name=username]").fill("picker_test");
        await page.locator("main input[name=email]").fill("picker@example.invalid");
        await page.locator("#auth-code").fill("123456");
        await page.locator("#auth-password").fill("Synthetic-password-123");
      }
      const response = page.waitForResponse(r => r.url().endsWith("/api/v1/auth/register") && r.request().method() === "POST");
      await page.locator("main form button[type=submit]").click();
      await response;
      await page.locator("main form [role=alert]:focus").waitFor();
      assert.equal(sent.at(-1), code);
    }
    assert.deepEqual(sent, cases.map(([, code]) => code));
    assert.deepEqual(images, []);
  } finally { await close(); }
});

test("map zoom and keys, list focus, dismissal and high contrast preserve the draft boundary", async () => {
  const { page, close } = await fixture.page(api, { viewport: { width: 1280, height: 800 }, role: "guest", reducedMotion: "reduce" });
  try {
    const images = await open(page);
    await checkMotionCSS(page);
    assert.equal(await page.locator(dialog).evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await page.getByRole("button", { name: "Zoom in" }).click();
    assert.equal((await page.locator(surface).getAttribute("viewBox"))?.split(" ")[2], "1800");
    await page.getByRole("button", { name: "Reset map" }).click();
    assert.equal(await page.locator(surface).getAttribute("viewBox"), "0 0 3600 1800");
    const map = page.locator(".country-map-surface");
    await map.focus();
    const before = await page.locator(".country-reference").innerText();
    await page.keyboard.press("ArrowRight");
    await checkFocusRing(map);
    assert.notEqual(await page.locator(".country-reference").innerText(), before);
    await page.keyboard.press("Enter");
    const first = page.locator(all + " [role=option]").first();
    await first.focus();
    await page.keyboard.press("End");
    const last = page.locator(all + " [role=option]").last();
    await checkFocusRing(last);
    assert.equal(await last.getAttribute("tabindex"), "0");
    assert.equal(await page.locator(all + ' [tabindex="0"]').count(), 1);
    assert(await last.evaluate(node => node.parentElement!.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom >= 4));
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.locator('[data-country-preview="HK"]').waitFor();
    const confirm = page.locator(dialog + " footer .button-primary");
    await confirm.focus();
    await page.keyboard.press("Tab");
    await page.locator(dialog + " header button:focus").waitFor();
    await page.keyboard.press("Shift+Tab");
    await confirm.and(page.locator(":focus")).waitFor();
    await page.mouse.click(2, 2);
    await page.locator(trigger + ":focus").waitFor();
    await page.emulateMedia({ forcedColors: "active" });
    await page.keyboard.press("Enter");
    await page.locator(dialog + " input:focus").fill("TW");
    await page.keyboard.press("ArrowDown");
    await checkFocusRing(page.locator(results + " " + row("TW")));
    await page.keyboard.press("Escape");
    await page.locator(trigger + ":focus").waitFor();
    await page.keyboard.press("Enter");
    await page.locator(dialog + " input:focus").fill("日本");
    await page.keyboard.press("Enter");
    await page.locator('[data-country-preview="JP"]').waitFor();
    await page.locator(dialog + " footer .button-secondary").click();
    await page.locator(trigger + ":focus").waitFor();
    assert.equal(await page.locator(trigger).getAttribute("value"), "US");
    assert(await page.locator(trigger + " span[title]").evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.deepEqual(images, []);
  } finally { await close(); }
});

test("all eight localized mobile pickers support touch search and preserve the region code", { timeout: 40_000 }, async () => {
  for (const locale of uiLocaleCodes) {
    const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale, reducedMotion: "reduce" });
    try {
      const { ownMessages } = await loadLocaleDictionary(locale);
      const images = await open(page, true);
      await inspectLayout(page, 390);
      assert.equal(await page.locator(dialog + " h2").innerText(), readMessage(ownMessages, "countryPicker.title"));
      assert(!(await page.locator(dialog).innerText()).includes("countryPicker."));
      const tw = formatCountryDisplay("TW", locale);
      await page.locator(dialog + " input").fill(tw);
      await page.locator(results + " " + row("TW")).tap();
      await page.locator(dialog + " footer .button-primary").tap();
      await page.locator(trigger + '[value="TW"]').waitFor();
      assert((await page.locator(trigger).innerText()).includes(tw));
      assert.equal(await page.locator(trigger + " [data-flag-code]").getAttribute("data-flag-code"), "CN");
      await assertViewport(page);
      assert.deepEqual(images, []);
    } finally { await close(); }
  }
});

test("admin diagnostics localize a selected region and retain its code or legacy text", async () => {
  const user = { id: "testcountry1", username: "Country fixture", roleCodes: [], status: "active", avatarUrl: "", directPermissions: [] };
  const values = ["TW", "Legacy region"];
  const { page, close } = await fixture.page(request => {
    const users = "/api/v1/admin/users";
    if (request.path === users) return { data: { items: [user], hasMore: false, nextCursor: "" } };
    if (request.path === users + "/" + user.id) return { data: { user, oauthProviders: [], rootPermissions: [] } };
    if (request.path === users + "/" + user.id + "/balances") return { data: { items: [] } };
    if (request.path === users + "/" + user.id + "/diagnostics" && request.method === "POST") {
      return { data: { email: "picker@example.invalid", country: values.shift() } };
    }
    return api(request);
  }, { role: "admin", viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(fixture.origin + "/admin");
    await page.locator('[data-admin-group="users"]').click();
    await page.locator('[data-admin-panel="users"]').click();
    await page.getByRole("button", { name: /^Country fixture/ }).click();
    const details = page.getByRole("dialog");
    assert.equal(values.length, 2);
    for (const expected of ["Taiwan, China (TW)", "Legacy region"]) {
      await details.getByLabel("Reason for accessing diagnostics").fill("Check country formatting");
      await details.getByRole("button", { name: "View sensitive details (audited)" }).click();
      await details.getByText(expected, { exact: true }).waitFor();
    }
    assert.equal(values.length, 0);
  } finally { await close(); }
});

test("zoom separates adjacent HK and MO pins and a breakpoint change preserves the selection", async () => {
  const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale: "en-US", reducedMotion: "reduce" });
  try {
    const images = await open(page, true);
    await page.locator(dialog + " input").fill("HK");
    await page.locator(results + " " + row("HK")).tap();
    const zoom = page.getByRole("button", { name: "Zoom in" });
    for (let i = 0; i < 5; i++) await zoom.tap();
    assert(await zoom.isDisabled());
    for (const code of ["MO", "HK"]) {
      const pin = page.locator(surface + ` [data-country-pin="${code}"]`);
      const bounds = (await pin.boundingBox())!;
      await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.locator(`[data-country-preview="${code}"] [data-flag-code="CN"]`).waitFor();
      assert.equal(await page.locator(nearby + " [role=option]").first().getAttribute("data-country"), code);
    }
    await page.getByRole("button", { name: "Reset map" }).tap();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(all + " " + row("HK") + '[aria-selected="true"]').waitFor();
    await inspectLayout(page, 1280);
    await page.setViewportSize(phone.viewport);
    await page.locator(dialog + " [role=tablist]").waitFor();
    await page.locator(dialog + " footer .button-primary").tap();
    await page.locator(trigger + '[value="HK"]').waitFor();
    assert.deepEqual(images, []);
  } finally { await close(); }
});
