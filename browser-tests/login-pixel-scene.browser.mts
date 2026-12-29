import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { exchanges, createChatPicker, chatAct } from "../app/_components/login-scene/conversation.mjs";
import { sceneLayout } from "../app/_components/login-scene/scene.mjs";
import { skyOrbit } from "../app/_components/login-scene/sky.mjs";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { oauthProviders } from "../app/_lib/oauth-navigation.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import {
  batchCanvasIntersections, checkDirt, checkFocusRing, checkMotionCSS, checkRounded,
  checkSystemOrbit, clientNavigate, homeAPI, verifyUnmount, watchNightEntry, watchSceneRequests,
} from "./scene-checks.mts";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone, tabReachable } from "./viewport.mts";

const fixture = new ProductionBrowserFixture();
const api: APIHandler = request => {
  const { path } = request;
  if (path === "/api/v1/site/config") return { data: { revision: 1, siteName: "MCMods", logoUrl: "" } };
  if (path === "/api/v1/auth/oauth/providers") return { data: { providers: oauthProviders.map(p => p.key) } };
  return homeAPI(request);
};
before(() => fixture.start(api));
after(() => fixture.close());

const scene = "main canvas[data-scene-mood]";
const account = "main input[name=username]";
const reveal = 'button[aria-controls="auth-password"]';

async function capture(page: Page, name: string) {
  const directory = process.env.MCMODS_UPGRADE_SCREENSHOTS || process.env.MCMODS_INTEGRATION_SCREENSHOTS || process.env.MCMODS_LOGIN_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  // Include the whole registration form, without cropping it at the fold.
  const clip = await page.locator("main").evaluate(el => ({
    x: 0, y: 0, width: el.clientWidth, height: Math.ceil(el.getBoundingClientRect().bottom),
  }));
  await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled", caret: "hide", scale: "css",
    ...(name.includes("register") ? { fullPage: true, clip } : {}) });
}

function watchImages(page: Page) {
  const images: string[] = [];
  page.on("request", request => { if (request.resourceType() === "image") images.push(request.url()); });
  return images;
}

async function pose(page: Page) {
  return page.locator(scene).evaluate(node => {
    const d = (node as HTMLCanvasElement).dataset;
    return { mood: d.sceneMood, active: d.active === "true", closed: d.eyesClosed === "true",
      x: Number(d.gazeX), y: Number(d.gazeY), privacy: Number(d.privacy), lean: Number(d.lean),
      clock: Number(d.cloudClock), night: Number(d.night) };
  });
}

async function settle(page: Page, attributes: string) {
  await page.locator(scene + attributes).waitFor();
  return pose(page);
}

async function openLogin(page: Page, query = "") {
  const images = watchImages(page);
  await page.goto(fixture.origin + "/login" + query);
  await page.locator(".oauth-trigger").first().waitFor();
  await page.locator(scene + "[data-cloud-clock]").waitFor();
  assert.equal(await page.locator("header.site-header, footer").count(), 2);
  assert.equal(await page.locator("main [data-mc-hero] a, main iframe, main [data-mc-theme]").count(), 0);
  return images;
}

