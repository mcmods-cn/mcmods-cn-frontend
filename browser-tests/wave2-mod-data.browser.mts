import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture({ channel: "chrome" });
before(() => fixture.start(undefined, ["--enable-unsafe-swiftshader"]));
after(() => fixture.close());
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const mod = { id: "project01", uniqueId: "project01", siteId: "mek", primaryName: "Mekanism", defaultLocale: "en-US",
  summary: "Energy cube", primaryCategory: "technology", environment: "bothRequired", officialStatus: "active",
  sourceStatus: "open", compatibilities: [], galleryImages: [], authors: [], relationshipGroups: [], localizations: [],
  modIds: [], links: [], tags: [], searchKeywords: [], bodyMarkdown: "Mod", reviewStatus: "approved", updatedAt: "2026-12-01" };
const version = { publicId: "version01", label: "1.21.1 NeoForge", minecraftVersions: ["1.21.1"], loaders: ["neoforge"],
  modVersion: "10.7.20", status: "active" };
const section = { publicId: "section01", versionPublicId: version.publicId, templatePublicId: "template1",
  templateBuiltin: true, templateCode: "item_block", parentPublicId: "", ordinal: 7, defaultLocale: "en-US",
  displayMode: "compact", localizations: [], layoutGeneration: 12, publishedRevisionId: "revision12", resourceCount: 64 };
const support: APIHandler = ({ path }) => {
  if (path.endsWith("/mods/mek/editor") || path.endsWith("/mods/mek")) return { data: mod };
  if (path.endsWith("/content-versions")) return { data: { items: [version] } };
  if (path.endsWith("/content-sections")) return { data: { items: [section] } };
  if (path.endsWith("/content-templates")) return { data: { items: [] } };
  if (path === "/api/v1/review-locks/mod/project01") return { data: { locked: false } };
  if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
  if (path.endsWith("/follow")) return { data: { followed: false } };
  if (path.endsWith("/similar")) return { data: { items: [] } };
  if (path.endsWith("/comments")) return { data: { items: [], total: 0, capabilities: { canCreate: false } } };
  if (/\/(content|content-metrics|ratings)\//.test(path)) return { status: 404, error: "No rating or translation" };
};
const workspace = "/mods/mek/data/edit?version=version01";

test("1 · changes are immediate, use live concurrency fields, recover after conflict and respect review", async () => {
  const live = { ...section };
  const writes: Record<string, unknown>[] = [];
  const first = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async req => {
    if (req.path.endsWith("/content-sections")) return { data: { items: [live] } };
    if (!req.path.endsWith("/section01/layout")) return support(req);
    if (req.method === "GET") return { data: { section: live, items: [], categories: [] } };
    const patch = JSON.parse(req.body);
    writes.push(patch);
    if (writes.length === 1) await first.promise;
    if (writes.length === 4) return { status: 409, error: "Layout changed" };
    if (writes.length === 5) return { data: { reviewStatus: "pending", changeRequestId: "review005" } };
    live.displayMode = patch.displayMode;
    live.publishedRevisionId = "revision" + (++live.layoutGeneration);
    return { data: { reviewStatus: "approved", revisionId: live.publishedRevisionId } };
  });
  try {
    await page.goto(fixture.origin + workspace);
    const large = page.getByRole("button", { name: /^Large-icon/ });
    const small = page.getByRole("button", { name: /^Small-icon/ });
    await large.click();
    assert.equal(await large.getAttribute("aria-pressed"), "true");
    assert(await small.isDisabled());
    first.resolve();
    await small.click();
    await large.click();
    await small.click();
    await page.getByText("Layout changed").waitFor();
    await small.click();
    await page.getByText(/review005/).waitFor();
    assert.equal(await large.getAttribute("aria-pressed"), "true");
    await small.click();
    await page.locator('button[aria-pressed="true"]:enabled').filter({ hasText: /^Small-icon/ }).waitFor();
    assert.deepEqual(writes.map(w => w.displayMode), ["large", "compact", "large", "compact", "compact", "compact"]);
    assert.deepEqual(writes.map(w => w.baseLayoutGeneration), [12, 13, 14, 15, 15, 15]);
    for (const w of writes) {
      assert.deepEqual(Object.keys(w).sort(), ["baseLayoutGeneration", "baseRevisionId", "displayMode", "reason", "rootSectionPublicId", "versionPublicId"]);
      assert.equal(w.baseRevisionId, "revision" + w.baseLayoutGeneration);
    }
  } finally { first.resolve(); await close(); }
});

