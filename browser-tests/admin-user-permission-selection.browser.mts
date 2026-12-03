import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());

test("reselecting a loaded user preserves their permissions and the replacement draft", { timeout: 25_000 }, async () => {
  const currentGrant = { code: "fixture.permission.keep", allow: true, source: "manual", editable: true };
  const writes: unknown[] = [];
  let reads = 0;
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/users") {
      return { data: [{ id: "r3testuser", username: "Synthetic permission owner", email: "fixture@example.invalid", status: "active", roleCodes: [] }] };
    }
    if (path === "/api/v1/admin/users/r3testuser/permissions") {
      if (method === "PUT") {
        writes.push(JSON.parse(body));
        return { data: { ok: true } };
      }
      reads++;
      return { data: { roles: [], groupPermissions: [], roleBindings: [], directPermissions: [currentGrant], effectivePermissionRules: [] } };
    }
  }, { viewport: { width: 1440, height: 900 } });

  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/admin`);
    await page.locator('[data-admin-group="workbench"]').waitFor();
    const panel = page.locator('[data-admin-panel="user-roles"]');
    if (await panel.count() === 0) await page.locator('[data-admin-group="permission"]').click();
    await panel.click();
    await page.locator('input[value="fixture.permission.keep"]').waitFor();
    const save = page.getByRole("button", { name: "Save user permissions", exact: true });
    assert.equal(await save.isEnabled(), true);

    await page.getByRole("button", { name: /^Synthetic permission owner/ }).click();
    const screenshot = process.env.MCMODS_USER_PERMISSION_SELECTION_SCREENSHOT;
    if (screenshot) await page.screenshot({ path: screenshot });
    await save.click();
    await page.getByText("User permissions saved.", { exact: true }).waitFor();

    assert.deepEqual(writes, [{ permissions: [currentGrant] }]);
    assert.equal(await page.locator('input[value="fixture.permission.keep"]').count(), 1);
    assert.equal(reads, 1);
  } finally {
    await browser.close();
  }
});

test("search finds an older account and a previous account's slow node creation cannot edit it", { timeout: 30_000 }, async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const writes: Array<{ permissions: Array<{ code: string; allow: boolean }> }> = [];
  const browser = await fixture.page(async ({ path, method, body, url }) => {
    if (path === "/api/v1/admin/users") {
      const older = url.searchParams.get("q") === "older0001";
      return { data: [{ id: older ? "older0001" : "newer0001", username: older ? "Older account" : "Newer account", roleCodes: [] }] };
    }
    if (path === "/api/v1/admin/permissions") {
      if (method === "POST") { started.resolve(); await release.promise; return { data: { ok: true } }; }
      return { data: { roles: [], permissions: [] } };
    }
    if (path.endsWith("/permissions") && path.startsWith("/api/v1/admin/users/")) {
      if (method === "PUT") { writes.push(JSON.parse(body)); return { data: { ok: true } }; }
      return { data: { roles: [], groupPermissions: [], roleBindings: [], directPermissions: [
        { code: "fixture.keep", allow: true, source: "manual", editable: true },
      ], effectivePermissionRules: [] } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/admin`);
    await page.locator('[data-admin-group="workbench"]').waitFor();
    if (!await page.locator('[data-admin-panel="user-roles"]').count()) await page.locator('[data-admin-group="permission"]').click();
    await page.locator('[data-admin-panel="user-roles"]').click();
    const input = page.getByPlaceholder("Enter permissions or paste many");
    await input.fill("fixture.only_a");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await started.promise;
    await page.getByRole("searchbox", { name: "Search users" }).fill("older0001");
    await page.getByRole("button", { name: /Older account/ }).click();
    await input.fill("fixture.only_b");
    const finished = page.waitForResponse(response => response.url().endsWith("/admin/permissions") && response.request().method() === "POST");
    release.resolve();
    await (await finished).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await input.inputValue(), "fixture.only_b");
    await page.getByRole("button", { name: "Save user permissions", exact: true }).click();
    await page.getByText("User permissions saved.", { exact: true }).waitFor();
    assert.deepEqual(writes.map(write => write.permissions.map(entry => entry.code)), [["fixture.keep"]]);
  } finally { release.resolve(); await browser.close(); }
});

test("permission catalog retries only failed dirty nodes and preserves a colleague's untouched node", { timeout: 30_000 }, async () => {
  const permissions = ["alpha", "bravo", "charlie"].map(name => ({ code: "fixture." + name, module: "fixture", name, description: "Original", translations: {} }));
  const writes: string[] = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path !== "/api/v1/admin/permissions") return;
    if (method === "GET") return { data: { roles: [], permissions } };
    const update = JSON.parse(body);
    writes.push(update.code);
    if (update.code === "fixture.bravo" && writes.length === 2) return { status: 503, error: "Fixture retry required" };
    Object.assign(permissions.find(node => node.code === update.code)!, update);
    return { data: { ok: true } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/admin`);
    await page.locator('[data-admin-group="workbench"]').waitFor();
    if (!await page.locator('[data-admin-panel="permission-list"]').count()) await page.locator('[data-admin-group="permission"]').click();
    await page.locator('[data-admin-panel="permission-list"]').click();
    for (const name of ["alpha", "bravo"]) {
      const row = page.getByText("fixture." + name, { exact: true }).locator("..");
      await row.locator("input").first().fill("updated-" + name);
    }
    permissions[2].description = "Colleague's edit";
    const save = page.getByRole("button", { name: "Save permission list", exact: true });
    await save.click(); await page.getByText("Fixture retry required", { exact: true }).waitFor();
    const notice = page.getByRole("alertdialog");
    if (await notice.count()) await notice.getByRole("button", { name: "Close", exact: true }).click();
    await save.click();
    await page.waitForFunction(() => [...document.querySelectorAll("input")].some(input => input.value === "updated-bravo"));
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(button => button.textContent?.trim() === "Save permission list" && !button.disabled));
    assert.deepEqual(writes, ["fixture.alpha", "fixture.bravo", "fixture.bravo"]);
    assert.equal(permissions[2].description, "Colleague's edit");
    assert.equal(permissions[0].module, "updated-alpha");
    assert.equal(permissions[1].module, "updated-bravo");
  } finally { await browser.close(); }
});
