import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());

const pendingSlug = "synthetic-pending-mod";
const publicSlug = "synthetic-published-mod";
const pendingTitle = "Synthetic pending mod";
const publicTitle = "Synthetic published mod";
const pendingBody = "Introduction visible to the synthetic submitter";
const publicBody = "Published introduction in the default language";

function syntheticMod(pending: boolean) {
  return {
    uniqueId: pending ? "r3pendingmod" : "r3publicmod",
    siteId: pending ? pendingSlug : publicSlug,
    primaryName: pending ? pendingTitle : publicTitle,
    abbreviation: "R3",
    summary: "Synthetic project summary",
    bodyMarkdown: pending ? pendingBody : publicBody,
    reviewStatus: pending ? "pending" : "approved",
    primaryCategory: "utility",
    environment: "bothRequired",
    officialStatus: "active",
    sourceStatus: "open",
    updatedAt: "2026-11-22T12:00:00Z",
    compatibilities: [],
    modIds: [],
    galleryImages: [],
    searchKeywords: [],
    tags: [],
    authors: [],
    relationshipGroups: [],
  };
}

function syntheticActor(id: string) {
  return { id, username: id, email: `${id}@example.invalid`, roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 };
}

const supportEndpoints: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/projects/r3pendingmod/follow") return { data: { followed: false } };
  if (path.startsWith("/api/v1/content-metrics/") || path.startsWith("/api/v1/ratings/mod/")) {
    return { status: 404, error: "No synthetic metrics" };
  }
  if (/^\/api\/v1\/comment-targets\/mod\/r3(?:pending|public)mod\/comments$/.test(path)) {
    return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
  }
  if (path === "/api/v1/content/r3pendingmod" || path === "/api/v1/content/r3publicmod") {
    return { status: 404, error: "No separate synthetic localization" };
  }
};

test("the mod detail drops pending data before a different account resolves", { timeout: 25_000 }, async () => {
  const verifyingNextActor = Promise.withResolvers<void>();
  const finishVerification = Promise.withResolvers<void>();
  let submitter = true;
  const publicRequests: string[] = [];
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/auth/me") {
      if (!submitter) { verifyingNextActor.resolve(); await finishVerification.promise; }
      return { data: syntheticActor(submitter ? "actorA" : "actorB") };
    }
    if (request.path === `/api/v1/mods/${pendingSlug}`) {
      return submitter ? { data: syntheticMod(true) } : { status: 404, error: "Synthetic pending project unavailable" };
    }
    if (/^\/api\/v1\/(?:projects\/|content\/|content-metrics\/|ratings\/|comment-targets\/|users\/me\/content-languages)/.test(request.path)) publicRequests.push(request.path);
    return supportEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/${pendingSlug}`);
    await page.getByRole("heading", { name: new RegExp(pendingTitle) }).waitFor();
    await page.getByText(pendingBody, { exact: true }).waitFor();

    await page.getByRole("link", { name: "View review progress" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Back to drafts" }).getAttribute("href"), "/user?section=drafts");
    assert.equal(await page.locator("[data-project-tab]").count(), 0);
    assert.deepEqual(publicRequests, []);
    submitter = false;
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actorB" })));
    await verifyingNextActor.promise;
    await page.locator('header button[title="actorA"]').waitFor({ state: "detached" });
    assert.equal(await page.getByRole("heading", { name: new RegExp(pendingTitle) }).count(), 0, "clear the previous account's pending project during verification");
    assert.equal(await page.getByText(pendingBody, { exact: true }).count(), 0);

    finishVerification.resolve();
    await page.locator('header button[title="actorB"]').waitFor();
    await page.getByRole("heading", { name: "This mod could not be found" }).waitFor();
    assert.equal(await page.getByText(pendingBody, { exact: true }).count(), 0);
  } finally {
    finishVerification.resolve();
    await browser.close();
  }
});

test("guests keep the published project, tab history and language fallback", { timeout: 25_000 }, async () => {
  const localeFailure = Promise.withResolvers<void>();
  const releaseTranslation = Promise.withResolvers<void>();
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
    if (request.path === `/api/v1/mods/${publicSlug}`) return { data: syntheticMod(false) };
    if (request.path === "/api/v1/content/r3publicmod" && request.url.searchParams.get("locale") === "fr-FR") {
      localeFailure.resolve();
      await releaseTranslation.promise;
      return { status: 503, error: "Synthetic translation lookup unavailable" };
    }
    return supportEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/${publicSlug}`);
    await page.getByRole("heading", { name: new RegExp(publicTitle) }).waitFor();
    await page.getByText(publicBody, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Mod relationships", exact: true }).click();
    await page.waitForURL(url => url.searchParams.get("tab") === "relationships");
    await page.getByText("No mod relationships have been added.", { exact: true }).waitFor();
    await page.goBack();
    await page.waitForURL(url => !url.searchParams.has("tab"));
    await page.getByText(publicBody, { exact: true }).waitFor();

    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("fr-FR");
    await localeFailure.promise;
    assert.equal(await page.getByText(publicBody, { exact: true }).count(), 1, "base content stays available while optional translation is pending");
    releaseTranslation.resolve();
    await page.getByText(publicBody, { exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), "fr-FR");
  } finally {
    await browser.close();
  }
});

