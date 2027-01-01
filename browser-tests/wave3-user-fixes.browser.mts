import assert from "node:assert/strict";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import { strToU8, unzipSync, zipSync } from "fflate";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());
const stamp = "2026-09-05T12:00:00Z";
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const desktop = { viewport: { width: 1440, height: 900 } };

async function fits(page: Page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
}

for (const screen of [desktop, phone]) {
  test("13 · threaded comment density at " + screen.viewport.width, async t => {
    const items = Array.from({ length: 20 }, (_, index) => ({
      id: "post" + index, floorNumber: index + 1, body: "Comment body " + index, createdAt: stamp, updatedAt: stamp,
      depth: index % 2, parentId: index % 2 ? "post" + (index - 1) : undefined,
      parent: index % 2 ? { id: "post" + (index - 1), authorName: "Alex", bodySummary: "Comment body " + (index - 1), deleted: false } : undefined,
      author: { id: "user" + index, username: "Alex", avatarUrl: "", onlineStatus: "hidden" },
      attachments: [], reactions: { thumbs_up: 1 }, userReactions: [], childCount: 1 - index % 2,
      descendantCount: 1 - index % 2, canReply: true, canEdit: true, canReact: true,
      canReport: true, canWatch: true, canPin: true, canDelete: true,
    }));
    const { page, close } = await fixture.page(({ path }) => {
      if (path.endsWith("/post0/thread")) return { data: { items, total: items.length, nextCursor: "",
        target: { type: "blueprint", key: "blueprint", title: "Example", url: "/blueprints/blueprint" } } };
    }, screen);
    try {
      await page.goto(fixture.origin + "/comments/post0");
      const rows = page.getByRole("treeitem");
      await rows.nth(19).waitFor();
      await rows.nth(19).locator(".markdown-preview p").waitFor();
      await page.evaluate(() => document.fonts.ready);
      const metrics = await rows.evaluateAll(nodes => {
        const boxes = nodes.map(el => el.getBoundingClientRect());
        return { root: boxes[0].height, reply: boxes[1].height,
          average: (boxes.at(-1)!.bottom - boxes[0].top) / boxes.length };
      });
      t.diagnostic(JSON.stringify(metrics));
      const mobile = screen.viewport.width === 390;
      const previous = mobile ? 245.9 : 205.9;
      assert(metrics.average <= previous / 2, JSON.stringify(metrics));
      const buttons = rows.first().locator("[data-comment-actions] > button");
      const targets = await buttons.evaluateAll(elements => elements.map(node => {
        const box = node.getBoundingClientRect();
        return [box.top, box.height, box.width];
      }));
      assert(targets.length >= 8);
      assert.equal(new Set(targets.map(box => box[0])).size, 1);
      assert(targets.every(([, h, w]) => Math.min(h, w) >= (mobile ? 44 : 36)));
      if (process.env.W3_PREVIEW) await page.screenshot({ path: "node_modules/.cache/w3/comments-" + screen.viewport.width + ".png" });
      await fits(page);
    } finally { await close(); }
  });
}

const statistics = { createdAt: stamp, statisticsAsOf: stamp, editCount: 700, directViews: 789, childViews: 0,
  totalViews: 789, recentEditors: [], editors: [], developers: [], tutorials: [], issues: [], news: [], discussions: [] };
const resourceKinds = ["minecraft.item", "minecraft.block", "minecraft.fluid", "mekanism.gas", "minecraft.entity",
  "minecraft.advancement", "minecraft.enchantment", "minecraft.effect", "missing"];
const server = { id: "server0001", name: "Synthetic server", shortDescription: "A server", languages: ["en-US"],
  primaryTag: "survival", minecraftVersions: ["1.21"], minecraftVersion: "1.21", online: true,
  playersOnline: 1, playersMax: 20, address: "play.example.invalid:25565", bodyMarkdown: "Welcome",
  dedicatedClient: false, hasWhitelist: false, onlineMode: true, motd: "Online", modded: false, modListComplete: true,
  links: [], mods: [], canEdit: false, reviewStatus: "approved", createdAt: stamp, updatedAt: stamp };