// Sample the rendered sky behind each line of DOM text. A computed CSS
// background alone would measure the page underneath the opaque canvas.
async function checkLayout(page: Page, width: number, register = false) {
  await assertViewport(page, width);
  const stacked = width < 1024;
  await page.locator(scene + '[data-layout-mode="' + (stacked ? "stacked" : "wide") + '"]').waitFor();
  await page.waitForFunction(() => !document.querySelector("main :active"));
  const result = await page.locator(scene).evaluate(async (element, stacked) => {
    const canvas = element as HTMLCanvasElement;
    const stage = canvas.closest("main")!;
    // Measure the resting hit boxes after :active's temporary press scale.
    await Promise.allSettled(stage.getAnimations({ subtree: true })
      .filter(a => a instanceof CSSTransition).map(a => a.finished));
    const main = stage.getBoundingClientRect();
    const rect = canvas.getBoundingClientRect();
    const card = stage.querySelector("[data-login-card]")!;
    const panel = card.getBoundingClientRect();
    const hero = stage.querySelector("[data-login-hero]")!;
    const copy = hero.getBoundingClientRect();
    const header = document.querySelector(".site-header")!.getBoundingClientRect();
    const style = getComputedStyle(canvas);
    const scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
    const ctx = canvas.getContext("2d")!;
    const linear = Array.from({ length: 256 }, (_, i) => {
      const c = i / 255;
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
    });
    const luminance = (r: number, g: number, b: number) => .2126 * linear[r] + .7152 * linear[g] + .0722 * linear[b];
    let minimum = Infinity;
    for (const el of hero.querySelectorAll("span,h1,p")) {
      const [r, g, b] = getComputedStyle(el).color.match(/\d+/g)!.map(Number);
      const front = luminance(r, g, b);
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const box of range.getClientRects()) {
        if (!box.width || !box.height) continue;
        const { data } = ctx.getImageData((box.left - rect.left) * scaleX, (box.top - rect.top) * scaleY,
          box.width * scaleX, box.height * scaleY);
        for (let i = 0; i < data.length; i += 4) {
          const back = luminance(data[i], data[i + 1], data[i + 2]);
          minimum = Math.min(minimum, (Math.max(front, back) + .05) / (Math.min(front, back) + .05));
        }
      }
    }
    const invalidTargets = [...stage.querySelectorAll("input,select,button,.oauth-trigger")].flatMap(el => {
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) return [];
      const clipped = card.contains(el) && (box.left < panel.left || box.right > panel.right ||
        box.top < panel.top || box.bottom > panel.bottom);
      return clipped || (stacked && Math.min(box.height, box.width) < 44) ? [el.outerHTML.slice(0, 74)] : [];
    });
    return {
      edge: rect.x === 0 && rect.width === innerWidth && rect.y === main.y && rect.height === main.height &&
        Math.abs(main.top + scrollY - header.bottom) < 1 && main.bottom >= innerHeight - 1,
      style: [style.pointerEvents, style.borderRadius, style.borderWidth, canvas.getAttribute("aria-hidden")],
      clear: stacked ? panel.top - copy.bottom > Math.min(.4 * rect.width, 180) : panel.left > copy.right,
      inside: panel.bottom + 4 <= main.bottom && panel.top > main.top && panel.right < main.right &&
        panel.left > 0 && card.scrollWidth <= card.clientWidth && card.scrollHeight <= card.clientHeight,
      height: panel.height, minimum, invalidTargets,
    };
  }, stacked);
  assert.ok(result.edge && result.clear && result.inside, JSON.stringify(result));
  assert.deepEqual(result.style, ["none", "0px", "0px", "true"]);
  assert.deepEqual(result.invalidTargets, []);
  assert.ok(result.minimum >= 4.5, "Minimum contrast against canvas " + result.minimum);
  assert.equal(await page.locator("main canvas").count(), 1);
  assert.equal(await page.locator("main img, main image, main header").count(), 0);
  assert.equal(await page.locator("main .oauth-trigger").count(), oauthProviders.length);
  await checkRounded(page.locator("[data-mc-panel]"), 16);
  await checkRounded(page.locator("main button[type=submit], .mc-pause, main .button-secondary, main .choice-tabs button"));
  await checkRounded(page.locator("main .oauth-trigger"), 12);
  if (register) assert.ok(result.height > 640);
  else if (!stacked) assert.ok(result.height + 8 < page.viewportSize()!.height);
  for (const item of await page.locator("main :is(label, input, [role=tab], button[type=submit], .button-secondary, .mc-pause, .text-xs):visible").all()) {
    const value = await contrast(item);
    assert.ok(value.ratio >= 4.5, JSON.stringify(value));
  }
}

async function checkSubsoil(page: Page) {
  const viewport = page.viewportSize()!;
  const header = await page.locator(".site-header").evaluate(el => el.getBoundingClientRect().height);
  const { height } = sceneLayout(viewport.width, viewport.height - header);
  await checkDirt(page.locator(scene), height + 8);
}

const sizes = [[1024, 768], [320, 568], [852, 393], [1920, 1080], [1440, 900], [1280, 800], [1280, 720], [768, 1024], [390, 844]];
for (const [width, height] of sizes) for (const locale of ["zh-CN", "en-US"]) {
  test(`Full-bleed login and registration · ${locale} ${width}×${height}`, async () => {
    const touch = width < 1024;
    const { page, close } = await fixture.page(api, {
      ...(touch ? phone : {}), viewport: { width, height }, role: "guest", locale, colorScheme: "light", reducedMotion: "reduce",
    });
    try {
      const images = await openLogin(page);
      const cn = locale === "zh-CN";
      const name = width === 1440 ? "idle-1440" : width === 768 ? "tablet-768" :
        width === 390 ? "mobile-390" : `idle-${width}x${height}`;
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const dark = colorScheme === "dark";
        await settle(page, `[data-scene-mood=idle][data-active=false][data-night="${Number(dark)}"]`);
        assert.equal(await page.locator("html").evaluate(el => el.classList.contains("dark")), dark);
        await checkLayout(page, width);
        if (width === 390) await checkSubsoil(page);
        if (cn && (width === 1440 || width === 390 || (!dark && width === 1280 && height === 720))) {
          await page.emulateMedia({ reducedMotion:"no-preference" });
          await settle(page, "[data-active=true]");
          await capture(page, "login-" + (dark ? "night-" : "day-") + name);
          await page.emulateMedia({ reducedMotion:"reduce" });
          await settle(page, "[data-active=false]");
        }
      }
      await checkMotionCSS(page);
      await page.emulateMedia({ colorScheme: "light" });
      await settle(page, '[data-night="0"]');
      await page.getByRole("tablist").first().getByRole("tab").last().click();
      await page.locator('input[autocomplete="new-password"]').waitFor();
      await checkLayout(page, width, true);
      if (cn && width === 1440) await capture(page, "login-day-register-1440");
      if (cn && [1440, 768, 390].includes(width)) {
        await checkSubsoil(page);
        await page.emulateMedia({ colorScheme: "dark" });
        await settle(page, '[data-night="1"]');
        await checkLayout(page, width, true);
        await checkSubsoil(page);
      }
      if (touch) {
        await page.locator(reveal).tap();
        await settle(page, '[data-scene-mood=shy][data-privacy="1"][data-eyes-closed=true]');
        await page.locator(reveal).tap();
        await settle(page, '[data-privacy="0"]');
      }
      assert.deepEqual(images, []);
    } finally { await close(); }
  });
}

