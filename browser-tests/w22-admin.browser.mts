import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { contrast } from "./contrast.mts";
import type { Page } from "playwright";
import { ProductionBrowserFixture } from "./fixture.mts";
import { selectIncompleteTarget } from "./translation-fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const go = (page: Page, panel: string) => page.goto(fixture.origin + "/admin?panel=" + panel);

async function fits(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: visualViewport!.width, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
    overflow: Array.from(document.querySelectorAll("main button, main input, main select, main output")).filter(node =>
      node.getBoundingClientRect().right > 391 && !node.closest(".locale-tabs")).map(node => node.outerHTML.slice(0, 110)).slice(0, 3),
  }));
  assert.deepEqual(dimensions, { viewport: 390, client: 390, scroll: 390, overflow: [] });
  // The language strip scrolls independently. Every focused pill and its ring must fit.
  for (const tab of await page.locator("main .locale-tabs [role=tab]:enabled:visible").all()) {
    await tab.focus();
    assert(await tab.evaluate(node => {
      const strip = node.parentElement!.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      return strip.left >= 0 && strip.right <= innerWidth && rect.left >= strip.left + 3 && rect.right <= strip.right - 3;
    }), await tab.getAttribute("aria-label") ?? "language tab");
  }
}

test("M-168 M-1423 soft navigation, cancel, back, reload and denied panels", async () => {
  let access = true;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me" && !access) return { data: { id: "review001", username: "Reviewer", roleCodes: [],
      permissionVersion: 2, rbacVersion: 2, permissionRules: [{ code: "admin.access", allow: true, priority: 10 }] } };
  });
  const { page } = browser;
  try {
    await go(page, "general-settings&project=stale&body=private");
    const field = page.locator('input[value="MCMods browser test"]');
    await field.waitFor();
    assert.equal(new URL(page.url()).search, "?panel=general-settings");
    const name = page.getByRole("textbox").first();
    await name.fill("Unsaved local name");
    const group = page.locator('[data-admin-group="workbench"]');
    if (await group.getAttribute("aria-expanded") !== "true") await group.click();
    const overview = page.locator('a[data-admin-panel="overview"]');
    page.once("dialog", d => void d.dismiss());
    await overview.click();
    assert.equal(await name.inputValue(), "Unsaved local name");
    page.once("dialog", d => void d.accept());
    await overview.click();
    await page.waitForURL("**/admin?panel=overview");
    assert(!page.url().includes("Unsaved"));
    await page.goBack();
    await page.waitForURL("**/admin?panel=general-settings");
    await page.locator('input[value="Unsaved local name"]').waitFor();
    page.on("dialog", d => void d.accept());
    access = false;
    await page.reload();
    await page.waitForURL("**/admin?panel=overview");
    assert.equal(await page.locator('input[value="Unsaved local name"]').count(), 0);
  } finally { await browser.close(); }
});

test("M-182 M-183 M-184 M-242 M-1372 M-1544 grant selection survives neither a reorder nor a role change", async () => {
  const make = (code: string) => ({ code, version: 1, parents: [], name: code, description: "", weight: 100, translations: {},
    permissionEntries: ["fixture.one", "fixture.two"].map(code => ({ code, allow: true })), permissions: [] });
  let roles = [make("alpha"), make("bravo")];
  const writes: string[] = [];
  const save = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path === "/api/v1/admin/permissions") {
      if (method !== "GET") writes.push(method);
      return { data: { roles, permissions: [{ code: "logs.read", module: "logs", name: "Audit reader", description: "Original", translations: {} }] } };
    }
    if (path === "/api/v1/admin/roles/alpha") {
      writes.push(method);
      if (method === "PUT") {
        await save.promise;
        const updated = JSON.parse(body);
        roles[0] = { ...updated, version: 2, permissionEntries: updated.permissionEntries.reverse() };
        return { data: roles[0] };
      }
      started.resolve();
      await release.promise;
      roles = roles.slice(1);
      return { data: { ok: true } };
    }
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "roles");
    const input = page.getByPlaceholder("Enter permissions or paste many");
    await input.fill("log");
    await page.getByRole("button", { name: /logs\.read.*Audit reader/ }).click();
    assert.equal(await input.inputValue(), "logs.read\n");
    await button(page, "Create").click();
    assert.deepEqual(writes, []);
    await page.locator('input[value="logs.read"]').waitFor();
    assert.equal(await page.locator('input[value="log"]').count(), 0);
    const checkbox = page.getByRole("checkbox", { name: "Select fixture.one", exact: true });
    await checkbox.check();
    for (const box of await page.locator('input[type="checkbox"]').all()) {
      assert(await box.getAttribute("aria-label"));
      const bounds = await box.locator("xpath=ancestor::label").boundingBox();
      assert(bounds && bounds.width >= 40 && bounds.height >= 40);
    }
    await fits(page);
    await button(page, "Save permission group").click();
    // "Unsaved" also matches /saved/i. Hold the write until we see the pending state.
    const saved = page.getByRole("status").filter({ hasText: /^Permission group saved$/ });
    await page.getByRole("status").filter({ hasText: /^Unsaved$/ }).waitFor();
    assert.equal(await saved.count(), 0);
    assert(await checkbox.isChecked());
    assert(await checkbox.isDisabled());
    save.resolve();
    await saved.waitFor();
    assert.equal(await page.getByRole("alertdialog").count(), 0);
    assert.deepEqual(writes, ["PUT"]);
    assert.deepEqual(roles[0].permissionEntries.map(entry => entry.code), ["logs.read", "fixture.two", "fixture.one"]);
    assert.deepEqual(await page.getByRole("checkbox", { name: /^Select (logs|fixture)\./ }).evaluateAll(
      boxes => boxes.map(box => box.getAttribute("aria-label"))), ["Select logs.read", "Select fixture.two", "Select fixture.one"]);
    assert.equal(await page.locator('input[type=checkbox]:checked').count(), 0);
    page.on("dialog", d => void d.accept());
    await input.fill("unsaved.only");
    await button(page, "Delete permission group").click();
    await started.promise;
    await page.getByRole("button", { name: /bravo/ }).first().click();
    release.resolve();
    await page.locator('input[disabled][value="bravo"]').waitFor();
    await page.getByRole("button", { name: /alpha/ }).waitFor({ state: "detached" });
    assert.equal(await input.inputValue(), "");
    assert.deepEqual(writes, ["PUT", "DELETE"]);
  } finally { save.resolve(); release.resolve(); await browser.close(); }
});