test("9 · server and resource families have exactly one responsive statistics sidebar, including a missing version", async () => {
  const views: string[] = [];
  const { page, close } = await fixture.page(({ path, url }) => {
    const id = path.split("/").at(-1)!;
    if (path.endsWith("/similar")) return { data: { items: [] } };
    if (path.includes("/content-resources/")) {
      const kind = resourceKinds[Number(id.slice(-1))];
      return { data: { entityId: id, publicId: id, kindCode: kind, canonicalId: "fixture:" + kind.repeat(6), capabilities: { editResource: false },
        versions: [{ publicId: "version01", label: "1.21.1", status: "active", registry: "items", revisionId: "revision01", hasDetail: true }],
        details: kind === "missing" ? [] : [{ versionPublicId: "version01", entryTypeCode: kind, definitionSchemaVersion: 1,
          defaultLocale: "en-US", definition: {}, status: "active", localizations: [{ locale: "en-US", name: kind, contentMarkdown: "Overview" }] }] } };
    }
    if (path.endsWith("/entry-detail")) return { data: { recipes: [], uses: [], modelAvailable: false, modelAssetPaths: [] } };
    if (path.endsWith("/comments")) return { data: { items: [], total: 0, capabilities: { canCreate: false } } };
    if (path.endsWith("/view")) { views.push(url.searchParams.get("pageKey")!); return { data: {} }; }
    if (path.includes("/content-metrics/")) return { data: { id, ...statistics } };
    if (path.endsWith("/servers/server0001")) return { data: server };
    if (path.endsWith("/history")) return { data: { range: "24h", points: [], generatedAt: stamp } };
    if (path.endsWith("/follow")) return { data: { followed: false } };
    if (path.includes("/ratings/")) return { data: { dimensions: [], ratingCount: 0, overallAverage: 0, heatScore: 0, engagement: {} } };
    if (path.endsWith("/changelogs")) return { data: { target: { type: "minecraft_server", id: server.id, name: server.name, url: "/servers/server0001" }, categories: [], items: [], hasMore: false } };
  }, { ...desktop, locale: "zh-CN", colorScheme: "dark", reducedMotion: "reduce" });
  try {
    for (const path of ["/servers/server0001", ...resourceKinds.map((_, i) => "/mods/fixture-mod/resources/resource0" + i + "?version=version01")]) {
      await page.goto(fixture.origin + path);
      const aside = page.locator("main aside").filter({ has: page.locator("[data-content-metrics]") });
      await aside.getByRole("heading", { name: "资料统计", exact: true }).waitFor();
      assert.equal(await page.locator("main [data-content-metrics]").count(), 1);
      for (const width of [1440, 1280, 1024, 1023, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : width === 1440 ? 900 : 800 });
        const layout = await aside.evaluate(el => {
          const left = el.previousElementSibling!.getBoundingClientRect();
          const card = el.querySelector("[data-content-metrics]")!.getBoundingClientRect();
          return { right: card.left > left.right, below: card.top > left.bottom };
        });
        assert.equal(layout.right, width >= 1024, path);
        if (width < 1024) assert(layout.below);
        await fits(page);
      }
    }
    assert.deepEqual(views, ["detail", ...resourceKinds.map(() => "version:version01")]);
  } finally { await close(); }
});

