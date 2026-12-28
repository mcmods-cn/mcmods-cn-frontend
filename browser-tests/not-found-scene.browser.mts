import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { duration, plan } from "../app/_components/not-found-scene/motion.mjs";
import { layout } from "../app/_components/not-found-scene/scene.mjs";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone, tabReachable } from "./viewport.mts";
import {
  backgroundAndOffscreen, batchCanvasIntersections, checkDirt, checkFocusRing, checkMotionCSS,
  checkRounded, checkSystemOrbit, clientNavigate, homeAPI, verifyUnmount, watchNightEntry, watchSceneRequests,
} from "./scene-checks.mts";

const paths = ["/missing/nested/page", "/mods/does-not-exist-xyz/deep"];
const canvas = 'main canvas[data-nf="stage"]';
const pause = 'main [data-nf="pause"]';
const retry = 'main [data-nf="retry"]';
const ready = "main[data-nf-ready]";
const fixture = new ProductionBrowserFixture();
const api: APIHandler = request => {
  if (request.path === "/api/v1/site/config") return { data: { siteName: "MCMods", logoUrl: "", revision: 1 } };
  if (request.path === "/api/v1/public-links/lost00001") return { status: 404, error: "Missing" };
  if (request.path.startsWith("/api/v1/mods/test")) return { status: Number(request.path.slice(-3)), error: "Unavailable" };
  return homeAPI(request);
};
before(() => fixture.start(api));
after(() => fixture.close());

const failure = (path: string, count = 1, status = 404) => ({ method: "GET", path, status, count });
const guest = (count = 1) => failure("/api/v1/auth/me", count, 401);

async function capture(page: Page, name: string) {
  const directory = process.env.MCMODS_UPGRADE_SCREENSHOTS || process.env.MCMODS_INTEGRATION_SCREENSHOTS;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, "404-" + name + ".png"), animations: "disabled", scale: "css" });
}

async function pose(page: Page) {
  return page.locator(canvas).evaluate(node => ({
    time: Number(node.getAttribute("data-time")), phase: Number(node.getAttribute("data-night")),
    active: node.getAttribute("data-active") === "true",
  }));
}

async function direct(page: Page, path = paths[0]) {
  const response = await page.goto(fixture.origin + path);
  assert.equal(response?.status(), 404);
  assert.equal(response.request().redirectedFrom(), null);
  assert.equal(page.url(), fixture.origin + path);
  assert.match(response.headers()["content-type"], /text\/html/);
  return response;
}

for (const saved of [false, true]) {
  test(`404 first frame is night · ${saved ? "saved dark on light OS" : "system dark"} · 1440`, async t => {
    const { page, close } = await fixture.page(api, {
      viewport: { width: 1440, height: 900 }, role: "guest", locale: "zh-CN",
      colorScheme: saved ? "light" : "dark", reducedMotion: "no-preference",
      expectedFailures: [failure(paths[0]), guest()],
    });
    try {
      const firstFrame = await watchNightEntry(page, "data-nf-night", saved);
      await direct(page);
      t.diagnostic(`404 · first frame night sky ${(await firstFrame() * 100).toFixed(2)}%`);
      assert.equal((await pose(page)).phase, 1);
      if (!saved) {
        await capture(page, "system-dark-entry-1440");
        await checkSystemOrbit(page);
      }
    } finally { await close(); }
  });
}