test("M-185 M-1376 M-1534 mobile users can cancel pending reads and late status writes never reopen A", async () => {
  const users = ["Alice", "Berta"].map((username, i) => ({ id: "person00" + i, username, status: "active", roleCodes: ["writer"], avatarUrl: "", directPermissions: [], createdAt: "2026-12-01" }));
  const first = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), write = Promise.withResolvers<void>();
  let reads = 0;
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/admin/users") return { data: { items: users } };
    if (path.endsWith("/balances")) return { data: { items: [] } };
    if (method === "PUT" && path.endsWith("/person000/status")) { write.resolve(); await release.promise; return { data: {} }; }
    for (const user of users) if (path === "/api/v1/admin/users/" + user.id) {
      if (user === users[0] && ++reads === 1) await first.promise;
      return { data: { user, rootPermissions: [], oauthProviders: [] } };
    }
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "users");
    const a = page.getByRole("button", { name: /Alice.*Active.*writer/i });
    await a.waitFor();
    assert((await a.boundingBox())!.y < 700);
    await fits(page);
    await a.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    first.resolve();
    await a.click();
    await dialog.getByRole("heading", { name: "Alice" }).waitFor();
    for (let index = 0; index < 10; index++) {
      await page.keyboard.press("Tab");
      assert(await dialog.evaluate(node => node.contains(document.activeElement)));
    }
    await dialog.locator("select").first().selectOption("disabled");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await write.promise;
    const confirm = page.waitForEvent("dialog");
    page.once("dialog", response => response.accept());
    await page.keyboard.press("Escape");
    assert.equal((await confirm).type(), "confirm");
    await dialog.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: /Berta/ }).click();
    const b = dialog.getByRole("heading", { name: "Berta" });
    await b.waitFor();
    const done = page.waitForResponse(r => r.url().endsWith("/person000/status"));
    release.resolve(); await (await done).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert(await b.isVisible());
    assert.equal(reads, 2);
  } finally { first.resolve(); release.resolve(); await browser.close(); }
});

test("M-356 mail opt-in is explicit, retry is idempotent, and the next publication starts without email", async () => {
  const writes: Array<{ key: string; email: boolean }> = [];
  const browser = await fixture.page(({ path, method, body, headers }) => {
    if (path === "/api/v1/admin/notifications" && method === "POST") {
      writes.push({ key: headers["idempotency-key"], email: JSON.parse(body).sendEmail });
      if (writes.length === 1) return { status: 503, error: "Temporary outage" };
      return { status: 202, data: { taskId: "queued001", queued: true } };
    }
  });
  const { page } = browser;
  try {
    await go(page, "notifications");
    const publish = button(page, "Publish notification");
    const title = page.getByLabel("Notification title", { exact: true });
    const mail = page.getByRole("checkbox");
    await title.fill("First message");
    await page.locator("textarea").fill("Preview body");
    await mail.check();
    page.once("dialog", d => void d.dismiss());
    await publish.click();
    assert.equal(writes.length, 0);
    const prompts: string[] = [];
    page.on("dialog", d => { prompts.push(d.message()); void d.accept(); });
    const close = page.getByRole("alertdialog").getByRole("button", { name: "Close" });
    await publish.click(); await close.click();
    assert(await mail.isChecked());
    await publish.click(); await close.click();
    assert(!await mail.isChecked());
    await title.fill("Second message");
    await page.locator("textarea").fill("In-app only");
    await publish.click(); await close.click();
    assert.deepEqual(writes.map(w => w.email), [true, true, false]);
    assert(writes[0].key && writes[0].key === writes[1].key && writes[2].key !== writes[0].key);
    assert.equal(prompts.length, 2);
    assert.match(prompts[0], /eligible recipients.*First message.*Preview body/s);
  } finally { await browser.close(); }
});