test("the project data tab renders a custom construction template under its own section", { timeout: 25_000 }, async () => {
  const localization = { locale: "en-US", name: "Construction guide", summary: "Building instructions", contentMarkdown: "" };
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
    const root = `/api/v1/mods/${publicSlug}`;
    if (request.path === root) return { data: syntheticMod(false) };
    if (request.path === root + "/content-versions") return { data: { items: [{ publicId: "version01", label: "Fixture version", status: "active" }] } };
    if (request.path === root + "/content-sections") return { data: { items: [{ publicId: "section01", versionPublicId: "version01", templateCode: "constructor", templatePublicId: "template01", localizations: [], resourceCount: 0 }] } };
    if (request.path === root + "/content-templates") return { data: { items: [{ publicId: "template01", code: "constructor", localizations: [localization] }] } };
    return supportEndpoints(request);
  });
  try {
    await browser.page.goto(`${fixture.origin}/mods/${publicSlug}?tab=data`);
    const category = browser.page.getByRole("button", { name: /Construction guide/ });
    await category.waitFor();
    assert.match(await category.innerText(), /Building instructions/);
  } finally { await browser.close(); }
});

test("a changelog category link pages its project group and follows browser history", { timeout: 30_000 }, async () => {
  const category = { id: "cat000001", name: "LTS releases", defaultLocale: "en-US", names: { "en-US": "LTS releases" } };
  const other = { id: "cat000002", name: "Stable releases", defaultLocale: "en-US", names: { "en-US": "Stable releases" } };
  const stamp = "2026-11-01T00:00:00Z";
  const item = (id: string, name: string, group: typeof category) => ({ id, projectVersion: name, category: group, eventAt: stamp, minecraftVersions: ["1.20.1"], bodyExcerpt: "Published", bodyTruncated: false, createdById: "member01", createdByName: "Reviewer" });
  const requests: Array<[string, string]> = [];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
    if (request.path === `/api/v1/mods/${publicSlug}`) return { data: syntheticMod(false) };
    if (request.path === "/api/v1/changelogs/categories") {
      assert.equal(request.url.searchParams.get("cursor"), "category/cursor+=");
      return { data: { categories: [{ ...other, id: "cat000003", name: "Historical releases" }], hasMore: false, nextCursor: "" } };
    }
    if (request.path === "/api/v1/changelogs") {
      assert.equal(request.url.searchParams.get("targetId"), "r3publicmod");
      const group = request.url.searchParams.get("categoryId") ?? "";
      const cursor = request.url.searchParams.get("cursor") ?? "";
      requests.push([group, cursor]);
      const older = cursor === "opaque+/=";
      const items = !group && older
        ? [{ ...item("version02", "An older version-only release", other), minecraftVersions: ["1.18"], category: undefined }]
        : group === category.id ? [item(older ? "entry02" : "entry01", older ? "Previous LTS" : "Current LTS", category)] : [item("other01", "Stable release", other)];
      return { data: { target: { id: "r3publicmod", type: "mod", canEdit: false }, categories: cursor ? [] : [category, other],
        categoriesHasMore: !cursor, categoriesNextCursor: cursor ? "" : "category/cursor+=",
        items, limit: 20, hasMore: group !== other.id && !older, nextCursor: group !== other.id && !older ? "opaque+/=" : "" } };
    }
    return supportEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/${publicSlug}?preview=1&tab=changelog&categoryId=${category.id}#changelog`);
    const groups = page.getByRole("navigation", { name: "Changelog groups" });
    await page.getByRole("link", { name: "Current LTS", exact: true }).waitFor();
    assert.equal(await groups.getByRole("button", { name: category.name }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "Load more changelogs" }).click();
    await page.getByRole("link", { name: "Previous LTS", exact: true }).waitFor();
    await groups.getByRole("button", { name: other.name }).click();
    await page.getByRole("link", { name: "Stable release", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("categoryId"), other.id);
    assert.equal(await page.getByRole("link", { name: "Previous LTS" }).count(), 0);
    await groups.getByRole("button", { name: "All", exact: true }).click();
    await page.waitForURL(url => !url.searchParams.has("categoryId") && url.searchParams.get("preview") === "1" && url.hash === "#changelog");
    await page.goBack();
    await page.waitForURL(url => url.searchParams.get("categoryId") === other.id);
    await page.goBack();
    await page.getByRole("link", { name: "Current LTS", exact: true }).waitFor();
    assert.equal(await groups.getByRole("button", { name: category.name }).getAttribute("aria-pressed"), "true");
    await page.goto(`${fixture.origin}/mods/${publicSlug}?tab=changelog&changelogVersion=1.18#changelog`);
    await page.getByText("No matches in the loaded pages. Load more entries to continue searching.", { exact: true }).waitFor();
    await groups.getByRole("button", { name: "Load more categories", exact: true }).click();
    await groups.getByRole("button", { name: "Historical releases", exact: true }).waitFor();
    await page.getByRole("button", { name: "Load more changelogs" }).click();
    await page.getByRole("link", { name: "An older version-only release", exact: true }).waitFor();
    assert.equal(await groups.getByRole("button", { name: "Historical releases", exact: true }).isVisible(), true);
    assert.ok(requests.some(([group, cursor]) => group === category.id && cursor === "opaque+/="));
  } finally { await browser.close(); }
});