test("2 · a ZIP uses the scoped relay, recovers after a failed PUT, polls and reports published icons", async () => {
  const base = "/api/v1/mods/mek/catalog-imports";
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: "#1dd6bb" } }).png().toBuffer();
  const bytes = Buffer.from(zipSync({ "mekanism__basic_energy_cube__0.png": png }));
  const requests: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const job = { id: "job000001", status: "importing", currentStage: "database", progress: 72, actions: [], source: "iconexporter" };
  let reads = 0, put = 0;
  const { page, close } = await fixture.page(req => {
    if (!req.path.startsWith(base)) return support(req);
    const path = req.path.slice(base.length);
    requests.push(req.method + path);
    if (path === "/uploads/content") {
      bodies.push({ ticket: req.headers["x-upload-ticket"], type: req.headers["content-type"] });
      return ++put === 1 ? { status: 502, error: "Relay failed" } : { status: 204 };
    }
    if (req.method === "POST") bodies.push(JSON.parse(req.body));
    if (path === "/uploads/presign") return { data: { ...JSON.parse(req.body), category: "catalog-import:mek",
      method: "PUT", uploadRequired: true, objectKey: "owned/icons.zip", url: base + "/uploads/content",
      headers: { "X-Upload-Ticket": "fixture-ticket", "Content-Type": "application/octet-stream" } } };
    if (path === "/uploads/complete") return { status: 201, data: { id: "file00001" } };
    if (!path) return { status: 202, data: job };
    if (path === "/job000001") return { data: ++reads === 1 ? job : {
      ...job, progress: 100, currentStage: "complete", reviewStatus: "published", status: "ready", errorDetail: { entryCount: 2, pngAssetCount: 6 },
    } };
  }, mobile);
  const transfers: Buffer[] = [];
  page.on("request", request => { if (request.method() === "PUT") transfers.push(request.postDataBuffer()!); });
  try {
    await page.goto(fixture.origin + workspace + "&import=icon");
    await page.locator('input[type="file"][accept*=".zip"]').setInputFiles({ name: "icons.zip", mimeType: "application/x-zip-compressed", buffer: bytes });
    await page.getByText("Relay failed", { exact: true }).waitFor();
    assert.deepEqual(requests, ["POST/uploads/presign", "PUT/uploads/content"]);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("72%", { exact: true }).waitFor();
    await page.getByText("Icons updated · 2").waitFor();
    await page.getByText("Icons matched · 2").waitFor();
    assert.deepEqual(requests.slice(2), ["POST/uploads/presign", "PUT/uploads/content", "POST/uploads/complete", "POST", "GET/job000001", "GET/job000001"]);
    assert.equal(bodies[0].source, "iconexporter");
    assert.equal(bodies[0].uploadTransport, "relay");
    assert.equal(bodies[0].contentType, "application/zip");
    assert.deepEqual(transfers, [bytes, bytes]);
    assert.deepEqual(bodies[3], { ticket: "fixture-ticket", type: "application/octet-stream" });
    assert.deepEqual(bodies[4], { category: "catalog-import:mek", objectKey: "owned/icons.zip", originalName: "icons.zip",
      sizeBytes: bytes.length, contentType: "application/zip", source: "iconexporter", sha256: createHash("sha256").update(bytes).digest("hex") });
    assert.deepEqual(bodies[5], { ossFileId: "file00001", targetVersionPublicId: version.publicId, source: "iconexporter" });
  } finally { await close(); }
});