test("M-186 M-703 M-1379 ninth raw path blocks PUT, reports its line, focuses and survives a failed save on another template", async () => {
  const make = (id: string) => ({ templatePublicId: id, templateCode: id, templateI18nKey: "", defaultLocale: "en-US", defaultDisplayMode: "compact",
    pageNames: { "en-US": id }, pageDescriptions: {}, updatedAt: "2026-12-01T00:00:00Z",
    definition: { resourceKinds: ["item"], entryTypes: [{ code: "item", names: { "en-US": "Item" }, groups: [{ code: "item", names: {}, fields: [
      { code: "id", names: { "en-US": "ID" }, type: "text", paths: [["id"]] },
    ] }, { code: "second", names: {}, fields: [] }] }] } });
  const writes: unknown[] = [];
  const hold = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path.endsWith("/mod-content-attribute-templates")) return { data: { items: [make("schema001"), make("schema002")] } };
    if (method === "PUT" && path.endsWith("/schema001")) {
      writes.push(JSON.parse(body).definition.entryTypes[0].groups[0].fields[0].paths);
      await hold.promise;
      return { status: 503, error: "Write refused" };
    }
  });
  const { page } = browser;
  try {
    await go(page, "resource-attributes");
    const paths = page.getByLabel("Import field paths");
    const eight = Array.from({ length: 8 }, (_, i) => "item.key" + i);
    const raw = eight.join("\n") + "\n\nitem.extra";
    await paths.fill(raw);
    await button(page, "Save").click();
    await page.getByText(/Check lines 10/).waitFor();
    assert.match(await paths.getAttribute("aria-describedby") ?? "", /\S/);
    assert(await paths.evaluate(el => document.activeElement === el));
    assert.equal(await paths.inputValue(), raw);
    assert.deepEqual(writes, []);
    await paths.fill(eight.join("\n"));
    await button(page, "Save").click();
    await page.getByRole("button", { name: /^schema002/ }).click();
    hold.resolve();
    const first = page.getByRole("button", { name: /schema001.*Save failed/ });
    await first.click();
    await page.getByText(/Write refused/).waitFor();
    assert.deepEqual(writes, [eight.map(name => name.split("."))]);
    assert.equal(await paths.inputValue(), eight.join("\n"));
    await page.getByLabel("Field group").selectOption("second");
    await page.locator('input[name="fieldId"]').fill("typo");
    await button(page, "Add field").click();
    const secondGroup = page.locator("section").filter({ has: page.getByRole("heading", { name: /second/ }) }).last();
    await secondGroup.getByLabel("JSON field ID").fill("corrected");
    const secondPaths = secondGroup.getByLabel("Import field paths");
    await secondPaths.fill("custom.name\n\ncustom.label");
    page.once("dialog", dialog => void dialog.accept());
    await button(page, "Delete · corrected").click();
    await button(page, "Undo removal · corrected").click();
    assert.equal(await secondGroup.getByLabel("JSON field ID").inputValue(), "corrected");
    assert.equal(await secondPaths.inputValue(), "custom.name\n\ncustom.label");
    page.once("dialog", dialog => void dialog.accept());
    await button(page, "Delete · corrected").click();
    await page.locator('input[name="fieldId"]').fill("corrected");
    await button(page, "Add field").click();
    assert.equal(await secondPaths.inputValue(), "corrected");
    assert.equal(await button(page, "Undo removal · corrected").count(), 0);
  } finally { hold.resolve(); await browser.close(); }
});

test("M-172 M-1367 signed attachments have an explicit link and failed rereads cannot replay a decision", async () => {
  let reads = 0, writes = 0;
  const browser = await fixture.page(({ path, method }) => {
    if (path.endsWith("/admin/creator-claims")) {
      if (++reads === 2) return { status: 503, error: "Claim reload failed" };
      return { data: { hasMore: false, nextCursor: "", items: [{ id: "claim0001", name: "A claim", username: "Alice", createdAt: "2026-12-01",
        attachments: [{ id: "proof0001", name: "receipt.pdf", sizeBytes: 122 }] }] } };
    }
    if (path.endsWith("/proof0001/presign")) return { data: { url: "https://example.test/download", expiresAt: new Date(Date.now() + 60000).toISOString() } };
    if (method === "PATCH" && path.endsWith("/claim0001")) { writes++; return { data: {} }; }
  });
  const { page } = browser;
  try {
    await go(page, "creator-claims");
    await page.getByRole("button", { name: /receipt.pdf/ }).click();
    assert.equal(await page.getByRole("link", { name: /receipt.pdf/ }).getAttribute("href"), "https://example.test/download");
    await button(page, "Approve").click();
    await page.getByText("Processed claim0001").waitFor();
    await page.getByRole("alert").getByRole("button", { name: "Retry" }).waitFor();
    assert.equal(await button(page, "Approve").count(), 0);
    await button(page, "Retry").click();
    await page.locator("main").getByRole("alert").waitFor({ state: "detached" });
    assert.equal(await button(page, "Approve").count(), 0);
    assert.equal(reads, 3);
    assert.equal(writes, 1);
  } finally { await browser.close(); }
});