test("view receipts survive reload only after success and apply to the current viewer", { timeout: 30_000 }, async () => {
  const writes: string[] = [];
  let viewer = "";
  const root = "/api/v1/content-metrics/r3publicmod";
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return viewer ? { data: syntheticActor(viewer) } : { status: 401, error: "Guest" };
    if (request.path === `/api/v1/mods/${publicSlug}`) return { data: syntheticMod(false) };
    if (request.path === "/api/v1/projects/r3publicmod/follow") return { data: { followed: false } };
    if (request.path === root + "/view" && request.method === "POST") {
      writes.push(viewer || "guest");
      return writes.length === 1 ? { status: 503, error: "View not recorded" } : { data: {} };
    }
    return supportEndpoints(request);
  });
  try {
    const { page } = browser;
    async function visit(first = false) {
      const read = page.waitForResponse(response => new URL(response.url()).pathname === root);
      if (first) await page.goto(`${fixture.origin}/mods/${publicSlug}`); else await page.reload();
      await read;
    }
    await visit(true);
    await visit();
    assert.deepEqual(writes, ["guest", "guest"], "a transient failed write should be attempted on the next visit");
    await visit();
    assert.deepEqual(writes, ["guest", "guest"]);
    viewer = "memberA";
    await visit();
    viewer = "memberB";
    await visit();
    assert.deepEqual(writes, ["guest", "guest", "memberA", "memberB"]);
  } finally { await browser.close(); }
});

