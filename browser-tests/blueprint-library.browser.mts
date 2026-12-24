import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());

test("the blueprint library discards private cards while resolving the next account", { timeout: 25_000 }, async () => {
  const verifyingNextActor = Promise.withResolvers<void>();
  const finishVerification = Promise.withResolvers<void>();
  let owner = true;
  const privateTitle = "Synthetic owner-only blueprint";
  const publicBlueprint = {
    id: "synthbp02", title: "Public blueprint", description: "Synthetic public example", sourceFormat: "nbt",
    status: "ready", size: [1, 1, 1], blockCount: 1, paletteCount: 1,
    uploader: { id: "actorA", username: "actorA" }, requiredMods: [],
  };
  // The current backend list can include otherwise-unpublished cards for the
  // owner. These are synthetic response bodies; the page and auth are real.
  const browser = await fixture.page(async ({ path }) => {
    if (path === "/api/v1/auth/me") {
      if (!owner) { verifyingNextActor.resolve(); await finishVerification.promise; }
      const id = owner ? "actorA" : "actorB";
      return { data: { id, username: id, email: `${id}@example.invalid`, roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1, sessionMarker: "b".repeat(43) } };
    }
    if (path === "/api/v1/blueprints") {
      const privateBlueprint = { ...publicBlueprint, id: "synthbp01", title: privateTitle, description: "Synthetic owner's draft" };
      return { data: { items: owner ? [privateBlueprint, publicBlueprint] : [publicBlueprint], hasMore: false, nextCursor: "" } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/blueprints`);
    await page.getByRole("heading", { name: privateTitle }).waitFor();
    owner = false;
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actorB" })));
    await verifyingNextActor.promise;
    await page.locator('header button[title="actorA"]').waitFor({ state: "detached" });
    assert.equal(await page.getByRole("heading", { name: privateTitle }).count(), 0);
    finishVerification.resolve();
    await page.locator('header button[title="actorB"]').waitFor();
    await page.getByRole("heading", { name: publicBlueprint.title }).waitFor();
    assert.equal(await page.getByRole("heading", { name: privateTitle }).count(), 0);
  } finally { finishVerification.resolve(); await browser.close(); }
});

test("a changed blueprint query cancels its outstanding cursor and rejects the late page", { timeout: 25_000 }, async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const blueprint = (id: string, title: string) => ({
    id, title, status: "ready", sourceFormat: "nbt", size: [1, 1, 1], blockCount: 1,
    uploader: { id: "owner", username: "Owner" }, requiredMods: [], description: "",
  });
  const requests: Array<[string, string]> = [];
  const browser = await fixture.page(async ({ path, url }) => {
    if (path !== "/api/v1/blueprints") return;
    const query = url.searchParams.get("q") || "", cursor = url.searchParams.get("cursor") || "";
    requests.push([query, cursor]);
    if (cursor) { started.resolve(); await release.promise; }
    return { data: {
      items: [blueprint(cursor ? "late" : query || "first", cursor ? "Late page" : query || "First result")],
      nextCursor: query || cursor ? "" : "opaque+/=", hasMore: !query && !cursor,
    } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/blueprints");
    await page.getByRole("button", { name: "Load more blueprints" }).click();
    await started.promise;
    const aborted = page.waitForEvent("requestfailed", request => new URL(request.url()).searchParams.get("cursor") === "opaque+/=");
    await page.locator("main input").fill("Tower");
    await page.locator("main input").press("Enter");
    await page.getByRole("heading", { name: "Tower", exact: true }).waitFor();
    release.resolve();
    await aborted;
    assert.equal(await page.getByRole("heading", { name: "Late page", exact: true }).count(), 0);
    assert.deepEqual(requests, [["", ""], ["", "opaque+/="], ["Tower", ""]]);
  } finally { release.resolve(); await browser.close(); }
});