test("M-188 dirty loader and version changes are saved before sync and the previous values are recoverable", async () => {
  const config = { versions: [{ code: "1.20", type: "release" }], loaders: [] };
  const writes: string[] = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/config/minecraft-versions" && method === "GET") return { data: config };
    if (path.endsWith("/config/minecraft-versions") && method === "PUT") {
      writes.push(body);
      return { data: JSON.parse(body) };
    }
    if (path.endsWith("/minecraft-versions/sync") && method === "POST") { writes.push("sync"); return { data: config }; }
  });
  const { page } = browser;
  try {
    await go(page, "minecraft-versions");
    await page.getByPlaceholder("1.21.1").fill("1.21.9");
    await page.getByRole("button", { name: /Create/ }).first().click();
    await page.getByPlaceholder("Forge").fill("customloader");
    await page.getByRole("button", { name: /Create/ }).last().click();
    const sync = button(page, "Sync Minecraft and loader versions");
    page.once("dialog", d => void d.dismiss());
    await sync.click();
    assert.deepEqual(writes, []);
    page.once("dialog", d => void d.accept());
    await sync.click();
    await page.locator("summary").filter({ hasText: "Synced values" }).click();
    assert.equal(writes[1], "sync");
    assert.match(writes[0], /1\.21\.9/);
    assert.match(writes[0], /customloader/);
    await button(page, "Restore the pre-sync draft").click();
    await button(page, "Save").click();
    await page.waitForFunction(() => !document.querySelector("details summary"));
    assert.equal(writes[2], writes[0]);
  } finally { await browser.close(); }
});

test("M-189 M-190 M-357 M-1423 M-1424 mobile review URL restores a verified change and stale or opaque proposals have no actions", async () => {
  const base = { id: "pending01", source: "revision", aggregateType: "mod", category: "mod", operation: "edit", projectType: "mod",
    projectId: "project01", modSiteId: "workshop", modName: "Workshop", username: "Creator", title: "Revise summary", summary: "Reason only",
    createdAt: "2026-12-01", reviewUrl: "/api/v1/mods/workshop/revisions/pending01", reviewerScope: "global" };
  const snap = { siteId: "workshop", defaultLocale: "en-US", abbreviation: "", officialStatus: "", sourceStatus: "", license: "",
    curseforgeProjectId: "", modrinthProjectId: "", iconUrl: "", searchKeywords: [], submissionMethod: "", authors: [], links: [], galleryImages: [],
    primaryName: "Never changed", secondaryName: "", summary: "New summary", environment: "", primaryCategory: "", compatibilities: [],
    tags: [], bodyMarkdown: "", githubProjectPath: "", localizations: [], modIds: [], relationshipGroups: [] };
  let previews = 0, failures = 0, writes = 0;
  const browser = await fixture.page(({ path, url, method }) => {
    if (method === "PATCH") writes++;
    if (path === "/api/v1/reviews/content") {
      if (url.searchParams.get("q") === "retry" && failures++ === 0) return { status: 503, error: "Review list failed" };
      return { data: { total: 4, items: [base,
        { ...base, id: "creator01", source: "creator", modSiteId: "creator11", title: "Team: Workshop", aggregateType: "creator" },
        ...["catalog", "localization"].map(source => ({ ...base, id: source, source, title: source, modSiteId: "", aggregateType: "catalog_" + source })),
      ] } };
    }
    if (path === "/api/v1/content-revisions/pending01") {
      previews++;
      return { data: { id: base.id, projectId: base.projectId, entityType: "mod", status: "pending", snapshot: snap } };
    }
    if (path.endsWith("/workshop/revisions")) return { data: { items: [{ id: "published", status: "approved" }] } };
    if (path.endsWith("/revisions/compare")) {
      assert.equal(url.searchParams.get("before"), "published");
      assert.equal(url.searchParams.get("after"), base.id);
      return { data: { before: { id: "published", status: "approved", snapshot: { ...snap, summary: "Old summary" } }, after: { id: base.id } } };
    }
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "reviews-content&operation=edit&project=stale");
    await button(page, "Read proposed changes").click();
    const card = page.locator("#review-pending01");
    await card.getByText("Changed fields (1)").waitFor();
    assert.equal(await card.locator("pre").count(), 2);
    assert.deepEqual(await card.locator("pre").allTextContents(), ["Old summary", "New summary"]);
    assert(!page.url().includes("stale"));
    await fits(page);
    await page.reload();
    await card.getByText("Changed fields (1)").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("revision"), base.id);
    assert.equal(new URL(page.url()).searchParams.get("operation"), "edit");
    assert.equal(previews, 2);
    assert.equal(await page.locator("#review-creator01 a").getAttribute("href"), "/teams/creator11");
    for (const source of ["catalog", "localization"]) {
      const restricted = page.locator("#review-" + source);
      await restricted.getByRole("alert").waitFor();
      assert.equal(await restricted.getByRole("button").count(), 0);
    }
    await page.getByRole("searchbox").fill("retry");
    await button(page, "Search").click();
    await page.getByText("Review list failed").waitFor();
    assert.equal(await button(page, "Approve").count(), 0);
    await button(page, "Retry").click();
    await card.waitFor();
    assert.equal(writes, 0);
  } finally { await browser.close(); }
});

