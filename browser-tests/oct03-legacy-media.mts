import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIReply } from "./fixture.mts";
import { fixture, stamp, controlled, settle } from "./oct03-legacy-shared.mts";

test("OCT03 BUG142 file batch preserves successful IDs through creation failure and partial207", { timeout: 30_000 }, async () => {
  const uploads: string[] = [];
  const creations: string[][] = [];
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/log-shares/me") return { data: { items: [], total: 0, limit: 30, offset: 0 } };
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      const request = JSON.parse(body) as { originalName: string };
      uploads.push(request.originalName);
      if (request.originalName === "broken.log") return { status: 503, error: "Controlled broken upload" };
      return { data: { uploadRequired: false, file: { id: request.originalName, originalName: request.originalName, url: "https://owned.example.invalid/file" } } };
    }
    if (path === "/api/v1/log-shares/files" && method === "POST") {
      const ids = (JSON.parse(body) as { fileIds: string[] }).fileIds;
      creations.push(ids);
      if (creations.length === 1) return { status: 503, error: "Controlled create unavailable" };
      if (creations.length === 2) return { status: 207, data: { items: ids.map(id => id === "first.log" ? { fileId: id, status: "ready", publicCode: "first0001", expiresAt: stamp } : { fileId: id, status: "failed", error: "Controlled last item failure" }) } };
      assert.deepEqual(ids, ["last.log"]);
      return { data: { items: [{ fileId: "last.log", status: "ready", publicCode: "last00001", expiresAt: stamp }] } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/logs`);
    await page.getByRole("button", { name: /Upload files/, exact: false }).click();
    await page.locator('input[type="file"]').setInputFiles(["first.log", "broken.log", "last.log"].map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from(`Synthetic ${name}\n`) })));
    const save = page.getByRole("button", { name: "Redact and save", exact: true });
    await save.click();
    await page.getByText("Controlled create unavailable", { exact: true }).first().waitFor();
    assert.deepEqual(creations[0], ["first.log", "last.log"]);
    await save.click();
    await page.getByRole("link", { name: "Check redacted preview", exact: true }).waitFor();
    await page.getByText("Controlled last item failure", { exact: true }).first().waitFor();
    assert.equal(uploads.filter(name => name === "first.log").length, 1);
    assert.equal(uploads.filter(name => name === "last.log").length, 1);
    await save.click();
    await page.waitForFunction(() => document.querySelectorAll('a[href="/log/s/last00001"]').length === 1);
    assert.deepEqual(creations, [["first.log", "last.log"], ["first.log", "last.log"], ["last.log"]]);
    assert.equal(await page.locator('a[href="/log/s/first0001"]').count(), 1, "ready sibling survives another item's retry");
    assert.equal(uploads.filter(name => name === "first.log").length, 1);
    assert.equal(uploads.filter(name => name === "last.log").length, 1);
  } finally { await browser.close(); }
});

test("OCT03 PERF066 viewer replaces one chunk, navigates cursor history and copies only loaded bytes", { timeout: 30_000 }, async () => {
  const held = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const cursors: string[] = [];
  let firstReads = 0;
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/log-shares/s/chunk0001") return { data: { publicCode: "chunk0001", sourceType: "paste", title: "Synthetic bounded logs", originalName: "", status: "ready", redactionVersion: 2, redactionCounts: {}, createdAt: stamp, expiresAt: "2027-01-01T00:00:00Z", downloadable: false, entries: [0, 1].map(index => ({ index, name: `Entry ${index}`, contentType: "text/plain", byteSize: 40, lineCount: 2, checksum: "synthetic" })) } };
    if (path === "/api/v1/log-shares/s/chunk0001/entries/0/content") {
      const cursor = url.searchParams.get("cursor") || "";
      cursors.push(cursor);
      if (cursor) return { data: { text: "Second visible needle\nSecond remainder", characterOffset: 40, hasMore: false, nextCursor: "" } };
      if (++firstReads === 3) { started.resolve(); return held.promise; }
      return { data: { text: "First visible needle\nFirst remainder", characterOffset: 0, hasMore: true, nextCursor: "next+/opaque" } };
    }
    if (path === "/api/v1/log-shares/s/chunk0001/entries/1/content") return { data: { text: "Other entry only", characterOffset: 0, hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.addInitScript(() => {
      const state = window as Window & { copiedChunk?: string; settleCopy?: () => void };
      let attempts = 0;
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value: string) => {
        if (++attempts === 1) throw new Error("Denied");
        if (attempts === 3) await new Promise<void>(resolve => { state.settleCopy = resolve; });
        state.copiedChunk = value;
      } } });
    });
    await page.goto(`${fixture.origin}/log/s/chunk0001`);
    const pre = page.locator("main pre");
    await pre.filter({ hasText: "First visible needle" }).waitFor();
    await page.getByRole("button", { name: /Next/, exact: false }).last().click();
    await pre.filter({ hasText: "Second visible needle" }).waitFor();
    assert.doesNotMatch(await pre.textContent() || "", /First/);
    await page.getByRole("searchbox").fill("needle");
    assert.equal(await pre.textContent(), "Second visible needle");
    await page.getByRole("button", { name: /Copy/, exact: false }).click();
    await page.getByRole("alert").filter({ hasText: "Copy failed" }).waitFor();
    const copy = page.getByRole("button", { name: /Copy/, exact: false });
    await copy.click();
    const copied = page.getByText("This log chunk was copied.", { exact: true });
    await copied.waitFor();
    assert.equal(await page.getByRole("alert").filter({ hasText: "Copy failed" }).count(), 0);
    await copy.click();
    assert(await copy.isDisabled());
    assert.equal(await page.evaluate(() => (window as Window & { copiedChunk?: string }).copiedChunk), "Second visible needle\nSecond remainder", "copy retains only the current loaded chunk, not earlier pages");
    await page.getByRole("button", { name: /Previous/, exact: false }).last().click();
    await pre.filter({ hasText: "First visible needle" }).waitFor();
    await page.evaluate(() => (window as Window & { settleCopy?: () => void }).settleCopy?.());
    await settle(page);
    assert.equal(await copied.count(), 0);
    assert.deepEqual(cursors, ["", "next+/opaque", ""]);
    await page.getByRole("button", { name: "Entry 1", exact: true }).click();
    await page.getByRole("searchbox").fill("");
    await pre.filter({ hasText: "Other entry only" }).waitFor();
    await page.getByRole("button", { name: "Entry 0", exact: true }).click();
    await started.promise;
    await page.getByRole("button", { name: "Entry 1", exact: true }).click();
    await page.getByRole("searchbox").fill("");
    await pre.filter({ hasText: "Other entry only" }).waitFor();
    held.resolve({ data: { text: "Stale cancelled entry", characterOffset: 0, hasMore: false, nextCursor: "" } });
    await settle(page);
    assert.equal(await pre.textContent(), "Other entry only");
  } finally { held.resolve({ data: {} }); await browser.close(); }
});

test("OCT03 FP061 export preview is bound to version and loader, busy modal retains focus and failed polling is visible", { timeout: 30_000 }, async () => {
  const firstPreview = Promise.withResolvers<APIReply>();
  const inspectStarted = Promise.withResolvers<void>();
  let inspections = 0;
  const automaticDownload = Promise.withResolvers<APIReply>();
  let downloads = 0;
  let creations = 0;
  let detailReads = 0;
  let history = false;
  let historyReads = 0;
  const item = { sourceProjectType: "mod", sourceProjectName: "Synthetic export mod", resultType: "exported", selectedFileName: "synthetic.jar" };
  const preview = (loader: string) => ({ previewId: `preview-${loader}`, previewHash: `hash-${loader}`, expiresAt: "2099-01-01T00:00:00Z", collectionId: "collection01", collectionName: "Synthetic collection", minecraftVersion: "1.21", loader, loaderVersion: "1.0", allowCompatibleOnly: false, reportVersion: 1, rebuildSource: "current_collection", collectionItemCount: 1, exportedModCount: 1, autoDependencyCount: 0, skippedItemCount: 0, failedItemCount: 0, items: [item] });
  const task = (status: string) => ({ id: "task-one", collectionId: "collection01", packName: "Synthetic historical pack", packVersion: "1.0", minecraftVersion: "1.21", loader: "fabric", loaderVersion: "1.0", allowCompatibleOnly: false, reportVersion: 1, status, collectionItemCount: 1, exportedModCount: 1, autoDependencyCount: 0, skippedItemCount: 0, failedItemCount: 0, finalFileCount: 1, fileSize: 128, createdAt: stamp });
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/users/me/favorite-collections") return { data: { items: [{ id: "collection01", name: "Synthetic collection", isPublic: false, isDefault: false }], limit: 20, hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/users/me/favorite-collections/collection01/items") return { data: { items: [], limit: 20, hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/users/me/favorite-collections/collection01/modpack-exports/preflight") {
      inspections++;
      const request = JSON.parse(body) as { minecraftVersion: string; loader: string };
      assert.equal(request.minecraftVersion, "1.21");
      if (inspections === 1) { assert.equal(request.loader, "neoforge"); inspectStarted.resolve(); return firstPreview.promise; }
      assert.equal(request.loader, "fabric"); return { data: preview("fabric") };
    }
    if (path === "/api/v1/users/me/favorite-collections/collection01/modpack-exports" && method === "POST") {
      creations++; const request = JSON.parse(body) as Record<string, unknown>;
      assert.equal(request.loader, "fabric"); assert.equal(request.previewId, "preview-fabric");
      return { data: { taskId: "task-one", status: "pending", preview: preview("fabric") } };
    }
    if (path === "/api/v1/users/me/modpack-exports/task-one/download") return ++downloads === 1 ? automaticDownload.promise : { data: "fixture archive" };
    if (path === "/api/v1/users/me/modpack-exports/task-one") {
      detailReads++;
      if (history) return { data: { task: task("ready"), items: [item], downloadAvailable: false } };
      if (detailReads === 1) return { status: 503, error: "First export receipt unavailable" };
      if (detailReads === 2) return { data: { task: task("pending"), items: [], downloadAvailable: false } };
      if (detailReads === 3) return { status: 503, error: "Controlled export status unavailable" };
      return { data: { task: task("ready"), items: [item], downloadAvailable: true } };
    }
    if (path === "/api/v1/users/me/modpack-exports" && ++historyReads === 1) return { status: 503, error: "First history read unavailable" };
    if (path === "/api/v1/users/me/modpack-exports") { history = true; return { data: { items: [task("ready")], limit: 30, hasMore: false, nextCursor: "" } }; }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user?section=favorites`);
    const trigger = page.getByRole("button", { name: "Export as Modrinth modpack", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Export Modrinth modpack", exact: true });
    await dialog.locator('button[aria-haspopup="dialog"]').click();
    await page.getByRole("dialog", { name: "Select Minecraft versions", exact: true }).getByRole("button", { name: /^1\.21\s/ }).click();
    await dialog.getByRole("button", { name: "Check compatibility", exact: true }).click();
    await inspectStarted.promise;
    assert.equal(await dialog.getByRole("button", { name: "Close", exact: true }).isDisabled(), true);
    await page.keyboard.press("Escape");
    assert.equal(await dialog.count(), 1);
    assert.equal(await dialog.evaluate(node => (node as HTMLDialogElement).open), true, "busy Escape must retain the native modal");
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => ({ inside: Boolean(document.querySelector("dialog[open]")?.contains(document.activeElement)), activeTag: document.activeElement?.tagName, nativeModalOpen: Boolean(document.querySelector("dialog[open]")) }));
    assert.equal(focus.inside, true, `busy modal focus: ${JSON.stringify(focus)}`);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true, "busy reverse Tab also remains in the dialog");
    firstPreview.resolve({ data: preview("neoforge") });
    await dialog.getByRole("button", { name: "Create modpack", exact: true }).waitFor();
    await dialog.locator('button[aria-haspopup="dialog"]').click();
    await page.getByRole("dialog", { name: "Select Minecraft versions", exact: true }).getByRole("button", { name: /^1\.21\.1\s/ }).click();
    assert.equal(await dialog.getByRole("button", { name: "Create modpack", exact: true }).count(), 0, "changing Minecraft version invalidates the previous preview");
    await dialog.locator('button[aria-haspopup="dialog"]').click();
    await page.getByRole("dialog", { name: "Select Minecraft versions", exact: true }).getByRole("button", { name: /^1\.21\s/ }).click();
    await dialog.getByRole("combobox", { name: "Mod loader", exact: true }).click();
    await dialog.getByRole("option", { name: "Fabric", exact: true }).click();
    assert.equal(await dialog.getByRole("button", { name: "Create modpack", exact: true }).count(), 0);
    assert.equal(creations, 0);
    await dialog.getByRole("button", { name: "Check compatibility", exact: true }).click();
    await dialog.getByRole("button", { name: "Create modpack", exact: true }).click();
    await dialog.getByText("First export receipt unavailable", { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Create modpack", exact: true }).count(), 0);
    await dialog.getByRole("button", { name: "Export history", exact: true }).click();
    await dialog.getByText("First history read unavailable", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Close", exact: true }).click(); await trigger.click();
    await dialog.getByText("Export task task-one is saved.", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    await dialog.getByText("Waiting", { exact: true }).waitFor();
    await dialog.getByText("Controlled export status unavailable", { exact: true }).waitFor();
    assert.equal(creations, 1);
    assert.equal(inspections, 2);
    const download = dialog.getByRole("button", { name: "Download .mrpack", exact: true });
    await download.waitFor();
    assert.equal(downloads, 0, "reopening a closed task must not resume an automatic download");
    assert.ok(await download.isEnabled());
    await download.click();
    assert(await download.isDisabled());
    assert.equal(await dialog.getByText("Controlled export status unavailable", { exact: true }).count(), 0);
    automaticDownload.resolve({ status: 503, error: "Controlled download failure" });
    const failure = dialog.getByText("The modpack download could not be started.", { exact: true });
    await failure.waitFor();
    const file = page.waitForEvent("download");
    await download.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    assert.match((await file).suggestedFilename(), /\.mrpack$/);
    await failure.waitFor({ state: "detached" });
    assert.equal(downloads, 2);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
    await trigger.click();
    await dialog.getByRole("button", { name: "Export history", exact: true }).click();
    await dialog.getByRole("button", { name: /Synthetic historical pack/, exact: false }).click();
    await dialog.getByText("Export ready", { exact: true }).waitFor();
    assert.equal(creations, 1, "opening a historical task only reads persisted results");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
  } finally { automaticDownload.resolve({ status: 503 }); firstPreview.resolve({ data: preview("neoforge") }); await browser.close(); }
});

for (const collection of ["mods", "modpacks", "plugins"]) test(`the ${collection} gallery retires its upload batch when the editor switches accounts`, { timeout: 20_000 }, async () => {
  const ticketPath = "/api/v1/users/me/oss/uploads/presign";
  const held = Promise.withResolvers<APIReply>();
  const uploads: string[] = [];
  let actorId = "editor001";
  const browser = await controlled(({ path, body }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actorId, username: actorId, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [{ code: collection === "modpacks" ? "modpack.create" : collection === "plugins" ? "project.create.plugin" : "project.create", allow: true, priority: 1 }] } };
    if (path === "/api/v1/creator-roles") return { data: { items: [] } };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
    if (path === ticketPath) { uploads.push(JSON.parse(body).originalName); return held.promise; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/" + collection + "/new");
    if (collection !== "plugins") {
      const primary = page.getByRole("textbox", { name: /^Primary name/ });
      const summary = page.getByRole("textbox", { name: /^List summary|^Short summary|^Summary/ }).first();
      await primary.fill("𠮷".repeat(160));
      await summary.fill("😀".repeat(500));
      assert.equal(await primary.inputValue(), "𠮷".repeat(160));
      assert.equal(await summary.inputValue(), "😀".repeat(500));
    }
    const input = page.locator('input[type="file"][multiple][accept^="image/"]').first();
    const first = page.waitForRequest(request => new URL(request.url()).pathname === ticketPath);
    await input.setInputFiles(["one", "two"].map(name => ({ name: name + ".png", mimeType: "image/png", buffer: Buffer.from("synthetic " + name) })));
    await first;
    const cancelled = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === ticketPath, timeout: 4000 });
    void cancelled.catch(() => {});
    actorId = "editor002";
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:gallery-fixture" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    held.resolve({ data: { uploadRequired: false, file: { id: "gallery01", originalName: "one.png" } } });
    await settle(page);
    assert.deepEqual(uploads, ["one.png"]);
  } finally { held.resolve({ status: 503, error: "Fixture closed" }); await browser.close(); }
});