const folder = { id: "folder001", name: "Default", isDefault: true, isPublic: false };
const other = { id: "folder002", name: "Survival", isDefault: false, isPublic: false };
const mods = [
  { entityType: "mod", entityPublicId: "e9sftjre8", metadata: { primaryName: "Mekanism", secondaryName: "通用机械", iconUrl: "/api/v1/icons/mek" } },
  { entityType: "mod", entityPublicId: "f4vz2nmvr", metadata: { primaryName: "Farmer's Delight", slug: "farmers-delight" } },
];
function pageOf(items: unknown[], nextCursor = "") {
  return { items, limit: 20, nextCursor, hasMore: !!nextCursor };
}
const favorites: APIHandler = ({ path }) => {
  if (path.endsWith("/profile-settings")) return { data: { id: "test048u1", publicId: "test048u1", username: "Reader",
    timezone: "UTC", avatarUrl: "", signature: "", onlineStatus: "offline", publicCardStatSlots: [], cardStatisticOptions: [] } };
  if (path.endsWith("/overview")) return { data: { followers: 1, following: 2, blocked: 0, aiBalance: null } };
  if (path.endsWith("/favorite-collections")) return { data: pageOf([folder, other]) };
  if (path.endsWith("/folder001/items")) return { data: pageOf(mods) };
  if (path.endsWith("/icons/mek")) return { contentType: "image/png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") };
  if (path.endsWith("/minecraft/versions")) return { data: {
    versions: ["1.21.10", "1.21", "1.21.1", "1.20.1"].map(code => ({ code, type: "release" })),
    loaders: [{ code: "NeoForge", name: "NeoForge", versions: ["1.21.1", "1.21"] }],
  } };
};

test("10 · whole-folder selection, undo and batch removal across cursors with a pre-existing membership", async () => {
  const active = new Set(mods.map(item => item.entityPublicId));
  const received: { entityPublicId: string; addCollectionIds: string[]; removeCollectionIds: string[] }[] = [];
  const { page, close } = await fixture.page(req => {
    const { path, method, body, url } = req;
    if (path.endsWith("/folder001/items")) {
      const offset = url.searchParams.get("cursor") ? 1 : 0;
      const current = mods.filter(item => active.has(item.entityPublicId));
      return { data: pageOf(current.slice(offset, offset + 1), !offset && current.length > 1 ? "more" : "") };
    }
    if (path.endsWith("/favorites/summary")) return { data: { entityPublicIds: [mods[0].entityPublicId],
      collectionIdsByEntity: { [mods[0].entityPublicId]: [other.id] } } };
    if (path.endsWith("/favorites") && method === "PATCH") {
      const change = JSON.parse(body);
      received.push(change);
      if (change.addCollectionIds.includes(folder.id)) active.add(change.entityPublicId);
      if (change.removeCollectionIds.includes(folder.id)) active.delete(change.entityPublicId);
      return { data: { selected: true, saved: true } };
    }
    return favorites(req);
  }, { ...phone, colorScheme: "dark" });
  try {
    await page.goto(fixture.origin + "/user?section=favorites");
    const card = page.locator("article").filter({ hasText: "Mekanism" });
    await card.locator("img").waitFor();
    assert(await card.locator("img").evaluate(img => (img as HTMLImageElement).decode().then(() => true)));
    assert.equal(await card.locator("details").count(), 0);
    assert.equal(await card.locator("button[aria-label]").count(), 2);
    await fits(page);
    if (process.env.W3_PREVIEW) await card.screenshot({ path: "node_modules/.cache/w3/favorite.png" });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Multi-select").tap();
    const checkbox = card.getByRole("checkbox");
    await checkbox.press("Space");
    await page.getByText("1 selected", { exact: true }).waitFor();
    await button("Select all").tap();
    await page.getByText("2 selected", { exact: true }).waitFor();
    await button("Deselect all").tap();
    assert.equal(await checkbox.isChecked(), false);
    await button("Select all").tap();
    await button("Move to collection").tap();
    await page.getByRole("dialog").getByRole("button", { name: "Survival" }).tap();
    await page.getByText("This collection is empty.").waitFor();
    await button("Undo").tap();
    await card.waitFor();
    assert.deepEqual(received.map(item => item.removeCollectionIds), [[folder.id], [folder.id], [], [other.id]]);
    await button("Select all").tap();
    page.once("dialog", dialog => dialog.dismiss());
    await button("Remove selected").tap();
    assert.equal(received.length, 4);
    page.once("dialog", dialog => dialog.accept());
    await button("Remove selected").tap();
    await page.getByText("This collection is empty.").waitFor();
    assert.equal(received.length, 6);
    await fits(page);
  } finally { await close(); }
});