test("M-357 a pending catalog diff must match the revision before the reviewer can act", async () => {
  const id = "catalog01", targetId = "global001", aggregateType = "catalog_editor_resource";
  const reviewUrl = "/api/v1/content-revisions/" + id;
  const item = { id, source: "catalog", aggregateType, category: "global_catalog", operation: "edit",
    projectId: "", projectType: "", modSiteId: "", modName: "Global catalog", username: "Creator",
    title: "Resource: " + targetId, summary: "Update the sample definition",
    createdAt: "2026-12-01", reviewUrl, reviewerScope: "global" };
  const snapshot = (value: string) => ({ kind: "resource", publicId: targetId, operation: "edit",
    defaultLocale: "en-US", resource: { canonicalId: "sample:machine", definition: { label: value } } });
  let reads = 0;
  const { page, close } = await fixture.page(({ path, url, method }) => {
    if (path === "/api/v1/reviews/content") return { data: { total: 1, items: [item] } };
    if (path === reviewUrl) {
      assert.equal(method, "GET");
      assert.equal(url.searchParams.get("view"), "catalog");
      return { data: { id: ++reads === 1 ? "mismatch1" : id, aggregateType, status: "pending", targetId,
        before: snapshot("Old machine"), after: snapshot("New machine") } };
    }
  }, mobile);
  try {
    await go(page, "reviews-content");
    const card = page.locator("#review-" + id);
    await button(page, "Read proposed changes").click();
    await card.getByRole("alert").waitFor();
    assert.equal(await button(page, "Approve").count(), 0);
    await button(page, "Retry").click();
    await button(page, "Approve").waitFor();
    assert.equal(reads, 2);
    assert.deepEqual(await card.locator("pre").allTextContents(), ["Old machine", "New machine"]);
    await fits(page);
  } finally { await close(); }
});

test("M-191 M-358 M-704 M-1425 M-1516 reports retain independent drafts and only allow a verified target and reason", async () => {
  const reasons = Promise.withResolvers<void>();
  const rows = ["report001", "report002"].map((id, i) => ({ id, targetId: "target00" + i, targetType: "mod", reasonCode: "harassment",
    reporterName: "Reporter", status: "in_review", createdAt: "2026-12-01" }));
  const writes: Record<string, unknown>[] = [];
  const browser = await fixture.page(async ({ path, body, url }) => {
    if (path.endsWith("/admin/ban-reasons")) {
      await reasons.promise;
      return { data: { locale: "en-US", items: [{ code: "other", label: "Other", sortOrder: 1 }] } };
    }
    if (path.endsWith("/admin/reports")) return { data: { items: rows, limit: 50, hasMore: false, nextCursor: "" } };
    if (path.endsWith("/report001/resolve")) { writes.push(JSON.parse(body)); return { data: { status: "resolved_valid" } }; }
    for (const row of rows) if (path.endsWith("/" + row.id)) return { data: { ...row, claimedByCurrentUser: true, lockVersion: 7,
      status: writes.length ? "resolved_valid" : "in_review", targetActorId: "person001", targetActorName: "Owner", targetActorRole: "owner",
      canTakeover: false, snapshot: { title: "Snapshot " + row.id }, evidence: [],
      history: [{ kind: "assignment", assignee_name: url.searchParams.has("historyCursor") ? "Old reviewer" : "Current reviewer" }],
      historyNextCursor: url.searchParams.has("historyCursor") ? "" : "older", reviews: [],
      actions: [{ action_type: "ban_user", target_public_id: "person001", actor_name: "Admin" }],
      relatedReports: [{ public_id: "related01", reporter_name: "Related user", status: "pending" }] } };
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "reports&status=in_review");
    await button(page, "Show snapshot titles on this page").click();
    const a = page.getByRole("button", { name: /Snapshot report001.*target000/ });
    await a.click();
    await page.getByText(/Current reviewer/).waitFor();
    await button(page, "Load earlier records").click();
    await page.getByText(/Old reviewer/).waitFor();
    await page.getByText(/ban_user.*Admin/).waitFor();
    await page.getByText(/related01/).waitFor();
    assert.equal(await a.getAttribute("aria-pressed"), "true");
    const note = page.locator('textarea[name="note"]');
    await note.fill("Only for report A");
    await a.click();
    assert.equal(await note.inputValue(), "Only for report A");
    await page.getByRole("button", { name: /Snapshot report002/ }).click();
    assert.equal(await note.inputValue(), "");
    await a.click();
    assert.equal(await note.inputValue(), "Only for report A");
    const prompts: string[] = [];
    page.on("dialog", d => { prompts.push(d.message()); void d.accept(); });
    const target = page.getByRole("checkbox", { name: /Ban this account.*Owner.*person001/ });
    const submit = button(page, "Submit decision");
    await target.check();
    assert(await submit.isDisabled());
    const conclusion = page.locator('select[name="conclusion"]');
    await conclusion.selectOption("invalid");
    assert.equal(await target.count(), 0);
    assert.equal(await page.locator('[name="deleteTarget"]').count(), 0);
    await conclusion.selectOption("valid");
    assert(!await target.isChecked());
    await target.check();
    reasons.resolve();
    await page.locator('select[name="banReasonCode"]').selectOption("other");
    assert(await submit.isDisabled());
    await page.locator('input[name="banCustomReason"]').fill("Test reason");
    await fits(page);
    await submit.click();
    await page.getByText("Processed report001", { exact: true }).waitFor();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].banUserId, "person001");
    assert.equal(writes[0].expectedVersion, 7);
    assert.equal(writes[0].banCustomReason, "Test reason");
    assert.match(prompts.at(-1)!, /Permanent ban.*person001.*Test reason/);
    assert(!page.url().includes("Only"));
  } finally { reasons.resolve(); await browser.close(); }
});

