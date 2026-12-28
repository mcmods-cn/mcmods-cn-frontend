import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { checkFocusRing, checkMotionCSS, homeAPI } from "./scene-checks.mts";
import { assertViewport, phone, tabReachable } from "./viewport.mts";

const fixture = new ProductionBrowserFixture();
const api: APIHandler = request => {
  if (request.path === "/api/v1/site/config") return { data: { siteName: "MCMods", logoUrl: "", revision: 1 } };
  if (request.path.endsWith("/facets/parents")) return { data: { items: [], selectedItems: [], hasMore: false } };
  if (request.path === "/api/v1/tags") return { data: { items: [] } };
  return homeAPI(request);
};
before(() => fixture.start(api));
after(() => fixture.close());

async function checkTheme(button: Locator, dark: boolean) {
  assert.deepEqual(await button.evaluate(el => ({
    dark: document.documentElement.classList.contains("dark"),
    stored: localStorage.getItem("mcmods-theme"),
    pressed: el.getAttribute("aria-pressed"),
  })), { dark, stored: dark ? "dark" : "light", pressed: String(dark) });
}

async function checkReveal(button: Locator, dark: boolean, x: number, y: number) {
  const page = button.page();
  const sample = await page.waitForFunction(() => {
    const root = document.documentElement;
    const effect = document.getAnimations().find(a =>
      a.effect instanceof KeyframeEffect && a.effect.pseudoElement === "::view-transition-new(root)")?.effect;
    if (!(effect instanceof KeyframeEffect)) return;
    const layers = ["::view-transition-old(root)", "::view-transition-new(root)"].map(name => {
      const css = getComputedStyle(root, name);
      return [css.animationName, css.mixBlendMode, css.zIndex];
    });
    const { duration, easing } = effect.getTiming();
    return { layers, duration, easing, active: root.dataset.themeTransition,
      clips: effect.getKeyframes().map(frame => String(frame.clipPath)) };
  });
  const { layers, duration, easing, active, clips } = (await sample.jsonValue())!;
  assert.equal(active, "active");
  assert.deepEqual(layers, [["none", "normal", "0"], ["none", "normal", "1"]]);
  assert.equal(duration, 420);
  assert.equal(easing, "cubic-bezier(0.22, 1, 0.36, 1)");
  const { width, height } = page.viewportSize()!;
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  assert.equal(clips.length, 2);
  for (const [index, clip] of clips.entries()) {
    const match = /^circle\(([\d.]+)px at ([\d.]+)px ([\d.]+)px\)$/.exec(clip);
    assert(match, clip);
    assert(Math.abs(Number(match[1]) - (index ? radius : 0)) < .05, clip);
    assert(Math.abs(Number(match[2]) - x) < .05 && Math.abs(Number(match[3]) - y) < .05, clip);
  }
  await checkTheme(button, dark);
  assert.equal(await button.locator("svg").evaluate(icon => getComputedStyle(icon).animationName),
    dark ? "ui-sun-in" : "ui-moon-in");
}

async function settled(page: Page) {
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-theme-transition") &&
    !document.documentElement.matches(":active-view-transition") &&
    !document.getAnimations().some(a => a.effect instanceof KeyframeEffect && a.effect.pseudoElement?.startsWith("::view-transition")));
}