test("11 · exact patch compatibility and a ready two-project .mrpack download", async () => {
  const requests: Record<string, unknown>[] = [];
  const index = { game: "minecraft", formatVersion: 1, dependencies: { minecraft: "1.21.1" },
    files: mods.map(item => ({ path: "mods/" + item.metadata.primaryName + ".jar" })) };
  const archive = zipSync({ "modrinth.index.json": strToU8(JSON.stringify(index)) });
  const base = { collectionId: folder.id, collectionName: folder.name, minecraftVersion: "1.21.1", loader: "NeoForge",
    loaderVersion: "21.1.1", exportedModCount: 2, skippedItemCount: 0, failedItemCount: 0, collectionItemCount: 2,
    autoDependencyCount: 0, reportVersion: 1, allowCompatibleOnly: false };
  const included = mods.map(item => ({ resultType: "exported", sourceProjectName: item.metadata.primaryName, sourceProjectId: item.entityPublicId, sourceProjectType: "mod" }));
  const { page, close } = await fixture.page(req => {
    const { path, method, body, url } = req;
    if (path.endsWith("/preflight")) {
      const request = JSON.parse(body);
      requests.push(request);
      const match = request.minecraftVersion === "1.21.1";
      return { data: { ...base, previewId: "preview", previewHash: "hash", expiresAt: new Date(Date.now() + 90000).toISOString(),
        minecraftVersion: request.minecraftVersion, exportedModCount: match ? 2 : 0, skippedItemCount: match ? 0 : 2,
        items: match ? included : included.map(item => ({ ...item, resultType: "skipped", reasonCode: "NO_COMPATIBLE_MINECRAFT_VERSION" })) } };
    }
    if (path.endsWith("/modpack-exports") && method === "POST") {
      requests.push(JSON.parse(body));
      return { status: 202, data: { taskId: "export001", status: "pending" } };
    }
    if (path.endsWith("/export001/download")) return { contentType: "application/zip", bytes: archive };
    if (path.endsWith("/export001")) {
      if (url.searchParams.has("statusOnly")) return { data: { status: "ready", reportVersion: 2 } };
      const ready = requests.length > 3;
      if (!ready) requests.push({ read: true });
      return { data: { task: { ...base, id: "export001", status: ready ? "ready" : "pending", packName: "Survival",
        packVersion: "1", createdAt: stamp, finalFileCount: 2, fileSize: archive.length }, items: included, downloadAvailable: ready } };
    }
    return favorites(req);
  }, { ...desktop, colorScheme: "dark" });
  try {
    await page.goto(fixture.origin + "/user?section=favorites");
    await page.getByRole("button", { name: "Export as Modrinth modpack" }).click();
    const dialog = page.getByRole("dialog", { name: "Export Modrinth modpack", exact: true });
    const inspect = dialog.getByRole("button", { name: "Check compatibility" });
    assert(await inspect.isDisabled());
    for (const code of ["1.21", "1.21.1"]) {
      await dialog.locator('button[aria-haspopup="dialog"]').click();
      const picker = page.getByRole("dialog", { name: "Select Minecraft versions" });
      await picker.locator("input").fill(code);
      await picker.locator("[data-version]").first().waitFor();
      assert.equal(await picker.locator("[data-version]").first().getAttribute("data-version"), code);
      if (code === "1.21.1") await picker.locator("input").press("Enter");
      else await picker.locator("[data-version]").first().click();
      await inspect.click();
      if (code === "1.21") {
        await dialog.getByText("No file supports the selected Minecraft version").first().waitFor();
        assert(await dialog.getByRole("button", { name: "Confirm compatible items only" }).isDisabled());
      }
    }
    await dialog.getByText(/2 of 2 items compatible/).waitFor();
    if (process.env.W3_PREVIEW) await dialog.screenshot({ path: "node_modules/.cache/w3/export.png" });
    const pending = page.waitForEvent("download", { timeout: 12000 });
    await dialog.getByRole("button", { name: "Create modpack", exact: true }).click();
    const download = await pending;
    assert.match(download.suggestedFilename(), /1\.21\.1.*\.mrpack$/);
    const files = unzipSync(await readFile(await download.path()));
    assert.deepEqual(JSON.parse(Buffer.from(files["modrinth.index.json"]).toString()), index);
    assert.deepEqual(requests.slice(0, 2), [{ minecraftVersion: "1.21", loader: "neoforge" }, { minecraftVersion: "1.21.1", loader: "neoforge" }]);
    assert.deepEqual(requests[2], { minecraftVersion: "1.21.1", loader: "NeoForge", previewId: "preview", previewHash: "hash" });
    await fits(page);
  } finally { await close(); }
});

