import assert from "node:assert/strict";
import sharp from "sharp";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start(undefined, ["--enable-unsafe-swiftshader"]));
after(async () => fixture.close());

const pagePath = "/mods/fixture-mod/resources/resource01?version=version01";
const detailPath = "/api/v1/mods/fixture-mod/content-resources/resource01";
const entryPath = "/api/v1/export-revisions/revision01/entry-detail";
const ownerTitle = "Synthetic pending resource title";
const publicTitle = "Synthetic published resource title";

function resourceDetail(owner: boolean) {
  const name = owner ? ownerTitle : publicTitle;
  return {
    entityId: "resource01", publicId: "resource01", kindCode: "minecraft.item", canonicalId: "fixture:item",
    capabilities: { editResource: owner },
    versions: [{ publicId: "version01", label: "1.0", status: "active", registry: "items", revisionId: "revision01", hasDetail: true }],
    details: [{
      versionPublicId: "version01", entryTypeCode: "item", definitionSchemaVersion: 1,
      defaultLocale: "en-US", definition: {}, status: owner ? "pending" : "active",
      localizations: [{ locale: "en-US", name, summary: "", contentMarkdown: `Introduction for ${name}` }],
    }],
  };
}

function entryDetail(owner: boolean) {
  const type = owner ? "Synthetic pending recipe" : "Synthetic published recipe";
  return { data: { recipes: [{ id: "fixture:recipe", type }], uses: [], modelAvailable: false, modelAssetPaths: [] } };
}

const publicEndpoints: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === `${detailPath}/similar`) return { data: { items: [], groupId: "" } };
  if (path.startsWith("/api/v1/content-metrics/resource01")) return { status: 404, error: "No synthetic metrics" };
  if (path === "/api/v1/comment-targets/mod_resource/resource01~version01/comments") {
    return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
  }
};

test("versioned resource detail drops the previous account's title, actions and pending recipe request", { timeout: 25_000 }, async () => {
  const ownerEntryStarted = Promise.withResolvers<void>();
  const finishOwnerEntry = Promise.withResolvers<void>();
  const verifyingNextActor = Promise.withResolvers<void>();
  const finishVerification = Promise.withResolvers<void>();
  let owner = true;
  const browser = await fixture.page(async request => {
    const { path } = request;
    if (path === "/api/v1/auth/me") {
      if (!owner) { verifyingNextActor.resolve(); await finishVerification.promise; }
      const id = owner ? "actorA" : "actorB";
      return { data: { id, username: id, email: `${id}@example.invalid`, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    }
    if (path === detailPath) return { data: resourceDetail(owner) };
    if (path === entryPath) {
      const requestedByOwner = owner;
      if (requestedByOwner) { ownerEntryStarted.resolve(); await finishOwnerEntry.promise; }
      return entryDetail(requestedByOwner);
    }
    return publicEndpoints(request);
  });
  try {
    const { page } = browser;
    const oldEntryAborted = page.waitForEvent("requestfailed", request => new URL(request.url()).pathname === entryPath);
    // The red run can stop at the stale-title assertion before the request is canceled.
    void oldEntryAborted.catch(() => undefined);
    await page.goto(`${fixture.origin}${pagePath}`);
    await page.getByRole("heading", { name: ownerTitle }).waitFor();
    await page.getByText(`Introduction for ${ownerTitle}`).waitFor();
    const edit = page.getByRole("link", { name: "Edit", exact: true });
    await edit.waitFor();
    assert.match((await edit.getAttribute("href")) || "", /\/resource01\/edit\?version=version01/);
    await ownerEntryStarted.promise;

    owner = false;
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actorB" })));
    await verifyingNextActor.promise;
    await page.locator('header button[title="actorA"]').waitFor({ state: "detached" });
    assert.equal(await page.getByRole("heading", { name: ownerTitle }).count(), 0, "hide the previous account's pending title during verification");
    assert.equal(await page.getByText(`Introduction for ${ownerTitle}`).count(), 0);
    assert.equal(await edit.count(), 0);
    const interrupted = await oldEntryAborted;
    assert.equal(interrupted.failure()?.errorText, "net::ERR_ABORTED");

    finishVerification.resolve();
    await page.locator('header button[title="actorB"]').waitFor();
    await page.getByRole("heading", { name: publicTitle }).waitFor();
    await page.getByText("Synthetic published recipe", { exact: true }).first().waitFor();
    finishOwnerEntry.resolve();
    assert.equal(await page.getByText("Synthetic pending recipe", { exact: true }).count(), 0);
    assert.equal(await edit.count(), 0);
  } finally {
    finishVerification.resolve();
    finishOwnerEntry.resolve();
    await browser.close();
  }
});

test("an imported block-item alias keeps its recipe without a placement lookup", async () => {
  let lookups = 0;
  const browser = await fixture.page(request => {
    if (request.path === detailPath) {
      const data = resourceDetail(false);
      return { data: { ...data, details: [{ ...data.details[0], sectionPublicId: "" }] } };
    }
    if (request.path === entryPath) return entryDetail(false);
    if (request.path === detailPath + "/similar") lookups++;
    return publicEndpoints(request);
  }, { role: "guest" });
  try {
    await browser.page.goto(fixture.origin + pagePath);
    await browser.page.getByText("Synthetic published recipe", { exact: true }).first().waitFor();
    assert.equal(lookups, 0);
    assert.equal(await browser.page.locator('main header a[href*="/data/sections/"]').count(), 0);
  } finally {
    await browser.close();
  }
});

test("the current published resource and recipe are still available to guests", async () => {
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
    if (request.path === detailPath) return { data: resourceDetail(false) };
    if (request.path === entryPath) return entryDetail(false);
    return publicEndpoints(request);
  });
  try {
    await browser.page.goto(`${fixture.origin}${pagePath}`);
    await browser.page.getByRole("heading", { name: publicTitle }).waitFor();
    await browser.page.getByText("Synthetic published recipe", { exact: true }).first().waitFor();
    assert.equal(await browser.page.getByRole("link", { name: "Edit", exact: true }).count(), 0);
  } finally {
    await browser.close();
  }
});