for (const [path, width, height, locale] of [
  ["/", 1440, 900, "en-US"], ["/mods", 1280, 800, "zh-CN"], ["/admin", 1440, 900, "en-US"],
  ["/", 390, 844, "zh-CN"], ["/admin", 390, 844, "en-US"],
] as const) {
  test(`Theme reveal, keyboard focus, rapid input and motion fallbacks on ${path} at ${width}px`, async () => {
    const mobile = width === 390;
    const { page, close } = await fixture.page(api, {
      locale, colorScheme: "light", reducedMotion: "no-preference", ...(mobile ? phone : { viewport: { width, height } }),
    });
    try {
      await page.route("**/api/v1/realtime/events", async route => {
        if (route.request().method() === "OPTIONS") return route.fallback();
        await page.waitForEvent("close", { timeout: 0 });
      });
      await page.goto(fixture.origin + path);
      await page.locator(path === "/admin" ? ".admin-brand" : ".site-header .account-trigger").waitFor();
      if (mobile) await page.locator(path === "/admin" ? ".admin-brand button" : ".site-header details summary").tap();
      const button = page.getByRole("button", { name: locale === "zh-CN" ? "切换主题" : "Toggle theme", exact: true });
      await button.click({ trial: true });
      await assertViewport(page, width);
      await checkMotionCSS(page);
      const stats = await page.evaluateHandle(() => {
        const counts = { starts: 0, skips: 0, changes: [] as string[] };
        const start = document.startViewTransition.bind(document);
        document.startViewTransition = options => {
          counts.starts++;
          const transition = start(options);
          const skip = transition.skipTransition.bind(transition);
          transition.skipTransition = () => { counts.skips++; skip(); };
          return transition;
        };
        window.addEventListener("mcmods-theme-change", () => counts.changes.push(localStorage.getItem("mcmods-theme")!));
        return counts;
      });
      const box = (await button.boundingBox())!;
      const x = Math.round(box.x + 9), y = Math.round(box.y + 12);
      // Real pointer coordinates exercise hit testing while the root snapshot is on top.
      const click = () => mobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
      await click();
      await checkReveal(button, true, x, y);
      await settled(page);
      await tabReachable(button);
      for (const key of ["Enter", "Space"]) {
        await page.keyboard.press(key);
        await checkReveal(button, key === "Space", box.x + box.width / 2, box.y + box.height / 2);
        await settled(page);
        await checkFocusRing(button);
      }

      await click();
      await checkReveal(button, false, x, y);
      await click();
      await click();
      await settled(page);
      await checkTheme(button, false);
      assert.deepEqual(await stats.jsonValue(), { starts: 6, skips: 2,
        changes: ["dark", "light", "dark", "light", "dark", "light"] });

      // Changing the OS setting during a reveal also cancels the root WAAPI effect.
      await click();
      await checkReveal(button, true, x, y);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await settled(page);
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
      await click();
      await checkTheme(button, false);
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
      assert.equal((await stats.jsonValue()).starts, 7);

      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.evaluate(() => Object.defineProperty(document, "startViewTransition", { value: undefined }));
      // Restoring motion replays the native drawer entrance. Wait for the actual button.
      if (mobile) await button.tap();
      else await button.click();
      await checkTheme(button, true);
      assert.equal(await page.locator("html[data-theme-transition]").count(), 0);
      await settled(page);
    } finally { await close(); }
  });
}

for (const path of ["/login", "/404"]) {
  test(`The live sky advances during the root reveal and reverses on ${path}`, async () => {
    const { page, close } = await fixture.page(api, {
      role: "guest", colorScheme: "light", reducedMotion: "no-preference",
      expectedFailures: [
        { method: "GET", path: "/api/v1/auth/me", status: 401, count: 1 },
        ...(path === "/404" ? [{ method: "GET", path, status: 404, count: 1 }] : []),
      ],
    });
    try {
      await page.goto(fixture.origin + path);
      const scene = page.locator(path === "/login" ? "canvas[data-mc-scene]" : "canvas[data-nf=stage]");
      await page.locator("main canvas[data-active=true][data-night='0']").waitFor();
      if (path === "/login") {
        await page.locator("#auth-password").fill("test-only");
        await page.locator('button[aria-controls="auth-password"]').click();
        await page.locator("canvas[data-privacy='1'][data-eyes-closed=true]").waitFor();
      }
      const button = page.getByRole("button", { name: "Toggle theme", exact: true });
      await button.click();
      await page.waitForFunction(() => document.documentElement.dataset.themeTransition === "active" &&
        Number(document.querySelector("main canvas")?.getAttribute("data-night")) > 0);
      await settled(page);
      const phase = Number(await scene.getAttribute("data-night"));
      assert(phase > 0 && phase < 1);
      await button.click();
      await page.locator("main canvas[data-active=true][data-night='0']").waitFor();
      await settled(page);
      await checkTheme(button, false);
      if (path === "/login") {
        assert.equal(await scene.getAttribute("data-privacy"), "1");
        assert.equal(await scene.getAttribute("data-eyes-closed"), "true");
      }
    } finally { await close(); }
  });
}