const relay = "/api/v1/blueprints/uploads/content";
const blueprintId = "blueprint01";
const recordPath = "/api/v1/blueprints/" + blueprintId;
const blueprint = { id: blueprintId, title: "House", description: "Home", sourceFormat: "nbt",
  status: "ready", size: [1, 1, 1], blockCount: 1, paletteCount: 1, uploader: { id: "test048u1", username: "Reader" },
  requiredMods: [], variants: [], materials: [], publishedRevisionId: "base00001", coverFileId: "old" };
const blueprintReads: APIHandler = ({ path }) => {
  if (path === recordPath) return { data: blueprint };
  if (path === "/api/v1/content/" + blueprintId || path === recordPath + "/content") return { data: {
    defaultLocale: "en-US", resolvedLocale: "en-US", available: [
      { locale: "en-US", name: "House", summary: "", contentMarkdown: "Home", provenance: "human", reviewStatus: "approved", editable: true },
    ],
  } };
  if (path.includes("/review-locks/")) return { data: { locked: false } };
  if (path.endsWith("/follow")) return { data: { followed: false } };
  if (path.endsWith("/comments")) return { data: { items: [], total: 0, capabilities: { canCreate: false } } };
  if (path.endsWith("/favorites/summary")) return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
};
async function dropCover(page: Page) {
  const field = page.locator("[data-blueprint-cover]");
  const zone = field.locator("label");
  const dataTransfer = await page.evaluateHandle(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 600;
    canvas.height = 400;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#176646";
    context.fillRect(0, 0, 600, 400);
    const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), c => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "cover.png", { type: "image/png" }));
    return dt;
  });
  await zone.dispatchEvent("dragenter", { dataTransfer });
  await page.waitForFunction(() => document.querySelector("[data-blueprint-cover] label")?.classList.contains("cursor-copy"));
  await zone.dispatchEvent("drop", { dataTransfer });
  await dataTransfer.dispose();
  const crop = page.getByRole("dialog", { name: /Crop image/ });
  const frame = crop.locator("canvas[tabindex]");
  await frame.waitFor();
  await frame.press("-");
  await frame.press("ArrowRight");
  await crop.getByRole("button", { name: "Crop and upload" }).click();
  await field.locator('img[src^="blob:"]').waitFor();
  await fits(page);
}