for (const language of ["en-US", "zh-CN"]) test("M-689 M-1506 M-1533 mobile overview and keyboard chart in " + language, async () => {
  let calls = 0;
  const browser = await fixture.page(({ path }) => {
    if (path !== "/api/v1/admin/dashboard") return;
    if (++calls === 2) return { status: 503, error: "Dashboard unavailable" };
    return { data: { cards: [], overview: { onlineUsers: 1, monthlyActiveUsers: 23456, totalUsers: 120000, totalProjects: 101, approvedProjects: 12,
      pendingReviews: 5, viewsToday: 28, actionsToday: 18, updatedAt: "2026-12-01T00:00:00Z",
      oss: { activeFiles: 0, storedBytes: 0, sourceBytes: 0, pendingScans: 0, quarantinedFiles: 0, uploadsToday: 0 },
      trend: [1, 2, 3].map(i => ({ date: "2026-12-0" + i, activeUsers: 5000000 + i + calls, views: 5, actions: 6, newUsers: 2 })) } } };
  }, mobile);
  const { page } = browser;
  try {
    await page.context().addCookies([{ name: "mcmods-ui-locale", value: language, url: fixture.origin }]);
    await go(page, "overview");
    const chart = page.getByRole("slider");
    await chart.waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), language);
    await chart.press("Home");
    assert.equal(await chart.getAttribute("aria-valuenow"), "1");
    await chart.press("ArrowRight");
    assert.equal(await chart.getAttribute("aria-valuenow"), "2");
    const output = page.locator("output").first();
    assert(await output.evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16));
    assert((await contrast(output)).ratio >= 4.5);
    await fits(page);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.getByRole("alert").waitFor();
    await page.getByRole("button", { name: language === "en-US" ? "Retry" : "重试", exact: true }).click();
    await page.locator("main").getByRole("alert").waitFor({ state: "detached" });
    assert.equal(calls, 3);
  } finally { await browser.close(); }
});

test("M-688 project cursor changes hide stale rows while reading and after failure", async () => {
  const release = Promise.withResolvers<void>();
  let second = 0;
  const browser = await fixture.page(async ({ path, url }) => {
    if (path.endsWith("/dashboard/projects")) {
      const next = url.searchParams.has("cursor");
      if (next && !second++) { await release.promise; return { status: 503, error: "Failed page" }; }
      return { data: { items: [{ id: next ? "second001" : "first0001", name: next ? "New row" : "Old row", type: "mod", heat: 1 }],
        hasMore: !next, nextCursor: next ? "" : "more" } };
    }
    if (path.includes("/dashboard/projects/")) return { status: 404, error: "Project unavailable" };
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "projects");
    const first = page.getByRole("button", { name: /Old row/ });
    await first.waitFor();
    await button(page, "Next").click();
    assert.equal(await first.count(), 0);
    release.resolve();
    await button(page, "Retry").first().click();
    await page.getByRole("button", { name: /New row/ }).waitFor();
    assert.equal(await first.count(), 0);
    await fits(page);
  } finally { release.resolve(); await browser.close(); }
});

test("M-702 M-1377 review settings retry and dirty groups", async () => {
  let reads = 0;
  const browser = await fixture.page(({ path }) => {
    if (path.endsWith("/config/reviews")) return ++reads === 1 ? { status: 503, error: "Settings unavailable" } : { data: { blueprintCreate: false } };
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "review-settings");
    await button(page, "Retry").click();
    const save = button(page, "Save");
    await save.waitFor();
    assert(await save.isDisabled());
    await page.getByRole("checkbox").first().check();
    assert(await save.isEnabled());
    await page.getByText("1 changed", { exact: true }).waitFor();
    await fits(page);
  } finally { await browser.close(); }
});

test("M-1373 M-1513 the catalog toolbar fits 1280px and a reader with AI scopes cannot enqueue", async () => {
  const writes: string[] = [];
  const browser = await fixture.page(({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: { id: "viewer001", username: "Read only", roleCodes: [], permissionVersion: 1, rbacVersion: 1,
      permissionRules: ["admin.access", "permission.read", "ai.read", "ai.task.enqueue"].map(code => ({ code, allow: true, priority: 10 })) } };
    if (method === "POST" && path.startsWith("/api/v1/admin/")) writes.push(path);
  }, { viewport: { width: 1280, height: 850 } });
  const { page } = browser;
  try {
    await go(page, "permission-list");
    const ai = button(page, "Complete with AI");
    assert(await ai.isDisabled());
    assert(await button(page, "Save permission list").isDisabled());
    assert(await ai.evaluate(el => el.parentElement!.clientWidth >= el.parentElement!.scrollWidth && el.getBoundingClientRect().right <= innerWidth));
    assert.deepEqual(writes, []);
  } finally { await browser.close(); }
});