for (const mode of ["compact", "large"]) for (const phone of [false, true]) {
  test("5, 6 · paged nested categories and icon controls · " + mode + (phone ? " mobile" : " desktop"), async () => {
    const root = { ...section, templateCode: "chemical", displayMode: mode };
    const category = (id: string, name: string, parentId: string, ordinal: number) =>
      ({ ...root, publicId: id, parentPublicId: undefined, parentId, ordinal, localizations: [{ locale: "en-US", name }] });
    const rows = [category("pigments1", "Pigments", root.publicId, 0), category("slurries1", "Slurries", root.publicId, 1),
      category("greens001", "Greens", "pigments1", 0), category("jade00001", "Jade", "greens001", 0)];
    const items = [root, rows[1], rows[3]].map((row, index) => ({ sectionPublicId: row.publicId,
      versionPublicId: version.publicId, resourcePublicId: "resource" + index, kindCode: "mekanism.gas",
      names: { en_us: "Chemical " + index }, canonicalId: "mekanism:chemical" + index, ordinal: index, hasDetailDescription: true }));
    const { page, close } = await fixture.page(req => {
      if (!req.path.endsWith("/section01/resources")) return support(req);
      const more = req.url.searchParams.has("categoryCursor");
      return { data: { section: root, items: more ? [] : items, total: items.length, categories: more ? rows.slice(0, 2).reverse() : rows.slice(2).reverse(),
        categoryHasMore: !more, nextCategoryCursor: more ? "" : "next", capabilities: { manageLayout: true, createResource: true } } };
    }, { ...(phone ? mobile : { viewport: { width: 1280, height: 800 } }), colorScheme: phone ? "dark" : "light", reducedMotion: "reduce" });
    try {
      await page.goto(fixture.origin + "/mods/mek/data/sections/section01");
      const tree = page.locator("section[data-section-id=section01]");
      const deep = tree.locator("section[data-section-id=pigments1] section[data-section-id=greens001] section[data-section-id=jade00001]");
      await deep.getByRole("link").waitFor();
      assert.equal(await tree.getByRole("link").count(), 3);
      assert.deepEqual(await tree.locator("section").evaluateAll(nodes => nodes.map(el => el.getAttribute("data-section-id"))),
        ["pigments1", "greens001", "jade00001", "slurries1"]);
      assert.ok((await deep.boundingBox())!.x > (await tree.boundingBox())!.x);
      for (const name of ["Arrange", "Add", "Edit"]) {
        const action = page.locator("main header").getByRole("link", { name, exact: true });
        assert.equal(await action.locator("svg").count(), 1);
        assert.equal((await action.innerText()).trim(), "");
        assert.ok((await action.boundingBox())!.width >= (phone ? 44 : 36));
      }
      if (mode === "large") {
        const toggle = tree.locator("section[data-section-id=pigments1] summary").first();
        await toggle.click();
        assert.equal(await deep.isVisible(), false);
        await toggle.press("Enter");
        await deep.waitFor();
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await close(); }
  });
}

const builtins = ["item_block", "fluid", "dimension", "biome", "entity", "enchantment", "mob_effect",
  "natural_generation", "world_structure", "key_mapping", "advancement", "loot_table", "game_setting",
  "chemical", "multiblock", "command", "skill", "element"];

for (const phone of [false, true]) test("7, 14 · manager gear, logs, focus restoration and all built-in icons · " + (phone ? "mobile" : "desktop"), async () => {
  let reads = 0, runs = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/content-sections")) return { data: { items: builtins.map((templateCode, index) =>
      ({ ...section, templateCode, publicId: "section" + index })) } };
    if (req.path.endsWith("/automation")) {
      reads++;
      return { data: { project: { id: mod.id, type: "mod" },
        sources: [{ sourceType: "modrinth", externalProjectId: "mek", externalProjectUrl: "https://modrinth.com/mod/mek" }],
        settings: [{ updateKind: "minecraft_versions", revision: "rev1", interval: "month", sourceType: "modrinth",
          updatedAt: "2026-12-01T00:00:00Z", enabled: true }] } };
    }
    if (req.path.endsWith("/automation/runs")) {
      if (req.method === "POST") { runs++; return { data: { id: "run000001" } }; }
      return { data: { items: [{ id: "run000001", updateKind: "minecraft_versions", status: "completed", result: { updated: 1 } }] } };
    }
    return support(req);
  }, { ...(phone ? mobile : { viewport: { width: 1440, height: 900 } }), colorScheme: phone ? "dark" : "light" });
  try {
    await page.goto(fixture.origin + "/mods/mek?tab=data");
    const gear = page.locator("main header").first().getByRole("button", { name: "Project auto updates", exact: true });
    await gear.locator("svg").waitFor();
    const categories = page.locator("main button.interactive-card");
    await categories.nth(17).waitFor();
    assert.equal(new Set(await categories.locator("svg path").evaluateAll(paths => paths.map(p => p.getAttribute("d")))).size, 18);
    assert.equal(reads, 0);
    assert.equal(await page.getByRole("heading", { name: "Project auto updates" }).count(), 0);
    if (phone) await gear.tap(); else await gear.press("Enter");
    const modal = page.getByRole("dialog", { name: "Project auto updates" });
    await modal.getByRole("button", { name: "Verify and bind source" }).waitFor();
    await modal.locator("article").nth(2).waitFor();
    assert(await modal.getByRole("heading", { name: "Project auto updates" }).evaluate(node => document.activeElement === node));
    await modal.getByText("No runs yet", { exact: true }).first().waitFor();
    assert.equal(await modal.getByRole("tooltip").count(), 0);
    assert.equal(await modal.getByRole("combobox", { name: "Schedule" }).count(), 3);
    assert(await modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await modal.getByRole("button", { name: "Run now", exact: true }).first().click();
    await modal.getByText(/queued.*run000001/).waitFor();
    assert.equal(runs, 1);
    await modal.getByText("Run history", { exact: true }).click();
    await modal.locator("summary").filter({ hasText: /Completed.*run000001/ }).click();
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "detached" });
    assert(await gear.evaluate(node => document.activeElement === node));
  } finally { await close(); }
});

const projectRoutes = { mod: "mods", modpack: "modpacks", plugin: "plugins", map: "maps",
  resource_pack: "resource-packs", shader_pack: "shaders", datapack: "datapacks", addon: "addons" };
