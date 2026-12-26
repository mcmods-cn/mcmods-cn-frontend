import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });
async function panel(page: Page, name: string, group: string) {
  await page.goto(`${fixture.origin}/admin`);
  await page.locator('[data-admin-group="workbench"]').waitFor();
  if (await page.locator(`[data-admin-panel="${name}"]`).count() === 0) await page.locator(`[data-admin-group="${group}"]`).click();
  await page.locator(`[data-admin-panel="${name}"]`).click();
}

// Real production UI, explicit deterministic HTTP boundaries. These cases do
// not establish backend persistence, actual authorization or provider quality.
test("OCT02 failed OSS config reads cannot save defaults and offer a real retry", { timeout: 30_000 }, async () => {
  let reads = 0;
  let writes = 0;
  const browser = await fixture.page(({ path, method }) => {
    if (path === "/api/v1/admin/config/oss") {
      if (method === "PUT") { writes++; return { data: {} }; }
      if (++reads === 1) return { status: 503, error: "Synthetic configuration read failure" };
      return { data: { enabled: false, region: "cn-beijing", endpoint: "https://oss-cn-beijing.aliyuncs.com", publicEndpoint: "", bucket: "synthetic-bucket", accessKeyId: "", prefix: "fixture", useCName: false, downloadUrlTtlMinutes: 10, downloadUrlMode: "oss_presigned", allowedExtensions: [".png"], hasAccessKeySecret: false, hasSecurityToken: false } };
    }
  });
  try {
    await panel(browser.page, "oss-config", "oss");
    const save = browser.page.getByRole("button", { name: "Save OSS config", exact: true });
    await browser.page.getByText(/Could not read storage settings/).first().waitFor();
    assert.equal(await browser.page.getByText("Synthetic configuration read failure").count(), 0);
    assert.equal(await save.isDisabled(), true);
    assert.equal(writes, 0);
    const notice = browser.page.getByRole("alertdialog");
    if (await notice.count()) await notice.getByRole("button", { name: "Close", exact: true }).click();
    await browser.page.getByRole("button", { name: "Retry", exact: true }).click();
    await browser.page.locator('input[value="synthetic-bucket"]').waitFor();
    assert.equal(await save.isEnabled(), true);
    assert.equal(reads, 2);
    assert.equal(writes, 0);
  } finally { await browser.close(); }
});

test("OCT02 failed notification-template reads offer retry and language switches preserve edits", { timeout: 30_000 }, async () => {
  let reads = 0;
  let writes = 0;
  const retry = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/admin/config/notifications") {
      if (method === "PUT") { writes++; return { data: {} }; }
      if (++reads === 1) return { status: 503, error: "Synthetic template read failure" };
      await retry.promise;
      return { data: { templates: [{ version: 1, code: "fixture_notice", translations: { "zh-CN": { title: "合成通知", body: "合成正文" }, "en-US": { title: "Synthetic notice", body: "Synthetic body" } } }] } };
    }
  });
  try {
    await panel(browser.page, "notification-templates", "notifications");
    await browser.page.getByText("Synthetic template read failure", { exact: true }).waitFor();
    assert.equal(await browser.page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    const notice = browser.page.getByRole("alertdialog");
    if (await notice.count()) await notice.getByRole("button", { name: "Close", exact: true }).click();
    await browser.page.getByRole("button", { name: "Retry", exact: true }).click();
    // The sidebar search is already editable while the template is loading.
    const title = browser.page.locator('input[name="targetTitle"][lang="en-US"]');
    const source = browser.page.locator('input[name="sourceTitle"][lang="zh-CN"]');
    assert.equal(await title.count(), 0);
    retry.resolve();
    assert.equal(await title.inputValue(), "Synthetic notice");
    assert.equal(await source.inputValue(), "合成通知");
    await title.fill("Unsaved manual notice");
    await browser.page.getByRole("status").filter({ hasText: /^Unsaved$/ }).waitFor();
    // Admin replaces SiteHeader, so change the actual preference in another
    // tab. The provider receives the browser's real cookie/storage update.
    const languagePage = await browser.page.context().newPage();
    try {
      await languagePage.goto(`${fixture.origin}/login`);
      await languagePage.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
      await languagePage.waitForFunction(() => document.documentElement.lang === "zh-CN");
      await browser.page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    } finally { await languagePage.close(); }
    await browser.page.getByRole("status").filter({ hasText: /^未保存$/ }).waitFor();
    assert.equal(await title.inputValue(), "Unsaved manual notice");
    assert.equal(await source.inputValue(), "合成通知");
    assert.equal(reads, 2);
    assert.equal(writes, 0);
  } finally { retry.resolve(); await browser.close(); }
});

