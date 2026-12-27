import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { oauthProviders } from "../app/_lib/oauth-navigation.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone, tabReachable } from "./viewport.mts";

const fixture = new ProductionBrowserFixture();
const api: APIHandler = ({ path }) => {
  if (path === "/api/v1/site/config") return { data: { revision: 1, siteName: "MCMods", logoUrl: "" } };
  if (path === "/api/v1/auth/oauth/providers") return { data: { providers: oauthProviders.map(p => p.key) } };
};
before(() => fixture.start(api));
after(() => fixture.close());

async function capture(page: Page, name: string) {
  const directory = process.env.MCMODS_LOGIN_SCREENSHOTS;
  if (directory) await page.screenshot({ path: join(directory, name + ".png"), animations: "disabled", caret: "hide", scale: "css" });
}

function watchImages(page: Page) {
  const images: string[] = [];
  page.on("request", request => { if (request.resourceType() === "image") images.push(request.url()); });
  return images;
}

// The frame reports form state (data-scene-mood) separately from ambient
// motion (data-active). Measure projected planes, since the pivots have no area.
async function pose(page: Page, mood: "idle" | "peeking" | "shy") {
  const scene = page.locator(`[data-scene-mood="${mood}"]`);
  await scene.locator("[data-mob=creeper] [data-head]").waitFor({ state: "attached" });
  return scene.evaluate(async root => {
    // Let the pointer handler write this frame's offsets. Never await a looping animation.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const transitions = root.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition);
    await Promise.all(transitions.map(a => a.finished));
    const matrix = (el: Element) => new DOMMatrix(getComputedStyle(el).transform);
    const center = (el: Element) => {
      const { left, top, width, height } = el.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2, width };
    };
    const actors = [...root.querySelectorAll<HTMLElement>("[data-mob]")].map(mob => {
      const name = mob.dataset.mob!;
      const eyes = mob.querySelector("[data-eyes]")!;
      const pupils = mob.querySelector("[data-pupils]")!;
      const { e: dx, f: dy } = matrix(pupils);
      const sockets = [...eyes.querySelectorAll("rect")];
      const irises = [...pupils.querySelectorAll("rect")];
      if (sockets.length !== 2 || irises.length !== 2) throw new Error(`${name} needs two separate eyes`);
      const grid = sockets.map((socket, i) => {
        const { x, y, width, height } = socket.getBBox();
        const iris = irises[i].getBBox();
        if (iris.x + dx < x || iris.x + dx + iris.width > x + width ||
            iris.y + dy < y || iris.y + dy + iris.height > y + height) {
          throw new Error(`${name} pupil ${i} left its own socket`);
        }
        return [x, y, width, height];
      });
      const visible = sockets.map(socket => {
        const { x, y } = center(socket);
        const hit = document.elementFromPoint(x, y)?.closest("[data-eyes], [data-pupils]");
        return hit === eyes || hit === pupils;
      });
      const planes = [...mob.querySelectorAll("[data-face]")].map(face => face.getBoundingClientRect());
      const forward = matrix(mob.querySelector("[data-body]")!).multiply(matrix(mob.querySelector("[data-head]")!));
      return {
        name, grid, visible, dx, dy, eyes: center(eyes),
        left: Math.min(...planes.map(p => p.left)), right: Math.max(...planes.map(p => p.right)),
        top: Math.min(...planes.map(p => p.top)), bottom: Math.max(...planes.map(p => p.bottom)),
        yaw: Math.atan2(forward.m31, forward.m33) * 180 / Math.PI, pitch: forward.m32,
        lean: matrix(mob.querySelector("[data-lean]")!).m12,
      };
    });
    const arms = [...root.querySelectorAll("[data-mob=zombie] [data-arm]")].map(arm => ({
      reach: matrix(arm).m23, hand: center(arm.querySelector("[data-face=bottom]")!),
    }));
    return { actors, arms, grass: center(root.querySelector("[data-grass-block] [data-face=front]")!) };
  });
}

type Pose = Awaited<ReturnType<typeof pose>>;