// Look for the two long emissive strokes, independently of pose telemetry.
// Ignore the small drifting particles and the bright inset pupils.
async function purpleEyes(page: Page) {
  return page.locator(scene).evaluate(node => {
    const c = node as HTMLCanvasElement;
    const top = c.getBoundingClientRect().top;
    const { data, width, height } = c.getContext("2d")!.getImageData(300, 388 - top, 230, 168);
    const columns = new Set<number>();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] > 195 && data[i + 1] < 165 && data[i + 2] > 220) columns.add(x);
    }
    let count = 0, run = 0;
    for (let x = 0; x < width; x++) {
      run = columns.has(x) ? run + 1 : 0;
      if (run === 12) count++;
    }
    return count;
  });
}

test("Nine gaze positions, 300 ms peek, immediate privacy, 420 ms turn and reversible 4500 ms orbit", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", viewport: { width: 1440, height: 900 },
    locale: "zh-CN", colorScheme: "light" });
  try {
    // Drive Chrome's RAF in known increments, including the frames between endpoints.
    const start = new Date("2026-01-01T12:00:00Z");
    await page.clock.install({ time: start });
    const images = await openLogin(page);
    await page.clock.pauseAt(new Date(+start + 60_000));
    const step = async (ms: number) => { await page.clock.runFor(ms); return pose(page); };
    const password = page.locator("#auth-password");
    const eye = page.locator(reveal);
    const theme = page.locator("header button[aria-pressed]:visible");
    const login = page.locator(account);
    const sample = "only-a-test";

    for (const [x, y] of [[0,-1], [1,-1], [1,0], [1,1], [0,1], [-1,1], [-1,0], [-1,-1], [0,0]]) {
      await page.mouse.move(472 + x * 445, 542 + y * 334);
      const idle = await step(352);
      assert.equal(idle.mood, "idle");
      assert(Math.abs(idle.x - x) < .08 && Math.abs(idle.y - y) < .08, JSON.stringify(idle));
    }
    // Start the interaction outside the natural blink interval.
    await step(1088);
    assert.equal(await purpleEyes(page), 2);
    await login.fill("VoxelCat");
    await page.mouse.move(12, 80);
    const leaning = await step(128);
    assert(leaning.lean > .65 && leaning.lean < .9);
    const peek = await step(224);
    assert.equal(peek.mood, "peeking");
    assert(peek.lean === 1 && peek.x > .95 && peek.y < 0);
    await capture(page, "login-day-peeking-1440");
    assert.equal(await page.locator("[data-mc-panel] input[data-mc-secret]").count(), 1);
    assert.equal(await eye.getAttribute("data-mc-reveal"), "true");
    await password.fill(sample);
    const masked = await step(256);
    assert.equal(await password.getAttribute("type"), "password");
    assert(masked.mood === "peeking" && masked.lean === 1 && masked.y > peek.y + .12);
    await eye.click();
    const first = await pose(page);
    assert.equal(await password.getAttribute("type"), "text");
    assert(first.mood === "shy" && first.closed && first.privacy === 0);
    const midway = await step(192);
    assert(midway.closed && midway.privacy > .35 && midway.privacy < .55);
    await eye.click();
    assert.equal((await pose(page)).privacy, midway.privacy);
    const returning = await step(64);
    assert(returning.closed && returning.privacy < midway.privacy && returning.privacy > .1);
    await eye.click();
    assert.equal((await pose(page)).privacy, returning.privacy);
    await page.mouse.move(702, 394);
    const shy = await step(448);
    assert(shy.closed && shy.privacy === 1 && shy.mood === "shy");
    assert.equal(await purpleEyes(page), 0);
    await capture(page, "login-day-shy-1440");
    await login.focus();
    await page.mouse.move(41, 23);
    await login.blur();
    const blurred = await step(320);
    assert(blurred.closed && blurred.mood === "shy" && blurred.privacy === 1);
    assert.equal(blurred.x, shy.x);
    assert.equal(blurred.y, shy.y);

    // Reverse before sunset, preserving the instantaneous position and the wind clock.
    await theme.click();
    const half = await step(1856);
    assert(half.night > .39 && half.night < .44);
    await theme.click();
    const reverse = await step(480);
    assert(reverse.night > .26 && reverse.night < .34 && reverse.clock > half.clock);
    assert.equal((await step(1590)).night, 0);
    for (const target of [1, 0]) {
      const before = await pose(page);
      await theme.click();
      await page.mouse.move(804, 542);
      const during = await step(1800);
      assert(Math.abs(during.night - (target ? .4 : .6)) < .02);
      assert(Math.abs(during.clock - before.clock - 1800) < 50);
      const color = await page.locator(scene).evaluate(el =>
        [...(el as HTMLCanvasElement).getContext("2d")!.getImageData(672, 369, 1, 1).data]);
      if (target) assert(color[0] > 225 && color[1] > 110 && color[2] < 183, String(color));
      const late = await step(2500);
      assert(late.night > 0 && late.night < 1);
      const after = await step(256);
      for (const frame of [during, late, after]) {
        assert.equal(frame.mood, before.mood);
        assert.equal(frame.privacy, before.privacy);
        assert.equal(frame.lean, before.lean);
        assert.equal(frame.closed, target === 1);
      }
      assert.equal(after.night, target);
      assert.equal(await login.inputValue(), "VoxelCat");
      assert.equal(await password.inputValue(), sample);
      assert.equal(await password.getAttribute("type"), target ? "text" : "password");
      assert(!(await page.locator(scene).evaluate(n => n.outerHTML)).includes(sample));
      assert(!await page.evaluate(value => JSON.stringify(localStorage).includes(value), sample));
      if (target) {
        await capture(page, "login-night-shy-1440");
        await eye.click();
        const back = await step(256);
        assert(back.closed && back.privacy > .1 && back.privacy < .5);
        const almost = await step(128);
        assert(almost.privacy <= .1 && !almost.closed);
        const remasked = await step(128);
        assert(remasked.mood === "peeking" && remasked.lean === 1 && remasked.privacy === 0);
      }
    }
    await eye.blur();
    const straightening = await step(128);
    assert(straightening.lean > 0 && straightening.lean < .35);
    const idle = await step(224);
    assert(idle.mood === "idle" && idle.lean === 0 && Math.abs(idle.x) < .05);
    assert.deepEqual(images, []);
  } finally { await close(); }
});