for (const [type, route] of Object.entries(projectRoutes)) test("8 · " + type + " header uses collection membership and respects unavailable targets", async () => {
  const unsupported = type !== "mod" && type !== "modpack";
  let membershipReads = 0;
  let automationReads = 0;
  let selected = false;
  const writes: Record<string, unknown>[] = [];
  const { page, close } = await fixture.page(req => {
    if (req.path === "/api/v1/modpacks/mek" || req.path === "/api/v1/mods/mek") {
      return { data: { ...mod, mods: [], stats: { favorites: 4 } } };
    }
    if (req.path === "/api/v1/content-projects/" + type + "/mek") return { data: { ...mod, projectType: type,
      minecraftVersions: [], loaders: [], categories: [], features: [], parentProjects: [] } };
    if (req.path.endsWith("/automation")) {
      automationReads++;
      return { status: 404, error: "Unsupported automation target" };
    }
    if (req.path.endsWith("/favorites/summary")) {
      membershipReads++;
      if (unsupported) return { status: 400, error: "invalid favorite target type" };
      return { data: { entityPublicIds: selected ? [mod.id] : [], collectionIdsByEntity: { [mod.id]: selected ? ["folder001"] : [] } } };
    }
    if (req.path.endsWith("/favorite-collections")) return { data: { items: [{ id: "folder001", name: "Machines" }], hasMore: false } };
    if (req.method === "PATCH" && req.path.endsWith("/favorites")) {
      const patch = JSON.parse(req.body);
      writes.push(patch);
      selected = patch.addCollectionIds.length > 0;
      return { data: { saved: true, selected } };
    }
    return support(req);
  }, { role: type === "addon" ? "admin" : "reader", ...mobile });
  try {
    await page.goto(fixture.origin + "/" + route + "/mek");
    const header = page.locator("main header").first();
    await header.getByRole("button", { name: "Follow", exact: true }).waitFor();
    assert.equal(await header.getByRole("button", { name: "Project auto updates" }).count(), 0);
    if (unsupported) {
      const button = header.getByRole("button", { name: /Favorites are unavailable/ });
      await button.waitFor();
      assert.equal(await button.getAttribute("aria-disabled"), "true");
      await button.press("Enter");
      assert.equal(await page.getByRole("dialog").count(), 0);
      assert.equal(membershipReads, 0);
      assert.equal(automationReads, 0);
      assert.equal(writes.length, 0);
      return;
    }
    for (const initial of [false, true]) {
      const button = header.getByRole("button", { name: initial ? "Favorited" : "Favorite", pressed: initial, exact: true });
      await button.tap();
      const modal = page.getByRole("dialog");
      const option = modal.getByRole("checkbox", { name: "Machines" });
      assert.equal(await option.isChecked(), initial);
      await option.click();
      await modal.getByRole("button", { name: "Save", exact: true }).click();
      await modal.waitFor({ state: "detached" });
      const current = header.getByRole("button", { name: initial ? "Favorite" : "Favorited", pressed: !initial, exact: true });
      await current.waitFor();
      assert.match(await current.innerText(), initial ? /4/ : /5/);
    }
    assert.deepEqual(writes, [true, false].map(add => ({ entityType: type, entityPublicId: mod.id,
      addCollectionIds: add ? ["folder001"] : [], removeCollectionIds: add ? [] : ["folder001"] })));
  } finally { await close(); }
});

const meshPath = "compat/mekanism/energy_cube.mesh.json";
const texture = "assets/mekanism/textures/block/models/energy_cube.png";
const preview = "icons/blocks/256/mekanism/basic_energy_cube.png";
const red = "ingredients/mekanism.api.chemical.chemicalstack/32/mekanism/redstone--6cf853da1849.png";
const brine = "ingredients/fluid_stack/32/mekanism/brine--fee007b60fb8.png";
const assetRoot = "/api/v1/export-revisions/revision01/assets/content";
const png = async (background: string) =>
  sharp({ create: { width: 16, height: 16, channels: 4, background } }).png().toBuffer();

async function assets() {
  const source = process.env.MCMODS_TEST_MEKANISM_ZIP;
  const fixtures: Record<string, Uint8Array> = {
    [texture]: await png("#469659"), [preview]: await png("#137455"), [red]: await png("#bb0200"), [brine]: await png("#1698eb"),
  };
  if (!source) return fixtures;
  const files = unzipSync(await readFile(source), { filter: f => f.name in fixtures || /\/models\/(ports|leds|ports_led)\.png$/.test(f.name) });
  for (const key of Object.keys(fixtures)) assert(files[key], key);
  return files;
}

function cubeMesh() {
  const faces: { vertices: { position: number[]; normal: number[]; uv: number[] }[] }[] = [];
  function box(min: number[], max: number[]) {
    for (let side = 0; side < 6; side++) {
      const axis = side >> 1;
      const u = (axis + (side % 2 ? 1 : 2)) % 3;
      const v = 3 - u - axis;
      const normal = [0, 0, 0];
      normal[axis] = side % 2 ? 1 : -1;
      faces.push({ vertices: [[0,0],[1,0],[1,1],[0,1]].map(uv => {
        const point = [...min];
        if (side % 2) point[axis] = max[axis];
        if (uv[0]) point[u] = max[u];
        if (uv[1]) point[v] = max[v];
        return { position: point.map(value => value / 16), normal, uv };
      }) });
    }
  }
  box([.5,.5,.5], [15.5,15.5,15.5]);
  for (let i = 0; i < 8; i++) {
    const origin = [0,1,2].map(axis => (i >> axis & 1) * 13);
    box(origin, origin.map(x => x + 3));
  }
  for (const axis of [0,1,2]) for (const offset of [0,15.5]) {
    const lo = [4,4,4], hi = [12,12,12];
    lo[axis] = offset;
    hi[axis] = offset + .5;
    box(lo, hi);
  }
  return { schema_version: "mcmods-uv-quad-mesh/v1", coordinate_space: "block_units",
    uv_space: "source_texture_normalized", uv_origin: "bottom_left", faces };
}

const resourcePage = "/mods/mek/resources/cube00001?version=version01";
const detail = { entityId: "cube00001", publicId: "cube00001", kindCode: "minecraft.block", canonicalId: "mekanism:basic_energy_cube",
  versions: [{ ...version, registry: "blocks", hasDetail: true, revisionId: "revision01", sourceRevisionId: "revision01" }],
  details: [{ versionPublicId: version.publicId, entryTypeCode: "block", status: "active", definition: {},
    defaultLocale: "zh-CN", localizations: [{ locale: "zh-CN", name: "基础能量立方", summary: "", contentMarkdown: "" }] }] };