for (const ext of ["nbt", "schem", "schematic", "litematic", "edit"]) {
  test("15/16 · verified blueprint relay, cover crop and revision binding · " + ext, async () => {
    const edit = ext === "edit";
    const withCover = ext === "litematic" || edit;
    const binary = Buffer.from([31, 139, 8, 0, 255, 0, 4, 0, 0, 0]);
    const transfers: Buffer[] = [];
    const completion: Record<string, unknown>[] = [];
    const metadata: Record<string, unknown>[] = [];
    const signs: Record<string, unknown>[] = [];
    const { page, close } = await fixture.page(req => {
      const { path, method, body, headers } = req;
      if (path === "/api/v1/users/me/oss/uploads/presign") {
        const request = JSON.parse(body);
        signs.push(request);
        return { data: { ...request, category: "staging", objectKey: "owned/" + request.originalName, uploadRequired: true,
          url: relay, method: "PUT", headers: { "X-Upload-Ticket": "test-ticket", "Content-Type": "application/octet-stream" } } };
      }
      if (path === relay) {
        assert.equal(method, "PUT");
        assert.equal(headers["x-upload-ticket"], "test-ticket");
        assert.equal(headers["content-type"], "application/octet-stream");
        return { status: 204 };
      }
      if (path === "/api/v1/users/me/oss/uploads/complete") {
        const packet = JSON.parse(body);
        completion.push(packet);
        return { status: 201, data: packet.source === "blueprint"
          ? { id: "file00001", blueprintId, blueprint: { id: blueprintId, status: "queued", disposition: "new", canEdit: true, nextAction: "edit" } }
          : { id: "cover0001", coverDisposition: "staged" } };
      }
      if (method === "PUT" && path === recordPath) {
        metadata.push(JSON.parse(body));
        return { data: { updated: true, revisionId: "revision02", reviewRequired: false } };
      }
      return blueprintReads(req);
    }, { ...(edit ? desktop : phone), colorScheme: edit ? "light" : "dark" });
    page.on("request", request => {
      if (request.method() === "PUT" && new URL(request.url()).pathname === relay) transfers.push(request.postDataBuffer()!);
    });
    try {
      const response = await page.goto(fixture.origin + (edit ? "/blueprints/" + blueprintId + "/edit" : "/blueprints/upload"));
      const policy = (await response!.allHeaders())["content-security-policy"];
      assert.match(policy, /connect-src 'self'[^;]+https:\/\/api\.example\.test/);
      assert.doesNotMatch(policy.split("; ").find(d => d.startsWith("connect-src"))!, /oss\.|\*/);
      if (!edit) {
        const input = page.locator('input.sr-only[accept*=".litematic"]');
        if (ext === "nbt") {
          await input.setInputFiles({ name: "empty.nbt", mimeType: "", buffer: Buffer.alloc(0) });
          await page.getByRole("alert").filter({ hasText: "32 MiB" }).waitFor();
          assert.equal(signs.length, 0);
        }
        await input.setInputFiles({ name: "house." + ext, mimeType: "application/gzip", buffer: binary });
      }
      if (withCover) {
        await page.locator("[data-blueprint-cover]").waitFor();
        await dropCover(page);
        if (!edit) {
          await page.locator("[data-blueprint-cover]").getByRole("button", { name: "Clear" }).click();
          assert.equal(await page.locator("[data-blueprint-cover] img").count(), 0);
          await dropCover(page);
        }
        if (process.env.W3_PREVIEW) await page.locator("[data-blueprint-cover]").screenshot({ path: "node_modules/.cache/w3/cover-" + ext + ".png" });
      }
      const saved = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === recordPath);
      await page.getByRole("button", { name: edit ? "Submit changes" : "Upload blueprint", exact: true }).click();
      await saved;
      if (!edit) await page.waitForURL("**/blueprints/" + blueprintId);
      const sources = [...(edit ? [] : ["blueprint"]), ...(withCover ? ["blueprint_cover:" + blueprintId] : [])];
      assert.deepEqual(signs.map(item => item.source), sources);
      assert.deepEqual(completion.map(item => item.source), sources);
      assert.equal(transfers.length, sources.length);
      for (const [i, packet] of completion.entries()) {
        assert.equal(signs[i].uploadTransport, "relay");
        assert.deepEqual(Object.keys(packet).sort(), ["category", "contentType", "objectKey", "originalName", "sha256", "sizeBytes", "source"]);
        assert.equal(packet.sha256, createHash("sha256").update(transfers[i]).digest("hex"));
        assert.equal(packet.sizeBytes, transfers[i].length);
        if (packet.source === "blueprint") {
          assert.equal(packet.contentType, "application/octet-stream");
          assert.deepEqual(transfers[i], binary);
        } else {
          assert.equal(packet.contentType, "image/webp");
          const info = await sharp(transfers[i]).metadata();
          assert.deepEqual([info.width, info.height, info.format], [1210, 750, "webp"]);
        }
      }
      assert.equal(metadata.length, 1);
      assert.equal(metadata[0].baseRevisionId, "base00001");
      assert.equal(metadata[0].coverFileId, withCover ? "cover0001" : undefined);
      if (withCover) assert.equal(metadata[0].expectedCoverFileId, "old");
      if (edit) {
        // A second edit starts from the published cover, including when the old URL was absent.
        const field = page.locator("[data-blueprint-cover]");
        await field.locator('img[src^="blob:"]').waitFor();
        await field.getByRole("button", { name: "Clear" }).click();
        await field.getByRole("button", { name: "Undo" }).waitFor();
        const cleared = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === recordPath);
        await page.getByRole("button", { name: "Submit changes", exact: true }).click();
        await cleared;
        assert.equal(metadata[1].baseRevisionId, "revision02");
        assert.equal(metadata[1].expectedCoverFileId, "cover0001");
        assert.equal(metadata[1].coverFileId, "");
        assert.equal(signs.length, 1);
      }
    } finally { await close(); }
  });
}