test("F06 expanded recipes retry smaller windows, resolve layout references and keep both cursors independent", async () => {
  const queries: URLSearchParams[] = [];
  const { page, close } = await fixture.page(request => {
    if (request.path === detailPath) return { data: resourceDetail(false) };
    if (request.path !== entryPath) return publicEndpoints(request);
    const params = request.url.searchParams;
    queries.push(params);
    if (queries.length === 1) return { status: 422, error: "reduce", code: "RECIPE_EXPANSION_LIMIT" };
    const offset = Number(params.get("alternativeOffset"));
    const produced = params.get("recipesCursor");
    const used = params.get("usesCursor");
    const layout = { layout_kind: "shaped", canvas: { width: 100, height: 80 }, slots: [
      { role: "input", rect: { x: 3, y: 3, width: 16, height: 16 }, nextAlternativeOffset: offset ? undefined : 8,
        alternatives: [{ id: offset ? "example:two" : "example:one", amount: 1, names: { en_us: "Option" } }] },
    ] };
    const first = { entityId: "recipe001", recipeId: "example:one", type: "craft", layout };
    return { data: {
      recipes: [produced ? { ...first, entityId: "recipe002", recipeId: "example:produced" } : first],
      uses: [used ? { ...first, entityId: "recipe003", recipeId: "example:used" }
        : produced ? first : { entityId: "recipe001", type: "craft", layoutRef: "recipe001", recipeId: "example:one" }],
      recipesHasMore: !produced, recipesNextCursor: produced ? "" : "next-production",
      usesHasMore: !used, usesNextCursor: used ? "" : "next-usage",
      modelAvailable: false, modelAssetPaths: [],
    } };
  }, { role: "guest" });
  try {
    await page.goto(fixture.origin + pagePath);
    const uses = page.getByRole("navigation", { name: "Used in recipes", exact: true });
    const outputs = page.getByRole("navigation", { name: "Recipes", exact: true });
    const more = uses.getByRole("button", { name: "Load more ingredient options" });
    await more.click();
    await more.waitFor({ state: "detached" });
    assert.equal(queries[0].get("recipeLimit"), "20");
    assert.equal(queries[1].get("recipeLimit"), "10");
    assert.equal(queries[2].get("alternativeOffset"), "8");
    await outputs.getByRole("button", { name: "Next", exact: true }).click();
    await outputs.getByRole("button", { name: "Previous" }).waitFor();
    await uses.getByRole("button", { name: "Next", exact: true }).click();
    await uses.getByRole("button", { name: "Previous" }).waitFor();
    assert.equal(queries[3].get("recipesCursor"), "next-production");
    assert.equal(queries[3].get("usesCursor"), null);
    assert.equal(queries[4].get("usesCursor"), "next-usage");
    assert.equal(queries[4].get("recipesCursor"), null);
    assert.equal(queries.length, 5);
  } finally { await close(); }
});

