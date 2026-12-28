import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium, type Browser } from "playwright";
import sharp from "sharp";
import { mountComponents } from "./component-mount.mts";

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: process.env.MCMODS_BROWSER_CHANNEL, args: ["--enable-unsafe-swiftshader"] });
});
after(async () => { await browser?.close(); });

for (const deviceScaleFactor of [1, 2]) test(`native skin and ${deviceScaleFactor === 2 ? "private" : "public"} model canvases resize at DPR ${deviceScaleFactor}`, { timeout: 40_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor, isMobile: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const api = "https://api.example.test";
    const origin = "https://www.example.test";
    const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: "#008488" } }).png().toBuffer();
    const reads: string[] = [];
    let failNextTexture = false;
    const model = { textures: { all: "audit:block/test" }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: "#all" } } }] };
    if (deviceScaleFactor === 2) await context.addCookies([{ name: "session", value: "fixture", httpOnly: true, secure: true, url: api }]);
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.fulfill({ contentType: "text/html", body: `<meta name="viewport" content="width=device-width,initial-scale=1">
        <style>body{margin:0}.relative{position:relative}.absolute{position:absolute}.inset-0{inset:0}.preview{width:100%;height:260px}</style>` });
      if (url.origin !== api || (await route.request().allHeaders()).cookie !== (deviceScaleFactor === 2 ? "session=fixture" : undefined)) return route.abort();
      const path = url.pathname;
      reads.push(path);
      const headers = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" };
      if (path.includes("/textures/") && failNextTexture) {
        failNextTexture = false;
        return route.fulfill({ status: 404, headers });
      }
      if (path.endsWith(".png")) return route.fulfill({ headers, contentType: "image/png", body: png });
      return route.fulfill({ headers, json: path.includes("blockstates") ? { variants: { "": { model: "audit:block/test" } } } : model });
    });
    await page.goto(origin);
    const renderer = "lib/mcmods-exporter/renderer/";
    const sources = Object.fromEntries(["meshResources", "structureLoadControl", "modelDefinition", "modelGeometry", "objModel", "modelTextures"]
      .map(name => ["./" + name + ".mts", renderer + name + ".mts"]));
    for (const file of ["controls/OrbitControls.js", "loaders/OBJLoader.js", "loaders/MTLLoader.js"]) {
      sources["three/examples/jsm/" + file] = "node_modules/three/examples/jsm/" + file;
    }
    await mountComponents(page, {
      ...sources,
      skin: "components/minecraft-skin/SkinViewerCanvas.tsx",
      block: "components/mcmods-exporter/BlockModelCanvas.tsx",
      model: renderer + "minecraftBlockModel.ts", http: renderer + "httpAssetSource.ts",
      "@/lib/mcmods-exporter/renderer/renderFrames.mts": renderer + "renderFrames.mts",
      "@/app/_lib/skin-texture-access.mts": "app/_lib/skin-texture-access.mts",
      "./deployment-env.mts": "app/_lib/deployment-env.mts",
    }, {
      three: await readFile("node_modules/three/build/three.cjs", "utf8"),
      "@/app/_lib/i18n-provider": "exports.useI18n=()=>({t:key=>key});",
      "@/lib/mcmods-exporter/renderer": 'Object.assign(exports,require("model"),require("./meshResources.mts"),{disposeStructureGroup:require("./meshResources.mts").disposeMeshResources});',
    }, `
      process.env.NEXT_PUBLIC_API_BASE_URL="${api}";
      const draws = WebGL2RenderingContext.prototype.drawElements;
      WebGL2RenderingContext.prototype.drawElements = function(...args) {
        if (this.canvas === document.querySelector("canvas")) {
          this.canvas.dataset.frames = String(Number(this.canvas.dataset.frames || 0) + 1);
        }
        return draws.apply(this, args);
      };
      const files=["blockstates/test.json","models/block/test.json","textures/block/test.png"].map(path=>"assets/audit/"+path);
      const assets=()=>new (require("http").IndexedHttpAssetSource)(files,path=>"${api}/"+path);
      function Demo(){
        const [outer,setOuter]=React.useState(true);
        const [source,setSource]=React.useState(assets);
        return h(React.Fragment,null,h("button",{onClick:()=>setOuter(!outer)},"Outer"),
          h("button",{onClick:()=>setSource(assets())},"Reload"),
          h(require("skin").SkinViewerCanvas,{className:"preview",skinUrl:"${api}/skin.png",autoRotate:true,showOuterLayer:outer}),
          h(require("block").BlockModelCanvas,{className:"preview",assetSource:source,blockId:"audit:test"}));
      }
      root.render(h(Demo));
    `);
    await page.waitForFunction(() => document.querySelectorAll("canvas").length === 2 && !document.body.textContent?.includes("entry.loadingModel") && !document.body.textContent?.includes("common.loading"));
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.deepEqual(reads.sort(), ["/assets/audit/blockstates/test.json", "/assets/audit/models/block/test.json", "/assets/audit/textures/block/test.png", "/skin.png"]);
    await page.locator("canvas").first().evaluate(canvas => canvas.setAttribute("data-camera", "retained"));
    await page.getByRole("button", { name: "Outer" }).click();
    for (const width of [390, 345]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForFunction(width => [...document.querySelectorAll("canvas")].every(canvas =>
        canvas.width === width * devicePixelRatio && canvas.height === 260 * devicePixelRatio &&
        canvas.clientWidth === canvas.parentElement?.clientWidth && canvas.clientHeight === 260), width);
      for (const canvas of await page.locator("canvas").all()) {
        const box = await canvas.boundingBox();
        assert.ok(box);
        await canvas.evaluate(node => {
          node.removeAttribute("data-hit");
          node.addEventListener("pointerdown", event => {
            const pointer = event as PointerEvent;
            const rect = node.getBoundingClientRect();
            node.setAttribute("data-hit", [(pointer.clientX - rect.left) / rect.width, (pointer.clientY - rect.top) / rect.height].join(","));
          }, { once: true, capture: true });
        });
        await page.mouse.click(box.x + .8 * box.width, box.y + .8 * box.height);
        const coordinates = (await canvas.getAttribute("data-hit"))?.split(",").map(Number);
        assert.ok(coordinates && coordinates.length === 2, "pointer hits the resized canvas");
        assert.ok(coordinates.every(value => Math.abs(value - .8) < .01));
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
        document.documentElement.clientWidth <= (visualViewport?.width ?? innerWidth) + 1));
    }
    assert.equal(await page.locator("[data-camera=retained]").count(), 1);
    assert.equal(reads.length, 4);
    // The rotating skin stops submitting actual WebGL draws off screen or under reduced motion.
    const frames = () => page.locator("canvas").first().evaluate(node => Number(node.dataset.frames));
    const advancing = async () => page.waitForFunction(before => Number(document.querySelector("canvas")?.dataset.frames) > before, await frames());
    const stopped = async () => {
      await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      const baseline = await frames();
      await page.waitForTimeout(180);
      assert.equal(await frames(), baseline);
    };
    await advancing();
    await page.evaluate(() => { document.body.style.height = "2500px"; window.scrollTo(0, 1400); });
    await stopped();
    await page.evaluate(() => window.scrollTo(0, 0));
    await advancing();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await stopped();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await advancing();
    failNextTexture = true;
    await page.getByRole("button", { name: "Reload" }).click();
    const failed = page.getByRole("alert").filter({ hasText: "preview.texture" });
    await failed.waitFor();
    await failed.getByRole("button", { name: "common.retry" }).click();
    await page.waitForFunction(() => document.querySelectorAll("canvas").length === 2 && !document.body.textContent?.includes("entry.loadingModel") && !document.body.textContent?.includes("common.loading"));
    await failed.waitFor({ state: "detached" });
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal(reads.filter(path => path.includes("/textures/")).length, 3);
  } finally { await context.close(); }
});