test("OCT02 user permission reads must succeed before an empty draft can be saved", { timeout: 30_000 }, async () => {
  let reads = 0;
  let writes = 0;
  const browser = await fixture.page(({ path, method }) => {
    if (path === "/api/v1/admin/users") return { data: { items: [{ id: "oct02usr1", username: "Synthetic user", email: "fixture@example.invalid", status: "active", roleCodes: [] }], hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/admin/users/oct02usr1/permissions") {
      if (method === "PUT") { writes++; return { data: { ok: true } }; }
      if (++reads === 1) return { status: 503, error: "Synthetic permission read failure" };
      return { data: { version: 2, roles: [], groupPermissions: [], roleBindings: [], directPermissions: [{ code: "fixture.keep", allow: true, source: "manual", editable: true }], effectivePermissionRules: [] } };
    }
  });
  try {
    await panel(browser.page, "user-roles", "permission");
    await browser.page.getByText("Synthetic permission read failure", { exact: true }).first().waitFor();
    const save = browser.page.getByRole("button", { name: "Save user permissions", exact: true });
    assert.equal(await save.isDisabled(), true);
    assert.equal(writes, 0);
    const notice = browser.page.getByRole("alertdialog");
    if (await notice.count()) await notice.getByRole("button", { name: "Close", exact: true }).click();
    await browser.page.getByRole("button", { name: "Retry", exact: true }).click();
    await browser.page.locator('input[name="permission"][value="fixture.keep"]').waitFor();
    assert.equal(await save.isEnabled(), true);
    assert.equal(writes, 0);
  } finally { await browser.close(); }
});

test("the translation editor pages the entire dictionary and preserves local edits across scopes", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(() => undefined);
  try {
    const { page } = browser;
    await panel(page, "i18n", "system");
    const rows = page.locator("tbody tr");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 50);
    const key = await rows.first().locator("td").first().innerText();
    const original = await rows.first().locator("textarea").inputValue();
    const savedWording = "Saved local wording " + (original.match(/\{[^{}]+\}/g) ?? []).join(" ");
    await rows.first().locator("textarea").fill(savedWording);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    assert.equal(await rows.count(), 50);
    assert.notEqual(await rows.first().locator("td").first().innerText(), key);
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    assert.equal(await rows.first().locator("textarea").inputValue(), savedWording);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.locator('input[name="translationSearch"]').fill(key);
    const row = rows.filter({ has: page.getByRole("cell", { name: key, exact: true }) });
    assert.equal(await row.locator("textarea").inputValue(), savedWording);
    await page.locator('input[name="translationSearch"]').fill("");
    assert.equal(await rows.first().locator("td").first().innerText(), key);
  } finally { await browser.close(); }
});

test("missing translations retain the focused row and explicitly translated identical terms stay out of the filter", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(() => undefined);
  try {
    const { page } = browser;
    await panel(page, "i18n", "system");
    const query = page.locator('input[name="translationSearch"]');
    await page.getByRole("tablist", { name: "Target language" }).getByRole("tab", { name: /^Deutsch/ }).click();
    await query.fill("mods.detail.downloads.loader");
    const loader = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "mods.detail.downloads.loader", exact: true }) });
    await loader.waitFor();
    assert.equal(await loader.locator("textarea").inputValue(), "Loader");
    await page.getByRole("checkbox", { name: "Only missing translations" }).check();
    assert.equal(await page.locator("tbody textarea").count(), 0);
    await query.fill("apiErrors.invalidLanguageTag");
    const field = page.locator("tbody textarea");
    await field.pressSequentially("Mehrere Worte");
    await field.press("Enter");
    await field.pressSequentially("Neue Zeile");
    assert.equal(await field.inputValue(), "Mehrere Worte\nNeue Zeile");
    await query.focus();
    assert.equal(await field.count(), 0);
  } finally { await browser.close(); }
});

test("saving one changelog language keeps the other language on the same record and serializes submits", { timeout: 30_000 }, async () => {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const version = "2026-12-03T10:00:00.123456Z";
  const writes: Array<{ method: string; locale: string; title: string; baseUpdatedAt?: string }> = [];
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path === "/api/v1/admin/site-affairs/changelogs" && method === "GET") return { data: { items: [], limit: 30, hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/admin/site-affairs/changelogs" && method === "POST") {
      writes.push({ method, ...JSON.parse(body) }); started.resolve(); await release.promise;
      return { data: { id: "entry0001", status: "draft" } };
    }
    if (path === "/api/v1/admin/site-affairs/changelogs/entry0001") {
      if (method === "GET") return { data: { id: "entry0001", status: "draft", changeDate: "2026-12-03", updatedAt: version, translations: { "zh-CN": { title: "中文", bodyMarkdown: "正文", status: "draft" } } } };
      writes.push({ method, ...JSON.parse(body) });
      return { data: { id: "entry0001", status: "draft", updatedAt: "2026-12-03T10:00:01Z" } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "site-changelogs", "site-affairs");
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Create", exact: true }) });
    const title = page.getByRole("textbox", { name: "Title", exact: true }), body = page.locator("form textarea");
    await title.fill("English"); await body.fill("Body");
    await form.getByRole("tab", { name: /^简体中文/ }).click();
    await title.fill("中文"); await body.fill("正文");
    await form.evaluate(form => {
      form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    });
    await started.promise;
    assert.equal(await title.isDisabled(), true);
    release.resolve();
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.waitFor();
    assert.equal(await title.inputValue(), "English");
    assert.equal(await body.inputValue(), "Body");
    await save.click();
    await form.getByRole("button", { name: "Create", exact: true }).waitFor();
    assert.deepEqual(writes.map(({ method, locale, title, baseUpdatedAt }) => [method, locale, title, baseUpdatedAt]), [
      ["POST", "zh-CN", "中文", undefined], ["PUT", "en-US", "English", version],
    ]);
  } finally { release.resolve(); await browser.close(); }
});

