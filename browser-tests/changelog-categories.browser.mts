import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });
const target = { type: "mod", id: "target001", name: "Synthetic category project", url: "/mods/category-fixture", canEdit: true };
const categories = Array.from({ length: 101 }, (_, index) => ({ id: `cat${String(index + 1).padStart(6, "0")}`, defaultLocale: "en-US", names: { "en-US": `Category ${index + 1}`, "zh-CN": `分类 ${index + 1}` }, name: `Category ${index + 1}` }));

// Actual production editor with explicit synthetic API transport. Real keyset
// cursor validation and persistence are covered by the backend PostgreSQL tests.
for (const editing of [false, true]) test(`OCT02 category pagination ${editing ? "preserves an existing selection beyond page one" : "retries page two without losing a new draft"}`, { timeout: 30_000 }, async () => {
  let pageReads = 0;
  let writes = 0;
  const browser = await fixture.page(({ path, method, url }) => {
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
    if (path === "/api/v1/review-locks/project_changelog/catlog001") return { data: { locked: false, subscribed: false, canSubscribe: false } };
    if (path === "/api/v1/users/me/drafts" && method === "POST") return { data: { id: "draft0001", updatedAt: "2026-10-02T00:00:00Z" } };
    if (path === "/api/v1/changelogs/catlog001") return { data: { target, item: { id: "catlog001", eventAt: "2026-10-02T00:00:00Z", minecraftVersions: ["1.21"], projectVersion: "Existing version", defaultLocale: "en-US", category: categories[100], localizations: [{ locale: "en-US", bodyMarkdown: "Existing body" }] } } };
    if(path==="/api/v1/changelogs"){writes++;return {status:500,error:"Editor should not fetch the timeline or submit a changelog"}}
    if(path==="/api/v1/changelogs/categories"){
      if(!url.searchParams.has("cursor")){
        assert.equal(method,"GET");
        assert.equal(url.searchParams.get("targetType"),"mod");
        assert.equal(url.searchParams.get("targetId"),target.id);
        const locale=url.searchParams.get("locale")||"en-US";
        return {data:{target,categories:categories.slice(0,100),hasMore:true,nextCursor:`category-page-2-${locale}`,limit:100}};
      }
      assert.equal(method, "GET");
      assert.equal(url.searchParams.get("targetType"), "mod");
      assert.equal(url.searchParams.get("targetId"), target.id);
      assert.equal(url.searchParams.get("locale"), "en-US");
      assert.equal(url.searchParams.get("cursor"), "category-page-2-en-US");
      if (++pageReads === 1) return { status: 503, error: "Synthetic category page unavailable" };
      return { data: { target, categories: [categories[100]], limit: 100, hasMore: false, nextCursor: "" } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}${editing ? "/changelogs/catlog001/edit" : "/changelogs/new?targetType=mod&targetId=target001"}`);
    const version = page.locator('input[maxlength="120"]');
    await version.fill("Unsaved category draft");
    if (!editing) await page.getByRole("button", { name: "Use existing tag", exact: true }).click();
    const select = page.getByRole("combobox", { name: "Release tag", exact: true });
    if (editing) assert.equal(await select.inputValue(), "cat000101", "detail category is preserved outside the first 100 options");
    await page.getByRole("button", { name: "Load more categories", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Synthetic category page unavailable" }).waitFor();
    assert.equal(await version.inputValue(), "Unsaved category draft");
    if (editing) assert.equal(await select.inputValue(), "cat000101");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("button", { name: /^(Load more categories|Loading\.\.\.|Retry)$/ }).waitFor({ state: "detached" });
    await select.locator('option[value="cat000101"]').waitFor({ state: "attached" });
    await select.selectOption("cat000101");
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.getByRole("combobox", { name: "标签分类", exact: true }).waitFor();
    assert.equal(await page.getByRole("combobox", { name: "标签分类", exact: true }).inputValue(), "cat000101");
    assert.equal(await version.inputValue(), "Unsaved category draft");
    assert.equal(pageReads, 2);
    assert.equal(writes, 0);
  } finally { await browser.close(); }
});

for (const leave of ["route", "account"] as const) test(`pending changelog writes stop after a ${leave} change`, { timeout: 30_000 }, async () => {
  const gate = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
  let actor = "editor001", completions = 0;
  const browser = await fixture.page(async ({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [],permissionVersion:1,rbacVersion:1, sessionMarker: actor.padEnd(43,"x"),permissionRules: [{ code: "*", priority: 100, allow: true }] } };
    if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
    if (path === "/api/v1/stickers") return { data: { packs: [] } };
    if (path === "/api/v1/markdown/config") return { data: {} };
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
    if (path === "/api/v1/review-locks/project_changelog/catlog001") return { data: { locked: false } };
    if (path === "/api/v1/changelogs/catlog001" && method === "PUT") {
      started.resolve(); await gate.promise;
      return { data: { id: "catlog001", reviewStatus: "pending", changeRequestId: "change001" } };
    }
    if (path === "/api/v1/changelogs/catlog001") return { data: { target, item: { id: "catlog001", eventAt: "2026-10-02T00:00:00Z", minecraftVersions: ["1.21"], projectVersion: "1.0", defaultLocale: "en-US", localizations: [{ locale: "en-US", bodyMarkdown: "Working release" }] } } };
    if (path === "/api/v1/changelogs/categories") return { data: { target, categories: [], nextCursor:"", hasMore: false } };
    if (path === "/api/v1/community/posts") return { data: { items: [], hasMore: false } };
    if (path === "/api/v1/users/me/drafts") return { data: { updatedAt: "2026-12-03T00:00:00Z" } };
    if (path === "/api/v1/users/me/drafts/complete") { completions++; return { data: { completed: true } }; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/changelogs/catlog001/edit");
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await started.promise;
    const news = page.locator('.desktop-nav a[href="/news"]');
    if (leave === "route") {
      const next = page.getByRole("button", { name: "Scroll navigation right" });
      while (!(await news.isVisible()) && await next.isEnabled()) await next.click();
      await news.waitFor();
    }
    const aborted = page.waitForEvent("requestfailed", { predicate: request => request.method() === "PUT" && request.url().endsWith("/changelogs/catlog001") });
    if (leave === "account") {
      actor = "editor002";
      await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:editor002" })));
    } else await news.click();
    await aborted;
    gate.resolve();
    assert.equal(completions, 0);
    assert.equal(new URL(page.url()).pathname, leave === "account" ? "/changelogs/catlog001/edit" : "/news");
  } finally { gate.resolve(); await browser.close(); }
});