async function frozen(page: Page) {
  const paused = await settle(page, "[data-active=false]");
  await page.evaluate(() => new Promise<void>(resolve => {
    let remaining = 8;
    function next() { if (--remaining) requestAnimationFrame(next); else resolve(); }
    requestAnimationFrame(next);
  }));
  assert.deepEqual(await pose(page), paused);
}

test("Pause, tab visibility, intersection, forced colors, keyboard and reduced-motion privacy", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", viewport: { width: 1280, height: 800 } });
  try {
    const images = await openLogin(page, "?method=emailCode");
    const canvas = page.locator(scene);
    const pause = page.getByRole("button", { name: "Pause scene animation" });
    await settle(page, "[data-active=true]");
    await page.mouse.move(8, 8);
    assert.equal(await pause.evaluate(el => getComputedStyle(el).opacity), "0");
    await page.mouse.move(320, 441);
    await page.waitForFunction(() => getComputedStyle(document.querySelector("main canvas + button")!).opacity === "1");
    await page.mouse.move(8, 8);
    await tabReachable(pause);
    await page.waitForFunction(() => getComputedStyle(document.activeElement!).opacity === "1");
    await page.emulateMedia({ forcedColors: "active" });
    await checkFocusRing(pause);
    await page.emulateMedia({ forcedColors: "none" });
    await page.keyboard.press("Space");
    await frozen(page);
    await page.locator("input[name=email]").focus();
    await page.keyboard.press("Tab");
    assert(await page.locator("#auth-code").evaluate(el => el === document.activeElement));
    assert.equal((await pose(page)).lean, 1);
    for (const selector of [".button-secondary", "button[type=submit]", ".oauth-trigger"]) {
      await page.keyboard.press("Tab");
      await checkFocusRing(page.locator("main " + selector).first());
    }
    const mode = page.locator("main .choice-tabs [aria-selected=true]").first();
    await tabReachable(mode);
    await checkFocusRing(mode);
    await page.getByRole("button", { name: "Resume scene animation" }).click();
    const resumed = await settle(page, "[data-active=true]");
    await page.waitForFunction(c => Number(document.querySelector<HTMLElement>("main canvas")!.dataset.cloudClock) > c, resumed.clock);
    // Headless Chrome keeps parallel tabs visible. Drive the visibility API
    // while RAF is still available to detect an accidental background loop.
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await frozen(page);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await settle(page, "[data-active=true]");
    await canvas.evaluate(el => { el.style.transform = "translateY(200vh)"; });
    await frozen(page);
    await canvas.evaluate(el => { el.style.removeProperty("transform"); });
    await settle(page, "[data-active=true]");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await frozen(page);
    assert.equal(await pause.isVisible(), false);
    await page.getByRole("tab", { name: "Register" }).click();
    await page.locator('input[autocomplete="new-password"]').waitFor();
    await page.mouse.move(1000, 700);
    assert.equal((await pose(page)).x, 0);
    for (const name of ["username", "email", "code", "country", "locale", "password"]) {
      await page.locator(`main [name="${name}"]`).focus();
      const input = await pose(page);
      assert(input.mood === "peeking" && input.lean === 1);
    }
    await page.keyboard.press("Tab");
    const group = page.locator(".focus-group:has(#auth-password)");
    assert.deepEqual(await group.evaluate(el => {
      const outer = getComputedStyle(el);
      const focused = document.activeElement!;
      return [outer.outlineStyle, outer.outlineWidth, outer.outlineOffset, focused.getAttribute("aria-controls"),
        getComputedStyle(focused).outlineStyle];
    }), ["solid", "2px", "2px", "auth-password", "none"]);
    await page.keyboard.press("Space");
    const shy = await pose(page);
    assert(shy.closed && shy.mood === "shy" && shy.privacy === 1);
    await page.emulateMedia({ colorScheme: "dark" });
    await settle(page, '[data-night="1"][data-privacy="1"]');
    await frozen(page);
    await page.keyboard.press("Space");
    assert.equal((await pose(page)).privacy, 0);
    await page.keyboard.press("Space");
    assert.equal(await page.locator("#auth-password").getAttribute("type"), "text");
    await page.getByRole("tab", { name: "Log in", exact: true }).click();
    // Both forms use #auth-password. The URL can change before React replaces the registration form.
    const loginPassword = page.locator('#auth-password[autocomplete="current-password"]');
    await loginPassword.waitFor();
    const idle = await pose(page);
    assert.equal(idle.mood, "idle");
    assert.equal(idle.privacy, 0);
    assert.equal(idle.lean, 0);
    assert.equal(await loginPassword.getAttribute("type"), "password");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await settle(page, "[data-active=true]");
    assert.deepEqual(images, []);
  } finally { await close(); }
});