test("attribute template navigation keeps read-only fields disabled and the active draft survives an earlier save", { timeout: 45_000 }, async () => {
  const template = (id: string) => ({
    templatePublicId: id, templateCode: id, templateI18nKey: "", defaultLocale: "en-US", defaultDisplayMode: "compact",
    pageNames: { "en-US": id }, pageDescriptions: {}, updatedAt: "2026-12-01T00:00:00Z",
    definition: { resourceKinds: ["item"], entryTypes: [{ code: "item", names: { "en-US": "Item" }, groups: [{ code: "item", names: {}, fields: [
      { code: "id", names: { "en-US": "ID" }, type: "text", paths: [["id"]] },
    ] }] }] },
  });
  for (const canWrite of [false, true]) {
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const templates = [template("schema001"), template("schema002")];
    let writes = 0;
    const browser = await fixture.page(async ({ path, method, body }) => {
      if (!canWrite && path === "/api/v1/auth/me") return { data: {
        id: "viewer001", username: "Reader", permissionVersion: 1, rbacVersion: 1, roleCodes: [],
        permissionRules: ["admin.access", "admin.config.read"].map(code => ({ code, allow: true, priority: 1 })),
      } };
      if (path === "/api/v1/admin/mod-content-attribute-templates") return { data: { items: templates } };
      if (method === "PUT" && path === "/api/v1/admin/mod-content-attribute-templates/schema001") {
        writes++; started.resolve(); await release.promise;
        return { data: { ...templates[0], definition: JSON.parse(body).definition } };
      }
    });
    try {
      const { page } = browser;
      await panel(page, "resource-attributes", "content");
      const name = page.getByLabel("Data page name", { exact: true }), paths = page.getByLabel("Import field paths", { exact: false });
      await name.waitFor();
      assert.equal(await name.isEnabled(), canWrite);
      assert.equal(await paths.isEnabled(), canWrite);
      const second = page.getByRole("button", { name: /^schema002/ });
      if (canWrite) {
        await paths.fill(""); await paths.pressSequentially("item.id"); await paths.press("Enter"); await paths.pressSequentially("block.key");
        assert.equal(await paths.inputValue(), "item.id\nblock.key");
        await page.getByRole("button", { name: "Save", exact: true }).click(); await started.promise;
        await second.click(); await name.fill("Second editor draft");
        const receipt = page.waitForResponse(response => response.url().endsWith("/schema001") && response.request().method() === "PUT");
        release.resolve(); await (await receipt).finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await name.inputValue(), "Second editor draft");
        assert.equal(writes, 1);
      } else {
        assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
        await second.click(); assert.equal(await name.inputValue(), "schema002");
        assert.equal(writes, 0);
      }
    } finally { release.resolve(); await browser.close(); }
  }
});