test("Two direct 404 documents, no redirect, localized HTML, noindex, intact assets and route splitting", async t => {
  for (const [index, path] of paths.entries()) {
    const locale = index ? "fr-FR" : "zh-CN";
    const { page, close } = await fixture.page(api, { role: "guest", locale, expectedFailures: [failure(path), guest()] });
    try {
      const verify = watchSceneRequests(page);
      const resources: string[] = [];
      page.on("response", response => {
        if (response.status() === 200 && response.url().includes("/_next/static/")) resources.push(response.request().resourceType());
      });
      const response = await direct(page, path);
      const html = await response.text();
      const dict = (await loadLocaleDictionary(locale)).ownMessages;
      assert(html.includes('<html lang="' + locale + '"'));
      assert.match(html, /<meta name="robots" content="noindex/);
      assert.match(html, /<h1[^>]*>[^]*?404[^]*?<\/h1>/);
      assert(html.includes(readMessage(dict, "missingScene.description")!));
      assert.match(html, /<a[^>]*data-nf-home[^>]*href="\/"/);
      await page.locator(ready).waitFor();
      assert.equal(await page.locator("main h1").innerText(), readMessage(dict, "common.pageMissing"));
      assert.equal(await page.locator("main p").innerText(), readMessage(dict, "missingScene.description"));
      assert.equal(await page.locator("header.site-header,footer").count(), 2);
      assert.equal(await page.locator("main header,main img,main iframe,main [data-nf=theme]").count(), 0);
      assert.deepEqual(await page.locator("[data-nf-home]").evaluateAll(links => links.map(link => link.getAttribute("href"))), ["/", "/"]);
      assert.equal(await page.locator('link[rel=icon]').last().getAttribute("href"), "/favicon.svg");
      const favicon = await page.request.get(fixture.origin + "/favicon.svg");
      assert.equal(favicon.status(), 200);
      assert.match(favicon.headers()["content-type"], /image\/svg/);
      assert(resources.includes("stylesheet") && resources.includes("script"));
      await verify(false);
      t.diagnostic("GET " + path + " → " + response.status() + " · " + locale +
        " · redirects 0 · noindex · CSS/JS " + resources.length + " · favicon.svg 200");
    } finally { await close(); }
  }
});

test("Real router navigation requests RSC and receives a 404 document on both deep misses", async t => {
  for (const path of paths) {
    const { page, close } = await fixture.page(api, { locale: "en-US", role: "guest", expectedFailures: [failure(path, 2), guest(2)] });
    try {
      await page.goto(fixture.origin + "/login");
      await page.locator("[data-mc-scene][data-cloud-clock]").waitFor();
      const responses: [string, number][] = [];
      page.on("response", r => {
        if (new URL(r.url()).pathname === path) responses.push([r.request().resourceType(), r.status()]);
      });
      await clientNavigate(page, path);
      await page.locator(ready).waitFor();
      assert.deepEqual(responses, [["fetch", 404], ["document", 404]]);
      assert.equal(page.url(), fixture.origin + path);
      assert.equal(await page.locator('meta[name=robots][content*=noindex]').count() > 0, true);
      t.diagnostic(path + " · " + JSON.stringify(responses));
    } finally { await close(); }
  }
});

test("No JavaScript: localized 404 heading, description and home link are readable", async () => {
  // With script execution disabled Chrome rejects Next's preloaded bootstrap
  // on each document before the network. Match that exact build asset only.
  const html = await (await fetch(fixture.origin + paths[0])).text();
  const bootstrap = html.match(/<link rel="preload" as="script"[^>]*href="([^"]+)"/)?.[1];
  assert(bootstrap);
  for (const [i, path] of [...paths, "/not-found", "/lost00001"].entries()) {
    const locale = i % 2 ? "en-US" : "zh-CN";
    const { page, close } = await fixture.page(api, { javaScriptEnabled: false, locale, expectedFailures: [failure(path),
      { method:"GET", path:new URL(bootstrap, fixture.origin).pathname, status:"csp", count:2 }] });
    try {
      const documentResponse = await direct(page, path);
      const markup = await documentResponse.text();
      assert.equal(markup.match(/<h1[ >]/g)?.length, 1);
      assert.match(markup, /<meta name="robots" content="noindex/);
      const dict = (await loadLocaleDictionary(locale)).ownMessages;
      assert.match(await page.locator("h1").innerText(), /404/);
      assert(await page.getByText(readMessage(dict, "missingScene.description")!, { exact: true }).isVisible());
      const home = page.locator("main [data-nf-home]");
      assert(await home.isVisible());
      assert.equal(await page.locator("main button:visible").count(), 0);
      await home.click();
      await page.waitForURL(fixture.origin + "/");
    } finally { await close(); }
  }
});

test("API, assets, OAuth and authentication-dependent detail errors retain their original handling", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", locale: "en-US" });
  try {
    for (const [route, status, type] of [
      ["/api/live", 200, /json/], ["/api/ui-messages/no-such-language/login", 404, /./],
      ["/api/unmatched/endpoint", 404, /html/], ["/assets/no-such-logo.png", 404, /html/], ["/no-such.png", 404, /html/],
      ["/_next/static/chunks/no-such.js", 404, /./], ["/favicon.ico", 200, /image\/svg/],
      ["/authentication-write-worker.js", 200, /javascript/], ["/login", 200, /html/],
    ] as const) {
      const r = await page.request.get(fixture.origin + route);
      assert.equal(r.status(), status, route);
      if (type.source !== ".") assert.match(r.headers()["content-type"], type);
      assert(!(await r.text()).includes('data-nf="stage"'), route);
    }
    await page.goto(fixture.origin + "/login?oauthError=cancelled&provider=google");
    await page.locator('main [data-provider="google"]').waitFor();
    assert.equal(await page.locator("main canvas").count(), 0);
    for (const status of [401,403,500,404]) {
      const route = "/mods/test00" + status;
      await page.goto(fixture.origin + route);
      if (status === 404) {
        await page.locator(ready).waitFor();
        assert.match(await page.locator("main h1").innerText(), /mod could not be found/i);
        assert(await page.locator('meta[name=robots][content*=noindex]').count());
      } else {
        await page.getByRole("button", { name: "Retry", exact: true }).first().waitFor();
        assert.equal(await page.locator(canvas).count(), 0);
      }
    }
  } finally { await close(); }
});