test("16 · invalid destination, failed PUT and non-204 never enter completion or write metadata", async () => {
  let signed = 0, puts = 0, writes = 0;
  const { page, close } = await fixture.page(req => {
    const { path, method, body } = req;
    if (path.endsWith("/uploads/presign")) {
      signed++;
      return { data: { ...JSON.parse(body), category: "staging", objectKey: "file", uploadRequired: true,
        url: signed === 1 ? "https://storage.invalid/file" : relay, method: "PUT",
        headers: { "X-Upload-Ticket": "opaque", "Content-Type": "application/octet-stream" } } };
    }
    if (path === relay) return ++puts === 1 ? { status: 502, code: "OSS_RELAY_PUT_FAILED", error: "temporary" } : { data: {} };
    if (path.endsWith("/uploads/complete") || method === "PUT") { writes++; return { data: {} }; }
    return blueprintReads(req);
  }, phone);
  try {
    await page.goto(fixture.origin + "/blueprints/upload");
    await page.locator('input.sr-only[accept*=".litematic"]').setInputFiles({ name: "retry.schem", mimeType: "", buffer: Buffer.from("schem") });
    for (let i = 0; i < 3; i++) {
      await page.getByRole("button", { name: "Upload blueprint", exact: true }).click();
      const alert = page.getByRole("alertdialog");
      await alert.waitFor();
      assert.match(await alert.innerText(), /retry with the same file/i, "attempt " + i + " " + await alert.innerText());
      await page.keyboard.press("Escape");
      assert.equal(puts, i);
      assert.equal(writes, 0);
      assert.equal(await page.locator('input[maxlength="120"]').inputValue(), "retry");
    }
  } finally { await close(); }
});

test("10 · failed batch keeps unprocessed selections and a broken icon falls back to a project glyph", async () => {
  const calls: string[] = [];
  const current = new Set(mods.map(item => item.entityPublicId));
  const { page, close } = await fixture.page(request => {
    if (request.path.endsWith("/folder001/items")) return { data: pageOf(mods.filter(mod => current.has(mod.entityPublicId))) };
    if (request.path.endsWith("/icons/mek")) return { status: 404, error: "Image missing" };
    if (request.method === "PATCH" && request.path.endsWith("/favorites")) {
      const { entityPublicId } = JSON.parse(request.body);
      calls.push(entityPublicId);
      if (calls.length === 2) return { status: 409, error: "Membership changed" };
      current.delete(entityPublicId);
      return { data: { saved: true, selected: false } };
    }
    return favorites(request);
  }, { ...desktop, colorScheme: "light" });
  try {
    await page.goto(fixture.origin + "/user?section=favorites");
    const cards = page.locator('article a[title]');
    await cards.first().locator("svg").waitFor();
    assert.equal(await cards.locator("svg").count(), 2);
    await page.getByRole("button", { name: "Multi-select" }).click();
    await page.getByRole("button", { name: "Select all" }).click();
    const remove = page.getByRole("button", { name: "Remove selected", exact: true });
    page.on("dialog", dialog => dialog.accept());
    await remove.click();
    await page.getByRole("alert").filter({ hasText: "Membership changed" }).waitFor();
    await page.getByText("1 selected", { exact: true }).waitFor();
    assert(await page.getByRole("checkbox", { name: "Farmer's Delight" }).isChecked());
    await remove.click();
    await page.getByText("This collection is empty.").waitFor();
    assert.deepEqual(calls, [mods[0].entityPublicId, mods[1].entityPublicId, mods[1].entityPublicId]);
  } finally { await close(); }
});