async function assertModels(page: Page, idle: Pose) {
  const scene = page.locator("[data-scene-mood]");
  assert.equal(await scene.getAttribute("aria-hidden"), "true");
  assert.equal(await scene.locator("img, image, a, button, input, select, textarea, [tabindex], canvas").count(), 0);
  assert.equal(await scene.locator('svg:not([shape-rendering="crispEdges"])').count(), 0);
  assert.equal(await scene.locator('[data-head] > [data-box="8 8 8"]').count(), 4);
  assert.equal(await scene.locator('[data-mob=enderman] [data-grass-block] [data-box="16 16 16"]').count(), 1);
  assert.equal(await scene.locator('[data-mob=enderman] [data-box="2 30 2"]').count(), 2);
  assert.equal(await scene.locator('[data-mob=skeleton] [data-arm] [data-bow][viewBox="0 0 16 16"]').count(), 1);
  assert.equal(await scene.locator('[data-mob=zombie] [data-arm] [data-box="4 12 4"]').count(), 2);
  assert.equal(await scene.locator('[data-mob=creeper] [data-foot] [data-box="4 6 4"]').count(), 4);
  const model = await scene.evaluate(root => {
    const feet = [...root.querySelectorAll("[data-foot]")].map(foot => getComputedStyle(foot).transform);
    const solid = [...root.querySelectorAll("[data-box]")].every(box => {
      const faces = [...box.querySelectorAll<SVGSVGElement>(":scope > [data-face]")];
      return getComputedStyle(box).transformStyle === "preserve-3d" &&
        faces.map(face => face.dataset.face).sort().join() === "back,bottom,front,left,right,top" &&
        faces.every(face => getComputedStyle(face).backfaceVisibility === "hidden" && face.querySelector("path"));
    });
    // Sample the painted texels, independent of how the SVG path runs were combined.
    function mask(name: string, color: string) {
      const path = root.querySelector<SVGPathElement>(`[data-mob=${name}] [data-head] [data-face=front] path[fill="${color}"]`)!;
      return Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) =>
        path.isPointInFill(new DOMPoint(x + .5, y + .5)) ? "#" : ".").join("")).slice(4);
    }
    return { solid, feet: new Set(feet).size, frown: mask("creeper", "#080C07"), mouth: mask("skeleton", "#383838") };
  });
  assert.deepEqual(model, { solid: true, feet: 4, frown: ["...##...", "..####..", "..####..", "..#..#.."],
    mouth: ["........", "........", ".######.", "........"] });
  assert.deepEqual(idle.actors.map(a => a.name), ["enderman", "skeleton", "zombie", "creeper"]);
  assert.deepEqual(idle.actors.map(a => a.grid), [
    [[0, 4, 3, 1], [5, 4, 3, 1]], [[1, 4, 2, 1], [5, 4, 2, 1]],
    [[1, 4, 2, 1], [5, 4, 2, 1]], [[1, 2, 2, 2], [5, 2, 2, 2]],
  ]);
  assert(idle.actors.every(a => a.visible.every(Boolean) && a.yaw > 0 && a.yaw < 45));
  assert(idle.arms.every(a => a.reach > .96), "both zombie arms extend toward the viewer");
  const [ender, skeleton, zombie, creeper] = idle.actors;
  const frame = (await scene.boundingBox())!;
  assert(idle.actors.every(a => a.top > frame.y && a.bottom < frame.y + frame.height));
  assert(ender.top < Math.min(skeleton.top, zombie.top) && creeper.bottom > Math.max(skeleton.bottom, zombie.bottom));
  assert(ender.bottom - ender.top > frame.height * .65 && creeper.right - skeleton.left < frame.width * .52);
  assert(creeper.bottom - ender.top < frame.height * .8, "leave sky and grass around the full group");
  assert(skeleton.eyes.x < ender.eyes.x && ender.eyes.x < zombie.eyes.x && zombie.eyes.x < creeper.eyes.x);
  assert(skeleton.right > ender.left && ender.right > zombie.left && zombie.eyes.x > creeper.left,
    "both shoulders overlap the back row and Creeper nestles in front of Zombie");
}

async function aim(page: Page, from: Pose, x: number, y: number) {
  await page.mouse.move(x, y);
  const next = await pose(page, "idle");
  for (const [i, actor] of next.actors.entries()) {
    const { eyes, name } = from.actors[i];
    const vx = x - eyes.x, vy = y - eyes.y;
    const distance = Math.max(eyes.width, Math.hypot(vx, vy));
    const rangeX = name === "enderman" ? .87 : .46;
    const rangeY = name === "creeper" ? .23 : .11;
    assert(Math.abs(actor.dx / rangeX - vx / distance) < .06 &&
      Math.abs(actor.dy / rangeY - vy / distance) < .06, `${name} tracks from its own projected eye centre`);
    assert(actor.pitch * vy > 0, `${name} head tilts with the pointer`);
    assert(actor.visible.every(Boolean));
  }
  return next;
}

