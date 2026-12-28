import assert from "node:assert/strict";
import type { Locator, Page } from "playwright";
import type { APIHandler } from "./fixture.mts";

// Observe the first frame from before navigation. Waiting for [data-night="1"]
// alone would also pass after an incorrect daylight frame and an entire sunset.
export async function watchNightEntry(page: Page, attribute: "data-mc-night" | "data-nf-night", saved: boolean) {
  await page.addInitScript(({ attribute, saved }) => {
    const initialKeys = localStorage.length;
    if (saved) localStorage.setItem("mcmods-theme", "dark");
    // Check the CSS fallback as well as the first fully painted canvas.
    let daylight = false;
    function beforeMount() {
      const main = document.querySelector("main");
      if (main?.querySelector("canvas[data-night]")) return;
      if (main?.querySelector("canvas") && main.getClientRects().length) {
        const color = getComputedStyle(main).backgroundColor.match(/\d+/g)!.map(Number);
        if (color[0] > 100 && color[1] > 140 && color[2] > 200) daylight = true;
      }
      requestAnimationFrame(beforeMount);
    }
    requestAnimationFrame(beforeMount);
    const observer = new MutationObserver(records => {
      const first = records.find(record => record.target instanceof HTMLCanvasElement);
      if (!first) return;
      observer.disconnect();
      const canvas = first.target as HTMLCanvasElement;
      const second = records.find(record => record.target === canvas && record !== first);
      const ctx = canvas.getContext("2d")!;
      const { data } = ctx.getImageData(0, 2, canvas.width, 8);
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        // Allow isolated stars. A blank, unpainted backing store also fails.
        if (data[i] < 64 && data[i + 1] < 80 && data[i + 2] > 24 && data[i + 2] < 125) dark++;
      }
      canvas.dataset.firstFrame = JSON.stringify({
        initialKeys, daylight, phase: second ? second.oldValue : canvas.dataset.night,
        flag: canvas.closest("main")!.getAttribute(attribute),
        root: document.documentElement.classList.contains("dark"),
        sky: dark * 4 / data.length,
      });
    });
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["data-night"], attributeOldValue: true });
  }, { attribute, saved });
  return async () => {
    const canvas = page.locator("main canvas[data-first-frame]");
    await canvas.waitFor();
    const first = JSON.parse((await canvas.getAttribute("data-first-frame"))!);
    assert.equal(first.initialKeys, 0);
    assert.equal(first.daylight, false);
    assert.equal(first.phase, "1");
    assert.equal(first.flag, "true");
    assert.equal(first.root, true);
    assert(first.sky > .95, JSON.stringify(first));
    assert.equal(await canvas.getAttribute("data-night"), "1");
    assert.equal(await page.locator("main").getAttribute(attribute), "true");
    assert.equal(await page.evaluate(() => localStorage.getItem("mcmods-theme")), saved ? "dark" : null);
    return first.sky as number;
  };
}

export async function checkSystemOrbit(page: Page) {
  for (const colorScheme of ["light", "dark"] as const) {
    const dark = colorScheme === "dark";
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction(dark => {
      const phase = Number(document.querySelector("main canvas")?.getAttribute("data-night"));
      return document.documentElement.classList.contains("dark") === dark && phase > .1 && phase < .9;
    }, dark);
    await page.locator(`main canvas[data-night="${Number(dark)}"]`).waitFor({ timeout: 10_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem("mcmods-theme")), null);
  }
}

// Read the entire strip, including pixels behind the form and below the fold.
// The backing scale can be lower than devicePixelRatio on a tall canvas.
export async function checkDirt(canvas: Locator, top: number) {
  const sample = await canvas.evaluate((node, top) => {
    const c = node as HTMLCanvasElement;
    const y = Math.ceil(top * c.height / c.clientHeight);
    if (y >= c.height) throw Error("No underground pixels to sample");
    const { data } = c.getContext("2d")!.getImageData(0, y, c.width, c.height - y);
    let green = 0, minRed = 255, maxRed = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1];
      // Catches both the green day fringe and cyan night fringe, even when b > g.
      if (g > r + 12) green++;
      minRed = Math.min(minRed, r);
      maxRed = Math.max(maxRed, r);
    }
    return { y, pixels: data.length / 4, green, minRed, maxRed, night: c.dataset.night };
  }, top);
  assert.equal(sample.green, 0, JSON.stringify(sample));
  assert(sample.minRed > 0 && sample.maxRed - sample.minRed > 10, JSON.stringify(sample));
}

export async function checkRounded(elements: Locator, radius = 8) {
  const styles = await elements.evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node);
    return {
      clip: [style.clipPath, getComputedStyle(node, "::before").clipPath, getComputedStyle(node, "::after").clipPath],
      radius: style.borderRadius, shadow: style.boxShadow, filter: style.filter, border: style.borderWidth,
    };
  }));
  assert(styles.length, String(elements));
  for (const style of styles) {
    assert.deepEqual(style.clip, ["none", "none", "none"], String(elements));
    assert.equal(style.radius, radius + "px", String(elements));
    assert.equal(style.filter, "none");
    if (radius === 16) {
      assert.equal(style.border, "1px");
      assert.notEqual(style.shadow, "none");
    } else assert.equal(style.shadow, "none");
  }
}

export async function checkFocusRing(control: Locator) {
  assert.deepEqual(await control.evaluate(el => {
    const s = getComputedStyle(el);
    return [el.matches(":focus-visible"), s.forcedColorAdjust, s.outlineStyle, s.outlineWidth, s.outlineOffset, s.boxShadow];
  }), [true, "auto", "solid", "2px", "2px", "none"]);
}

export async function checkMotionCSS(page: Page) {
  const violations = await page.evaluate(() => {
    const failures: string[] = [];
    function inspect(rules: CSSRuleList) {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule && rule.style.transitionProperty &&
            !rule.style.transitionProperty.split(",").every(p => ["none", "opacity", "transform"].includes(p.trim()))) {
          failures.push(rule.selectorText + " " + rule.style.transitionProperty);
        }
        if (rule instanceof CSSKeyframeRule && [...rule.style].some(p => !["opacity", "transform"].includes(p))) {
          failures.push(rule.cssText);
        }
        if (rule instanceof CSSGroupingRule || rule instanceof CSSKeyframesRule || rule instanceof CSSStyleRule) inspect(rule.cssRules);
      }
    }
    for (const sheet of document.styleSheets) inspect(sheet.cssRules);
    return failures;
  });
  assert.deepEqual(violations, []);
}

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
    // Check the actual sprite palettes too, independently of the descriptors.
    assert.equal(scripts.includes("94522b a45f34 8e4c29"), login, "leather cap");
    assert.equal(scripts.includes("180e11 1f1017 211218"), !login, "chest cavity");
    assert.equal(scripts.includes("#181328"), !login, "404 digit outline");
    assert.deepEqual(assets, []);
  };
}