test("Explicit missing public link retains the original URL and uses the site 404", async () => {
  const path = "/lost00001";
  const { page, close } = await fixture.page(api, { locale: "en-US", role: "guest", expectedFailures: [failure(path), guest()] });
  try {
    await direct(page, path);
    await page.locator(ready).waitFor();
  } finally { await close(); }
});

test("Empty open chest: two downbeats, inspection, closed lid, question, seamless 7.2 s loop", async () => {
  assert.equal(duration, 7200);
  assert.deepEqual(plan(duration), plan(0));
  assert(plan(0).open > 120 && plan(0).tilt > 130);
  const beats = Array.from({ length: 720 }, (_, i) => i * 10)
    .filter(t => plan(t).tilt > 160 && plan(t).tilt > plan(t-10).tilt && plan(t).tilt > plan(t+10).tilt);
  assert.deepEqual(beats, [660, 1230]);
  assert(plan(660).height < plan(500).height && plan(1230).height < plan(1090).height);
  assert(plan(2680).open > 100 && plan(3600).pitch > 25);
  assert(plan(4800).open === 0 && plan(4800).roll > 10 && plan(4800).query === 1);
  const seeker = await readFile(new URL("../app/_components/not-found-scene/seeker.mjs", import.meta.url), "utf8");
  assert.match(seeker, /emptyChest\(B,p.open\)/);
  const chest = seeker.slice(seeker.indexOf("function emptyChest"), seeker.indexOf("function seeker"));
  assert.match(chest, /'inner'/);
  assert.match(chest, /'cavity'/);
  assert.doesNotMatch(chest, /particle|drop|item|spark|Math.random|drawImage|clock|time/i);
});

async function checkLayout(page: Page, width: number) {
  await assertViewport(page, width);
  const snapshot = await page.locator(canvas).evaluate(node => {
    const c = node as HTMLCanvasElement, ctx = c.getContext("2d")!;
    const bounds = c.getBoundingClientRect();
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const header = rect("header.site-header");
    const tools = rect(".mnf-tools");
    const actions = rect(".mnf-actions");
    const targets = [...document.querySelectorAll<HTMLElement>("main button, main a")].map(el => {
      const box = el.getBoundingClientRect();
      return box.left >= 4 && box.right <= innerWidth-4 && box.height >= 44 && box.width >= 44 &&
        box.top >= header.bottom && box.bottom <= bounds.bottom && el.scrollWidth <= el.clientWidth+1;
    });
    const luminance = (rgb: number[]) => {
      const [r,g,b] = rgb.map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x+.055) / 1.055) ** 2.4);
      return .2126*r + .7152*g + .0722*b;
    };
    let contrast = Infinity;
    for (const label of document.querySelectorAll("main p,main h1")) {
      const range = document.createRange();
      range.selectNodeContents(label);
      const front = luminance(getComputedStyle(label).color.match(/\d+/g)!.map(Number));
      for (const box of range.getClientRects()) {
        if (!box.width || !box.height) continue;
        const sx = c.width / bounds.width, sy = c.height / bounds.height;
        const pixels = ctx.getImageData((box.left-bounds.left)*sx, (box.top-bounds.top)*sy, box.width*sx, box.height*sy).data;
        for (let i=0; i<pixels.length; i+=4) {
          const back = luminance([pixels[i],pixels[i+1],pixels[i+2]]);
          contrast = Math.min(contrast, (Math.max(front,back)+.05)/(Math.min(front,back)+.05));
        }
      }
    }
    return { targets, contrast, height: bounds.height, top: bounds.top, header: header.bottom,
      bottom: actions.bottom-bounds.top, tools: tools.bottom-bounds.top, pointer: getComputedStyle(c).pointerEvents };
  });
  const L = layout(width, snapshot.height);
  assert.equal(snapshot.pointer, "none");
  assert.equal(snapshot.top, snapshot.header);
  assert(snapshot.targets.every(Boolean), JSON.stringify(snapshot));
  assert(snapshot.contrast >= 4.5, JSON.stringify(snapshot));
  const controls = page.locator("main [data-nf-home], " + retry + ", " + pause);
  assert.equal(await controls.count(), 3);
  await checkRounded(controls);
  for (const control of await controls.all()) {
    const result = await contrast(control);
    assert(result.ratio >= 4.5, JSON.stringify(result));
  }
  // The meadow is bottom-aligned, with a single grass fringe ending at 846 + 40.
  await checkDirt(page.locator(canvas), L.h - L.fieldH * (900 - 886) / 900);
  if (L.tall) assert(snapshot.bottom < L.feet-42 && snapshot.tools < L.title, JSON.stringify(snapshot));
}

