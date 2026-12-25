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
      return { data: { items: [{ id: "r3testuser", username: "Synthetic permission owner", email: "fixture@example.invalid", status: "active", roleCodes: [] }], hasMore: false, nextCursor: "" } };
    }
    if (path === "/api/v1/admin/users/r3testuser/permissions") {
      if (method === "PUT") {
        writes.push(JSON.parse(body));
        return { data: { ok: true, version: 8 } };
      }
      reads++;
      return { data: { version: writes.length ? 8 : 7, roles: [], groupPermissions: [], roleBindings: [], directPermissions: [currentGrant], effectivePermissionRules: writes.length ? [currentGrant] : [] } };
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
    assert.equal(reads, 1);
    await save.click();
    await page.getByText("User permissions saved.", { exact: true }).waitFor();

    assert.deepEqual(writes, [{ version: 7, permissions: [{ code: currentGrant.code, allow: true }] }]);
    assert.equal(await page.locator('input[value="fixture.permission.keep"]').count(), 1);
    assert.equal(reads, 2);
    await page.getByText("1 effective permissions", { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
});

test("search finds an older account and a previous account's slow grant save cannot edit it", { timeout: 30_000 }, async () => {
  let declarations = 0;
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const writes: Array<{ permissions: Array<{ code: string; allow: boolean }> }> = [];
  const browser = await fixture.page(async ({ path, method, body, url }) => {
    if (path === "/api/v1/admin/users") {
      const older = url.searchParams.get("q") === "older0001";
      return { data: { items: [{ id: older ? "older0001" : "newer0001", username: older ? "Older account" : "Newer account", roleCodes: [] }], hasMore: false, nextCursor: "" } };
    }
    if (path === "/api/v1/admin/permissions") {
      if (method === "POST") { declarations++; return { data: { ok: true } }; }
      return { data: { roles: [], permissions: [] } };
    }
    if (path.endsWith("/permissions") && path.startsWith("/api/v1/admin/users/")) {
      if (method === "PUT") { writes.push(JSON.parse(body)); started.resolve(); await release.promise; return { data: { ok: true, version: 8 } }; }
      return { data: { version: 7, roles: [], groupPermissions: [], roleBindings: [], directPermissions: [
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
    assert.equal(declarations, 0);
    assert.equal(writes.length, 0);
    page.on("dialog", dialog => void dialog.accept());
    const save = page.getByRole("button", { name: "Save user permissions", exact: true });
    await save.click();
    await started.promise;
    await page.getByRole("searchbox", { name: "Search users" }).fill("older0001");
    await page.getByRole("button", { name: /Older account/ }).click();
    await page.getByRole("heading", { name: "Older account" }).waitFor();
    const finished = page.waitForResponse(response => response.url().endsWith("/newer0001/permissions") && response.request().method() === "PUT");
    release.resolve();
    await (await finished).finished();
    await input.fill("fixture.only_b");
    assert.equal(await page.locator('input[value="fixture.only_a"]').count(), 0);
    assert.equal(await input.inputValue(), "fixture.only_b");
    await input.fill("");
    await save.click();
    await page.getByText("User permissions saved.", { exact: true }).waitFor();
    assert.equal(declarations, 0);
    assert.deepEqual(writes.map(write => write.permissions.map(entry => entry.code)), [["fixture.keep", "fixture.only_a"], ["fixture.keep"]]);
  } finally { release.resolve(); await browser.close(); }
});

test("permission catalog retries only failed dirty nodes and preserves a colleague's untouched node", { timeout: 30_000 }, async () => {
  const permissions = ["alpha", "bravo", "charlie"].map(name => ({ code: "fixture." + name, revision: "base-" + name, module: "fixture", name, description: "Original", translations: {} }));
  const writes: string[] = [];
  let catalogReads = 0;
  let version = 1;
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/auth/me") return { data: {
      id: "test048u1", username: "Test reviewer", roleCodes: [], permissionVersion: 1, rbacVersion: version,
      sessionMarker: "x".repeat(43), permissionRules: [{ code: "*", allow: true, priority: 100 }],
    } };
    if (path !== "/api/v1/admin/permissions") return;
    if (method === "GET") { catalogReads++; return { data: { roles: [], permissions } }; }
    const update = JSON.parse(body);
    assert.equal(update.revision, "base-" + update.code.split(".")[1]);
    writes.push(update.code);
    if (update.code === "fixture.bravo" && writes.length === 2) return { status: 503, error: "Fixture retry required" };
    Object.assign(permissions.find(node => node.code === update.code)!, update);
    return { data: { ok: true, version: 8 }, headers: { "Access-Control-Expose-Headers": "X-MCMods-RBAC-Version", "X-MCMods-RBAC-Version": String(++version) } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/admin`);
    await page.locator('[data-admin-group="workbench"]').waitFor();
    if (!await page.locator('[data-admin-panel="permission-list"]').count()) await page.locator('[data-admin-group="permission"]').click();
    await page.locator('[data-admin-panel="permission-list"]').click();
    for (const name of ["alpha", "bravo"]) {
      await page.getByText("fixture." + name, { exact: true }).click();
      await page.locator('input[name="permissionModule"]').fill("updated-" + name);
    }
    permissions[2].description = "Colleague's edit";
    const save = page.getByRole("button", { name: "Save permission list", exact: true });
    await save.click();
    const progress = page.getByText(/Fixture retry required.*fixture\.alpha.*fixture\.bravo/);
    await progress.waitFor();
    assert.equal(catalogReads, 3);
    assert.deepEqual(writes, ["fixture.alpha", "fixture.bravo"]);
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

test("grant conflicts show both versions, keep the manual draft and require explicit review", { timeout: 25_000 }, async () => {
  const writes: unknown[] = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/users") return { data: { items: [{ id: "target001", username: "Target", roleCodes: [] }], hasMore: false, nextCursor: "" } };
    if (path !== "/api/v1/admin/users/target001/permissions") return;
    if (method === "PUT") {
      writes.push(JSON.parse(body));
      if (writes.length === 1) return { status: 409, code: "GRANTS_CONFLICT", error: "Grants changed",
        details: { version: 9, permissions: [{ code: "remote.permission", allow: false }] } };
      return { data: { ok: true, version: 10 } };
    }
    return { data: { version: 8, roles: [], groupPermissions: [], roleBindings: [], directPermissions: [
      { code: "local.permission", allow: true, source: "manual", editable: true },
      { code: "system.permission", allow: true, source: "system", editable: false },
    ], effectivePermissionRules: [] } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/admin`);
    await page.locator('[data-admin-group="permission"]').click();
    await page.locator('[data-admin-panel="user-roles"]').click();
    const save = page.getByRole("button", { name: "Save user permissions", exact: true });
    await save.click();
    const diff = page.getByRole("alert").filter({ hasText: "remote.permission" });
    await diff.waitFor();
    assert.match(await diff.innerText(), /local\.permission/);
    assert.equal(await diff.evaluate(node => document.activeElement === node), true);
    assert.equal(await save.isDisabled(), true);
    await diff.getByRole("button", { name: "Keep my draft and use the reviewed version" }).click();
    assert.equal(writes.length, 1);
    await save.click();
    await page.getByText("User permissions saved.", { exact: true }).waitFor();
    assert.deepEqual(writes, [8, 9].map(version => ({ version, permissions: [{ code: "local.permission", allow: true }] })));
  } finally { await browser.close(); }
});