for (const width of [1440, 390]) for (const saved of [false, true]) {
  test(`Login first frame is night · ${saved ? "saved dark on light OS" : "system dark"} · ${width}`, async t => {
    const { page, close } = await fixture.page(api, {
      ...(width === 390 ? phone : { viewport: { width, height: 900 } }),
      role: "guest", locale: "zh-CN", colorScheme: saved ? "light" : "dark", reducedMotion: "no-preference",
    });
    try {
      const firstFrame = await watchNightEntry(page, "data-mc-night", saved);
      await openLogin(page);
      t.diagnostic(`Login ${width} · first frame night sky ${(await firstFrame() * 100).toFixed(2)}%`);
      assert.equal((await pose(page)).night, 1);
      if (!saved) {
        await capture(page, "login-system-dark-entry-" + width);
        await checkSystemOrbit(page);
      }
    } finally { await close(); }
  });
}

async function checkDownwardPeek(page: Page) {
  await page.waitForFunction(() => Number(document.querySelector("main canvas")?.getAttribute("data-gaze-y")) > .7);
  const state = await settle(page, '[data-layout-mode="stacked"][data-scene-mood="peeking"]');
  assert(state.y > .35 && Math.abs(state.x) < .35, JSON.stringify(state));
  assert.equal(state.lean, 0);
  assert.equal(state.privacy, 0);
  return state;
}

test("Stacked controls look down with upright bodies at 390×844, including after a wide peek", async t => {
  const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale: "zh-CN", colorScheme: "light" });
  try {
    await openLogin(page);
    await page.locator(account).tap();
    const down = await checkDownwardPeek(page);
    t.diagnostic(`390×844 · gazeX ${down.x.toFixed(3)} · gazeY ${down.y.toFixed(3)} · lean ${down.lean}`);
    await capture(page, "mobile-login-focus-down-390");
    await page.setViewportSize({ width: 1280, height: 800 });
    const wide = await settle(page, '[data-layout-mode="wide"][data-lean="1"]');
    assert(wide.x > .85);
    await page.setViewportSize(phone.viewport);
    await checkDownwardPeek(page);
    await page.locator("#auth-password").tap();
    await checkDownwardPeek(page);
    await page.locator(reveal).tap();
    await settle(page, '[data-scene-mood="shy"][data-privacy="1"][data-eyes-closed=true]');
    await capture(page, "mobile-login-shy-390");
    await page.locator(reveal).tap();
    await settle(page, '[data-privacy="0"]');
    await page.emulateMedia({ reducedMotion: "reduce" });
    await settle(page, "[data-active=false]");
    await page.getByRole("tablist").first().getByRole("tab").last().tap();
    await page.locator('input[autocomplete="new-password"]').waitFor();
    for (const field of await page.locator("main form :is(input,select,button):visible").all()) {
      await field.focus();
      await checkDownwardPeek(page);
    }
    for (const picker of await page.locator('main form button[aria-haspopup="dialog"]').all()) {
      await picker.tap();
      const dialog = page.getByRole("dialog");
      await dialog.locator("input").first().focus();
      await checkDownwardPeek(page);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
  } finally { await close(); }
});

test("Touch preferences, breakpoint changes and portaled registration pickers preserve privacy", async () => {
  const { page, close } = await fixture.page(api, { ...phone, role: "guest", colorScheme: "light" });
  try {
    const images = await openLogin(page);
    const password = page.locator("#auth-password");
    page.setDefaultTimeout(12000);
    const settings = page.locator("header summary:visible");
    const theme = page.getByRole("button", { name: "Toggle theme" });
    await password.fill("unsubmitted-test");
    await checkDownwardPeek(page);
    await settings.tap();
    await theme.tap();
    await settle(page, '[data-night="1"][data-scene-mood=peeking][data-lean="0"]');
    await checkDownwardPeek(page);
    assert(await password.evaluate(el => el === document.activeElement));
    await settings.tap();
    await page.locator(reveal).tap();
    await settle(page, '[data-privacy="1"]');
    await settings.tap();
    await theme.tap();
    await settle(page, '[data-night="0"][data-privacy="1"]');
    await settings.tap();
    for (const width of [1023, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await checkLayout(page, width);
      const shy = await pose(page);
      assert(shy.mood === "shy" && shy.closed && shy.privacy === 1);
      assert.equal(await password.inputValue(), "unsubmitted-test");
    }
    await page.getByRole("tab", { name: "Register" }).tap();
    await page.locator('input[autocomplete="new-password"]').waitFor();
    assert.equal(await password.inputValue(), "");
    await page.locator(reveal).tap();
    await settle(page, '[data-privacy="1"]');
    const pickers = page.locator('main form button[aria-haspopup=dialog]');
    await pickers.nth(2).waitFor();
    assert.equal(await pickers.count(), 3);
    for (const picker of await pickers.all()) {
      await picker.tap();
      const dialog = page.getByRole("dialog");
      await dialog.locator("input").first().focus();
      assert.equal((await pose(page)).mood, "shy");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal((await pose(page)).privacy, 1);
    }
    assert.deepEqual(images, []);
  } finally { await close(); }
});

test("All eight localized headings, controls and scene labels in both palettes", { timeout: 60_000 }, async () => {
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale, colorScheme: "light" });
    try {
      const images = await openLogin(page);
      const pause = page.getByRole("button", { name: readMessage(ownMessages, "login.pauseScene")!, exact: true });
      await pause.tap();
      await page.getByRole("button", { name: readMessage(ownMessages, "login.resumeScene")!, exact: true }).waitFor();
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await settle(page, `[data-night="${Number(colorScheme === "dark")}"]`);
          await checkLayout(page, width);
          const modes = page.getByRole("tablist").first().getByRole("tab");
          await modes.last().click();
          await page.getByRole("heading", { name: readMessage(ownMessages, "login.createAccount")!, exact: true }).waitFor();
          await checkLayout(page, width, true);
          await modes.first().click();
          await page.locator('input[autocomplete="current-password"]').waitFor();
        }
      }
      assert.deepEqual(images, []);
    } finally { await close(); }
  }
});