for (const [panel, endpoint] of [["currencies", "economy/currencies"], ["shop-items", "shop/items"], ["tasks", "tasks"]]) {
  test("M-694 M-1510 " + panel + " shows full names and keeps the original scalars in an English UI", async () => {
    const name = "Long entry ".repeat(8) + "unique title";
    const code = "unique_" + "a".repeat(44);
    const item = { publicId: "entry0001", code, name: "Scalar", description: "Original description", icon: "", status: "active",
      translations: { "en-US": { name, description: "" }, "zh-CN": { name: "中文", description: "中文说明" } },
      transferTaxBps: 0, displayOrder: 1, config: {}, priceAmount: 1, priceCurrency: "gold", itemType: "profile_background",
      purchasePermission: "", usePermission: "", refreshPeriod: "never", rewards: { experience: 0, currencies: {} },
      condition: { action: "edit", objectType: "mod", metric: "count", target: 1, objectPublicId: "" } };
    const writes: Array<typeof item> = [];
    const browser = await fixture.page(({ path, method, body }) => {
      if (path === "/api/v1/admin/" + endpoint) return { data: { items: [item] } };
      if (path.endsWith("/economy/currencies")) return { data: { items: [] } };
      if (path.endsWith("/entry0001") && method === "PUT") { writes.push(JSON.parse(body)); return { data: item }; }
    });
    const { page } = browser;
    try {
      await go(page, panel);
      const row = page.locator("button[aria-pressed]").filter({ hasText: /unique title/ });
      await row.click();
      assert.equal(await row.getAttribute("aria-pressed"), "true");
      assert.match(await row.innerText(), /unique_aaaa/);
      assert(await row.evaluate(node => [...node.children].every(el => el.scrollWidth <= el.clientWidth)));
      const receipt = page.waitForResponse(r => r.url().endsWith("/entry0001") && r.request().method() === "PUT");
      await button(page, "Save").click();
      await receipt;
      assert.equal(writes[0].name, item.name);
      assert.equal(writes[0].description, item.description);
    } finally { await browser.close(); }
  });
}

test("M-705 M-706 M-970 M-971 sticker pages merge codes, defer editors, validate before upload and retry only GET", async () => {
  const pages: string[] = [];
  let writes = 0, presigns = 0;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
  const browser = await fixture.page(({ path, method, url, body }) => {
    if (path.endsWith("/admin/stickers")) {
      assert.equal(url.searchParams.get("limit"), "8");
      const cursor = url.searchParams.get("cursor") ?? "";
      pages.push(cursor);
      if (pages.length === 3) return { status: 503, error: "Catalog refresh failed" };
      const stickers = (cursor ? ["first", "second"] : ["first"]).map(code => ({
        code, imageFileId: "image0001", translations: { "en-US": code }, sortOrder: 0, status: "active", width: 1, height: 1,
      }));
      return { data: { locales: ["en-US"], packs: [{ code: "dogs", status: "active", sortOrder: 0, translations: { "en-US": "Dogs" }, stickers }],
        limit: 8, hasMore: !cursor, nextCursor: cursor ? "" : "continuation" } };
    }
    if (path.endsWith("/image0001/content")) return { bytes: png, contentType: "image/png" };
    if (path.endsWith("/uploads/presign")) {
      presigns++;
      assert.equal(JSON.parse(body).category, "stickers-dogs");
      return { data: { uploadRequired: false, file: { id: "image0002", originalName: "valid.png", contentType: "image/png" } } };
    }
    if (method === "POST" && path.endsWith("/dogs/stickers")) {
      writes++;
      return { status: 201, data: { code: "happy", packCode: "dogs" } };
    }
  });
  const { page } = browser;
  try {
    await go(page, "stickers");
    const article = page.locator("main article");
    await article.waitFor();
    assert.equal(await article.locator("img, form").count(), 0);
    await button(page, "Load more stickers").click();
    await page.getByRole("button", { name: "Show stickers (2)" }).click();
    assert.equal(await article.count(), 1);
    assert.equal(await article.locator('img[loading="lazy"][height][width]').count(), 2);
    assert.equal(await article.locator("form").count(), 0);
    await article.locator(".admin-sticker-row").last().getByRole("button", { name: /Edit/ }).click();
    await article.locator("form").waitFor();
    const form = page.locator("form").filter({ has: page.locator("input[name=stickerCode]") });
    await form.locator("select[name=pack]").selectOption("dogs");
    await page.locator("input[name=stickerCode]").fill("happy");
    await form.getByRole("textbox", { name: /English \(US\)/ }).fill("Happy");
    const input = form.locator('[type="file"]');
    const oversized = Buffer.from(png);
    oversized.writeUInt32BE(1025, 16);
    await input.setInputFiles({ name: "oversize.png", mimeType: "image/png", buffer: oversized });
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await page.getByText(/Use a valid PNG or GIF/).waitFor();
    assert.equal(presigns, 0);
    const valid = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      return canvas.toDataURL().split(",")[1];
    });
    await input.setInputFiles({ name: "valid.png", mimeType: "image/png", buffer: Buffer.from(valid, "base64") });
    await form.getByRole("img", { name: "valid.png" }).waitFor();
    await form.getByRole("button", { name: "Create", exact: true }).click();
    await page.getByText("Sticker saved", { exact: true }).waitFor();
    await page.getByText(/Catalog refresh failed/).waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await form.locator("img").count(), 0);
    assert(await input.isDisabled());
    await button(page, "Reload data").click();
    await page.waitForFunction(() => !document.querySelector('form input[type="file"]:disabled'));
    assert.deepEqual(pages, ["", "continuation", "", "", "continuation"]);
    assert.equal(writes, 1);
    assert.equal(presigns, 1);
  } finally { await browser.close(); }
});