test("3 · the energy cube uses the revision asset mesh, orbits, releases WebGL and remounts", async () => {
  const files = await assets();
  const mesh = cubeMesh();
  const visited: string[] = [];
  const textures = Object.keys(files).filter(key => key.includes("/textures/")).map(path => ({ path }));
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/content-resources/cube00001")) return { data: detail };
    if (req.path.endsWith("/revision01/entry-detail")) return { data: {
      modelAvailable: true, registry: "blocks", objectId: detail.canonicalId, previewPath: preview,
      modelAssetPaths: [meshPath], texturePaths: textures.map(t => t.path), recipes: [], uses: [],
      blockEntityModel: { modelAvailable: true, modelSource: "mekanism_static_compat", variants: [{
        variantId: "default", uvComplete: true, uvOrigin: mesh.uv_origin, uvSpace: mesh.uv_space, textures,
        meshPath, meshUrl: assetRoot + "?path=" + encodeURIComponent(meshPath), meshSha256: "b".repeat(64),
        vertexCount: mesh.faces.length * 4, quadCount: mesh.faces.length,
      }] },
    } };
    if (req.path === assetRoot) {
      const path = req.url.searchParams.get("path")!;
      visited.push(path);
      if (path === meshPath) return { bytes: Buffer.from(JSON.stringify(mesh)), contentType: "application/json" };
      if (files[path]) return { bytes: files[path], contentType: "image/png" };
    }
    return support(req);
  }, { role: "reader", locale: "zh-CN", colorScheme: "dark", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + resourcePage);
    const figure = page.locator("main figure");
    const canvas = figure.locator("canvas");
    await canvas.waitFor({ timeout: 12000 });
    await figure.locator(".absolute.inset-0.grid").waitFor({ state: "detached" });
    assert(visited.includes(texture) && visited.includes(meshPath));
    const original = await canvas.screenshot();
    if (process.env.MCMODS_WAVE2_ARTIFACTS) await figure.screenshot({ path: "node_modules/.cache/w2/cube.png" });
    await canvas.press("ArrowRight");
    await page.waitForFunction(() => !!document.querySelector("figure canvas:focus"));
    assert(!(await canvas.screenshot()).equals(original));
    const gl = await canvas.evaluateHandle(node => (node as HTMLCanvasElement).getContext("webgl2")!);
    await figure.getByRole("button", { name: "2D" }).click();
    await canvas.waitFor({ state: "detached" });
    assert(await gl.evaluate(ctx => ctx.isContextLost()));
    await figure.getByRole("button", { name: "3D" }).click();
    await canvas.waitFor();
    assert.equal(await figure.getByRole("alert").count(), 0);
  } finally { await close(); }
});

test("4 · the flowing alternative keeps the brine gauge, localized name and fluid route", async () => {
  const files = await assets();
  const url = "/mods/mek/resources/fluid0001?version=version01";
  const iconUrl = "/api/v1/catalog/resources/fluid0001/icon?version=version01";
  const alternatives = [
    { id: "mekanism:flowing_brine", ingredient_kind: "fluid", kind: "fluid", unresolved: true, amount: 10 },
    { id: "mekanism:brine", visualType: "fluid", displayName: "盐水", unresolved: false, resourcePublicId: "fluid0001",
      iconUrl, detailUrl: url, amount: 10 },
  ];
  const layout = { canvas: { width: 174, height: 62 }, layout_kind: "not_applicable", slots: [
    { role: "input", clickable: true, rect: { x: 7, y: 4, width: 16, height: 52 }, alternatives },
  ] };
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/content-resources/cube00001")) return { data: detail };
    if (req.path.endsWith("/revision01/entry-detail")) return { data: { modelAvailable: false,
      recipes: [{ entityId: "recipe001", type: "mekanism:separating", layout }], uses: [] } };
    if (req.path.endsWith("/fluid0001/icon")) return { bytes: files[brine], contentType: "image/png" };
    return support(req);
  }, { role: "reader", locale: "zh-CN", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + resourcePage);
    const gauge = page.locator("[data-recipe-canvas]").getByRole("link", { name: "流动的盐水 (mekanism:flowing_brine)" });
    await gauge.getByRole("img", { name: "流动的盐水" }).waitFor();
    assert.equal(await gauge.getAttribute("href"), url);
    assert.equal(await page.getByRole("link", { name: "流动的盐水", exact: true }).getAttribute("href"), url);
    assert.equal(await gauge.locator("svg").count(), 0);
  } finally { await close(); }
});