const flow = "a".repeat(32);
const choice = (provider: string) => `/login?oauth=choose&provider=${provider}&flow=${flow}`;

test("Unbound providers offer distinct, localized create and link actions without a write", { timeout: 60_000 }, async () => {
  for (const [i, locale] of uiLocaleCodes.entries()) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    const { page, close } = await fixture.page(api, { role: "guest", locale, viewport: { width: 1440, height: 900 } });
    try {
      const provider = i === 0 ? "google" : oauthProviders[i % oauthProviders.length].key;
      const route = choice(provider);
      await page.goto(fixture.origin + route);
      const form = page.locator("main form");
      const create = form.getByRole("button", { name: readMessage(ownMessages, "oauth.create")!, exact: true });
      const existing = form.getByRole("link", { name: readMessage(ownMessages, "oauth.existing")!, exact: true });
      await create.waitFor();
      assert.equal(await form.locator("input").count(), 0);
      assert.equal(await create.getAttribute("type"), "submit");
      assert.equal(new URL((await existing.getAttribute("href"))!, page.url()).searchParams.get("next"), route);
      await page.locator(`main [data-provider="${provider}"]`).waitFor();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
        for (const action of [create, existing]) {
          assert(await action.locator("svg").count() >= 1);
          const hint = action.locator("#" + await action.getAttribute("aria-describedby"));
          assert((await hint.innerText()).trim().length > 0);
          assert((await contrast(action)).ratio >= 4.5 && (await contrast(hint)).ratio >= 4.5);
        }
        await page.setViewportSize(phone.viewport);
        await assertViewport(page);
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      await create.focus();
      await page.keyboard.press("Tab");
      assert(await existing.evaluate(node => node === document.activeElement && getComputedStyle(node).outlineWidth === "2px"));
    } finally { await close(); }
  }
});

test("Linking returns the signed-in user to the same flow for site password confirmation", async () => {
  const user = { id: "test048u1", username: "Reader", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 };
  const writes: string[] = [];
  const { page, close } = await fixture.page(request => {
    if (request.method === "POST" && request.path.startsWith("/api/v1/auth/")) writes.push(request.path);
    if (request.path === "/api/v1/auth/login") return { data: { user } };
    if (request.path === "/api/v1/auth/me" && writes.length) return { data: user };
    return api(request);
  }, { role: "guest" });
  try {
    const callback = fixture.origin + choice("google");
    await page.goto(callback);
    await page.getByRole("link", { name: "Link to an existing account" }).click();
    await page.locator("main input[name=username]").fill("Reader");
    await page.locator("#auth-password").fill("test-sign-in");
    await page.locator("main form button[type=submit]").click();
    await page.waitForURL(callback);
    const password = page.locator("#oauth-password");
    await password.waitFor();
    assert.equal(await password.getAttribute("autocomplete"), "current-password");
    assert.equal(await password.inputValue(), "");
    await page.getByRole("button", { name: "Confirm connection" }).click();
    assert(await password.evaluate(input => input.matches(":required:invalid")));
    assert.deepEqual(writes, ["/api/v1/auth/login"]);
  } finally { await close(); }
});

test("The original 90 exchanges rotate by time of day even with denied storage", async () => {
  assert.deepEqual(["any", "day", "night"].map(when => exchanges.filter(item => item.when === when).length), [36, 27, 27]);
  const blocked = () => { throw new Error("storage disabled"); };
  for (const store of [null, { getItem: blocked, setItem: blocked }]) {
    const choose = createChatPicker(store);
    let last = -1;
    for (const side of [0, 1, 0, 1]) {
      const played = new Set<number>();
      for (let i = 0; i < 100; i++) {
        const id = choose(side);
        assert.notEqual(id, last);
        assert(["any", side ? "night" : "day"].includes(exchanges[id].when));
        const [a, b] = exchanges[id].who;
        assert(chatAct({ pair: id, elapsed: 1350 }, a)!.speaking > .9);
        assert(chatAct({ pair: id, elapsed: 3460 }, b)!.speaking > .9);
        played.add(id);
        last = id;
      }
      assert.equal(played.size, 63);
    }
  }
  for (const locale of uiLocaleCodes) {
    const messages = (await loadLocaleDictionary(locale)).ownMessages;
    for (let i = 0; i < exchanges.length; i++) {
      const lines = readMessage(messages, "loginDialogue." + i)!.split(" / ");
      assert.equal(lines.length, 2);
      if (locale === "zh-CN") assert.deepEqual(lines, exchanges[i].text);
    }
  }
});