async function assertPrivacy(page: Page, peek: Pose) {
  const shy = await pose(page, "shy");
  const [ender, skeleton, zombie, creeper] = shy.actors;
  assert(shy.actors.every(a => !a.visible.some(Boolean)));
  assert(skeleton.yaw < -120 && creeper.yaw < -135 && zombie.yaw < -15);
  assert(shy.grass.y < peek.grass.y - ender.eyes.width && Math.abs(ender.eyes.y - shy.grass.y) < 10);
  assert(shy.arms.every(({ hand }, i) => hand.y < peek.arms[i].hand.y - 24));
  // A back-facing SVG can still report a bounding box. Hit-test the actual
  // projected socket area, including both ends of each strip, through the shields.
  const covers = await page.locator("[data-eyes] rect").evaluateAll(sockets => sockets.map(socket => {
    const box = socket.getBoundingClientRect();
    const hits = new Set<string>();
    for (let y = box.top; y < box.bottom; y++) for (let x = box.left; x < box.right; x++) {
      const stack = document.elementsFromPoint(x, y);
      if (!stack.includes(socket)) continue;
      const top = stack[0];
      const arm = top.closest("[data-mob=zombie] [data-arm]");
      hits.add(top.closest("[data-grass-block]") ? "grass" : arm?.getAttribute("data-arm") ?? "exposed");
    }
    return [...hits];
  }));
  assert.deepEqual(covers, [["grass"], ["grass"], [], [], ["-1"], ["1"], [], []]);
}

for (const locale of ["zh-CN", "en-US"]) for (const colorScheme of ["light", "dark"] as const) {
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    test(`Desktop login scene and password privacy · ${locale} ${width} ${colorScheme}`, async () => {
      const { page, close } = await fixture.page(api, { role: "guest", viewport: { width, height }, locale, colorScheme });
      const images = watchImages(page);
      const record = async (state: string) => {
        if (locale === "zh-CN") await capture(page, `login-mobs-${state}-${width}-${colorScheme}`);
      };
      try {
        await page.goto(fixture.origin + "/login");
        await page.locator(".oauth-trigger").first().waitFor();
        await assertViewport(page, width);
        const scene = page.locator("[data-scene-mood][data-active=true]");
        await scene.waitFor();
        assert.equal(await page.locator("html").evaluate(el => el.classList.contains("dark")), colorScheme === "dark");
        const idle = await pose(page, "idle");
        await assertModels(page, idle);
        assert(await scene.evaluate(node => node.getAnimations({ subtree: true }).some(a => a instanceof CSSAnimation)));
        await record("idle");
        const left = await aim(page, idle, 8, 8);
        const right = await aim(page, left, width - 10, height - 10);
        for (const [i, actor] of idle.actors.entries()) {
          assert(left.actors[i].yaw < actor.yaw && right.actors[i].yaw > actor.yaw);
        }
        // A single pointer within the group must produce opposing gaze directions.
        const [ender, skeleton, zombie] = right.actors;
        const middle = await aim(page, right, Math.round((ender.eyes.x + zombie.eyes.x) / 2),
          Math.round((skeleton.eyes.y + zombie.eyes.y) / 2));
        assert(middle.actors[0].dx > 0 && middle.actors[2].dx < 0);
        assert(middle.actors[1].dy < 0 && middle.actors[2].dy > 0);

        const account = page.locator("main input[name=username]");
        const password = page.locator("#auth-password");
        const reveal = page.locator('button[aria-controls="auth-password"]');
        await account.click();
        await page.mouse.move(8, 8);
        const peek = await pose(page, "peeking");
        assert(peek.actors.every((a, i) => a.visible.every(Boolean) && a.dx > .4 && a.dy === 0 &&
          a.eyes.x > idle.actors[i].eyes.x && a.yaw > idle.actors[i].yaw && a.lean > idle.actors[i].lean));
        await record("peeking");
        await password.fill("Meadow_47");
        assert.equal(await password.getAttribute("type"), "password");
        await pose(page, "peeking");
        await reveal.click();
        assert.equal(await password.getAttribute("type"), "text");
        await assertPrivacy(page, peek);
        await record("shy-password");
        await account.focus();
        await pose(page, "shy");
        await reveal.click();
        assert.equal(await password.getAttribute("type"), "password");
        assert((await pose(page, "peeking")).actors.every(a => a.visible.every(Boolean) && a.dx > 0));
        await page.keyboard.press("Tab");
        await pose(page, "idle");
        assert.deepEqual(images, []);
      } finally { await close(); }
    });
  }
}

