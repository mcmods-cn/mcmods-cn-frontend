import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { oauthProviders } from "../app/_lib/oauth-navigation.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import { contrast } from "./contrast.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone } from "./viewport.mts";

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

// Wait only for the pose, never for the infinite ambient animations.
async function pose(page: Page, mood: "idle" | "peeking" | "shy") {
  const scene = page.locator(`[data-scene-mood="${mood}"]`);
  await scene.waitFor();
  return scene.evaluate(async root => {
    const transitions = root.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition);
    await Promise.all(transitions.map(a => a.finished));
    const box = (node: Element) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, width, height };
    };
    const actors = [...root.querySelectorAll<SVGGElement>("[data-mob]")].map(mob => {
      const pupils = mob.querySelector<SVGGElement>("[data-pupils]")!;
      const { e: dx, f: dy } = new DOMMatrix(getComputedStyle(pupils).transform);
      const head = mob.querySelector<SVGGElement>("[data-head]")!.getBBox();
      const sockets = mob.querySelector<SVGPathElement>("[data-eyes]")!.getBBox();
      const iris = pupils.getBBox();
      if (iris.x + dx < sockets.x || iris.x + dx + iris.width > sockets.x + sockets.width ||
          iris.y + dy < sockets.y || iris.y + dy + iris.height > sockets.y + sockets.height) {
        throw new Error(`${mob.dataset.mob} gaze left its sockets`);
      }
      return { name: mob.dataset.mob, dx, dy, eyes: box(mob.querySelector("[data-eyes]")!),
        head: [head.width, head.height], reversed: mob.querySelector("[data-reverse]")!.checkVisibility({ checkOpacity: true }),
        visible: pupils.checkVisibility({ checkOpacity: true }) };
    });
    return { actors, grass: box(root.querySelector("[data-grass-block]")!),
      hands: [...root.querySelectorAll("[data-hand]")].map(box) };
  });
}

async function aim(page: Page, x: number, y: number, direction: number) {
  await page.mouse.move(x, y);
  await page.waitForFunction(sign => [...document.querySelectorAll("[data-pupils]")].every(eyes => {
    const { e, f } = new DOMMatrix(getComputedStyle(eyes).transform);
    return e * sign > 0 && f * sign > 0;
  }), direction);
  const { actors } = await pose(page, "idle");
  for (const { dx, dy } of actors) {
    assert(dx * direction > 0 && dy * direction > 0 && Math.abs(dx) <= 2 && Math.abs(dy) <= 1.5);
  }
  assert.equal(new Set(actors.map(a => a.dx)).size, 4, "each pair tracks from its own socket centre");
}