test("Real canvas oak, skeleton shade, grass block, leather cap, four feet and cloud motion", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  try {
    const verify = watchSceneRequests(page);
    await openLogin(page);
    const L = sceneLayout(1440, 900 - await page.locator("header.site-header").evaluate(el => el.getBoundingClientRect().height));
    // Model-space windows are projected to physical pixels; count the actual painted materials.
    assert(L.oakEnd > L.x + 360 * L.s && L.oakEnd < L.x + 465 * L.s);
    const colors = await page.locator(scene).evaluate((el, { x, y, s, height, oakEnd, crownBase }) => {
      const ctx = (el as HTMLCanvasElement).getContext("2d")!;
      function count(left: number, top: number, width: number, h: number, match: (r: number, g: number, b: number) => boolean) {
        const data = ctx.getImageData(left, top, width, h).data;
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (match(data[i], data[i+1], data[i+2])) n++;
        return n / (data.length / 4);
      }
      const green = (r: number, g: number, b: number) => g > 92 && g > r * 1.2 && g > b * 1.35;
      const wood = (r: number, g: number, b: number) => r > 80 && r > 1.25 * g && g > 1.18 * b;
      const at = (cx: number, cy: number, w: number, h: number, match: typeof green) =>
        count(x + cx * s, y + cy * s, w * s, h * s, match);
      return {
        leaves: count(10, crownBase - 110, oakEnd - 20, 86, green),
        shade: count(95, .87 * height, 130, 18, (r,g,b) => r < 80 && g < 115 && b < 105),
        bone: at(251, 270, 75, 73, (r,g,b) => b > r + 15 && g > 105 && r > 90),
        block: at(535, 368, 57, 50, wood),
        grass: at(535, 316, 57, 43, green),
        leather: at(790, 216, 90, 49, wood),
        face: at(800, 268, 60, 44, green),
        feet: [1064,1134].map(cx => at(cx, 611, 36, 40, green)),
      };
    }, L);
    for (const ratio of Object.values(colors).flat()) assert(ratio > .24, JSON.stringify(colors));
    await verify(true);
    const noon = skyOrbit(0, false), dusk = skyOrbit(.5, false), night = skyOrbit(1, false);
    assert(dusk.sunX < noon.sunX && dusk.sunY > .65 && dusk.moonY > .65 && night.moonY < .25);
    const cloud = () => page.locator(scene).evaluate(el => {
      const ctx = (el as HTMLCanvasElement).getContext("2d")!;
      return [...ctx.getImageData(415, 111, 300, 1).data].findIndex((r, i) => i % 4 === 0 && r > 191);
    });
    const previous = await cloud();
    await page.waitForTimeout(450);
    assert(previous >= 0 && await cloud() > previous);
  } finally { await close(); }
});

test("Idle chat, storage denial, focus, multi-secret OR logic, interruptions and sunset", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  try {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("Blocked", "SecurityError"); } });
    });
    const start = new Date("2026-01-01T12:00:00Z");
    await page.clock.install({ time: start });
    await openLogin(page);
    await page.clock.pauseAt(new Date(+start + 60_000));
    const step = async (ms: number) => { await page.clock.runFor(ms); return pose(page); };
    await page.mouse.move(474, 551);
    assert.equal((await step(4180)).mood, "idle");
    assert.equal((await step(300)).mood, "chat");
    await step(1152);
    await capture(page, "login-day-chat-1440");
    await page.mouse.move(450, 543);
    assert.equal((await step(224)).mood, "idle");
    assert.equal((await step(4580)).mood, "chat");
    await page.locator(account).focus();
    assert.equal((await step(64)).mood, "peeking");
    await page.keyboard.press("Tab");
    assert(await page.locator("#auth-password").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Tab");
    assert(await page.locator(reveal).evaluate(el => el === document.activeElement));
    await page.keyboard.press("Space");
    await step(480);
    await page.locator("[data-mc-panel]").evaluate(panel => {
      const input = document.createElement("input");
      input.dataset.mcSecret = "";
      input.id = "second-secret";
      input.type = "text";
      panel.append(input);
    });
    await page.locator(reveal).click();
    await page.locator(reveal).blur();
    const second = await step(480);
    assert(second.privacy === 1 && second.closed);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal((await step(640)).clock, second.clock);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal((await step(64)).privacy, 1);
    await page.locator("#second-secret").evaluate(input => input.remove());
    assert.equal((await step(480)).privacy, 0);
    assert.equal((await step(5000)).mood, "chat");
    await page.locator("header button[aria-pressed]:visible").click();
    assert.equal((await step(64)).mood, "idle");
    await step(1712);
    await capture(page, "login-day-sunset-1440");
    await page.getByRole("tablist").first().getByRole("tab").last().click();
    await page.locator('input[autocomplete="new-password"]').waitFor();
    const dusk = await step(64);
    assert(dusk.night > .38 && dusk.night < .43);
    await checkSubsoil(page);
  } finally { await close(); }
});

test("Login keeps drawing after batched offscreen and onscreen notifications", async () => {
  const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale: "zh-CN" });
  try {
    const check = await batchCanvasIntersections(page);
    await openLogin(page);
    await check(scene);
  } finally { await close(); }
});