for (const phone of [false, true]) test("4 · JEI chemical and fluid gauges retain scaled pixels, titles and links · " + (phone ? "touch" : "mouse"), async () => {
  const files = await assets();
  const href = (id: string) => "/mods/mek/resources/" + id + "?version=version01";
  const input = { resource_location: "mekanism:redstone", type: "mekanism.api.chemical.ChemicalStack", amount: 10,
    visualType: "chemical", displayName: "红石", detailUrl: href("redstone1"), iconUrl: "/api/v1/catalog/resources/redstone1/icon?version=version01" };
  const output = { id: "mekanism:brine", amount: 100, unit: "mB", ingredientKind: "minecraft.fluid",
    name: "盐水", sourceRevisionId: "revision01", previewPath: brine, resourcePublicId: "fluid0001", modSiteId: "mek", versionPublicId: "version01" };
  const chemical = { ...output, name: "", names: { zh_cn: "气态盐水" }, ingredientKind: "mekanism.gas", resourcePublicId: "chemical1" };
  const layout = { canvas: { width: 174, height: 62 }, layout_kind: "not_applicable", slots: [
    { role: "input", clickable: true, rect: { x: 7, y: 4, width: 4, height: 52 }, alternatives: [input] },
    { role: "input", rect: { x: 50, y: 31, width: 16, height: 16 }, alternatives: [chemical] },
    { role: "output", rect: { x: 148, y: 3, width: 18, height: 55 }, visual_rect: { x: 149, y: 4, width: 16, height: 53 },
      clickable: true, alternatives: [output] },
  ] };
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/content-resources/cube00001")) return { data: detail };
    if (req.path.endsWith("/revision01/entry-detail")) return { data: { modelAvailable: false, modelAssetPaths: [],
      recipes: [{ entityId: "recipe001", type: "mekanism:metallurgic_infusing", layout }],
      uses: [{ entityId: "recipe001", layoutRef: "recipe001" }] } };
    if (req.path.endsWith("/redstone1/icon")) return { bytes: files[red], contentType: "image/png" };
    if (req.path === assetRoot && req.url.searchParams.get("path") === brine) return { bytes: files[brine], contentType: "image/png" };
    if (req.path.endsWith("/content-resources/fluid0001")) return { data: { ...detail, publicId: "fluid0001", kindCode: "minecraft.fluid",
      versions: [{ ...version, sourceKind: "manual" }], details: [{ ...detail.details[0], localizations: [{ locale: "zh-CN", name: "盐水" }] }] } };
    return support(req);
  }, { ...(phone ? mobile : { viewport: { width: 1440, height: 900 } }), role: "reader", locale: "zh-CN", colorScheme: phone ? "light" : "dark" });
  try {
    await page.goto(fixture.origin + resourcePage);
    const boards = page.locator("[data-recipe-canvas]");
    await boards.nth(1).waitFor();
    const card = boards.first().locator("xpath=ancestor::article[1]");
    assert.equal(await card.locator("header span").first().innerText(), "非工作台配方");
    for (const board of await boards.all()) {
      for (const [label, id] of [["红石", "redstone1"], ["气态盐水", "chemical1"], ["盐水", "fluid0001"]]) {
        const slot = board.getByRole("link", { name: new RegExp("^" + label) });
        assert.equal(await slot.getAttribute("href"), href(id));
        const tile = slot.getByRole("img");
        assert.match(await tile.evaluate(el => getComputedStyle(el).backgroundImage), /url\(.+\/api\/v1\//);
        assert.equal(await slot.locator("svg").count(), 0);
        if (id !== "fluid0001") {
          const list = board.locator("xpath=ancestor::article[1]").getByRole("link", { name: label, exact: true });
          assert.equal(await list.getAttribute("href"), href(id));
        }
        await slot.focus();
        await page.getByRole("tooltip").getByText(label, { exact: true }).waitFor();
        await page.keyboard.press("Escape");
      }
    }
    const board = boards.first();
    const area = (await board.locator(":scope > div").boundingBox())!;
    const scale = area.width / 174;
    const left = board.locator("a").first();
    const right = board.locator("a").last();
    for (const [slot, x, y, width, height] of [[left, 7, 4, 4, 52], [right, 149, 4, 16, 53]] as const) {
      const box = (await slot.getByRole("img").boundingBox())!;
      assert(Math.abs(box.x - area.x - x * scale) < 1 && Math.abs(box.y - area.y - y * scale) < 1);
      assert(Math.abs(box.width - width * scale) < 1 && Math.abs(box.height - height * scale) < 1);
    }
    if (process.env.MCMODS_WAVE2_ARTIFACTS) await card.screenshot({ path: "node_modules/.cache/w2/recipe.png" });
    if (phone) await right.tap(); else await right.click();
    await page.waitForURL(fixture.origin + href("fluid0001"));
  } finally { await close(); }
});

test("2 · resume, confirm a mismatch, distinguish review from publication without submitting twice", async () => {
  const base = "/api/v1/mods/mek/catalog-imports";
  const job = { id: "job000002", source: "iconexporter", targetVersionPublicId: version.publicId,
    status: "confirmation_required", currentStage: "modid_confirmation", progress: 25, actions: ["confirm", "cancel"],
    modidConfirmationRequired: true, modidAnalysisHash: "b".repeat(64), detectedModids: [], configuredModids: [] };
  const writes: unknown[] = [];
  let published = false;
  const { page, close } = await fixture.page(req => {
    if (req.path === base + "/active" && req.url.searchParams.get("source") === job.source &&
        req.url.searchParams.get("targetVersionId") === version.publicId) return { data: { jobs: [job] } };
    if (req.path === base + "/" + job.id) return { data: writes.length ? {
      ...job, status: "ready", progress: 100, reviewRequired: !published, modidConfirmationRequired: false, actions: [],
      currentStage: published ? "complete" : "review", reviewStatus: published ? "published" : "pending",
      errorDetail: { entryCount: 14, pngAssetCount: 42 },
    } : job };
    if (req.path.endsWith("/export-imports/job000002/confirm-modid")) {
      writes.push(JSON.parse(req.body));
      return { status: 202, data: { id: job.id } };
    }
    return support(req);
  });
  try {
    await page.goto(fixture.origin + workspace + "&import=icon");
    await page.getByRole("button", { name: "Check active jobs" }).click();
    await page.getByRole("button", { name: /Resume job.*job000002/ }).click();
    await page.getByRole("checkbox", { name: /Remember this mod ID/ }).check();
    await page.getByRole("button", { name: "Continue import anyway" }).click();
    await page.getByText(/submitted for review.*approval/).waitFor();
    assert.equal(await page.getByText(/Icons updated/).count(), 0);
    await page.getByText("Icons matched · 14").waitFor();
    published = true;
    await page.reload();
    await page.getByRole("button", { name: /Resume job.*job000002/ }).click();
    await page.getByText("Icons updated · 14").waitFor();
    assert.deepEqual(writes, [{ confirmModidMismatch: true, analysisHash: job.modidAnalysisHash, rememberCombination: true }]);
  } finally { await close(); }
});