for (const locale of ["zh-CN", "en-US"]) for (const colorScheme of ["light", "dark"] as const) {
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    test(`Desktop login scene and password privacy · ${locale} ${width} ${colorScheme}`, async () => {
      const { page, close } = await fixture.page(api, { role: "guest", viewport: { width, height }, locale, colorScheme });
      const images: string[] = [];
      page.on("request", request => { if (request.resourceType() === "image") images.push(request.url()); });
      try {
        const record = width === 1440 && locale === "zh-CN";
        await page.goto(fixture.origin + "/login");
        await page.locator(".oauth-trigger").first().waitFor();
        await assertViewport(page, width);
        const scene = page.locator("[data-scene-mood]");
        await page.locator("[data-scene-mood][data-active=true]").waitFor();
        assert.equal(await scene.getAttribute("aria-hidden"), "true");
        assert.equal(await scene.locator("img, image, a, button, [tabindex], [stroke]").count(), 0);
        assert.equal(await scene.locator("svg").getAttribute("shape-rendering"), "crispEdges");
        assert.equal(await scene.locator("[data-bow]").count(), 1);
        assert.equal(await page.locator("html").evaluate(el => el.classList.contains("dark")), colorScheme === "dark");
        const idle = await pose(page, "idle");
        assert.deepEqual(idle.actors.map(a => a.name), ["guardian", "archer", "walker", "mossback"]);
        assert(idle.actors.every(a => a.visible && !a.reversed && a.head[0] === 8 && a.head[1] === 8));
        assert.equal(await scene.locator("[data-mob=mossback] [data-foot]").count(), 4);
        assert.deepEqual(await scene.locator("[data-grass-block]").evaluate(el => {
          const { width, height } = (el as SVGGElement).getBBox();
          return [width, height];
        }), [16, 16]);
        assert(await scene.evaluate(node => node.getAnimations({ subtree: true }).some(a => a instanceof CSSAnimation)));
        if (record) await capture(page, "login-mobs-idle-1440-" + colorScheme);
        await aim(page, 8, 8, -1);
        await aim(page, width - 10, height - 10, 1);

        const account = page.locator("main input[name=username]");
        const password = page.locator("#auth-password");
        const reveal = page.locator('button[aria-controls="auth-password"]');
        await account.click();
        await page.mouse.move(8, 8);
        const peek = await pose(page, "peeking");
        assert(peek.actors.every((a, i) => a.visible && a.dx > 1.5 && a.dy === 0 && a.eyes.x > idle.actors[i].eyes.x));
        if (record && colorScheme === "light") await capture(page, "login-mobs-peeking-1440-light");
        await password.fill("Meadow_47");
        assert.equal(await password.getAttribute("type"), "password");
        await pose(page, "peeking");
        await reveal.click();
        assert.equal(await password.getAttribute("type"), "text");
        const shy = await pose(page, "shy");
        assert(shy.actors.every(a => !a.visible));
        const [guardian, archer, walker, mossback] = shy.actors;
        assert(shy.grass.y < peek.grass.y - 45 && Math.abs(shy.grass.y - guardian.eyes.y) < 8);
        assert(Math.abs(shy.grass.x - guardian.eyes.x) * 2 + guardian.eyes.width <= shy.grass.width);
        assert(Math.abs(shy.grass.y - guardian.eyes.y) * 2 + guardian.eyes.height <= shy.grass.height);
        assert.equal(shy.hands.length, 2);
        assert(shy.hands.every((hand, i) => hand.y < peek.hands[i].y - 40 && Math.abs(hand.y - walker.eyes.y) < 8));
        assert(shy.hands[0].x > walker.eyes.x && shy.hands[1].x < walker.eyes.x);
        assert(shy.hands.every((hand, i) => {
          const x = walker.eyes.x + (i ? -1 : 1) * walker.eyes.width / 3;
          return Math.abs(hand.x - x) * 2 + walker.eyes.width / 3 <= hand.width &&
            Math.abs(hand.y - walker.eyes.y) * 2 + walker.eyes.height <= hand.height;
        }));
        assert(archer.reversed && walker.reversed && mossback.reversed);
        assert(archer.eyes.x < idle.actors[1].eyes.x && mossback.eyes.x < idle.actors[3].eyes.x);
        if (record) await capture(page, "login-mobs-shy-password-1440-" + colorScheme);
        await account.focus();
        await pose(page, "shy");
        await reveal.click();
        assert.equal(await password.getAttribute("type"), "password");
        assert((await pose(page, "peeking")).actors.every(a => a.visible && a.dx > 0));
        await page.keyboard.press("Tab");
        await pose(page, "idle");
        assert.deepEqual(images, []);
      } finally { await close(); }
    });
  }
}

test("Keyboard, pause, reduced motion and registration use the same privacy state", async () => {
  const { page, close } = await fixture.page(api, { role: "guest", viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(fixture.origin + "/login?method=emailCode");
    const scene = page.locator("[data-scene-mood]");
    await page.locator("[data-scene-mood][data-active=true]").waitFor();
    const pause = page.getByRole("button", { name: "Pause scene animation" });
    const inside = await pause.evaluate(el => {
      const frame = document.querySelector("[data-scene-mood]")!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return getComputedStyle(el).opacity === "0" && box.left > frame.left && box.right < frame.right &&
        box.top > frame.top && box.bottom < frame.bottom;
    });
    assert(inside, "pause stays inside the artwork and out of the heading");
    await page.keyboard.press("Tab");
    await pause.focus();
    await page.waitForFunction(() => getComputedStyle(document.activeElement!).opacity === "1");
    await page.keyboard.press("Space");
    assert(await scene.evaluate(el => el.getAnimations({ subtree: true }).every(a => a.playState === "paused")));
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
    assert((await pose(page, "shy")).actors.every(a => !a.visible));
    await page.keyboard.press("Space");
    await pose(page, "peeking");
    await page.keyboard.press("Space");
    await page.getByRole("tab", { name: "Log in", exact: true }).click();
    await pose(page, "idle");
    assert.equal(await page.locator("#auth-password").getAttribute("type"), "password");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Chrome delivers the MediaQueryList change on the next rendering update.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await aim(page, 8, 8, -1);
  } finally { await close(); }
});

for (const locale of ["zh-CN", "en-US"]) for (const colorScheme of ["light", "dark"] as const) {
  test(`Compact 390px auth and touch-only desktop · ${locale} ${colorScheme}`, async () => {
    const { page, close } = await fixture.page(api, { ...phone, role: "guest", locale, colorScheme });
    try {
      await page.goto(fixture.origin + "/login");
      const scene = page.locator("[data-scene-mood]");
      await page.locator(".oauth-trigger").first().waitFor();
      assert.equal(await scene.evaluate(el => getComputedStyle(el).display), "none");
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
      await pose(page, "shy");
      assert.equal(await pause.isVisible(), true);
      await page.getByRole("tablist").first().getByRole("tab").first().tap();
      await page.mouse.move(8, 8);
      assert((await pose(page, "idle")).actors.every(a => a.dx === 0 && a.dy === 0));
      await assertViewport(page, 1024);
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