test("Five consecutive login entries release the scene and its listeners", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", locale: "zh-CN" });
  try {
    await openLogin(page);
    for (let i = 0; i < 5; i++) {
      if (i) await clientNavigate(page, "/login");
      await settle(page, "[data-active=true]");
      await verifyUnmount(page, "main canvas[data-mc-scene]");
    }
  } finally { await close(); }
});

test("login and registration email codes use the UI language even when Chrome uses English", async () => {
  for (const purpose of ["login", "register"]) {
    const { page, close } = await fixture.page(request =>
      request.path === "/api/v1/auth/email-code"
        ? { data: { sent: true, expiresInSeconds: 600, resendAfterSeconds: 30 } }
        : api(request), { ...phone, role: "guest", locale: "en-US", reducedMotion: "reduce" });
    try {
      await page.context().addCookies([{ name: "mcmods-ui-locale", value: "ja-JP", url: fixture.origin }]);
      await openLogin(page, purpose === "login" ? "?method=emailCode" : "?mode=register");
      await page.locator("main input[name=email]").fill("reader@example.invalid");
      const sent = page.waitForRequest(req => req.url().endsWith("/api/v1/auth/email-code") && req.method() === "POST");
      await page.locator("#auth-code + button").tap();
      const request = await sent;
      assert.equal(request.postDataJSON().purpose, purpose);
      assert.equal(await request.headerValue("accept-language"), "ja-JP");
    } finally { await close(); }
  }
});

test("Native form submissions, email cooldown, validation, server failure, retry and next redirect", async () => {
  let sent = 0, registered = false;
  const writes: string[] = [];
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const user = { id:"test048u1", username:"Reader", roleCodes:[], permissionRules:[], permissionVersion:1, rbacVersion:1 };
  const { page, close } = await fixture.page(async request => {
    if (request.path === "/api/v1/auth/me" && registered) return { data:user };
    if (request.method === "POST" && request.path.startsWith("/api/v1/auth/")) writes.push(request.path);
    if (request.path === "/api/v1/auth/email-code") {
      if (++sent === 1) return { status:429, retryAfter:1, error:"Wait a moment", code:"RATE_LIMITED" };
      return { data:{ sent:true, expiresInSeconds:600, resendAfterSeconds:3 } };
    }
    if (request.path === "/api/v1/auth/email-login") return { status:400, code:"INVALID_EMAIL_CODE", error:"Invalid code" };
    if (request.path === "/api/v1/auth/register") {
      entered.resolve();
      await release.promise;
      if (writes.filter(path => path.endsWith("/register")).length === 1) {
        return { status:503, code:"AUTH_UNAVAILABLE", error:"Unavailable" };
      }
      registered = true;
      return { data:{ user } };
    }
    return api(request);
  }, { ...phone, role:"guest", locale:"en-US", reducedMotion:"reduce" });
  try {
    await openLogin(page, "?method=emailCode&next=%2F");
    const email = page.locator('main input[name=email]');
    const send = page.locator("#auth-code + button");
    const code = page.locator("#auth-code");
    const submit = page.locator("main form [type=submit]");
    await send.click();
    assert.equal(await email.getAttribute("aria-invalid"),"true");
    assert.equal(await email.getAttribute("autocomplete"),"email");
    await email.fill("scene@example.invalid");
    await send.click();
    await page.locator("main form [role=alert]").waitFor();
    assert(await send.isDisabled());
    await send.click();
    await page.locator("main form [role=status]").waitFor();
    assert(await send.isDisabled());
    assert.equal(sent,2);
    await code.fill("123456");
    await code.press("Enter");
    await page.locator('#auth-code[aria-invalid=true]').waitFor();
    assert.equal(await code.getAttribute("autocomplete"),"one-time-code");
    assert(await code.evaluate(el => document.activeElement === el));
    await page.getByRole("tab",{name:"Register"}).click();
    await page.locator('main input[name=username]').fill("Reader");
    await code.fill("234567");
    const password = page.locator('[data-mc-secret][autocomplete="new-password"]');
    await password.fill("short");
    await submit.click();
    await page.locator('[data-mc-secret][aria-invalid=true]').waitFor();
    await password.fill("valid-for-test");
    await password.press("Enter");
    await Promise.race([entered.promise, page.waitForTimeout(5000)]);
    assert(await submit.isDisabled());
    await page.locator("main form").evaluate(form => (form as HTMLFormElement).requestSubmit());
    release.resolve();
    await page.locator("main form [role=alert]").waitFor();
    assert.equal(writes.filter(path => path.endsWith("/register")).length,1);
    await page.setViewportSize({ width:320,height:340 });
    await page.locator("main form [role=alert]").evaluate(node => { node.textContent = "Long localized failure message. ".repeat(24); });
    await submit.scrollIntoViewIfNeeded();
    await assertViewport(page,320);
    assert(await submit.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    assert(await page.locator("[data-mc-panel]").evaluate(el => el.scrollHeight <= el.clientHeight + 1));
    assert.equal(await password.inputValue(),"valid-for-test");
    await submit.click();
    await page.waitForURL(fixture.origin + "/");
    assert(registered);
    assert.deepEqual(writes.map(path => path.split("/").pop()), ["email-code","email-code","email-login","register","register"]);
    assert(!await page.evaluate(() => /valid-for-test|234567|scene@example/.test(JSON.stringify(localStorage))));
  } finally { release.resolve(); await close(); }
});