test("M-1081 M-1378 local translation writes are debounced and candidate scope is visible", async () => {
  const browser = await fixture.page(() => undefined);
  const { page } = browser;
  try {
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === "mcmods-i18n-edit-version") document.documentElement.dataset.edits = String(Number(document.documentElement.dataset.edits ?? 0) + 1);
        return set.call(this, key, value);
      };
    });
    await go(page, "i18n");
    await selectIncompleteTarget(page, "de-DE", 101);
    const scope = page.getByLabel("Translation scope");
    assert.equal(await scope.inputValue(), "page");
    await page.getByRole("checkbox", { name: "Only missing translations" }).check();
    await page.getByText(/Submitting 50 entries/).waitFor();
    await page.locator("tbody input[type=checkbox]").first().check();
    await scope.selectOption("selected");
    await page.getByText(/Submitting 1 entries/).waitFor();
    await scope.selectOption("filtered");
    await page.getByText(/Submitting 100 entries/).waitFor();
    await page.locator('input[name="translationSearch"]').fill("apiErrors.invalidLanguageTag");
    const field = page.locator("tbody textarea");
    await field.pressSequentially("Text in progress");
    await field.fill("Übersetzter Text");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("mcmods-i18n-edit-version") || "{}").values?.["de-DE"]?.["apiErrors.invalidLanguageTag"] === "Übersetzter Text");
    assert.equal(await page.locator("html").getAttribute("data-edits"), "1");
    assert.equal(await field.inputValue(), "Übersetzter Text");
  } finally { await browser.close(); }
});

test("M-1366 after a deep decision the remaining project and author links stay available", async () => {
  const reads: string[] = [];
  const browser = await fixture.page(({ path, url, method }) => {
    const root = "/api/v1/admin/project-authorship-relations";
    if (path === root) {
      const cursor = url.searchParams.get("cursor") ?? "";
      reads.push(cursor);
      const items = (cursor ? ["second", "third"] : ["first"]).map(id => ({ id, projectType: "mod", projectId: "project01",
        creatorId: "author001", creatorKind: "author", creatorName: id, roleName: "Writer", status: "pending", createdAt: "2026-11-01" }));
      return { data: { items, hasMore: !cursor, nextCursor: cursor ? "" : "after" } };
    }
    if (method === "PATCH" && path.endsWith("/second")) return { data: { status: "approved" } };
  });
  const { page } = browser;
  try {
    await go(page, "project-authorship");
    await page.getByRole("button", { name: /Load more/i }).click();
    const second = page.locator("#relation-second");
    await second.getByRole("button", { name: "Approve" }).click();
    await second.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.id === "relation-third");
    assert.equal(await page.locator("#relation-third").getByRole("link", { name: /project01/ }).getAttribute("href"), "/project01");
    assert.deepEqual(reads, ["", "after"]);
  } finally { await browser.close(); }
});

test("M-1374 M-1544 user permissions exclude templates and block unfinished or duplicate codes", async () => {
  const writes: string[] = [];
  const browser = await fixture.page(({ path, method }) => {
    if (method !== "GET" && path.includes("/admin/")) writes.push(path);
    if (path.endsWith("/admin/users")) return { data: { items: [{ id: "grant0001", username: "Reader", roleCodes: [] }] } };
    if (path.endsWith("/admin/permissions")) return { data: { roles: [], permissions: ["project.edit.<projectID>", "limit.amount.<num>"]
      .map(code => ({ code, module: "fixture", name: code, description: "", translations: {} })) } };
    if (path.endsWith("/grant0001/permissions")) return { data: { version: 1, roleBindings: [], roles: [], effectivePermissionRules: [],
      directPermissions: [{ code: "permission.reader", allow: false, source: "manual", editable: true }] } };
  }, mobile);
  const { page } = browser;
  try {
    await go(page, "user-roles");
    const input = page.getByPlaceholder("Enter permissions or paste many");
    await input.fill("project.");
    assert.equal(await page.getByRole("button", { name: /projectID/ }).count(), 0);
    await input.fill("project.edit.<projectID>");
    await button(page, "Create").click();
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    assert(await input.evaluate(item => document.activeElement === item));
    await input.fill("Permission.Reader limit.amount.100");
    await button(page, "Create").click();
    assert.equal(await page.locator('input[value="permission.reader"]').count(), 1);
    const target = page.getByRole("checkbox", { name: "Select limit.amount.100", exact: true });
    await target.check();
    assert(await target.isChecked());
    assert.deepEqual(writes, []);
    await fits(page);
  } finally { await browser.close(); }
});
