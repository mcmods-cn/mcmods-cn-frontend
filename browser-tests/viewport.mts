import assert from "node:assert/strict";
import type { Locator, Page } from "playwright";

export const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

export async function assertViewport(page: Page, width = phone.viewport.width) {
  const metrics = await page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.documentElement;
    return { client: root.clientWidth, scroll: root.scrollWidth, body: document.body.scrollWidth, x: window.scrollX,
      visual: visualViewport?.width, scale: visualViewport?.scale, offset: visualViewport?.offsetLeft,
      offenders: [...document.querySelectorAll("main *")].filter(node => node.getBoundingClientRect().right > root.clientWidth + 1)
        .slice(0, 4).map(node => [node.tagName, node.className, node.getBoundingClientRect().right]) };
  });
  const { client, scroll, body, visual, scale, offset, x } = metrics;
  assert(visual && scale && Math.abs(visual - width) < 1 && Math.abs(scale - 1) < .01 && offset === 0 &&
    x === 0 && client === width && scroll <= client && body <= client, page.url() + " " + JSON.stringify(metrics));
}

export async function reachable(control: Locator, min = 44) {
  await control.waitFor();
  await control.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
  const result = await control.evaluate(node => {
    const { width, height, left, right, top, bottom } = node.getBoundingClientRect();
    const vv = window.visualViewport!;
    return { width, height, left, right, top, bottom, text: node.textContent?.slice(0, 50),
      inside: left >= vv.offsetLeft && right <= vv.offsetLeft + vv.width && top >= vv.offsetTop && bottom <= vv.offsetTop + vv.height,
      hit: node.contains(document.elementFromPoint(left + width / 2, top + height / 2)) };
  });
  assert(result.inside && result.hit && result.height >= min && result.width >= min, JSON.stringify(result));
  await control.click({ trial: true });
}

export async function tabReachable(control: Locator) {
  const page = control.page();
  await control.focus();
  await page.keyboard.press("Shift+Tab");
  assert(!await control.evaluate(node => node === document.activeElement));
  await page.keyboard.press("Tab");
  assert(await control.evaluate(node => node === document.activeElement), "Control must be reachable in the native Tab order");
}