for (const denied of [false, true]) test("7 · global editor " + (denied ? "with project denial" : "can open and dismiss unchanged defaults"), async () => {
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/auth/me")) return { data: { sessionMarker: "x".repeat(43), id: "test048u1", username: "Editor",
      email: "test048@example.invalid", roleCodes: [], permissionVersion: 1, rbacVersion: 1,
      permissionRules: [{ code: "project.edit", priority: 100, allow: true },
        ...(denied ? [{ code: "project.edit." + mod.id, priority: 100, allow: false }] : [])] } };
    if (req.path.endsWith("/automation") && !denied) return { data: { project: { id: mod.id, type: "mod" },
      sources: [], settings: [{ updateKind: "minecraft_versions", revision: "rev1", interval: "never",
        sourceType: "", updatedAt: null, enabled: false }] } };
    return support(req);
  }, { role: "reader" });
  try {
    await page.goto(fixture.origin + "/mods/mek");
    const header = page.locator("main header").first();
    await header.getByRole("button", { name: "Follow", exact: true }).waitFor();
    const gear = header.getByRole("button", { name: "Project auto updates", exact: true });
    if (denied) {
      assert.equal(await gear.count(), 0);
      assert.equal(await header.locator('a[href="/mods/mek/edit"]').count(), 0);
    } else {
      await gear.click({ timeout: 7000 });
      const modal = page.getByRole("dialog", { name: "Project auto updates" });
      await modal.getByRole("combobox", { name: "Schedule" }).first().waitFor();
      let confirmations = 0;
      page.on("dialog", async prompt => { confirmations++; await prompt.accept(); });
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "detached" });
      assert.equal(confirmations, 0);
    }
  } finally { await close(); }
});

test("3 · missing texture keeps 3D interactive while a genuinely empty model switches to 2D", async () => {
  const modelPath = "assets/mekanism/models/block/basic_energy_cube.json";
  const icon = await png("#137455");
  let empty = false;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/content-resources/cube00001")) return { data: detail };
    if (req.path.endsWith("/revision01/entry-detail")) return { data: {
      modelAvailable: true, registry: "blocks", objectId: detail.canonicalId, previewPath: preview,
      modelAssetPaths: [modelPath], texturePaths: [], recipes: [], uses: [],
    } };
    if (req.path === assetRoot) {
      const path = req.url.searchParams.get("path");
      if (path === modelPath) return { bytes: Buffer.from(JSON.stringify(empty ? { elements: [] } : {
        loader: "neoforge:composite", children: { body: { parent: "minecraft:block/cube_all", textures: { all: "mekanism:block/missing" } } },
      })), contentType: "application/json" };
      if (path === preview) return { bytes: icon, contentType: "image/png" };
    }
    return support(req);
  }, { role: "reader", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + resourcePage);
    const figure = page.locator("main figure");
    await figure.getByRole("alert").waitFor({ timeout: 12000 });
    await figure.getByRole("button", { name: "3D", pressed: true }).waitFor();
    const canvas = figure.locator("canvas");
    await canvas.press("ArrowRight");
    assert(await canvas.evaluate(node => node === document.activeElement));
    empty = true;
    await page.reload();
    await figure.getByRole("button", { name: "2D", pressed: true }).waitFor({ timeout: 12000 });
    await figure.locator("img").waitFor();
    assert.equal(await canvas.count(), 0);
  } finally { await close(); }
});