const mesh = "a".repeat(64);

for (const kind of ["block", "entity_type", "item", "fluid", "mob_effect", "air"]) {
  test("Imported resource · " + kind + " · public assets, exact version, JEI and actions", { timeout: 25000 }, async () => {
    const png = {
      contentType: "image/png",
      bytes: await sharp({ create: { width: 16, height: 16, channels: 4, background: "#36a77d" } }).png().toBuffer(),
    };
    const objectId = kind === "air" ? "minecraft:air" : "fixture:" + kind;
    const registry = kind === "air" ? "blocks" : kind + "s";
    const model = kind === "block" || kind === "entity_type";
    const legacy = kind === "item";
    const blockstatePath = "assets/fixture/blockstates/block.json";
    const modelPath = "assets/fixture/models/block/model.json";
    const texturePath = "assets/fixture/textures/block/wood.png";
    const background = "layouts/test & board.png";
    const linked = "/mods/other-mod/resources/resource02?version=version02";
    const requests: string[] = [];
    const hits: string[] = [];
    const slots = [
      { role: "input", rect: { x: 8, y: 8, width: 16, height: 16 }, alternatives: [{
        id: "other:wood", names: { zh_cn: "木材" }, publicId: "resource02", sourceVersionPublicId: "version02",
        sourceRevisionId: "rev2", sourceModSiteId: "other-mod", iconPath: "other.png", amount: 2,
      }] },
      { role: "input", rect: { x: 35, y: 8, width: 16, height: 16 }, alternatives: [{
        rawResourceId: "minecraft:flowing_water", unresolved: true, amount: 500, unit: "mB",
      }] },
    ];
    const recipe = { entityId: "recipe001", type: "craft", layout: {
      background, layout_kind: "shaped", canvas: { width: 80, height: 40 }, slots,
    } };
    const { page, close } = await fixture.page(request => {
      const { path, url } = request;
      if (path === detailPath) {
        const data = resourceDetail(true);
        return { data: { ...data, kindCode: "minecraft." + (kind === "air" ? "block" : kind),
          canonicalId: kind === "air" ? objectId : "fixture:alias",
          versions: [{ ...data.versions[0], ...(legacy ? { registry: "", revisionId: "" } : { registry, objectId }) }],
          details: [{ ...data.details[0], sectionPublicId: "section01", publishedRevisionId: "manual001" }],
        } };
      }
      if (path.endsWith("/content-sections")) {
        assert.equal(url.searchParams.get("locale"), "zh-CN");
        return { data: { items: [{ publicId: "section01", code: "item_block", displayName: "Item Block", localizations: [] }] } };
      }
      if (path === "/api/v1/catalog/resources/resource01/versions" && legacy) {
        hits.push("legacy");
        return { data: { versions: [
          { publicId: "version02", hasDetail: true, revisionId: "wrong" },
          { publicId: "version01", hasDetail: true, modSiteId: "foreign", revisionId: "foreign" },
          { publicId: "version01", hasDetail: true, modSiteId: "fixture-mod", registry, objectId, revisionId: "revision01" },
        ] } };
      }
      if (path === entryPath) {
        hits.push("entry");
        assert.equal(url.searchParams.get("includeLayouts"), "1");
        assert.equal(url.searchParams.get("objectId"), objectId);
        assert.equal(url.searchParams.get("registry"), registry);
        const variant = { variantId: "default", uvComplete: true, uvSpace: "normalized", uvOrigin: "top_left",
          quadCount: 1, textures: [{ path: texturePath }], meshUrl: "/api/v1/export-revisions/revision01/meshes/" + mesh };
        return { data: { registry, objectId,
          previewPath: kind !== "air" && kind !== "fluid" ? "preview.png" : "",
          texturePaths: kind === "fluid" || model ? [texturePath] : [], modelAvailable: model,
          blockEntityModel: kind === "entity_type" ? { modelAvailable: true, variants: [variant] } : undefined,
          ...(kind === "block" && { blockstatePath, modelAssetPaths: [modelPath] }),
          recipes: legacy ? [recipe] : [], uses: legacy ? [{ entityId: recipe.entityId, layoutRef: recipe.entityId }] : [],
        } };
      }
      if (path.endsWith("/meshes/" + mesh)) {
        requests.push("mesh");
        return { contentType: "application/json", bytes: Buffer.from(JSON.stringify({ schema_version: "mcmods-uv-quad-mesh/v1", coordinate_space: "block_units",
          uv_space: "normalized", uv_origin: "top_left", faces: [{ vertices: [[0,0],[1,0],[1,1],[0,1]]
            .map(([x,y]) => ({ position: [x,y,0], uv: [x,y], normal: [0,0,1] })) }] })) };
      }
      if (path.endsWith("/assets/content")) {
        const asset = url.searchParams.get("path")!;
        requests.push(asset);
        if (asset === "other.png") assert(path.includes("/rev2/"));
        if ([texturePath, "preview.png", background, "other.png"].includes(asset)) return png;
        const model = asset === blockstatePath ? { variants: { "": { model: "fixture:block/model" } } }
          : asset === modelPath ? { elements: [{ from: [0,0,0], to: [16,16,16],
            faces: Object.fromEntries(["up","down","north","south","west","east"].map(face => [face, { texture: "fixture:block/wood" }])) }] } : undefined;
        if (model) return { bytes: Buffer.from(JSON.stringify(model)), contentType: "application/json" };
      }
      return publicEndpoints(request);
    }, { role: "reader", locale: "zh-CN", colorScheme: legacy ? "dark" : "light", viewport: { width: 1440, height: 900 } });
    try {
      await page.goto(fixture.origin + pagePath);
      await page.locator("main header").getByText(/物品与方块/).waitFor();
      for (const label of ["历史版本", "编辑"]) {
        const link = page.locator("main header").getByRole("link", { name: label, exact: true });
        await link.locator("svg").waitFor();
        assert.equal((await link.innerText()).trim(), "");
      }
      const preview = page.locator("main aside figure").first();
      if (model) {
        const canvas = preview.locator("canvas");
        await canvas.waitFor({ timeout: 10000 });
        await page.waitForFunction(() => document.querySelector("figure canvas") && !document.querySelector("figure .absolute.inset-0.grid"));
        assert(requests.includes(texturePath));
        assert(requests.includes(kind === "block" ? modelPath : "mesh"));
        if (kind === "block") {
          const { data, info } = await sharp(await canvas.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
          const { width, height, channels } = info;
          const background = data.subarray(0, channels);
          let painted = 0;
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const offset = (y * width + x) * channels;
            if (data.subarray(offset, offset + channels).equals(background)) continue;
            painted++;
            assert(Math.min(x, y, width - 1 - x, height - 1 - y) >= 4, "The initial model clips the canvas edge");
          }
          assert(painted > width * height / 5, "Model should occupy a useful part of the preview");
        }
        await canvas.press("ArrowLeft");
        await preview.getByRole("button", { name: "2D" }).click();
        await canvas.waitFor({ state: "detached" });
      }
      if (kind === "air") {
        await preview.getByText(objectId).waitFor();
        assert.equal(await preview.locator("img").count(), 0);
        assert.deepEqual(requests, []);
      } else {
        await preview.locator("img").evaluate(el => (el as HTMLImageElement).decode());
        assert(requests.includes(kind === "fluid" ? texturePath : "preview.png"));
      }
      if (legacy) {
        for (const title of ["合成表 / 获取方式", "用途"]) await page.getByRole("heading", { name: title, exact: true }).waitFor();
        const boards = page.locator("[data-recipe-canvas]");
        assert.equal(await boards.count(), 2);
        for (const board of await boards.all()) {
          const slot = board.locator("a").first();
          assert.equal(await slot.getAttribute("href"), linked);
          await slot.hover();
          await page.getByRole("tooltip").filter({ hasText: "other:wood" }).waitFor();
          await page.keyboard.press("Escape");
          await board.locator("img").evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())));
          assert.equal(await board.locator("a").count(), 1);
          assert.match(await board.innerText(), /500 mB/);
        }
        assert(requests.includes(background) && requests.includes("other.png"));
        await page.setViewportSize({ width: 390, height: 844 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.deepEqual(hits, legacy ? ["legacy", "entry"] : ["entry"]);
      assert(!await preview.getByText("?", { exact: true }).count());
    } finally { await close(); }
  });
}