test("timezone picker bounds its first page, filters by identifier and restores focus", { timeout: 20_000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    page.setDefaultTimeout(5000);
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">');
    await mountComponents(page, {
      picker: "app/_components/timezone-picker.tsx",
      "./picker-dialog": "app/_components/picker-dialog.tsx",
      "./picker-dialog-focus": "app/_components/picker-dialog-focus.ts",
      "../_lib/timezones": "app/_lib/timezones.ts",
    }, { "../_lib/i18n-provider": 'exports.useI18n=()=>({locale:"en-US",t:key=>key});' },
    'root.render(h(require("picker").TimezonePicker,{value:"UTC",onChange:value=>document.title=value}));');
    const trigger = page.getByRole("main").getByRole("button");
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.equal(await dialog.locator("[aria-pressed]").count(), 36);
    const search = dialog.getByRole("searchbox");
    await search.fill("Asia/Shanghai");
    await search.press("Enter");
    await dialog.getByRole("button", { name: /Asia\/Shanghai/ }).click();
    assert.equal(await dialog.locator("[aria-pressed]").count(), 1);
    await dialog.getByRole("button", { name: "common.confirm" }).click();
    assert.equal(await page.title(), "Asia/Shanghai");
    await trigger.click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement === document.querySelector("main button"));
  } finally { await page.close(); }
});
