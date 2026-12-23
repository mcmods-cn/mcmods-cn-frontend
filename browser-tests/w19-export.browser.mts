import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());
const base = "/api/v1/mods/fixture-mod";
const editor = "/mods/fixture-mod/data/edit?version=version01&import=exporter";
const input = 'label:visible input[accept=".zip,application/zip"]';
const queued = {
  id: "receipt01", modSiteId: "fixture-mod", packageId: "package01", targetVersionPublicId: "version01",
  source: "mcmods_exporter", status: "queued", currentStage: "queued", progress: 0, actions: ["cancel"],
  errorCode: "", errorDetail: {}, overwriteExistingImportData: false, configuredModids: [], detectedModids: [],
};
const failed = { ...queued, status: "failed", currentStage: "failed", actions: ["retry"], errorDetail: { message: "Invalid archive" } };
const workspace = (handle: APIHandler) => fixture.page(request => {
  const { path } = request;
  if (path === base + "/editor") return { data: { uniqueId: "fixturemod", siteId: "fixture-mod", primaryName: "Fixture mod", compatibilities: [] } };
  if (path === base + "/content-versions") return { data: { items: [{ publicId: "version01", label: "Fixture version", minecraftVersions: ["1.21"], loaders: [], modVersion: "1", status: "active" }] } };
  if (path === base + "/content-templates" || path === base + "/content-sections") return { data: { items: [] } };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === base + "/export-imports/active") {
    assert.equal(request.url.searchParams.get("source"), queued.source);
    assert.equal(request.url.searchParams.get("targetVersionId"), "version01");
  }
  return handle(request);
});

async function checkpoint(page: Page, seed?: "failed" | "local") {
  return page.evaluate(async seed => {
    const key = "exporter:test048u1:fixture-mod:version01";
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("mcmods-cn-import-uploads", 2);
      open.onupgradeneeded = () => {
        for (const name of ["tasks", "files"]) open.result.createObjectStore(name, { keyPath: "key" });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(["tasks", "files"], "readwrite");
      const tasks = tx.objectStore("tasks"), files = tx.objectStore("files");
      if (seed) {
        tasks.put({ key, subjectId: "test048u1", siteId: "fixture-mod", targetVersionId: "version01", sha256: "a".repeat(64),
          attempt: "original", phase: seed === "failed" ? "importing" : "uploading", overwriteExistingImportData: false,
          jobId: seed === "failed" ? "receipt01" : undefined, completedPartNumbers: [2, 5], createdAt: Date.now(), updatedAt: Date.now() });
        files.put({ key, file: new File(["keep me"], "local.zip") });
      }
      const task = tasks.get(key), file = files.get(key);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      return { task: task.result, file: await file.result?.file.text() };
    } finally { db.close(); }
  }, seed);
}

test("M-196 a failed receipt can be retried or released without remote cancellation or a reload loop", async () => {
  let polls = 0, retries = 0;
  const browser = await workspace(({ path, method }) => {
    if (path.endsWith("/export-imports/active")) return { data: { job: null } };
    if (path.endsWith("/export-imports/receipt01") && method === "GET") {
      polls++;
      if (polls === 1) return { status: 503, error: "Temporarily unavailable" };
      return { data: failed };
    }
    if (path.endsWith("/export-imports/receipt01/retry") && method === "POST") { retries++; return { data: queued }; }
  });
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/login");
    await checkpoint(page, "failed");
    await page.goto(fixture.origin + editor);
    const discard = page.getByRole("button", { name: "Discard and choose another ZIP" });
    const refresh = page.getByRole("button", { name: "Check import status" });
    await refresh.waitFor();
    assert.equal(await discard.count(), 0);
    assert.equal(await page.locator(input).isDisabled(), true);
    await refresh.click();
    await discard.waitFor();
    const retried = page.waitForResponse(response => response.url().endsWith("/export-imports/receipt01") && response.status() === 200);
    await page.getByRole("button", { name: /retry/i }).click();
    await retried;
    await discard.click();
    assert.equal(retries, 1);
    await page.locator(input + ":enabled").waitFor({ state: "attached" });
    await page.getByText("Job ID receipt01", { exact: true }).waitFor();
    assert.deepEqual(await checkpoint(page), { task: undefined, file: undefined });
    await page.reload();
    await page.locator(input + ":enabled").waitFor({ state: "attached" });
    assert.equal(polls, 3);
  } finally { await browser.close(); }
});

test("M-197 a different remote receipt never mutates the local attempt, parts or File", async () => {
  const finish = Promise.withResolvers<APIReply>();
  const browser = await workspace(({ path }) => {
    if (path.endsWith("/export-imports/active")) return { data: { job: queued } };
    if (path.endsWith("/export-imports/receipt01")) return finish.promise;
  });
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/login");
    const previous = await checkpoint(page, "local");
    await page.goto(fixture.origin + editor);
    await page.getByText(/Showing separate remote job receipt01/).waitFor();
    assert.deepEqual(await checkpoint(page), previous);
    finish.resolve({ data: { ...queued, status: "ready", progress: 100, actions: [] } });
    await page.getByRole("button", { name: "Resume local upload" }).waitFor();
    assert.deepEqual(await checkpoint(page), previous);
    assert.equal(await page.locator(input).isDisabled(), true);
  } finally { finish.resolve({ data: failed }); await browser.close(); }
});

test("M-718 cancellation during hashing terminates the worker before persistence or presigning", async () => {
  const browser = await workspace(({ path }) => path.endsWith("/export-imports/active") ? { data: { job: null } } : undefined);
  const { page } = browser;
  try {
    await page.addInitScript(() => {
      window.Worker = new Proxy(window.Worker, {
        construct(target, args) {
          if (args[1]?.name !== "oss-sha256") return Reflect.construct(target, args);
          return Object.assign(new EventTarget(), {
            postMessage() { document.body.dataset.hash = "waiting"; },
            terminate() { document.body.dataset.hash = "terminated"; },
          });
        },
      });
    });
    await page.goto(fixture.origin + editor);
    const enabled = page.locator(input + ":enabled");
    await enabled.setInputFiles({ name: "upload.zip", mimeType: "application/zip", buffer: Buffer.from("zip") });
    await page.waitForFunction(() => document.body.dataset.hash === "waiting");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await enabled.waitFor({ state: "attached" });
    assert.equal(await page.locator("body").getAttribute("data-hash"), "terminated");
    assert.deepEqual(await checkpoint(page), { task: undefined, file: undefined });
  } finally { await browser.close(); }
});
