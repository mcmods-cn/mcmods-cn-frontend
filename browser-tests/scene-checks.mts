import assert from "node:assert/strict";
import type { Page } from "playwright";
import type { APIHandler } from "./fixture.mts";

export const homeAPI: APIHandler = ({ path }) => {
  if (["/api/v1/mods", "/api/v1/modpacks", "/api/v1/content-projects/plugin",
    "/api/v1/servers", "/api/v1/community/posts"].includes(path)) return { data: { items: [] } };
};

export async function clientNavigate(page: Page, href: string) {
  await page.evaluate(url => {
    // Use the application router so a real RSC request precedes any document fallback.
    (window as Window & { next?: { router: { push(path: string): void } } }).next!.router.push(url);
  }, href);
  await page.waitForURL(url => url.pathname === href);
}

// Attribute the native listeners to the renderer that installed pointermove.
// No test hooks are installed in the production app.
export async function verifyUnmount(page: Page, stage: string) {
  const session = await page.context().newCDPSession(page);
  async function listeners(expression: string) {
    const { result } = await session.send("Runtime.evaluate", { expression });
    const { listeners } = await session.send("DOMDebugger.getEventListeners", { objectId: result.objectId! });
    return listeners;
  }
  try {
    const element = await page.locator(stage).elementHandle() as import("playwright").ElementHandle<HTMLCanvasElement>;
    assert(element);
    assert.equal(await page.locator("main canvas").count(), 1);
    const root = await listeners("document.querySelector('main')");
    const moves = root.filter(event => event.type === "pointermove");
    assert.equal(moves.length, 1);
    const owner = moves[0].scriptId;
    const globals = async () => [...await listeners("window"), ...await listeners("document")]
      .filter(event => event.scriptId === owner).map(event => event.type).sort();
    assert.deepEqual(await globals(), ["resize", "visibilitychange"]);
    await page.locator("header .header-brand").click();
    await page.waitForURL(url => url.pathname === "/");
    await page.locator(stage).waitFor({ state: "detached" });
    await page.waitForFunction(canvas => !canvas.width && !canvas.height, element);
    assert.deepEqual(await globals(), []);
    assert.equal(await element.evaluate(canvas => canvas.isConnected), false);
    await element.dispose();
  } finally { await session.detach(); }
}

export async function backgroundAndOffscreen(page: Page, selector: string) {
  const canvas = page.locator(selector);
  for (const offscreen of [false, true]) {
    const change = async (hide: boolean) => {
      await canvas.evaluate((el, { offscreen, hide }) => {
        if (offscreen) (el as HTMLElement).style.transform = hide ? "translateY(200vh)" : "";
        else {
          if (hide) Object.defineProperty(document, "hidden", { configurable: true, value: true });
          else Reflect.deleteProperty(document, "hidden");
          document.dispatchEvent(new Event("visibilitychange"));
        }
      }, { offscreen, hide });
      await page.locator(selector + '[data-active="' + !hide + '"]').waitFor({ state: "attached" });
    };
    await change(true);
    const before = await canvas.evaluate(el => el.getAttribute("data-time"));
    await page.waitForTimeout(200);
    assert.equal(await canvas.evaluate(el => el.getAttribute("data-time")), before);
    await change(false);
    await page.waitForFunction(({ selector, before }) => document.querySelector(selector)?.getAttribute("data-time") !== before,
      { selector, before });
  }
}

// Chrome may deliver a hidden canvas and its reveal in one callback during
// hydration. Group two real observations to exercise that scheduling reliably.
export async function batchCanvasIntersections(page: Page) {
  await page.addInitScript(() => {
    window.IntersectionObserver = class extends IntersectionObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const queued: IntersectionObserverEntry[] = [];
        super((entries, observer) => {
          const canvas = entries[0].target;
          if (!(canvas instanceof HTMLCanvasElement)) return callback(entries, observer);
          if (canvas.dataset.batch !== "collect") {
            if (entries.at(-1)!.isIntersecting) canvas.dataset.batch = "ready";
            return callback(entries, observer);
          }
          queued.push(...entries);
          if (!entries.at(-1)!.isIntersecting) {
            canvas.style.removeProperty("transform");
            return;
          }
          callback(queued, observer);
          canvas.dataset.batch = queued.map(entry => entry.isIntersecting).join(",");
        }, options);
      }
    };
  });
  return async (selector: string) => {
    const canvas = page.locator(selector);
    await page.locator(selector + '[data-batch="ready"]').waitFor();
    await canvas.evaluate(node => {
      node.setAttribute("data-batch", "collect");
      (node as HTMLElement).style.transform = "translateY(200vh)";
    });
    await page.locator(selector + '[data-batch="false,true"]').waitFor();
    const before = await canvas.evaluate(node => node.getAttribute("data-time") ?? node.getAttribute("data-cloud-clock"));
    assert.equal(await canvas.getAttribute("data-active"), "true");
    await page.waitForFunction(({ selector, before }) => {
      const { time, cloudClock } = document.querySelector<HTMLCanvasElement>(selector)!.dataset;
      return (time ?? cloudClock) !== before;
    }, { selector, before });
  };
}

export function watchSceneRequests(page: Page) {
  const assets: string[] = [];
  const chunks: Promise<string>[] = [];
  page.on("request", request => {
    if (request.resourceType() === "image" || /\/(preview|references|tools)\/|\.(png|gif|webp|jpe?g)(?:\?|$)/i.test(request.url())) {
      assets.push(request.url());
    }
  });
  page.on("response", response => {
    if (response.request().resourceType() === "script" && response.ok()) chunks.push(response.text());
  });
  return async (login: boolean) => {
    const scripts = (await Promise.all(chunks)).join("\n");
    assert.equal(scripts.includes("mcmods.dialogues.v1."), login);
    assert.equal(scripts.includes("Missing 404 element"), !login);
    assert.deepEqual(assets, []);
  };
}