test("Both palettes across six viewports, eight locales and reduced motion", { timeout: 90_000 }, async () => {
  for (const locale of uiLocaleCodes) {
    const dict = (await loadLocaleDictionary(locale)).ownMessages;
    const { page, close } = await fixture.page(api, { role: "guest", locale, reducedMotion: "reduce", colorScheme: "light",
      expectedFailures: [failure(paths[0]),guest()] });
    try {
      await direct(page);
      await page.locator(ready).waitFor();
      assert.equal(await page.locator("main h1").innerText(), readMessage(dict, "common.pageMissing"));
      assert.equal(await page.locator(pause).getAttribute("aria-label"), readMessage(dict, "missingScene.resume"));
      assert.equal(await page.locator(retry).innerText(), readMessage(dict, "missingScene.replay"));
      if (locale === "zh-CN") await checkMotionCSS(page);
      const full = locale === "zh-CN" || locale === "en-US";
      const sizes = full ? [[1440,900],[1280,720],[1024,768],[390,844],[320,568],[852,393]] : [[1440,900],[320,568]];
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height});
        await page.waitForFunction(() => document.querySelector("canvas")?.width === innerWidth);
        for (const colorScheme of ["light","dark"] as const) {
          await page.emulateMedia({colorScheme});
          const night = Number(colorScheme === "dark");
          await page.locator(canvas + '[data-night="' + night + '"]').waitFor();
          await checkLayout(page,width);
          assert.deepEqual(await pose(page), { time:0, phase:night, active:false });
          if (locale === "zh-CN" && (width === 390 || (!night && [1440,1280].includes(width)))) {
            await page.emulateMedia({ reducedMotion:"no-preference" });
            await page.locator(canvas + "[data-active=true]").waitFor();
            await capture(page, (night ? "night" : "day") + "-pour-" + width);
            await page.emulateMedia({ reducedMotion:"reduce" });
            await page.locator(canvas + "[data-active=false]").waitFor();
          }
        }
      }
      if (locale === "zh-CN") {
        await page.emulateMedia({ forcedColors: "active" });
        assert(await page.locator(".mnf-code").isVisible());
        assert(await page.locator(canvas).isHidden());
        for (const selector of [pause, "main [data-nf-home]", retry]) {
          const control = page.locator(selector);
          await tabReachable(control);
          await checkFocusRing(control);
          assert.equal(await control.evaluate(el => getComputedStyle(el).borderWidth), "1px");
        }
      }
    } finally { await close(); }
  }
});