test("Keyboard, pause, reduced motion and registration use the same privacy state", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", viewport: { width: 1280, height: 800 } });
  const images = watchImages(page);
  try {
    await page.goto(fixture.origin + "/login?method=emailCode");
    const scene = page.locator("[data-scene-mood]");
    await page.locator("[data-scene-mood][data-active=true]").waitFor();
    const pause = page.getByRole("button", { name: "Pause scene animation" });
    const inside = await pause.evaluate(el => {
      const frame = document.querySelector("[data-scene-mood]")!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return getComputedStyle(el).opacity === "0" && box.left >= frame.left + 4 && box.right <= frame.right - 4 &&
        box.top >= frame.top + 4 && box.bottom <= frame.bottom - 4;
    });
    assert(inside, "pause stays inside the artwork and out of the heading");
    await scene.hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector("[data-scene-mood] + button")!).opacity === "1");
    await page.mouse.move(8, 8);
    await tabReachable(pause);
    await page.waitForFunction(() => getComputedStyle(document.activeElement!).opacity === "1");
    await page.emulateMedia({ forcedColors: "active" });
    assert.deepEqual(await pause.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.forcedColorAdjust, style.outlineStyle, style.outlineWidth, style.outlineOffset];
    }), ["auto", "solid", "2px", "2px"]);
    await page.emulateMedia({ forcedColors: "none" });
    await page.keyboard.press("Space");
    await page.locator("[data-active=false][data-scene-mood]").waitFor();
    assert(await scene.evaluate(el => {
      const animations = el.getAnimations({ subtree: true });
      return animations.length > 0 && animations.every(a => a.playState === "paused");
    }));
    await page.locator("input[name=email]").focus();
    await pose(page, "peeking");
    await page.keyboard.press("Tab");
    assert(await page.locator("#auth-code").evaluate(el => el === document.activeElement));
    await pose(page, "peeking");
    await page.getByRole("button", { name: "Resume scene animation" }).click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await pause.isVisible(), false);
    assert.equal(await scene.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await page.getByRole("tab", { name: "Register" }).click();
    await page.mouse.move(1000, 700);
    assert((await pose(page, "idle")).actors.every(a => a.dx === 0 && a.dy === 0));
    for (const field of ["username", "email", "code", "country", "password"]) {
      await page.locator(`main input[name="${field}"]`).focus();
      assert.equal(await scene.getAttribute("data-scene-mood"), "peeking");
    }
    const peek = await pose(page, "peeking");
    await page.keyboard.press("Tab");
    const group = page.locator(".focus-group:has(#auth-password)");
    assert.deepEqual(await group.evaluate(el => {
      const outer = getComputedStyle(el);
      const focused = document.activeElement!;
      return [outer.outlineStyle, outer.outlineWidth, outer.outlineOffset, focused.getAttribute("aria-controls"),
        getComputedStyle(focused).outlineStyle];
    }), ["solid", "2px", "2px", "auth-password", "none"]);
    await page.keyboard.press("Space");
    assert.equal(await scene.getAttribute("data-scene-mood"), "shy");
    assert.equal(await scene.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await assertPrivacy(page, peek);
    await page.keyboard.press("Space");
    await pose(page, "peeking");
    await page.keyboard.press("Space");
    await page.getByRole("tab", { name: "Log in", exact: true }).click();
    await pose(page, "idle");
    assert.equal(await page.locator("#auth-password").getAttribute("type"), "password");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Chrome delivers the MediaQueryList change on the next rendering update.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await aim(page, await pose(page, "idle"), 8, 8);
    assert.deepEqual(images, []);
  } finally { await close(); }
});

for (const locale of ["zh-CN", "en-US"]) for (const colorScheme of ["light", "dark"] as const) {
  test(`Compact 390px auth and touch-only desktop · ${locale} ${colorScheme}`, async () => {
    const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale, colorScheme });
    const images = watchImages(page);
    try {
      await page.goto(fixture.origin + "/login");
      const scene = page.locator("[data-scene-mood]");
      await page.locator(".oauth-trigger").first().waitFor();
      assert.equal(await scene.evaluate(el => getComputedStyle(el).display), "none");
      assert.equal(await scene.locator("[data-mob], svg").count(), 0);
      const pause = page.locator("[data-scene-mood] + button");
      assert.equal(await pause.isVisible(), false);
      await assertViewport(page);
      if (locale === "zh-CN" && colorScheme === "light") await capture(page, "login-mobs-mobile-390-light");
      await page.getByRole("tablist").first().getByRole("tab").last().tap();
      await page.locator('input[autocomplete="new-password"]').waitFor();
      await page.locator('button[aria-controls="auth-password"]').tap();
      assert.equal(await scene.evaluate(el => getComputedStyle(el).display), "none");
      await assertViewport(page);
      await page.setViewportSize({ width: 1023, height: 800 });
      assert.equal(await scene.isVisible(), false);
      await page.setViewportSize({ width: 1024, height: 800 });
      await page.locator("[data-scene-mood=shy][data-active=true]").waitFor();
      await pose(page, "shy");
      assert.equal(await pause.isVisible(), true);
      await page.getByRole("tablist").first().getByRole("tab").first().tap();
      await page.mouse.move(8, 8);
      assert((await pose(page, "idle")).actors.every(a => a.dx === 0 && a.dy === 0));
      await assertViewport(page, 1024);
      assert.deepEqual(images, []);
    } finally { await close(); }
  });
}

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
      if (locale === "zh-CN") await capture(page, "oauth-new-user-choice-1440-light");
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