test("moderating the last row of page two reloads the remaining first page", { timeout: 30_000 }, async () => {
  let reviewed = false, writes = 0;
  const gate = Promise.withResolvers<void>();
  const offsets: number[] = [];
  const browser = await fixture.page(async ({ path, method, url }) => {
    if (path === "/api/v1/reviews/last" && method === "PATCH") { writes++; await gate.promise; reviewed = true; return { data: { status: "approved" } }; }
    if (path === "/api/v1/reviews/content") {
      const offset = Number(url.searchParams.get("offset"));
      offsets.push(offset);
      const item = { id: "review001", source: "revision", aggregateType: "community_post", operation: "create", category: "discussion", projectType: "discussion", username: "Author", createdAt: "2026-12-01T00:00:00Z", title: offset ? "Last pending record" : "Earlier pending record", summary: "Review fixture", reviewUrl: "/api/v1/reviews/last" };
      return { data: { items: offset && reviewed ? [] : [item], total: reviewed ? 50 : 51, facets: { categories: [], operations: [], projectTypes: [] } } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "reviews-content", "reviews");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("heading", { name: /Last pending record/ }).waitFor();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    const reject = page.getByRole("button", { name:"Reject", exact:true });
    assert(await reject.isDisabled());
    assert(await page.getByRole("button",{name:"Previous",exact:true}).isDisabled());
    await reject.evaluate(button => (button as HTMLButtonElement).click());
    gate.resolve();
    await page.getByRole("heading", { name: /Earlier pending record/ }).waitFor();
    assert.equal(writes,1);
    assert.deepEqual(offsets, [0, 50, 50, 0]);
  } finally { gate.resolve(); await browser.close(); }
});

test("pending notification writes disable both content inputs and template language controls", { timeout: 30_000 }, async () => {
  for (const templates of [false, true]) {
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    const browser = await fixture.page(async ({ path, method, body }) => {
      if (path === "/api/v1/admin/config/notifications") {
        if (method === "PUT") { started.resolve(); await release.promise; return { data: JSON.parse(body) }; }
        return { data: { templates: [{ version: 1, code: "direct_message_email", variables: ["sender", "preview"], translations: { "en-US": { title: "Message", body: "Body" } } }] } };
      }
      if (path === "/api/v1/admin/notifications" && method === "POST") {
        started.resolve(); await release.promise; return { status: 202, data: { queued: true, taskId: "notice001" } };
      }
    });
    try {
      const { page } = browser;
      await panel(page, templates ? "notification-templates" : "notifications", "notifications");
      const title = templates ? page.locator("input").filter({ visible: true }).last() : page.getByLabel("Notification title", { exact: true });
      await title.fill("New title");
      const body = page.locator("textarea").last();
      await body.fill("New body");
      await page.getByRole("button", { name: templates ? "Save" : "Publish notification", exact: true }).click(); await started.promise;
      assert.equal(await title.isDisabled(), true);
      assert.equal(await body.isDisabled(), true);
      assert.equal(await page.locator("select").last().isDisabled(), true);
    } finally { release.resolve(); await browser.close(); }
  }
});

test("team member save merges concurrent additions, assigns a second role and preserves a disputed versioned edit", { timeout: 30_000 }, async () => {
  const roles = [{ id: "role00001", name: "Author" }, { id: "role00002", name: "Editor" }];
  const author = { creatorId: "author001", name: "Author A", avatarUrl: "", role: roles[0], title: "Lead" };
  const colleague = { creatorId: "author002", name: "Author B", avatarUrl: "", role: roles[0], title: "Other administrator's addition" };
  let members = [author];
  const writes: Array<Array<{ creatorId: string; roleId: string; title: string }>> = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/creator-roles") return { data: { items: roles } };
    if (path === "/api/v1/creators/team00001") return { data: {
      creator: { kind: "team", name: "Team", publicId: "team00001" }, canManageMembers: true, canCreateRoles: false, members,
      membersVersion: String(1 + writes.length),
      managedMembers: members.map((member, displayOrder) => ({ creatorId: member.creatorId, roleId: member.role.id, title: member.title, displayOrder, status: "approved" })),
    } };
    if (path === "/api/v1/creators/team00001/members" && method === "PUT") {
      const update = JSON.parse(body).members as Array<{ creatorId: string; roleId: string; title: string }>;
      writes.push(update);
      members = update.map(entry => ({
        ...(entry.creatorId === author.creatorId ? author : colleague), role: roles.find(role => role.id === entry.roleId)!, title: entry.title,
      }));
      assert.equal(JSON.parse(body).membersVersion, String(writes.length));
      // The server detects an intervening change using the submitted version.
      if (writes.length === 2) {
        members[0] = { ...members[0], title: "Changed elsewhere" };
        return { status: 409, code: "TEAM_MEMBERS_CHANGED", error: "Members changed" };
      }
      return { data: { membersVersion: "2", count: members.length } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/teams/team00001/members`);
    await page.getByRole("button", { name: /Add another role/ }).click();
    await page.locator("form select").last().selectOption("role00002");
    await page.getByPlaceholder("Custom title (optional)").last().fill("Copy editor");
    members = [author, colleague];
    const save = page.getByRole("button", { name: "Save members", exact: true });
    await save.click();
    await page.getByText("Author B", { exact: true }).waitFor();
    assert.deepEqual(writes[0].map(entry => [entry.creatorId, entry.roleId, entry.title]), [
      ["author001", "role00001", "Lead"], ["author002", "role00001", "Other administrator's addition"], ["author001", "role00002", "Copy editor"],
    ]);
    const notice = page.getByRole("alertdialog");
    if (await notice.count()) await notice.getByRole("button", { name: "Close", exact: true }).click();
    const title = page.getByPlaceholder("Custom title (optional)").first();
    await title.fill("Unsaved title");
    await save.click();
    const conflict = page.getByRole("alert").filter({ hasText: "Changed elsewhere" });
    await conflict.waitFor();
    assert.equal(await title.inputValue(), "Unsaved title");
    assert.equal(await save.isDisabled(), true);
    assert.equal(writes.length, 2);
  } finally { await browser.close(); }
});

test("OCT02 a late local AI completion cannot overwrite manual translations", { timeout: 30_000 }, async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path === "/api/v1/admin/ai/tasks" && method === "POST") {
      const request = JSON.parse(body) as { payload: { items: Array<{ key: string }> } };
      assert.deepEqual(request.payload.items.map((item) => item.key), ["apiErrors.invalidLanguageTag"]);
      return { data: { id: "oct02tsk1", taskUid: "fixture-task", status: "queued" } };
    }
    if (path === "/api/v1/admin/ai/tasks/oct02tsk1") {
      started.resolve(); await release.promise;
      return { data: { id: "oct02tsk1", status: "completed", result: { items: [{ key: "apiErrors.invalidLanguageTag", text: "Synthetic AI suggestion" }] } } };
    }
  });
  try {
    await panel(browser.page, "i18n", "system");
    await browser.page.getByRole("tablist", { name: "Target language" }).getByRole("tab", { name: /^Français/ }).click();
    await browser.page.locator('input[name="translationSearch"]').fill("apiErrors.invalidLanguageTag");
    await browser.page.getByRole("button", { name: "Complete with AI", exact: true }).click();
    await started.promise;
    const target = browser.page.locator("tbody textarea");
    await target.fill("Manual translation written during processing");
    release.resolve();
    await browser.page.getByText("Local text changed while AI was processing. The suggestions were not applied; review your edits before retrying.", { exact: true }).waitFor();
    assert.equal(await target.inputValue(), "Manual translation written during processing");
  } finally { release.resolve(); await browser.close(); }
});

test("OCT02 pending changelog previews are lazy, retry failures and render HTML as inert text", { timeout: 30_000 }, async () => {
  let previews = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/reviews/content") return { data: { total: 1, facets: { categories: [], operations: [], projectTypes: [] }, items: [{ id: "oct02rev1", source: "revision", aggregateType: "project_changelog", category: "project_changelog", operation: "create", projectType: "mod", projectId: "oct02prj1", modSiteId: "fixture", modName: "Synthetic project", username: "Synthetic contributor", title: "Synthetic pending changelog", summary: "", createdAt: "2026-10-02T00:00:00Z", reviewUrl: "/api/v1/reviews/fixture", reviewerScope: "global" }] } };
    if (path === "/api/v1/content-revisions/oct02rev1") {
      if (++previews === 1) return { status: 503, error: "Synthetic preview read failure" };
      return { data: { id: "oct02rev1", projectId: "oct02prj1", entityType: "project_changelog", status: "pending", snapshot: { eventAt: "2026-10-02T00:00:00Z", minecraftVersions: ["1.21"], projectVersion: "1.0", defaultLocale: "en-US", localizations: [{ locale: "en-US", bodyMarkdown: '<script>window.syntheticXSS=true</script>' }] } } };
    }
  });
  try {
    await panel(browser.page, "reviews-content", "reviews");
    const open = browser.page.getByRole("button", { name: "Read proposed changes", exact: true });
    await open.waitFor();
    assert.equal(previews, 0);
    await open.click();
    await browser.page.getByRole("alert").filter({ hasText: "The proposed revision could not be loaded" }).waitFor();
    const notice = browser.page.getByRole("alertdialog");
    if (await notice.count()) await notice.getByRole("button", { name: "Close", exact: true }).click();
    await browser.page.getByRole("button", { name: "Retry", exact: true }).click();
    await browser.page.locator("pre").filter({ hasText: "window.syntheticXSS=true" }).waitFor();
    assert.equal(await browser.page.evaluate(() => Reflect.get(window, "syntheticXSS")), undefined);
    assert.equal(previews, 2);
  } finally { await browser.close(); }
});

test("a log reader can inspect retention policy without controls that write or clean activity", { timeout: 30_000 }, async () => {
  const writes: string[] = [];
  const browser = await fixture.page(({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: {
      id: "logread01", username: "Log reader", permissionVersion: 1, rbacVersion: 1, roleCodes: [],
      permissionRules: ["admin.access", "log.read"].map(code => ({ code, allow: true, priority: 1 })),
    } };
    if (path === "/api/v1/admin/activity") return { data: { items: [] } };
    if ((path.startsWith("/api/v1/admin/activity-logs/") || path.startsWith("/api/v1/admin/logs/")) && method !== "GET") { writes.push(path); return { status: 403, error: "Read only" }; }
    if (path === "/api/v1/admin/logs/config") return { data: { enabled: true, defaultDays: 45, categoryDays: { api_access: 20 } } };
    if (path === "/api/v1/admin/activity-logs/retention") return { data: {
      config: { enabled: true, runIntervalMinutes: 60, default: { enabled: true, allowDelete: true, retentionDays: 90, batchSize: 1000 }, actions: {} },
      actions: ["view"], objectTypes: ["mod"],
    } };
  });
  try {
    await panel(browser.page, "activity-retention", "logs");
    const policy = browser.page.locator("section").filter({ has: browser.page.locator('input[value="90"]') }).last();
    await policy.locator('input[value="90"]').first().waitFor();
    assert.equal(await policy.locator('input[value="90"]').first().isDisabled(), true);
    assert.equal(await policy.getByRole("button", { name: "Save", exact: true }).count(), 0);
    assert.equal(await policy.getByRole("button", { name: "Preview cleanup", exact: true }).count(), 0);
    await browser.page.locator('[data-admin-panel="logs-cleanup"]').click();
    const days = browser.page.getByRole("spinbutton", { name: "Default retention days" });
    await days.waitFor();
    assert.equal(await days.inputValue(), "45");
    assert.equal(await days.isDisabled(), true);
    assert.equal(await browser.page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    assert.equal(await browser.page.getByRole("button", { name: "Clean up now", exact: true }).count(), 0);
    assert.deepEqual(writes, []);
  } finally { await browser.close(); }
});

test("OCT02 invalid typed cleanup filters never request previews and changed filters invalidate confirmation", { timeout: 30_000 }, async () => {
  let previews = 0;
  let executions = 0;
  const browser = await fixture.page(({ path, body }) => {
    if (path === "/api/v1/admin/activity") return { data: { items: [] } };
    if (path === "/api/v1/admin/activity-logs/retention") return { data: { config: { enabled: false, runIntervalMinutes: 60, default: { enabled: true, allowDelete: true, retentionDays: 365, batchSize: 1000 }, actions: {} }, actions: ["view"], objectTypes: ["mod"] } };
    if (path === "/api/v1/admin/activity-logs/cleanup/preview") {
      previews++;
      assert.deepEqual(JSON.parse(body).objects, [{ type: "mod", id: "target001" }]);
      return { data: { previewId: "preview01", confirmationToken: "synthetic-confirmation", confirmationText: "DELETE 1", dangerous: false, matchedCount: 1, byAction: { view: 1 }, byObjectType: { mod: 1 }, byUser: {}, samples: [], snapshotBefore: "2026-10-02T00:00:00Z", expiresInSeconds: 300 } };
    }
    if (path === "/api/v1/admin/activity-logs/cleanup/execute") { executions++; return { status: 500, error: "This fixture must not execute cleanup" }; }
  });
  try {
    const { page } = browser;
    await panel(page, "activity-retention", "logs");
    const objects = page.getByRole("textbox", { name: /^Specific objects/ });
    await objects.fill("broken");
    await page.getByRole("button", { name: "Preview cleanup", exact: true }).click();
    await page.getByText("1 object filters are invalid. Use type:ID and correct them before previewing.", { exact: true }).waitFor();
    assert.equal(previews, 0);
    await objects.fill("mod:target001");
    await page.getByRole("button", { name: "Preview cleanup", exact: true }).click();
    await page.getByRole("textbox", { name: "Type DELETE 1 to confirm", exact: true }).fill("DELETE 1");
    assert.equal(await page.getByRole("button", { name: "Delete in batches", exact: true }).isEnabled(), true);
    await objects.fill("mod:another01");
    assert.equal(await page.getByRole("button", { name: "Delete in batches", exact: true }).count(), 0);
    assert.equal(previews, 1);
    assert.equal(executions, 0);
  } finally { await browser.close(); }
});

for (const canWrite of [false, true]) {
  test(`OSS ${canWrite ? "writers preserve explicit endpoints and editable extension lists" : "readers can inspect stored files without upload or save actions"}`, { timeout: 30_000 }, async () => {
    const stored = { enabled: true, region: "cn-shanghai", endpoint: "https://uploads.example.test", publicEndpoint: "https://media.example.test", useCName: true, bucket: "owned-objects", prefix: "uploads", allowedExtensions: [".png"], downloadUrlMode: "oss_presigned", downloadUrlTtlMinutes: -3, hasAccessKeySecret: true, hasSecurityToken: false, accessKeyId: "fixture" };
    const writes: Array<typeof stored> = [];
    let settingsReads = 0;
    const browser = await fixture.page(({ path, method, body }) => {
      if (path === "/api/v1/auth/me") return { data: {
        id: "ossuser1", username: "OSS reviewer", permissionVersion: 1, rbacVersion: 1, roleCodes: [],
        permissionRules: ["admin.access", "oss.read", ...(canWrite ? ["oss.write"] : [])].map(code => ({ code, allow: true, priority: 1 })),
      } };
      if (path === "/api/v1/admin/config/oss") {
        if (method === "PUT") { writes.push(JSON.parse(body)); return { data: writes.at(-1) }; }
        settingsReads++;
        return { data: stored };
      }
      if (path === "/api/v1/admin/oss/files") return { data: { items: [{ id: "ossfile1", objectKey: "fixture/example.png", originalName: "example.png", source: "fixture", category: "project", sizeBytes: 10, scanStatus: "clean", createdAt: "2026-11-01T00:00:00Z" }], hasMore: false, nextCursor: "" } };
    });
    try {
      const { page } = browser;
      await panel(page, "oss-config", "oss");
      await page.locator('input[value="owned-objects"]').waitFor();
      const save = page.getByRole("button", { name: "Save OSS config", exact: true });
      assert.equal(await page.locator('input[value="https://uploads.example.test"]').count(), 1);
      const extensions = page.locator("fieldset textarea");
      const ttl = page.getByRole("spinbutton", { name: "Temporary URL lifetime (minutes)" });
      assert.equal(await ttl.inputValue(), "10");
      if (canWrite) {
        await ttl.fill("95");
        assert.equal(await ttl.inputValue(), "60");
        await ttl.fill("0");
        assert.equal(await ttl.inputValue(), "10");
        await ttl.fill("-1");
        assert.equal(await ttl.inputValue(), "10");
        await extensions.press("End");
        await extensions.pressSequentially(", .ZIP");
        assert.equal(await extensions.inputValue(), ".png, .ZIP");
        await Promise.all([page.waitForResponse(response => response.request().method() === "PUT"), save.click()]);
        assert.equal(writes.length, 1);
        assert.equal(writes[0].downloadUrlTtlMinutes, 10);
        assert.equal(writes[0].endpoint, stored.endpoint);
        assert.equal(writes[0].publicEndpoint, stored.publicEndpoint);
        assert.equal(writes[0].useCName, true);
        assert.deepEqual(writes[0].allowedExtensions, [".png", ".zip"]);
      } else {
        assert.equal(await extensions.isDisabled(), true);
        assert.equal(await save.count(), 0);
        const before = settingsReads;
        await page.locator('[data-admin-panel="oss-files"]').click();
        await page.getByText("example.png", { exact: true }).waitFor();
        assert.equal(await page.locator('input[type="file"]').count(), 0);
        assert.equal(await page.getByRole("button", { name: "Copy temporary URL" }).isEnabled(), true);
        assert.equal(settingsReads, before);
        assert.equal(writes.length, 0);
      }
    } finally { await browser.close(); }
  });
}

test("Yggdrasil settings submit writable fields and keep multiline proxy edits and key intent", { timeout: 30_000 }, async () => {
  const stored = { revision: "a".repeat(64), enabled: true, publicBaseUrl: "https://api.example.test/api/yggdrasil/", textureBaseUrl: "https://api.example.test/api/yggdrasil/textures/",
    serverName: "Synthetic", trustedProxyCidrs: ["127.0.0.1"], tokenTtlHours: 80, maxTokens: 3, joinTtlSeconds: 20, textureMaxBytes: 65536 };
  const health = { hasPrivateKey: true, persistentPrivateKey: true, available: true, disabledReason: "" };
  const allowed = new Set([...Object.keys(stored), "privateKeyBase64", "rotatePrivateKey"]);
  const writes: Record<string, unknown>[] = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path !== "/api/v1/admin/config/yggdrasil") return;
    if (method === "GET") return { data: { ...stored, ...health } };
    const write = JSON.parse(body); writes.push(write);
    if (Object.keys(write).some(key => !allowed.has(key))) return { status: 400, error: "Unrecognized configuration field" };
    return { data: { ...stored, trustedProxyCidrs: write.trustedProxyCidrs, ...health } };
  });
  try {
    const { page } = browser;
    await panel(page, "yggdrasil", "system");
    const proxies = page.getByPlaceholder(/One per line/);
    await proxies.fill("127.0.0.1");
    await proxies.press("End"); await proxies.press("Enter");
    await proxies.pressSequentially("192.0.2.0/24");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await page.getByText("Yggdrasil settings saved and applied.").waitFor();
    assert.deepEqual(writes[0], { ...stored, trustedProxyCidrs: ["127.0.0.1", "192.0.2.0/24"], privateKeyBase64: "", rotatePrivateKey: false });
    const rotate = page.getByRole("checkbox", { name: /Generate and activate/ });
    await rotate.check();
    await save.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await page.waitForFunction(() => [...document.querySelectorAll('input[type="checkbox"]')].some(input =>
      input.closest("label")?.textContent?.includes("Generate and activate") && !(input as HTMLInputElement).checked));
    assert.equal(writes.length, 2);
    assert.equal(writes[1].rotatePrivateKey, true);
    assert.equal(writes[1].privateKeyBase64, "");
  } finally { await browser.close(); }
});

test("conflicting Yggdrasil settings preserve the draft and rebase only explicit edits without replaying a rotation", { timeout: 30_000 }, async () => {
  const a = "a".repeat(64), b = "b".repeat(64), c = "c".repeat(64);
  const initial = { revision: a, enabled: true, publicBaseUrl: "https://api.example.test/api/yggdrasil/", textureBaseUrl: "https://api.example.test/textures/",
    serverName: "Original", trustedProxyCidrs: [], tokenTtlHours: 80, maxTokens: 3, joinTtlSeconds: 20, textureMaxBytes: 65536,
    hasPrivateKey: true, persistentPrivateKey: true, available: true };
  let reads = 0;
  const writes: Record<string, unknown>[] = [];
  const browser = await fixture.page(({ path, method, body }) => {
    if (path !== "/api/v1/admin/config/yggdrasil") return;
    if (method === "GET") return { data: ++reads === 1 ? initial : { ...initial, revision: b, maxTokens: 8 } };
    writes.push(JSON.parse(body));
    if (writes.length === 1) return { status: 409, code: "YGGDRASIL_CONFIG_CONFLICT", error: "Configuration changed" };
    return { data: { ...initial, revision: c, serverName: "Local name", maxTokens: 8 } };
  });
  try {
    const { page } = browser;
    await panel(page, "yggdrasil", "system");
    const service = page.getByRole("textbox", { name: "Service name", exact: true });
    await service.fill("Local name");
    await page.getByRole("checkbox", { name: /Generate and activate/ }).check();
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await page.getByText("The configuration changed. Your draft is preserved.", { exact: true }).waitFor();
    assert.equal(await service.inputValue(), "Local name"); assert.equal(await save.isDisabled(), true);
    await page.getByRole("button", { name: "Compare with the latest settings" }).click();
    await page.getByRole("button", { name: "Apply my edits" }).click();
    assert.equal(await page.getByRole("spinbutton", { name: "Maximum active tokens per user" }).inputValue(), "8");
    assert.equal(await service.inputValue(), "Local name");
    assert.equal(writes.length, 1);
    await save.click(); await page.getByText("Yggdrasil settings saved and applied.").waitFor();
    assert.deepEqual(writes.map(write => [write.revision, write.serverName, write.maxTokens, write.rotatePrivateKey]), [[a, "Local name", 3, true], [b, "Local name", 8, false]]);
  } finally { await browser.close(); }
});

test("audit log page size reuses the applied filters and restarts its opaque cursor", { timeout: 30_000 }, async () => {
  const requests: URLSearchParams[] = [];
  const browser = await fixture.page(({ path, url }) => {
    if (path !== "/api/v1/admin/logs") return;
    const params = new URLSearchParams(url.search);
    requests.push(params);
    const limit = Number(params.get("limit"));
    const label = [params.get("q") || "initial", limit, params.get("cursor") || "first"].join("/");
    return { data: { items: [{ action: label }], limit, hasMore: !params.has("cursor"), nextCursor: params.has("cursor") ? "" : "older:/+" } };
  });
  try {
    const { page } = browser;
    await panel(page, "logs-admin", "logs");
    await page.getByText("initial/100/first", { exact: true }).waitFor();
    const search = page.getByPlaceholder("Search account, path, IP, action, Payload");
    await search.fill("recovery");
    await page.locator('input[type="date"]').first().fill("2026-01-01");
    await page.locator('input[type="date"]').last().fill("2026-01-31");
    await page.locator("select").filter({ has: page.locator('option[value="warn"]') }).selectOption("warn");
    await page.getByLabel("Status", { exact: true }).fill("503");
    await page.getByRole("button", { name: "Query logs" }).click();
    await page.getByText("recovery/100/first", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Load older logs" }).click();
    await page.getByText("recovery/100/older:/+", { exact: true }).waitFor();
    await search.fill("unfinished");
    await page.getByRole("spinbutton").fill("25");
    assert.equal(requests.length, 3);
    assert(await page.getByText("recovery/100/older:/+", { exact: true }).isVisible());
    await search.fill("recovery");
    await page.getByRole("spinbutton").press("Enter");
    await page.getByText("recovery/25/first", { exact: true }).waitFor();
    const expected = { category: "admin_operation", limit: "25", q: "recovery", from: "2026-01-01", to: "2026-01-31", level: "warn", status: "503" };
    assert.deepEqual(Object.fromEntries(requests.at(-1)!), expected);
    assert.equal(await search.inputValue(), "recovery");
    await search.fill("unfinished");
    await page.getByRole("button", { name: "Load older logs" }).click();
    await page.getByText("recovery/25/older:/+", { exact: true }).waitFor();
    assert.deepEqual(Object.fromEntries(requests.at(-1)!), { ...expected, cursor: "older:/+" });
  } finally { await browser.close(); }
});

test("an uncertain AI creation reuses its key without reading the task list", { timeout: 30_000 }, async () => {
  const keys: string[] = [];
  let lists = 0;
  const browser = await fixture.page(({ path, method, headers }) => {
    if (path === "/api/v1/admin/ai/tasks") {
      if (method === "GET") { lists++; return { data: [] }; }
      keys.push(headers["idempotency-key"]);
      if (keys.length === 1) return { status: 502, error: "Unknown AI receipt" };
      return { data: { id: "task002", taskUid: "fixture-task", status: "queued" } };
    }
    if (path === "/api/v1/admin/ai/tasks/task002") return {
      data: { id: "task002", status: "completed", result: { items: [{ key: "apiErrors.invalidLanguageTag", text: "Code de langue incorrect" }] } },
    };
  });
  try {
    const { page } = browser;
    await panel(page, "i18n", "system");
    await page.getByRole("tablist", { name: "Target language" }).getByRole("tab", { name: /^Français/ }).click();
    await page.locator('input[name="translationSearch"]').fill("apiErrors.invalidLanguageTag");
    const create = page.getByRole("button", { name: "Complete with AI", exact: true });
    await create.click();
    await page.getByText("Unknown AI receipt", { exact: true }).waitFor();
    await page.getByRole("alertdialog").getByRole("button", { name: "Close", exact: true }).click();
    await create.click();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("tbody textarea")?.value === "Code de langue incorrect");
    assert.equal(keys.length, 2);
    assert.ok(keys[0] && keys[0] === keys[1]);
    assert.equal(lists, 0);
  } finally { await browser.close(); }
});