test("Pause, single replay, resume, question and 3500 ms reversible shared theme", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", locale: "zh-CN", colorScheme: "light",
    viewport: {width:1440,height:900}, expectedFailures: [failure(paths[0]),guest()] });
  try {
    const start = new Date("2026-01-01T12:00:00Z");
    await page.clock.install({ time: start });
    await direct(page);
    await page.locator(ready).waitFor();
    await page.clock.pauseAt(new Date(+start + 60_000));
    const step = async (ms: number) => { await page.clock.runFor(ms); return pose(page); };
    const button = page.locator(pause);
    const again = page.locator(retry);
    const theme = page.locator("header button[aria-pressed]:visible");
    await tabReachable(button);
    await checkFocusRing(button);
    await page.keyboard.press("Space");
    const frozen = await pose(page);
    assert.equal(frozen.active,false);
    assert.deepEqual(await step(1024), frozen);
    assert.equal(await button.getAttribute("aria-label"),"继续动画");
    await page.keyboard.press("Tab");
    await checkFocusRing(page.locator("main [data-nf-home]"));
    await page.keyboard.press("Tab");
    await checkFocusRing(again);
    await page.keyboard.press("Enter");
    const pouring = await step(1024);
    assert(pouring.active && pouring.time < 1030);
    const question = await step(4800 - pouring.time);
    assert(Math.abs(question.time - 4800) <= 40);
    assert.equal(plan(question.time).query,1);
    await page.mouse.move(0,0);
    await again.blur();
    await capture(page,"day-question-1440");
    const done = await step(2600);
    assert.deepEqual(done,{ time:0, phase:0, active:false });
    assert.deepEqual(await step(320),done);
    await button.click();
    assert((await step(320)).active);
    await theme.click();
    const half = await step(1760);
    assert(Math.abs(half.phase - .5) < .025);
    await theme.click();
    const reverse = await step(640);
    assert(reverse.phase > .28 && reverse.phase < .36);
    assert.equal((await step(1220)).phase,0);
    await theme.click();
    const near = await step(3328);
    assert(near.phase > .92 && near.phase < 1);
    assert.equal((await step(256)).phase,1);
    assert.equal(await page.evaluate(() => localStorage.getItem("mcmods-theme")),"dark");
    await again.click();
    await again.blur();
    await page.mouse.move(0,0);
    const replay = await step(1000);
    assert(replay.time < 1000);
    assert.equal(plan((await step(4800-replay.time)).time).query,1);
    await capture(page,"night-question-1440");
    await page.locator("main [data-nf-home]").click();
    await page.waitForURL(fixture.origin + "/");
    assert(await page.locator("html").evaluate(el => el.classList.contains("dark")));
    await page.locator("main canvas").waitFor({state:"detached"});
  } finally { await close(); }
});

test("Five consecutive missing entries, tab visibility, intersection and real listener teardown", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", locale: "zh-CN", expectedFailures: [
    failure(paths[0],5),guest(5),
  ]});
  try {
    await direct(page);
    for (let i=0; i<5; i++) {
      if (i) await clientNavigate(page, paths[0]);
      await page.locator(ready).waitFor();
      if (!i) await backgroundAndOffscreen(page,canvas);
      await verifyUnmount(page,canvas);
    }
  } finally { await close(); }
});

test("404 keeps drawing after batched offscreen and onscreen notifications", async () => {
  const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale: "zh-CN",
    expectedFailures: [failure(paths[0]), guest()] });
  try {
    const check = await batchCanvasIntersections(page);
    await direct(page);
    await check(canvas);
  } finally { await close(); }
});

test("Touch targets and live changes to reduced motion", async () => {
  const { page, close } = await fixture.page(api, { ...phone, role:"guest", locale:"zh-CN",
    expectedFailures:[failure(paths[0]),guest()] });
  try {
    await direct(page);
    await page.locator(ready).waitFor();
    await page.waitForFunction(selector => Number(document.querySelector(selector)?.getAttribute("data-time")) > 0, canvas);
    await page.locator(pause).tap();
    await page.locator(pause+'[aria-label="继续动画"]').waitFor();
    const stopped = await pose(page);
    assert.equal(stopped.active, false);
    // Verify a sustained pause and keep the two actions separate from a double tap.
    await page.waitForTimeout(400);
    assert.deepEqual(await pose(page), stopped);
    await page.locator(pause).tap();
    await page.locator(pause+'[aria-label="暂停动画"]').waitFor();
    await page.waitForFunction(({selector, time}) => {
      const data = document.querySelector<HTMLCanvasElement>(selector)?.dataset;
      return data?.active === "true" && Number(data.time) > time;
    }, {selector:canvas, time:stopped.time});
    await page.emulateMedia({ reducedMotion:"reduce" });
    await page.locator(canvas+'[data-active=false][data-time="0"]').waitFor();
    const frozen = await pose(page);
    await page.waitForTimeout(200);
    assert.deepEqual(await pose(page), frozen);
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.locator(canvas+"[data-active=true]").waitFor();
    await page.waitForFunction(selector => Number(document.querySelector(selector)?.getAttribute("data-time")) > 0, canvas);
  } finally { await close(); }
});