test("mobile catalog keeps the visible page and search draft when changing view", { timeout: 25_000 }, async () => {
  const offsets: string[] = [];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/favorites/summary") return { data: { items: [] } };
    if (request.path === "/api/v1/mods") {
      offsets.push(request.url.searchParams.get("offset") || "");
      return { data: { items: [{ ...syntheticMod(false), abbreviation: "", stats: {} }], total: 40 } };
    }
    return supportEndpoints(request);
  }, { viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods?sort=name&page=2`);
    const card = page.locator("[data-catalog-item]").first();
    await card.waitFor();
    assert.equal(await card.locator("h3:visible").innerText(), publicTitle);
    const input = page.locator('input[type="search"]:visible').last();
    await input.fill("unfinished");
    const before = offsets.length;
    await page.getByRole("button", { name: "Grid", exact: true }).click();
    await page.waitForURL(/view=grid/);
    assert.equal(new URL(page.url()).searchParams.get("page"), "2");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await input.inputValue(), "unfinished");
    assert.equal(offsets.length, before);
    assert.equal(offsets.at(-1), "20");
    await assertMobileWidth(page);
  } finally { await browser.close(); }
});

async function assertMobileWidth(page: import("playwright").Page) {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, visualViewport?.width ?? innerWidth]);
  assert.ok(widths[0] <= widths[1] && widths[1] <= widths[2] + 1 && widths[2] <= 391, widths.join("/"));
}

test("mobile thread appends nested replies in order and focuses the first new reply", { timeout: 25_000 }, async () => {
  const cursors: string[] = [];
  const item = (id: string, parentId?: string) => ({
    id, parentId, depth: parentId ? 1 : 0, body: "Reply " + id, childCount: parentId ? 0 : 2, descendantCount: parentId ? 0 : 2,
    reactions: {}, userReactions: [], attachments: [], createdAt: "2026-10-01T10:00:0" + id + "Z",
    author: { id: "user" + id, username: "Reader", avatarUrl: "" },
  });
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/comments/1/thread") {
      const cursor = request.url.searchParams.get("cursor") || "";
      cursors.push(cursor);
      return { data: {
        target: { type: "mod", key: publicSlug, title: publicTitle, url: "/mods/" + publicSlug },
        items: cursor ? [item("2", "1"), item("3", "1")] : [item("1"), item("2", "1")],
        focusId: "1", nextCursor: cursor ? "" : "second",
      } };
    }
    return supportEndpoints(request);
  }, { viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/comments/1`);
    await page.locator("#thread-more").click();
    await page.locator("#comment-3").waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "comment-3");
    assert.deepEqual(await page.getByRole("treeitem").evaluateAll(nodes => nodes.map(node => node.id)), ["comment-1", "comment-2", "comment-3"]);
    assert.deepEqual(cursors, ["", "second"]);
    assert.equal(await page.locator("#thread-more").count(), 0);
    await assertMobileWidth(page);
  } finally { await browser.close(); }
});

test("mobile log batch explains skipped files and lets users select them without reopening the picker", { timeout: 25_000 }, async () => {
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/log-shares/me") return { data: { items: [], hasMore: false, limit: 30 } };
    return supportEndpoints(request);
  }, { viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/logs`);
    await page.getByRole("button", { name: "Upload files", exact: true }).click();
    const input = page.locator("input[type=file][multiple]");
    await input.setInputFiles(Array.from({ length: 11 }, (_, i) => ({
      name: `part-${i}.log`, mimeType: "text/plain", buffer: Buffer.from("synthetic log " + i),
    })));
    const skipped = page.getByRole("status").filter({ hasText: "Skipped because this batch is full" });
    await skipped.waitFor();
    assert.match(await skipped.innerText(), /part-10\.log/);
    await assertMobileWidth(page);
    await skipped.getByRole("button", { name: "Replace current batch with skipped files" }).click();
    await skipped.waitFor({ state: "hidden" });
    await page.getByRole("listitem").filter({ hasText: "part-10.log" }).waitFor();
    assert.equal(await page.getByRole("listitem").filter({ hasText: /part-\d+\.log/ }).count(), 1);
  } finally { await browser.close(); }
});