if (process.env.MCMODS_TEST_MEKANISM_ZIP) test("4 · Mekanism rotary template and bindings retain both real gauge rasters", async () => {
  const templates = "recipes/jei/templates/mekanism/condensentrating.json";
  const recipes = "recipes/jei/recipes/mekanism/condensentrating.json";
  const files = unzipSync(await readFile(process.env.MCMODS_TEST_MEKANISM_ZIP!), { filter: f =>
    f.name === templates || f.name === recipes || f.name.startsWith("recipes/jei/backgrounds/mekanism/condensentrating/") ||
    f.name.startsWith("ingredients/") && f.name.includes("/32/mekanism/uranium_oxide--") });
  const { canvas, templates: [template] } = JSON.parse(Buffer.from(files[templates]).toString("utf8"));
  const { recipes: [binding] } = JSON.parse(Buffer.from(files[recipes]).toString("utf8"));
  assert.equal(binding.template_id, template.template_id);
  const ids = ["chemical1", "fluid0001"];
  const labels = ["氧化铀", "液态氧化铀"];
  const slots = template.slots.map((slot: { slot_id: string }, index: number) => {
    const input = binding.bindings[index];
    assert.equal(input.slot_id, slot.slot_id);
    const [ingredient] = input.alternatives;
    assert.equal(ingredient.resource_location, "mekanism:uranium_oxide");
    const iconPath = Object.keys(files).find(key => key.startsWith("ingredients/" + ingredient.type.toLowerCase() + "/"));
    assert(iconPath);
    return { ...slot, ...input, alternatives: [{ ...ingredient, iconPath,
      displayName: labels[index], modSiteId: "mek", versionPublicId: version.publicId, resourcePublicId: ids[index] }] };
  });
  const layout = { ...template, canvas, slots };
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/content-resources/cube00001")) return { data: detail };
    if (req.path.endsWith("/revision01/entry-detail")) return { data: { modelAvailable: false,
      recipes: [{ entityId: "recipe001", type: binding.recipe_type_id, layout }], uses: [] } };
    if (req.path === assetRoot) {
      const bytes = files[req.url.searchParams.get("path")!];
      if (bytes) return { bytes, contentType: "image/png" };
    }
    if (req.path.endsWith("/content-resources/chemical1")) return { data: { ...detail, publicId: "chemical1", kindCode: "mekanism.gas",
      versions: [{ ...version, sourceKind: "manual" }], details: [{ ...detail.details[0], localizations: [{ locale: "zh-CN", name: labels[0] }] }] } };
    return support(req);
  }, { role: "reader", locale: "zh-CN", colorScheme: "light" });
  try {
    await page.goto(fixture.origin + resourcePage);
    const board = page.locator("[data-recipe-canvas]").first();
    const panel = board.locator(":scope > div");
    await panel.locator("img").evaluate(img => (img as HTMLImageElement).decode());
    const href = (id: string) => "/mods/mek/resources/" + id + "?version=version01";
    for (const [index, id] of ids.entries()) {
      const slot = board.locator("a").nth(index);
      assert.equal(await slot.getAttribute("href"), href(id));
      const tile = slot.getByRole("img", { name: labels[index] });
      await tile.evaluate(async el => {
        const image = new Image();
        image.src = JSON.parse(getComputedStyle(el).backgroundImage.slice(4, -1));
        await image.decode();
      });
      const box = (await tile.boundingBox())!;
      const rect = slots[index].visual_rect;
      const area = (await panel.boundingBox())!;
      const scale = area.width / canvas.width;
      assert(Math.abs(box.x - area.x - scale * rect.x) < 1 && Math.abs(box.y - area.y - scale * rect.y) < 1);
      assert(Math.abs(box.width - scale * rect.width) < 1 && Math.abs(box.height - scale * rect.height) < 1);
      const pixels = await sharp(await tile.screenshot()).removeAlpha().raw().toBuffer();
      assert(new Set(pixels).size > 4);
    }
    if (process.env.MCMODS_WAVE2_ARTIFACTS) await panel.screenshot({ path: "node_modules/.cache/w2/rotary.png" });
    const item = board.locator("xpath=ancestor::article[1]").getByRole("link", { name: labels[0], exact: true });
    await item.click();
    await page.waitForURL(fixture.origin + href(ids[0]));
  } finally { await close(); }
});

for (const action of ["cancel", "retry"]) test("2 · IconExporter can " + action + " an offered job without repeating a stored upload", async () => {
  const base = "/api/v1/mods/mek/catalog-imports";
  const job = { id: "job000003", source: "iconexporter", targetVersionPublicId: version.publicId, progress: 56,
    currentStage: "icons", status: action === "retry" ? "failed" : "importing", actions: [action],
    errorDetail: action === "retry" ? { message: "Retry available" } : {} };
  const writes: string[] = [];
  let finished = false;
  const { page, close } = await fixture.page(req => {
    if (!req.path.startsWith(base)) return support(req);
    const path = req.path.slice(base.length);
    if (req.method !== "GET") writes.push(req.method + " " + path);
    if (path === "/uploads/presign") return { data: { ...JSON.parse(req.body), uploadRequired: false, file: { id: "file00003" } } };
    if (!path) return { status: 202, data: job };
    if (path === "/job000003/" + action) {
      finished = true;
      return { data: { ...job, status: action === "retry" ? "queued" : "cancelled" } };
    }
    if (path === "/job000003") return { data: !finished ? job : action === "cancel"
      ? { ...job, status: "cancelled", actions: [] }
      : { ...job, status: "ready", progress: 100, actions: [], reviewStatus: "published", errorDetail: { entryCount: 3 } } };
  });
  try {
    await page.goto(fixture.origin + workspace + "&import=icon");
    await page.locator('input[type="file"][accept*=".zip"]').setInputFiles({ name: "icons.zip", mimeType: "application/zip",
      buffer: Buffer.from(zipSync({ "mekanism__basic_energy_cube.png": await png("#476eaa") })) });
    const panel = page.locator("section").filter({ has: page.getByText("job000003", { exact: true }) }).last();
    await panel.getByRole("button", { name: action === "retry" ? "Retry import" : "Cancel", exact: true }).click();
    await page.getByText(action === "retry" ? "Icons updated · 3" : "Catalog import was cancelled.", { exact: true }).waitFor();
    assert.deepEqual(writes, ["POST /uploads/presign", "POST ", "POST /job000003/" + action]);
    if (action === "cancel") assert.equal(await page.getByText(/Icons updated/).count(), 0);
  } finally { await close(); }
});
