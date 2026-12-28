import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { navigateAdminPanel, ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
// MarkdownRenderer fetches its existing location and sticker catalogs even
// with an empty document. Keep these unrelated providers explicit.
const markdownProviders: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
};
const formPage = (handler: APIHandler) => fixture.page(async request => await handler(request) ?? markdownProviders(request));

before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });

// These run the real production React UI with explicit API fixtures. They
// verify form recovery and browser behavior, not database persistence.
test("OCT02 changelog keeps edits after clearing its time and switching UI locale", { timeout: 30_000 }, async () => {
  const submissions: Array<{ eventAt: string; projectVersion: string }> = [];
  const target = { type: "mod", id: "oct02mod1", name: "Fixture mod", url: "/mods/fixture-mod", canEdit: true };
  const browser = await formPage(({ path, method, body }) => {
    if (path === "/api/v1/changelogs/categories") return { data: { target, categories: [], hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/changelogs/oct02log1") {
      if (method === "PUT") {
        submissions.push(JSON.parse(body));
        return { status: 503, code: "SERVICE_UNAVAILABLE", error: "Temporary test failure" };
      }
      return { data: { target, item: { id: "oct02log1", eventAt: "2026-10-02T01:00:00Z", minecraftVersions: ["1.21"], projectVersion: "original", defaultLocale: "en-US", localizations: [{ locale: "en-US", bodyMarkdown: "Original changelog body" }] } } };
    }
    if (path === "/api/v1/changelogs") return { data: { target, categories: [], items: [], limit: 20, hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/review-locks/project_changelog/oct02log1") return { data: { locked: false, subscribed: false, canSubscribe: false } };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/users/me/drafts" && method === "POST") return { data: { updatedAt: "2026-10-02T01:00:00Z" } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/changelogs/oct02log1/edit`);
    await page.getByRole("heading", { name: "Edit changelog entry", exact: true }).waitFor();
    const projectVersion = page.getByLabel("Mod / project version", { exact: true });
    await projectVersion.fill("unsaved-user-edit");
    const time = page.locator('input[type="datetime-local"]');
    await time.fill("");
    assert.equal(await projectVersion.inputValue(), "unsaved-user-edit");
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page.getByRole("alert").getByText("Enter an update time, project version, Minecraft version, and body in the default language.", { exact: true }).waitFor();
    assert.equal(submissions.length, 0);
    await time.fill("2026-10-02T09:15");
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/changelogs/categories" && response.request().method() === "GET");
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await refreshed;
    assert.equal(await page.locator('input[maxlength="120"]').inputValue(), "unsaved-user-edit");
    assert.equal(await time.inputValue(), "2026-10-02T09:15");
    await page.getByRole("combobox", { name: "语言", exact: true }).selectOption("en-US");
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Temporary test failure" }).waitFor();
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].projectVersion, "unsaved-user-edit");
    assert.equal(submissions[0].eventAt, new Date("2026-10-02T09:15").toISOString());
    assert.equal(await projectVersion.inputValue(), "unsaved-user-edit");
  } finally { await browser.close(); }
});

test("OCT02 theme works with blocked browser storage and a persisted dark preference", { timeout: 30_000 }, async () => {
  for (const denyStorage of [false, true]) {
    const browser = await formPage(() => undefined);
    try {
      await browser.page.context().addInitScript((blocked) => {
        if (blocked) {
          Storage.prototype.getItem = () => { throw new DOMException("Test storage policy", "SecurityError"); };
          Storage.prototype.setItem = () => { throw new DOMException("Test storage policy", "SecurityError"); };
        } else localStorage.setItem("mcmods-theme", "dark");
      }, denyStorage);
      await browser.page.goto(`${fixture.origin}/login`);
      const toggle = browser.page.getByRole("button", { name: "Toggle theme", exact: true });
      await toggle.waitFor();
      await browser.page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, !denyStorage);
      await toggle.click();
      await browser.page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, denyStorage);
    } finally { await browser.close(); }
  }
});

test("OCT02 mobile visitors can switch language and theme through the keyboard", { timeout: 30_000 }, async () => {
  const browser = await formPage(() => undefined);
  try {
    const { page } = browser;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${fixture.origin}/login`);
    const settings = page.locator("header details summary");
    await settings.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    const wasDark = await page.locator("html").evaluate(element => element.classList.contains("dark"));
    await page.locator("header details button").click();
    await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, !wasDark);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally { await browser.close(); }
});

test("OCT02 guest project editors offer login instead of remaining in loading state", { timeout: 30_000 }, async () => {
  for (const path of ["/mods/fixture-mod/edit", "/modpacks/fixture-pack/edit", "/plugins/fixture-plugin/edit"]) {
    const browser = await formPage(({ path }) => {
      if (path === "/api/v1/auth/me") return { status: 401, error: "Not authenticated" };
      if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
    });
    try {
      await browser.page.goto(`${fixture.origin}${path}`);
      await browser.page.getByRole("heading", { name: "Sign in required", exact: true }).waitFor();
      const href = await browser.page.locator('a[href^="/login?next="]').last().getAttribute("href");
      assert.equal(new URL(href!, fixture.origin).searchParams.get("next"), path);
    } finally { await browser.close(); }
  }
});

test("OCT02 project edits survive UI language changes without refetching the draft", { timeout: 30_000 }, async () => {
  for (const kind of ["mod", "modpack", "plugin"] as const) {
    const collection = kind === "mod" ? "mods" : kind === "modpack" ? "modpacks" : "plugins";
    const endpoint = kind === "plugin" ? "/api/v1/content-projects/plugin/fixture-project/editor" : `/api/v1/${collection}/fixture-project/editor`;
    let loads = 0;
    const browser = await formPage(({ path }) => {
      if (path === endpoint) {
        loads++;
        return { data: {
          id: "oct02prj1", uniqueId: "oct02prj1", siteId: "fixture-project", primaryName: "Original project", secondaryName: "", abbreviation: "", summary: "", defaultLocale: "en-US", environment: "bothRequired", primaryCategory: "utility", officialStatus: "active", sourceStatus: "open", license: "MIT", curseforgeProjectId: "", modrinthProjectId: "", iconUrl: "", bodyMarkdown: "", submissionMethod: "manual", publishedRevisionId: "oct02rev1",
          localizations: [{ locale: "en-US", name: "Original project", summary: "", bodyMarkdown: "", contentMarkdown: "" }], modIds: [{ identifier: "fixture", primary: true, minecraftVersions: [] }], compatibilities: [], tags: [], searchKeywords: [], authors: [], links: [], relationshipGroups: [], galleryImages: [], mods: [], parentProjects: [], minecraftVersions: [], loaders: [], categories: [], features: [], resolution: "16x", performance: "low", mapSize: "small", projectType: "plugin",
        } };
      }
      if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
      if (path === "/api/v1/creator-roles") return { data: { items: [] } };
      if (path === "/api/v1/markdown/config") return { data: {} };
      if (path === `/api/v1/review-locks/${kind}/oct02prj1`) return { data: { locked: false, subscribed: false, canSubscribe: false } };
      if (path === "/api/v1/users/me/drafts") return { data: { updatedAt: "2026-10-02T01:00:00Z" } };
    });
    try {
      const { page } = browser;
      await page.goto(`${fixture.origin}/${collection}/fixture-project/edit`);
      const abbreviation = page.locator('input[maxlength="32"]');
      await abbreviation.fill("UNSAVED");
      await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
      await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
      assert.equal(await abbreviation.inputValue(), "UNSAVED");
      assert.equal(loads, 1, "UI language changes must not initialize the edit draft again");
    } finally { await browser.close(); }
  }
});

async function completeShaderFields(form: import("playwright").Locator) {
  await form.getByRole("checkbox", { name: "Iris", exact: true }).check();
  await form.getByRole("button", { name: "Select Minecraft versions" }).click();
  const picker = form.page().getByRole("dialog");
  await picker.getByRole("button", { name: "1.21 Release", exact: true }).click();
  await picker.getByRole("button", { name: "Confirm", exact: true }).click();
  await form.getByRole("button", { name: "+ Add link", exact: true }).click();
  await form.locator('[data-field="links"] input[type="url"]').fill("https://example.test/shader");
}

const challengedProjects = [
  {
    kind: "simple project", pagePath: "/shaders", collection: "/api/v1/content-projects/shader_pack",
    reviewType: "shader_pack", nameLabel: "Name", editor: {
      projectType: "shader_pack", localizations: [{ locale: "zh-CN", name: "Original shader", summary: "", bodyMarkdown: "" }],
    },
  },
  {
    kind: "modpack", pagePath: "/modpacks", collection: "/api/v1/modpacks",
    reviewType: "modpack", nameLabel: "Primary name (original English name)", editor: {
      primaryName: "Original pack", secondaryName: "", abbreviation: "", summary: "", bodyMarkdown: "", searchKeywords: [],
    },
  },
] as const;

for (const project of challengedProjects) for (const editing of [false, true]) {
  test(`${project.kind} ${editing ? "revision" : "creation"} preserves the draft when verification is cancelled`, { timeout: 30_000 }, async () => {
    const siteId = "verification-project";
    const publicId = "project42801";
    const endpoint = editing ? `${project.collection}/${siteId}` : project.collection;
    const method = editing ? "PUT" : "POST";
    const writes: Array<{ body: string; proof?: string }> = [];
    const browser = await formPage(({ path, method: requestMethod, body, headers }) => {
      if (path === `${endpoint}/editor`) return { data: {
        ...project.editor, id: publicId, siteId, defaultLocale: "zh-CN", publishedRevisionId: "revision428",
      } };
      if (path === `/api/v1/review-locks/${project.reviewType}/${publicId}`) return { data: { locked: false } };
      if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
      if (path === "/api/v1/creator-roles") return { data: { items: [] } };
      if (path === "/api/v1/markdown/config") return { data: {} };
      if (path === "/api/v1/users/me/drafts" && requestMethod === "POST") return { data: { updatedAt: "2026-11-30T00:00:00Z" } };
      if (path === endpoint && requestMethod === method) {
        writes.push({ body, proof: headers["x-anti-abuse-challenge"] });
        return {
          status: 428, code: "challenge_required", error: "Verification required by the test API",
          details: { challenge: { id: `fixture-${writes.length}`, provider: "proof", prompt: "Fixture verification prompt", expiresAt: "2099-01-01T00:00:00Z" } },
        };
      }
    });
    try {
      const { page } = browser;
      await page.goto(`${fixture.origin}${project.pagePath}${editing ? `/${siteId}/edit` : "/new"}`);
      const form = page.locator("main > form");
      await form.getByLabel("Mod site ID", { exact: true }).fill(siteId);
      const name = form.getByLabel(project.nameLabel, { exact: true });
      await name.fill("Unsaved project draft");
      if (project.kind === "simple project") await completeShaderFields(form);
      const save = form.getByRole("button", { name: "Save", exact: true }).first();
      const dialog = page.getByRole("dialog", { name: "Complete human verification" });
      for (const expectedWrites of [1, 2]) {
        const response = page.waitForResponse(result => new URL(result.url()).pathname === endpoint && result.request().method() === method);
        await save.click();
        assert.equal((await response).status(), 428);
        assert.equal(writes.length, expectedWrites);
        await dialog.waitFor();
        assert.equal(await dialog.getByRole("textbox").inputValue(), "");
        assert.equal(await dialog.getByRole("button", { name: "Verify and continue" }).isDisabled(), true);
        assert.equal(await save.isDisabled(), true);
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(await save.isEnabled(), true);
        assert.equal(await name.inputValue(), "Unsaved project draft");
        assert.equal(writes.length, expectedWrites, "cancelling verification must not submit again");
      }
      assert.equal(writes[1].body, writes[0].body);
      assert(writes.every(({ proof }) => proof === undefined), "the UI sent no challenge proof");
      const payload = JSON.parse(writes[0].body);
      const snapshot = editing ? payload.snapshot : payload;
      const submittedName = project.kind === "modpack" ? snapshot.primaryName : snapshot.localizations[0].name;
      assert.equal(submittedName, "Unsaved project draft");
      if (editing) assert.equal(payload.baseRevisionId, "revision428");
    } finally { await browser.close(); }
  });
}


test("a pending project revision accepts one write and retires when another draft opens on the same route", { timeout: 30_000 }, async () => {
  const siteId = "verification-project";
  const endpoint = "/api/v1/content-projects/shader_pack/" + siteId;
  const started = Promise.withResolvers<void>();
  const held = Promise.withResolvers<{ data: { siteId: string; status: string; changeRequestId: string } }>();
  let writes = 0;
  let completions = 0;
  const browser = await formPage(({ path, method }) => {
    if (path === endpoint + "/editor") return { data: { ...challengedProjects[0].editor, id: "project42801",
      siteId, defaultLocale: "zh-CN", publishedRevisionId: "revision428" } };
    if (path === "/api/v1/review-locks/shader_pack/project42801") return { data: { locked: false } };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
    if (path === "/api/v1/creator-roles") return { data: { items: [] } };
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/users/me/drafts/other") return { status: 404, error: "Next draft unavailable" };
    if (path === "/api/v1/users/me/drafts/complete") { completions++; return { data: { completed: true } }; }
    if (path === "/api/v1/users/me/drafts") return { data: { updatedAt: "2026-11-30T00:00:00Z" } };
    if (path === endpoint && method === "PUT") { writes++; started.resolve(); return held.promise; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/shaders/" + siteId + "/edit");
    const form = page.locator("main > form");
    await form.getByLabel("Name", { exact: true }).fill("First draft");
    await completeShaderFields(form);
    await form.evaluate(node => {
      (node as HTMLFormElement).requestSubmit();
      (node as HTMLFormElement).requestSubmit();
    });
    await started.promise;
    const aborted = page.waitForEvent("requestfailed", { predicate: req => req.method() === "PUT" && new URL(req.url()).pathname === endpoint });
    const nextRead = page.waitForResponse(res => new URL(res.url()).pathname === "/api/v1/users/me/drafts/other");
    const confirm = page.waitForEvent("dialog");
    page.once("dialog", dialog => dialog.accept());
    await page.evaluate(() => history.pushState(null, "", "?draft=other"));
    assert.equal((await confirm).type(), "confirm");
    await Promise.all([aborted, nextRead]);
    held.resolve({ data: { siteId, status: "approved", changeRequestId: "change001" } });
    assert.equal(writes, 1);
    assert.equal(completions, 0);
    assert.equal(new URL(page.url()).search, "?draft=other");
  } finally {
    held.resolve({ data: { siteId, status: "approved", changeRequestId: "change001" } });
    await browser.close();
  }
});

test("an accepted project submission stays locked through draft completion and the route change", { timeout: 30_000 }, async () => {
  const siteId = "accepted-once";
  const target = "/shaders/" + siteId;
  const completion = Promise.withResolvers<{ data: { completed: true } }>();
  const completing = Promise.withResolvers<void>();
  const navigate = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let creates = 0;
  let completions = 0;
  const browser = await formPage(({ path, method, body }) => {
    if (path === "/api/v1/content-projects/shader_pack" && method === "POST") {
      creates++;
      return { data: { ...JSON.parse(body), siteId, changeRequestId: "change001" } };
    }
    if (path === "/api/v1/users/me/drafts/complete") {
      completions++;
      const saved = JSON.parse(body);
      assert.equal(saved.targetUrl, target);
      assert.equal(saved.projectKey, "simple-project:shader_pack:" + siteId);
      assert.equal(saved.projectTitle, "Published once");
      assert.equal(saved.changeRequestId, "change001");
      completing.resolve();
      return completion.promise;
    }
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
    if (path === "/api/v1/creator-roles") return { data: { items: [] } };
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/users/me/drafts") return { data: { updatedAt: "2026-11-30T00:00:00Z" } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/shaders/new");
    await page.route(url => url.origin === fixture.origin && url.pathname === target, async route => {
      navigate.resolve();
      await release.promise;
      await route.continue().catch(() => {});
    });
    const form = page.locator("main > form");
    const save = form.getByRole("button", { name: "Save", exact: true }).first();
    await form.getByLabel("Mod site ID", { exact: true }).fill(siteId);
    await form.getByLabel("Name", { exact: true }).fill("Published once");
    await completeShaderFields(form);
    await save.click();
    await completing.promise;
    assert.equal(await save.isDisabled(), true);
    await form.evaluate(node => (node as HTMLFormElement).requestSubmit());
    completion.resolve({ data: { completed: true } });
    await navigate.promise;
    if (await form.isVisible()) {
      assert.equal(await save.isDisabled(), true);
      await form.evaluate(node => (node as HTMLFormElement).requestSubmit());
    }
    assert.equal(creates, 1);
    assert.equal(completions, 1);
  } finally {
    release.resolve();
    completion.resolve({ data: { completed: true } });
    await browser.close();
  }
});

test("OCT02 catalog keeps the newest search result and nested keyboard actions", { timeout: 30_000 }, async () => {
  let releaseSlow: () => void = () => {};
  let slowStarted: () => void = () => {};
  const slowStart = new Promise<void>((resolve) => { slowStarted = resolve; });
  const slowResponse = new Promise<void>((resolve) => { releaseSlow = resolve; });
  const card = (name: string) => ({
    id: "oct02cat1", siteId: "fixture-plugin", projectType: "plugin", defaultLocale: "en-US",
    localizations: [{ locale: "en-US", name, summary: "Fixture summary", bodyMarkdown: "" }],
    abbreviation: "", minecraftVersions: [], loaders: [], categories: [], features: [], parentProjects: [], authors: [],
    officialStatus: "active", sourceStatus: "open", license: "MIT", updatedAt: "2026-10-02T01:00:00Z",
  });
  const browser = await formPage(async ({ path, url }) => {
    if (path === "/api/v1/content-projects/plugin") {
      const query = url.searchParams.get("q") || "";
      if (query === "slow") { slowStarted(); await slowResponse; }
      return { data: { items: [card(query === "new" ? "New result" : query === "slow" ? "Stale result" : "Initial result")], total: 1 } };
    }
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
  });
  try {
    await browser.page.context().addInitScript(() => {
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      Object.defineProperty(navigator.clipboard, "writeText", { value: async () => {}, configurable: true });
    });
    const { page } = browser;
    await page.goto(`${fixture.origin}/plugins`);
    await page.getByRole("heading", { name: "Initial result", exact: true }).waitFor();
    const search = page.getByRole("searchbox");
    await search.fill("slow");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await slowStart;
    await search.fill("new");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("heading", { name: "New result", exact: true }).waitFor();
    releaseSlow();
    await page.waitForLoadState("networkidle");
    assert.equal(await page.getByRole("heading", { name: "Stale result", exact: true }).count(), 0);
    const share = page.getByRole("button", { name: "Share", exact: true });
    await share.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("status").getByText("Project link copied", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/plugins");
  } finally { releaseSlow(); await browser.close(); }
});


test("OCT02 favorite collection delete preserves cancellation, defaults and failed data", { timeout: 30_000 }, async () => {
  let deletions = 0;
  let shouldFail = true;
  let itemReads = 0;
  let collections = [
    { id: "oct02fav1", name: "Default", isDefault: true, isPublic: false },
    { id: "oct02fav2", name: "Custom collection", isDefault: false, isPublic: false },
  ];
  const browser = await formPage(({ path, method, body }) => {
    if (path === "/api/v1/users/me/profile-settings") return { data: { publicId: "oct02user", username: "Fixture User", signature: "", signatureMaxBytes: 1000, avatarUrl: "", profileBackgroundUrl: "", timezone: "UTC", messageReceive: true, showOnlineStatus: false, onlineStatus: "hidden", publicCardStatSlots: [], cardStatisticOptions: [], canUpdateAvatar: false, canUseAnimatedAvatar: false } };
    if (path === "/api/v1/users/me/notification-settings") return { data: { emailEnabled: false, projectUpdatesEnabled: true } };
    if (path === "/api/v1/users/me/overview") return { data: { followers: 0, following: 0, blocked: 0, aiBalance: { limitTokens: 0, remainingTokens: 0, usedTokens: 0, reservedTokens: 0, unlimited: false } } };
    if (path === "/api/v1/users/me/favorite-collections" && method === "POST") {
      const collection = { id: "folder003", name: JSON.parse(body).name, isDefault: false, isPublic: false };
      collections.push(collection);
      return { data: collection };
    }
    if (path === "/api/v1/users/me/favorite-collections") return { data: { items: collections, hasMore: false, nextCursor: "", limit: 20 } };
    if (path === "/api/v1/users/me/favorite-collections/oct02fav1/items") {
      itemReads++;
      return { data: { items: [{ entityType: "mod", entityPublicId: "favitem01", metadata: { primaryName: "Current collection item" } }], hasMore: false, nextCursor: "", limit: 20 } };
    }
    if (/^\/api\/v1\/users\/me\/favorite-collections\/[^/]+\/items$/.test(path)) return { data: { items: [], hasMore: false, nextCursor: "", limit: 20 } };
    if (path === "/api/v1/users/me/favorite-collections/oct02fav2" && method === "DELETE") {
      deletions++;
      if (shouldFail) return { status: 503, error: "Delete temporarily unavailable" };
      collections = collections.filter(collection => collection.id !== "oct02fav2");
      return { data: { deleted: true } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user?section=favorites`);
    const collectionRow = page.locator("aside > div").filter({ has: page.getByText("Custom collection", { exact: true }) });
    const remove = collectionRow.getByRole("button", { name: "Delete", exact: true });
    await remove.waitFor();
    assert.equal(await page.getByRole("button", { name: "Delete", exact: true }).count(), 1, "default collection has no deletion action");
    page.once("dialog", dialog => dialog.dismiss());
    await remove.click();
    assert.equal(deletions, 0);
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    await page.getByRole("status").getByText("Delete temporarily unavailable", { exact: true }).waitFor();
    assert.equal(deletions, 1);
    assert.equal(await remove.isEnabled(), true);
    shouldFail = false;
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    await page.waitForFunction(() => !document.querySelector("aside")?.textContent?.includes("Custom collection"));
    assert.equal(deletions, 2);
    await page.getByText("Current collection item", { exact: true }).waitFor();
    const newFolder = page.getByRole("textbox", { name: "New collection name" });
    await newFolder.fill("Another collection");
    await newFolder.press("Enter");
    await page.locator("aside").getByText("Another collection", { exact: true }).waitFor();
    await page.getByText("This collection is empty.", { exact: true }).waitFor();
    assert.equal(await page.getByText("Current collection item", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    assert.equal(await page.getByRole("textbox", { name: "Rename" }).inputValue(), "Another collection");
    assert.equal(itemReads, 1);
  } finally { await browser.close(); }
});


test("OCT02 standalone Markdown preserves edits on UI locale switches", { timeout: 30_000 }, async () => {
  let loads = 0;
  const browser = await formPage(({ path, method }) => {
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/users/me/markdown-playground") {
      if (method === "GET") { loads++; return { data: { content: "Saved server draft", revision: 1 } }; }
      return { data: { clientSequence: 1, revision: 2, updatedAt: "2026-10-02T01:00:00Z" } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/playground`);
    const editor = page.getByRole("textbox", { name: "Editor", exact: true });
    await editor.waitFor();
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "Saved server draft");
    await editor.fill("Unsaved user content");
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    assert.equal(await page.locator("textarea").inputValue(), "Unsaved user content");
    assert.equal(loads, 1);
  } finally { await browser.close(); }
});

test("OCT02 guest Markdown explains temporary retention when persistence is denied", { timeout: 30_000 }, async () => {
  const browser = await formPage(({ path }) => {
    if (path === "/api/v1/auth/me") return { status: 401, error: "Not authenticated" };
    if (path === "/api/v1/markdown/config") return { data: {} };
  });
  try {
    await browser.page.context().addInitScript(() => {
      Storage.prototype.getItem = () => { throw new DOMException("Test storage policy", "SecurityError"); };
      Storage.prototype.setItem = () => { throw new DOMException("Test storage policy", "SecurityError"); };
    });
    await browser.page.goto(`${fixture.origin}/tools/playground`);
    const editor = browser.page.locator("textarea");
    await editor.fill("Temporary unsaved content");
    const save = browser.page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await browser.page.getByRole("status").getByText("This content is kept in the current tab. Your browser blocks persistent storage; closing or refreshing this page may lose it.", { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), "Temporary unsaved content");
  } finally { await browser.close(); }
});

test("OCT02 admin request budgets distinguish unknown usage from settled costs", { timeout: 30_000 }, async () => {
  const browser = await formPage(({ path }) => {
    if (path === "/api/v1/admin/ai/stats") return { data: { byStatus: [], byProvider: [], requestBudget: [
      { provider: "fixture", model: "unknown-model", state: "usage_unknown", requests: 2, input_tokens: 0, output_tokens: 0, cost_micros: 0, reserved_tokens: 1500, reserved_cost_micros: 250000 },
      { provider: "fixture", model: "settled-model", state: "settled", requests: 1, input_tokens: 100, output_tokens: 200, cost_micros: 50000, reserved_tokens: 0, reserved_cost_micros: 0 },
    ] } };
  });
  try {
    const { page } = browser;
    await navigateAdminPanel(page, fixture.origin, "AI cost statistics", "AI");
    const unknown = page.getByRole("row").filter({ hasText: "unknown-model" });
    await unknown.waitFor();
    assert.equal(await unknown.getByText("Actual usage unknown", { exact: true }).count(), 3);
    assert.match(await unknown.innerText(), /1,500/);
    assert.match(await unknown.innerText(), /0\.250000/);
    const settled = page.getByRole("row").filter({ hasText: "settled-model" });
    assert.match(await settled.innerText(), /100 \/ 200/);
    assert.match(await settled.innerText(), /0\.050000/);
  } finally { await browser.close(); }
});


test("OCT02 guest catalog favorites use one identity and remain usable with denied storage", { timeout: 30_000 }, async () => {
  const browser = await formPage(({ path }) => {
    if (path === "/api/v1/auth/me") return { status: 401, error: "Not authenticated" };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
    if (path === "/api/v1/mods") return { data: { total: 1, items: [{
      id: "oct02favmod", uniqueId: "oct02favmod", siteId: "favorite-fixture", primaryName: "Favorite fixture", secondaryName: "", abbreviation: "FFF", summary: "Synthetic catalog card", defaultLocale: "en-US", environment: "bothRequired", primaryCategory: "utility", officialStatus: "active", sourceStatus: "open", license: "MIT", createdAt: "2026-10-02T01:00:00Z", updatedAt: "2026-10-02T01:00:00Z", reviewStatus: "approved", iconUrl: "", modrinthProjectId: "", curseforgeProjectId: "", tags: [], authors: [], compatibilities: [], minecraftVersions: [], modIds: [], galleryImages: [], relationshipGroups: [], links: [],
    }] } };
  });
  try {
    const { page } = browser;
    await page.context().addInitScript(() => {
      Storage.prototype.getItem = () => { throw new DOMException("Test storage policy", "SecurityError"); };
      Storage.prototype.setItem = () => { throw new DOMException("Test storage policy", "SecurityError"); };
    });
    await page.goto(`${fixture.origin}/mods`);
    const favorite = page.getByRole("button", { name: "Favorite", exact: true });
    await favorite.waitFor();
    await favorite.focus();
    await page.keyboard.press("Enter");
    const selected = page.getByRole("button", { name: "Favorited", exact: true });
    await selected.waitFor();
    assert.equal(await selected.getAttribute("aria-pressed"), "true");
    assert.equal(new URL(page.url()).pathname, "/mods");
    await selected.click();
    assert.equal(await favorite.getAttribute("aria-pressed"), "false");
  } finally { await browser.close(); }
});


test("OCT02 a late community translation cannot replace a newly selected target language", { timeout: 30_000 }, async () => {
  let primaryLocale = "zh-CN";
  const initialLanguages = Promise.withResolvers<void>();
  let releaseOld: () => void = () => {};
  let oldStarted: () => void = () => {};
  const oldStart = new Promise<void>((resolve) => { oldStarted = resolve; });
  const oldResult = new Promise<void>((resolve) => { releaseOld = resolve; });
  const oldReturned = Promise.withResolvers<void>();
  const targets: string[] = [];
  const browser = await formPage(async ({ path, method, body }) => {
    if (path === "/api/v1/community/posts/oct02post") return { data: { id: "oct02post", kind: "tutorial", title: "Original article", sourceLocale: "en-US", bodyMarkdown: "Original content", category: "general", minecraftVersions: [], authorId: "oct02author", authorName: "Fixture author", reviewStatus: "approved", projects: [], resources: [], createdAt: "2026-10-02T01:00:00Z", updatedAt: "2026-10-02T01:00:00Z", canEdit: true, canResolve: false } };
    if (path === "/api/v1/users/me/content-languages") {
      await initialLanguages.promise;
      return { data: { primaryLocale, secondaryLocale: "en-US", editableLocales: ["en-US", "zh-CN", "fr-FR"] } };
    }
    if (path === "/api/v1/projects/oct02post/follow") return { data: { followed: false, notificationsEnabled: true } };
    if (path === "/api/v1/review-locks/community_post/oct02post") return { data: { locked: false, subscribed: false, canSubscribe: false } };
    if (path === "/api/v1/comment-targets/community_post/oct02post/comments") return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
    if (path === "/api/v1/anti-abuse/form-token") return { data: { token: "oct02form", fieldName: "contact_reference", expiresAt: "2099-10-02T01:00:00Z" } };
    if (path === "/api/v1/community/posts/oct02post/translations" && method === "POST") {
      const target = JSON.parse(body).targetLocale;
      targets.push(target);
      return target === "zh-CN" ? { data: { taskId: "oct02task", status: "running" } } : { data: { translation: { title: "Translated into French", bodyMarkdown: "French fixture body" } } };
    }
    if (path === "/api/v1/community/translations/oct02task") {
      oldStarted(); await oldResult;
      oldReturned.resolve();
      return { data: { status: "completed", translation: { title: "Late Chinese result", bodyMarkdown: "Late Chinese fixture body" } } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tutorials/oct02post`);
    await page.getByRole("heading", { name: "Original article", exact: true }).waitFor();
    // The article arrives before content-language preferences. Its first
    // button can be Report while the translation action is still absent.
    const translationAction = page.locator("article > header").getByRole("button", { name: "Translate to my primary language", exact: true });
    await page.getByRole("button", { name: "Report", exact: true }).waitFor();
    assert.equal(await translationAction.count(), 0);
    initialLanguages.resolve();
    const oldPoll = page.waitForRequest(request => new URL(request.url()).pathname === "/api/v1/community/translations/oct02task");
    await Promise.all([oldStart, oldPoll, translationAction.click()]);
    // Expire the shared preference cache before the next locale change.
    await page.evaluate(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + 31_000;
    });
    primaryLocale = "fr-FR";
    const oldCancelled = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === "/api/v1/community/translations/oct02task" });
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("fr-FR");
    await page.waitForFunction(() => document.documentElement.lang === "fr-FR");
    assert.match((await oldCancelled).failure()?.errorText ?? "", /ERR_ABORTED/, "Switching the target must cancel the real pending request");
    assert.equal(await translationAction.count(), 0, "the English action must be replaced after switching to French");
    await page.locator("article > header").getByRole("button", { name: "Traduire dans ma langue principale", exact: true }).click();
    await page.getByRole("heading", { name: "Translated into French", exact: true }).waitFor();
    releaseOld();
    await oldReturned.promise;
    await page.evaluate(async () => { for (let frame = 0; frame < 2; frame++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    assert.equal(await page.getByRole("heading", { name: "Translated into French", exact: true }).count(), 1);
    assert.deepEqual(targets, ["zh-CN", "fr-FR"]);
    assert.equal(await page.getByRole("heading", { name: "Late Chinese result", exact: true }).count(), 0);
  } finally { initialLanguages.resolve(); releaseOld(); await browser.close(); }
});

test("OCT02 community edit waits for its original record and supports an explicit retry", { timeout: 30_000 }, async () => {
  let loads = 0;
  let writes = 0;
  const browser = await formPage(({ path, method }) => {
    if (path === "/api/v1/community/posts/oct02edit") {
      if (method !== "GET") { writes++; return { status: 503, error: "Temporary test failure" }; }
      loads++;
      if (loads === 1) return { status: 503, code: "SERVICE_UNAVAILABLE", error: "Original record is unavailable" };
      return { data: { id: "oct02edit", kind: "news", category: "site", title: "Existing news draft", sourceLocale: "en-US", bodyMarkdown: "Existing protected body", publishedRevisionId: "oct02rev", coverFileId: "", coverUrl: "", minecraftVersions: [], projects: [], resources: [] } };
    }
    if (path === "/api/v1/community/post-categories") return { data: { kind: "news", items: ["site"] } };
    if (path === "/api/v1/review-locks/community_post/oct02edit") return { data: { locked: false, subscribed: false, canSubscribe: false } };
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/users/me/drafts") return { data: { items: [] } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/news/oct02edit/edit`);
    await page.getByRole("button", { name: "Try again", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Submit", exact: true }).count(), 0);
    assert.equal(writes, 0);
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await page.getByLabel("Title", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Existing news draft");
    assert.equal(await page.getByLabel("Content", { exact: true }).inputValue(), "Existing protected body");
    assert.equal(loads, 2);
    assert.equal(writes, 0);
  } catch (error) {
    console.error("Synthetic community editor recovery", { loads, writes, path: new URL(browser.page.url()).pathname, visible: await browser.page.locator("main").allTextContents() });
    throw error;
  } finally { await browser.close(); }
});

test("OCT02 expired login stops showing a previously loaded private player profile", { timeout: 30_000 }, async () => {
  let expired = false;
  const guestRead = Promise.withResolvers<void>();
  const browser = await formPage(async ({ path }) => {
    if (path === "/api/v1/player-profiles/oct02private") {
      if (expired) {
        await guestRead.promise;
        return { status: 404, code: "PLAYER_PROFILE_NOT_FOUND", error: "Profile is not visible" };
      }
      return { data: { publicId: "oct02private", uuid: "00000000-0000-4000-8000-000000000001", name: "Private synthetic profile", bio: "Synthetic private biography", visibility: "private", isDefault: true, owner: { id: "test048u1", username: "Test reviewer" }, createdAt: "2026-10-02T00:00:00Z", updatedAt: "2026-10-02T00:00:00Z" } };
    }
    if (path === "/api/v1/comment-targets/player_profile/oct02private/comments") return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/players/oct02private`);
    const name = page.getByRole("heading", { name: "Private synthetic profile", exact: true });
    const bio = page.getByText("Synthetic private biography", { exact: true });
    await name.waitFor();
    await bio.waitFor();
    expired = true;
    await page.evaluate(() => window.dispatchEvent(new Event("mcmods-auth-expired")));
    // Private data must disappear before the guest request returns its 404.
    await name.waitFor({ state: "detached" });
    assert.equal(await bio.count(), 0);
    guestRead.resolve();
    await page.getByRole("heading", { level: 1, name: /player profile does not exist or is not visible to you/i }).waitFor();
    assert.equal(await page.getByText("Profile is not visible", { exact: true }).count(), 0);
    assert.equal(await name.count(), 0);
    assert.equal(await bio.count(), 0);
  } finally { guestRead.resolve(); await browser.close(); }
});
