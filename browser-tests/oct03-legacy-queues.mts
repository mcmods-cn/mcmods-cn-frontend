import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIReply } from "./fixture.mts";
import { stamp, controlled, panel, settle } from "./oct03-legacy-shared.mts";

test("OCT03 BUG139 server queue deduplicates bounded cursors and cancels stale selected details", { timeout: 30_000 }, async () => {
  const held = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const queries: string[] = [];
  let detailReads = 0;
  const row = (id: string) => ({ id, name: `Server ${id}`, address: `${id}.example.invalid`, shortDescription: `Summary ${id}`, minecraftVersions: ["1.21"], dedicatedClient: false, languages: ["en"], primaryTag: "survival", hasWhitelist: false, onlineMode: true, modded: false, loader: "", reviewStatus: "pending", reviewNote: "", submitterId: "user1", submitterUsername: "Synthetic author", proofFileCount: 0, linkCount: 0, modCount: 0, createdAt: stamp });
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/admin/server-reviews") {
      assert.equal(url.searchParams.get("limit"), "50");
      queries.push(url.search);
      if (url.searchParams.get("status") === "approved") return { data: { items: [], hasMore: false, nextCursor: "" } };
      if (url.searchParams.get("cursor")) { assert.equal(url.searchParams.get("cursor"), "opaque+/next"); return { data: { items: [row("b"), row("c")], hasMore: false, nextCursor: "" } }; }
      return { data: { items: [row("a"), row("b")], hasMore: true, nextCursor: "opaque+/next" } };
    }
    if (path === "/api/v1/admin/server-reviews/b") {
      const offset = Number(url.searchParams.get("modOffset"));
      if (offset) assert.equal(url.searchParams.get("modLimit"), "1");
      return { data: { ...row("b"), bodyMarkdown: "Body", proofText: "", proofFiles: [], links: [], profileVersion: 27,
        mods: [{ id: "mod" + offset, modName: "Associated " + offset }],
        modPage: { offset, limit: 1, hasMore: offset === 0, nextOffset: 1 } } };
    }
    if (path === "/api/v1/admin/server-reviews/a") { detailReads++; started.resolve(); return held.promise; }
  });
  try {
    const { page } = browser;
    await panel(page, "reviews-server", "reviews");
    await page.getByRole("heading", { name: "Server a", exact: true }).waitFor();
    assert.equal(detailReads, 0, "queue summaries must not request full bodies eagerly");
    await page.getByRole("button", { name: "Load more server reviews", exact: true }).click();
    await page.getByRole("heading", { name: "Server c", exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Server b", exact: true }).count(), 1);
    await page.locator("article").filter({ hasText: "Server b" }).getByRole("button", { name: "Load review details" }).click();
    await page.getByText("Associated 1", { exact: true }).waitFor();
    assert.ok(await page.getByText("Associated 0", { exact: true }).isVisible());
    await page.locator("article").filter({ has: page.getByRole("heading", { name: "Server a", exact: true }) }).getByRole("button", { name: "Load review details", exact: true }).click();
    await started.promise;
    assert.equal(detailReads, 1);
    await page.locator('select:has(option[value="rejected"])').selectOption("approved");
    await page.getByText("There are no server review records in this state.", { exact: true }).waitFor();
    held.resolve({ data: { ...row("a"), bodyMarkdown: "Late private proof body", proofText: "Late owner evidence", proofFiles: [], links: [], mods: [] } });
    await settle(page);
    assert.equal(await page.getByText("Late private proof body", { exact: true }).count(), 0);
    assert.equal(queries.length, 3);
  } finally { held.resolve({ data: {} }); await browser.close(); }
});

test("OCT03 BUG149 task reward rename rejects occupied currency and preserves both amounts", { timeout: 30_000 }, async () => {
  const writes: Record<string, unknown>[] = [];
  const task = { publicId: "task00001", code: "synthetic-task", name: "Synthetic task", description: "", icon: "", translations: {}, refreshPeriod: "never", condition: { action: "edit", objectType: "mod", metric: "count", target: 1, objectPublicId: "" }, rewards: { experience: 0, currencies: { gold: 7, diamond: 11 } }, status: "active" };
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/admin/tasks") return { data: { items: [task] } };
    if (path === "/api/v1/admin/economy/currencies") return { data: { items: ["gold", "diamond", "emerald"].map(code => ({ publicId: code, code, name: code, translations: {}, unit: "unit", precision: 0, status: "active" })) } };
    if (path === "/api/v1/admin/tasks/task00001" && method === "PUT") { writes.push(JSON.parse(body)); return { status: 409, code: "HTTP_409", error: "Controlled task conflict" }; }
  });
  try {
    const { page } = browser;
    await panel(page, "tasks", "progression");
    await page.getByText("Synthetic task", { exact: true }).click();
    const rewards = page.getByRole("heading", { name: "Rewards", exact: true }).locator("..");
    const gold = rewards.locator("select").first();
    assert.equal(await gold.locator('option[value="diamond"]').isDisabled(), true);
    await gold.evaluate(select => { (select as HTMLSelectElement).value = "diamond"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    assert.equal(await gold.inputValue(), "gold");
    const amounts = rewards.locator('input[type="number"]');
    assert.deepEqual(await amounts.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value)), ["0", "7", "11"]);
    if (await page.getByRole("alertdialog").count()) await page.getByRole("alertdialog").getByRole("button", { name: "Close", exact: true }).click();
    await gold.selectOption("emerald");
    await page.getByRole("button", { name: "Save", exact: true }).last().click();
    await page.getByText("This action conflicts with the current state. Reload and try again.", { exact: true }).waitFor();
    assert.deepEqual((writes[0].rewards as { currencies: Record<string, number> }).currencies, { emerald: 7, diamond: 11 });
    assert.deepEqual(await amounts.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value)), ["0", "11", "7"]);
  } finally { await browser.close(); }
});
