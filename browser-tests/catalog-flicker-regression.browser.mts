import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start(({ path }) => {
  if (path === "/api/v1/site/config") return { data: { revision: 1, siteName: "MCMods", logoUrl: "" } };
}));
after(() => fixture.close());

const versions = { permissionVersion: 7, rbacVersion: 18, projectAclVersion: 24 };
const versionHeaders = {
  "X-MCMods-Permission-Version": String(versions.permissionVersion),
  "X-MCMods-RBAC-Version": String(versions.rbacVersion),
  "X-MCMods-Project-ACL-Version": String(versions.projectAclVersion),
};
// Match the Go CORS policy so Chrome exposes the same headers to backendFetch.
const exposed = { "access-control-expose-headers": ["X-MCMods-Auth-State", ...Object.keys(versionHeaders)].join(", ") };
const emptyPage = { items: [], limit: 20, hasMore: false, nextCursor: "" };
const posts = "/api/v1/community/posts";
const servers = "/api/v1/servers";

// Observe from before the first reply, including transitions between Playwright polls.
async function observeEmptyState(page: Page, title: string) {
  await page.evaluate(title => {
    const states: string[] = [];
    Reflect.set(window, "catalogStates", states);
    new MutationObserver(() => {
      const empty = Array.from(document.querySelectorAll("main h2")).some(node => node.textContent === title);
      if (!empty && !states.length) return;
      const state = document.querySelector("main .ui-skeleton") ? "loading" : empty ? "empty" : "missing";
      if (states.at(-1) !== state) states.push(state);
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  }, title);
}

for (const role of ["guest", "expired cookie", "reader", "admin"] as const) {
  const signedIn = role === "admin" || role === "reader";
  const headers = signedIn ? { ...exposed, ...versionHeaders }
    : role === "expired cookie" ? { ...exposed, "X-MCMods-Auth-State": "invalid" } : exposed;
  for (const [route, kind] of Object.entries({
    tutorials: "tutorial", issues: "issue", discussions: "discussion", news: "news", servers: null,
  })) {
    test(`/${route} settles after one empty catalog request for ${role}`, async () => {
      const endpoint = kind ? posts : servers;
      const title = kind ? "暂时没有符合条件的内容。" : "没有找到服务器";
      const release = Promise.withResolvers<void>();
      const requests: string[] = [];
      let identityReads = 0;
      const { page, close } = await fixture.page(async ({ path }) => {
        if (path === "/api/v1/auth/me") {
          identityReads++;
          if (!signedIn) return { status: 401, error: "authentication required", headers: exposed };
          return { headers, data: {
            ...versions, id: "catalog01", username: role, email: "catalog@example.test", sessionMarker: "x".repeat(43),
            roleCodes: [role], permissionRules: role === "admin" ? [{ code: "*", allow: true, priority: 100 }] : [],
          } };
        }
        if (path === "/api/v1/site/presence") return { headers, data: { online: true } };
        if (path === "/api/v1/me/unread-summary") return { headers, data: { total: 0, messages: 0, notifications: 0 } };
        if (path === "/api/v1/realtime/events") return { headers, contentType: "text/event-stream", bytes: Buffer.from(": connected\n\n") };
        if (path === endpoint) {
          await release.promise;
          return { headers, data: kind ? { ...emptyPage, categories: [] } : emptyPage };
        }
      }, { role: signedIn ? role : "guest", locale: "zh-CN" });
      try {
        page.on("request", request => {
          const url = new URL(request.url());
          if (request.method() === "GET" && url.pathname === endpoint) requests.push(url.search);
        });
        await page.goto(fixture.origin + "/" + route);
        const skeletons = page.locator(kind ? "main .ui-skeleton.h-72" : "main .ui-skeleton.h-32");
        await skeletons.first().waitFor();
        assert.equal(await skeletons.count(), kind ? 6 : 4);
        await observeEmptyState(page, title);
        release.resolve();
        const empty = page.locator("main").getByRole("heading", { name: title, exact: true });
        await empty.waitFor();
        await page.waitForTimeout(1600);
        assert.equal(requests.length, 1, JSON.stringify([...new Set(requests)]));
        assert.equal(new URLSearchParams(requests[0]).get("kind"), kind);
        assert.equal(identityReads, 1);
        assert.deepEqual(await page.evaluate(() => Reflect.get(window, "catalogStates")), ["empty"]);
        assert.ok(await empty.isVisible());
        assert.equal(await page.locator("main .ui-skeleton").count(), 0);
        assert.equal(await page.locator('main header a[href^="/login"]').count(), signedIn ? 0 : 1);
        assert.equal(await page.locator(`main header a[href="/${route}/new"]`).count(), role === "admin" ? 1 : 0);
      } finally { release.resolve(); await close(); }
    });
  }
}

for (const [route, endpoint, title] of [
  ["tutorials", posts, "暂时没有符合条件的内容。"],
  ["servers", servers, "没有找到服务器"],
]) {
  test(`/${route} waits for the guest page when the first response revokes the session`, async () => {
    const first = Promise.withResolvers<void>();
    const guest = Promise.withResolvers<void>();
    let reads = 0;
    const { page, close } = await fixture.page(async ({ path }) => {
      if (path !== endpoint) return;
      reads++;
      await (reads === 1 ? first : guest).promise;
      return { headers: { ...exposed, "X-MCMods-Auth-State": "invalid" }, data: emptyPage };
    }, { role: "admin", locale: "zh-CN" });
    try {
      await page.goto(fixture.origin + "/" + route);
      const create = page.locator(`main header a[href="/${route}/new"]`);
      await create.waitFor();
      await observeEmptyState(page, title);
      first.resolve();
      await page.locator('main header a[href^="/login"]').waitFor();
      await page.locator("main .ui-skeleton").first().waitFor();
      assert.deepEqual(await page.evaluate(() => Reflect.get(window, "catalogStates")), []);
      guest.resolve();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      await page.waitForTimeout(1600);
      assert.equal(reads, 2, "one read per session");
      assert.equal(await create.count(), 0);
      assert.deepEqual(await page.evaluate(() => Reflect.get(window, "catalogStates")), ["empty"]);
    } finally { first.resolve(); guest.resolve(); await close(); }
  });

  test(`/${route} keeps an incomplete page retryable until a valid empty page arrives`, async () => {
    let reads = 0;
    const { page, close } = await fixture.page(({ path }) => {
      if (path !== endpoint) return;
      reads++;
      if (reads === 1) return { status: 204, bytes: Buffer.alloc(0) };
      return { data: emptyPage };
    }, { role: "guest", locale: "zh-CN" });
    try {
      await page.goto(fixture.origin + "/" + route);
      const main = page.locator("main");
      const retry = main.getByRole("button", { name: "重试", exact: true });
      await retry.waitFor();
      assert.equal(reads, 1);
      assert.equal(await main.locator(".ui-skeleton").count(), 0);
      assert.equal(await main.getByText(title, { exact: true }).count(), 0);
      await retry.press("Enter");
      await main.getByRole("heading", { name: title, exact: true }).waitFor();
      assert.equal(reads, 2);
      assert.equal(await retry.count(), 0);
    } finally { await close(); }
  });
}

test("community cursor navigation and saved preferences issue one read per page", async () => {
  const reads: string[] = [];
  const { page, close } = await fixture.page(({ path, url }) => {
    if (path === "/api/v1/catalog/resource-presentations") return { data: { items: [] } };
    if (path !== posts) return;
    const params = url.searchParams;
    const cursor = params.get("cursor") ?? "";
    reads.push([params.get("kind"), params.get("limit"), params.get("sort"), cursor].join("/"));
    return { data: { ...emptyPage, hasMore: !cursor, nextCursor: cursor ? "" : "next-page" } };
  }, { role: "guest", locale: "zh-CN" });
  try {
    await page.goto(fixture.origin + "/tutorials?version=1.21.1&project=mod%3Aexample");
    await page.locator("main").getByRole("button", { name: "下一页" }).click();
    const current = (number: number) => page.getByText(`第 ${number} 页`, { exact: true }).waitFor();
    await current(2);
    assert.equal(new URL(page.url()).searchParams.get("page"), "2");
    await page.goBack();
    await current(1);
    await page.goForward();
    await current(2);
    assert.deepEqual(reads, ["tutorial/20/published/", "tutorial/20/published/next-page",
      "tutorial/20/published/", "tutorial/20/published/next-page"]);

    await page.evaluate(() => localStorage.setItem("mcmods-community-news-catalog-preferences",
      JSON.stringify({ sort: "updated", pageSize: 40 })));
    const link = page.locator('.desktop-nav a[href="/news"]');
    const scroll = page.getByRole("button", { name: "向右滚动导航栏" });
    while (!await link.isVisible() && await scroll.isEnabled()) await scroll.click();
    await link.click();
    await page.waitForURL(fixture.origin + "/news");
    await current(1);
    assert.deepEqual(reads.slice(4), ["news/40/updated/"]);
  } finally { await close(); }
});