test("11 · compatible-only confirmation sends both flags, a stale preview must be rechecked", async () => {
  const writes: Record<string, unknown>[] = [];
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/preflight")) return { data: {
      collectionId: folder.id, collectionName: folder.name, loader: "fabric", loaderVersion: "1.0",
      minecraftVersion: "1.20.1", previewId: "chosen", previewHash: "proof", expiresAt: new Date(Date.now() + 90000).toISOString(),
      collectionItemCount: 2, exportedModCount: 1, skippedItemCount: 1, failedItemCount: 0, autoDependencyCount: 0,
      items: [{ resultType: "exported", sourceProjectName: "First" }, { resultType: "skipped", sourceProjectName: "Second", reasonCode: "NO_COMPATIBLE_LOADER" }],
    } };
    if (req.path.endsWith("/modpack-exports")) {
      writes.push(JSON.parse(req.body));
      return { status: 409, error: "Expired", code: "MODPACK_EXPORT_PREVIEW_EXPIRED" };
    }
    return favorites(req);
  }, { ...phone, colorScheme: "dark" });
  try {
    await page.goto(fixture.origin + "/user?section=favorites");
    await page.getByRole("button", { name: "Export as Modrinth modpack" }).tap();
    const modal = page.getByRole("dialog", { name: "Export Modrinth modpack", exact: true });
    await modal.locator('button[aria-haspopup="dialog"]').tap();
    await page.locator('dialog [data-version="1.20.1"]').tap();
    const loader = modal.getByRole("combobox", { name: "Mod loader" });
    await loader.tap();
    await page.keyboard.press("Escape");
    assert(await modal.isVisible());
    assert.equal(await loader.getAttribute("value"), "neoforge");
    await loader.press("ArrowDown");
    await loader.press("Enter");
    await modal.getByRole("button", { name: "Check compatibility" }).tap();
    const confirm = modal.getByRole("button", { name: "Confirm compatible items only" });
    await confirm.waitFor();
    assert.equal(writes.length, 0);
    assert(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
    await confirm.tap();
    await modal.getByText("Preview expired. Run preflight again.").waitFor();
    assert.equal(await confirm.count(), 0);
    assert.deepEqual(writes, [{ minecraftVersion: "1.20.1", loader: "fabric", previewId: "chosen",
      previewHash: "proof", exportCompatibleOnly: true, confirmCompatibleOnly: true }]);
    await fits(page);
  } finally { await close(); }
});

test("10/11 · translated collection, action bar and export controls fit phone widths", { timeout: 60000 }, async () => {
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    const { page, close } = await fixture.page(favorites, { ...phone, locale, reducedMotion: "reduce" });
    const button = (key: string) => page.getByRole("button", { name: readMessage(ownMessages, key)!, exact: true });
    try {
      await page.goto(fixture.origin + "/user?section=favorites");
      await page.locator('article a[title="Mekanism"]').waitFor();
      await fits(page);
      await button("favorites.multiSelect").tap();
      await button("favorites.selectAll").tap();
      await button("favorites.deselectAll").waitFor();
      assert.equal(await page.locator('article input:checked').count(), 2);
      assert(await button("favorites.batchMove").isEnabled());
      await fits(page);
      await button("common.cancel").tap();
      await button("favorites.modpackExport.open").tap();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox").waitFor();
      assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), locale);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert(await button("favorites.modpackExport.open").evaluate(el => el === document.activeElement));
    } finally { await close(); }
  }
});
