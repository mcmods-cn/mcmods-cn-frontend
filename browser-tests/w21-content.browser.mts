import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
async function fits(page: Page) {
  const result = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    viewport: visualViewport?.width,
    scroll: document.documentElement.scrollWidth,
    sources: [...document.querySelectorAll("main *")]
      .filter((el) => el.getBoundingClientRect().right > 391)
      .slice(0, 3)
      .map((el) => el.outerHTML.slice(0, 95)),
  }));
  assert.equal(result.width, 390);
  assert.equal(result.viewport, 390, JSON.stringify(result));
  assert(result.scroll <= result.width, JSON.stringify(result));
}

before(() => fixture.start());
after(() => fixture.close());
const stamp = "2026-12-01T00:00:00Z";
const support: APIHandler = ({ path }) => {
  if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
  if (path.endsWith("/markdown/config")) return { data: {} };
  if (path.endsWith("/minecraft/versions"))
    return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
  if (path.endsWith("/users/me/drafts")) return { data: { items: [], id: "draft0001", version: 1, updatedAt: stamp } };
  if (path.startsWith("/api/v1/review-locks/")) return { data: { locked: false } };
  if (path.startsWith("/api/v1/comment-targets/"))
    return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
};
test("M-665 M-1331 M-1484 M-1670 comparison waits for valid subjects and searches translated permission text on phones", async () => {
  const ready = Promise.withResolvers<void>();
  const options = [
    { kind: "me", code: "me", name: "Viewer" },
    { kind: "role", code: "reviewer", name: "Reviewer" },
  ];
  const subject = (index: number) => ({ ...options[index], groups: [], permissions: [] });
  const permission = { source: "reviewer", priority: 10, code: "permission." + "long".repeat(30) };
  const { page, close } = await fixture.page(async (req) => {
    if (req.path.endsWith("/compare/options")) {
      await ready.promise;
      return { data: options };
    }
    if (req.path.endsWith("/permissions/compare")) {
      assert.equal(req.method, "POST");
      return {
        data: {
          left: subject(0),
          right: subject(1),
          rows: [
            {
              code: permission.code,
              name: "权限",
              description: "功能",
              translations: { "en-US": { name: "Review translate", description: "Moderate changes" } },
              leftEffective: { ...permission, allow: true },
              rightEffective: { ...permission, allow: false },
              leftAllowed: true,
              rightAllowed: false,
              leftValue: 0,
            },
          ],
        },
      };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/permissions/compare");
    const swap = page.getByRole("button", { name: "Swap sides" });
    await swap.waitFor();
    assert(await swap.isDisabled());
    ready.resolve();
    const search = page.locator('main input[type="search"]');
    await search.fill("moderate changes");
    await page.getByText("Review translate", { exact: true }).first().waitFor();
    assert(await swap.isEnabled());
    const visible = await page.locator("main").innerText();
    assert.match(visible, /Allowed/);
    assert.match(visible, /Denied/);
    assert(!/\b(true|false)\b/.test(visible));
    await fits(page);
  } finally {
    ready.resolve();
    await close();
  }
});
test("M-918 M-1388 authors restore URL filters and load independent work pages with canonical URLs", async () => {
  const creator = {
    kind: "author",
    name: "𠮷 Creator",
    publicId: "author001",
    workCount: 2,
    reviewStatus: "approved",
    avatarUrl: "",
  };
  const work = {
    uniqueId: "plugin001",
    siteId: "sample",
    type: "plugin",
    url: "/plugins/sample",
    primaryName: "Initial work",
    summary: "Example",
  };
  const { page, close } = await fixture.page((req) => {
    if (req.path === "/api/v1/creators")
      return { data: { items: [creator], hasMore: false, nextCursor: "", counts: { author: 1, team: 0 } } };
    if (req.path === "/api/v1/creators/author001") {
      const more = req.url.searchParams.get("worksOffset") === "1";
      assert.equal(req.url.searchParams.get("limit"), "24");
      return {
        data: {
          creator,
          works: more
            ? [{ ...work, uniqueId: "plugin002", url: "/maps/second", type: "map", primaryName: "Second work" }]
            : [work],
          worksHasMore: !more,
          links: [],
          descriptionMarkdown: "",
          members: [],
          teams: [],
          collaborators: [],
          collaboratorsHasMore: false,
        },
      };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/authors?q=Creator&kind=author&sort=name&order=asc");
    const card = page.locator("#card-author001");
    await card.waitFor();
    assert.match(await card.innerText(), /^𠮷/);
    assert.equal(await page.locator("main input[type=search]").inputValue(), "Creator");
    await card.click();
    await page.locator('main a[href="/plugins/sample"]').waitFor();
    await page.getByRole("button", { name: /Load more authors/ }).click();
    await page.locator('main a[href="/maps/second"]').waitFor();
    assert.equal(await page.locator('main a[href="/plugins/sample"]').count(), 1);
    await fits(page);
    const back = page.locator('main a[href*="#card-author001"]');
    await back.click();
    await card.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("kind"), "author");
  } finally {
    await close();
  }
});
test("M-713 Enter in the role form creates only a role, with no implicit membership write", async () => {
  const writes: string[] = [];
  const { page, close } = await fixture.page((req) => {
    if (req.method !== "GET" && req.path.includes("creator")) writes.push(req.path);
    if (req.path === "/api/v1/creators/team00001")
      return {
        data: {
          creator: { kind: "team", name: "Team", publicId: "team00001" },
          canManageMembers: true,
          canCreateRoles: true,
          membersVersion: "one",
          managedMembers: [],
          members: [],
        },
      };
    if (req.path === "/api/v1/creator-roles")
      return { data: req.method === "GET" ? { items: [] } : { id: "role00001", code: "tester", name: "Tester" } };
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/teams/team00001/members");
    const role = page.getByRole("textbox", { name: "Create a custom role" });
    await role.fill("Tester");
    const reply = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("creator-roles"));
    await role.press("Enter");
    await reply;
    assert.deepEqual(writes, ["/api/v1/creator-roles"]);
    await fits(page);
  } finally {
    await close();
  }
});
test("M-1092 M-746 M-805 addon view changes retain parent facets, import URL is validated again before navigation", async () => {
  let parents = 0,
    checks = 0;
  const delayed = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async (req) => {
    if (req.path.endsWith("/facets/parents")) {
      parents++;
      return { data: { items: [{ key: "mod:parent001", label: "Parent mod" }], selectedItems: [], nextCursor: "", hasMore: false } };
    }
    if (req.path.endsWith("/content-projects/addon")) return { data: { items: [], total: 0 } };
    if (req.path.endsWith("/mod-imports/providers")) {
      checks++;
      await delayed.promise;
      return { data: { modrinth: { enabled: true, configured: true } } };
    }
    if (req.path.endsWith("/content-project-imports/addon"))
      return { data: { id: "job000001", status: "failed", error: "Stop here" } };
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/addons");
    const checkParent = async () => {
      await page.getByRole("button", { name: "Filters (0)", exact: true }).click();
      const drawer = page.getByRole("dialog");
      await drawer.getByRole("checkbox", { name: "Parent mod", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      assert.equal(parents, 1);
    };
    await checkParent();
    const views = page.getByRole("group", { name: "View", exact: true });
    await views.getByRole("button", { name: "Grid", pressed: false }).click();
    await page.waitForURL(/view=grid/);
    await views.getByRole("button", { name: "Grid", pressed: true }).waitFor();
    await checkParent();
    await page.getByRole("button", { name: "Add Addon", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const provider = dialog.getByRole("button", { name: /Modrinth/ });
    await provider.waitFor();
    assert(await provider.isDisabled());
    delayed.resolve();
    await provider.click();
    await dialog.locator("input").fill("https://modrinth.com/mod/real?secret=private#detail");
    await dialog.getByRole("button", { name: "Fetch project data" }).click();
    await page.waitForURL(/addons\/new/);
    assert.equal(checks, 2);
    assert.equal(new URL(page.url()).searchParams.get("url"), "https://modrinth.com/mod/real");
    assert.equal(parents, 1);
  } finally {
    delayed.resolve();
    await close();
  }
});
test("M-1090 M-1495 M-1684 M-1687 history retains its prior page, restores focus and loads detail only after return", async () => {
  let detail = 0;
  const pending = Promise.withResolvers<void>();
  const long = "revision" + "s".repeat(136);
  const { page, close } = await fixture.page(async (req) => {
    if (req.path.endsWith("/changelogs/chlog0001/history")) {
      const more = req.url.searchParams.has("cursor");
      if (more) await pending.promise;
      return {
        data: {
          items: [
            {
              id: more ? "second-page" : long,
              origin: "user",
              version: more ? 2 : 1,
              status: "approved",
              current: true,
              createdAt: stamp,
            },
          ],
          hasMore: !more,
          nextCursor: more ? "" : "more",
        },
      };
    }
    if (req.path.endsWith("/changelogs/chlog0001")) {
      detail++;
      return {
        data: {
          target: { url: "/plugins/sample", name: "Sample" },
          item: {
            id: "chlog0001",
            projectVersion: "1.0",
            eventAt: stamp,
            minecraftVersions: ["1.21"],
            category: { name: "旧名称", defaultLocale: "zh-CN", names: { "en-US": "English tag" } },
            localizations: [{ locale: "en-US", bodyMarkdown: "English body" }],
          },
        },
      };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/changelogs/chlog0001/history");
    const summary = page.locator("main summary").filter({ hasText: "revision" });
    await summary.click();
    await page.getByText(long, { exact: true }).waitFor();
    assert.equal(detail, 0);
    await fits(page);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    assert(await summary.isVisible());
    pending.resolve();
    await page.locator("main h1:focus").waitFor();
    await page.locator('main header a[href="/changelogs/chlog0001"]').click();
    await page.getByText("English tag", { exact: true }).waitFor();
    await page.getByText("English body", { exact: true }).waitFor();
    assert.equal(detail, 1);
  } finally {
    pending.resolve();
    await close();
  }
});

test("M-1390 M-1391 M-711 M-1649 explicit imports preserve same-type URLs, support undo and leave profile validation independent", async () => {
  const release = Promise.withResolvers<void>();
  const writes: Array<{ name: string; links: Array<{ url: string }> }> = [];
  const { page, close } = await fixture.page(async (req) => {
    if (req.path === "/api/v1/creator-imports")
      return {
        data: {
          name: "Remote user",
          avatarUrl: "",
          members: [],
          links: [{ type: "other", url: "https://remote.example.test", label: "Imported" }],
        },
      };
    if (req.path === "/api/v1/creators" && req.method === "POST") {
      writes.push(JSON.parse(req.body));
      await release.promise;
      return { status: 503, error: "End of profile test" };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/authors/new");
    const name = page.locator("form input[required][maxlength='160']");
    await name.fill("Original user");
    const create = page.getByRole("button", { name: "Create", exact: true });
    const url = page.locator("#creator-link-0-url");
    if (!(await url.count())) await page.getByRole("button", { name: /^\+ Add$/ }).click();
    await page.locator("#creator-link-0-type").fill("other");
    await create.click();
    await page
      .getByRole("alert")
      .filter({ hasText: /Check the link type/ })
      .waitFor();
    assert.equal(writes.length, 0);
    assert(await url.evaluate((el) => document.activeElement === el));
    await url.fill("https://local.example.test");
    const external = page.getByLabel("Import from an external site", { exact: true });
    await external.fill("https://modrinth.com/user/sample");
    await page.getByRole("button", { name: "Load profile" }).click();
    const remote = page.getByRole("checkbox", { name: /remote\.example/ });
    await remote.waitFor();
    assert(!(await remote.isChecked()));
    assert.equal(await name.inputValue(), "Original user");
    assert.equal(await url.inputValue(), "https://local.example.test");
    await remote.check();
    await page.getByRole("checkbox", { name: /Remote user/ }).check();
    await page.getByRole("button", { name: "Import selected changes" }).click();
    assert.equal(await name.inputValue(), "Remote user");
    assert.equal(await page.locator("#creator-link-1-url").inputValue(), "https://remote.example.test");
    assert.equal(await url.inputValue(), "https://local.example.test");
    await page.getByRole("button", { name: "Undo import" }).click();
    assert.equal(await page.locator("#creator-link-1-url").count(), 0);
    assert.equal(await name.inputValue(), "Original user");
    await external.fill("invalid!");
    await create.click();
    await page.locator('form[aria-busy="true"]').waitFor();
    assert.equal(await page.locator('main a[aria-disabled="true"][tabindex="-1"]').count(), 2);
    await fits(page);
    release.resolve();
    await page.getByText("End of profile test", { exact: true }).first().waitFor();
    assert.deepEqual(
      writes.map((w) => [w.name, ...w.links.map((l) => l.url)]),
      [["Original user", "https://local.example.test"]],
    );
  } finally {
    release.resolve();
    await close();
  }
});

test("M-1392 team membership 409 needs a choice per role and retries against the latest roster without revoked members", async () => {
  const writes: Array<{ membersVersion: string; members: Array<{ title: string }> }> = [];
  const role = { id: "role00001", code: "dev", name: "Development", translations: {}, description: "" };
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/creator-roles")) return { data: { items: [role] } };
    if (req.path === "/api/v1/creators/team00001/members") {
      assert.equal(req.method, "PUT");
      writes.push(JSON.parse(req.body));
      return writes.length === 1
        ? { status: 409, code: "TEAM_MEMBERS_CHANGED", error: "Changed roster" }
        : { data: { membersVersion: "third" } };
    }
    if (req.path === "/api/v1/creators/team00001") {
      const title = writes.length ? "Remote title" : "Original title";
      return {
        data: {
          creator: { kind: "team", name: "Team", publicId: "team00001" },
          canManageMembers: true,
          membersVersion: writes.length ? "second" : "first",
          managedMembers: [
            { creatorId: "author001", roleId: role.id, title, status: "approved", displayOrder: 0 },
            { creatorId: "author002", roleId: role.id, title: "Retired", status: "revoked", displayOrder: 1 },
          ],
          members: [{ creatorId: "author001", name: "Author", role, title }],
        },
      };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/teams/team00001/members");
    const field = page.getByPlaceholder("Custom title (optional)");
    await field.fill("Local title");
    const leave = page.waitForEvent("dialog");
    page.once("dialog", dialog => dialog.dismiss());
    await page.locator('main a[href="/teams/team00001"]').last().click();
    assert.equal((await leave).type(), "confirm");
    assert.equal(await field.inputValue(), "Local title");
    assert.equal(writes.length, 0);
    const save = page.getByRole("button", { name: "Save members" });
    await save.click();
    const apply = page.getByRole("button", { name: "Apply my edits" });
    await apply.waitFor();
    assert(await apply.isDisabled());
    assert(await save.isDisabled());
    const comparison = page.getByRole("alert").filter({ hasText: "Original title" });
    assert.match(await comparison.innerText(), /Remote title/);
    await comparison.getByRole("radio", { name: /Local title/ }).check();
    await apply.click();
    const response = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/members"));
    await save.click();
    await response;
    assert.deepEqual(
      writes.map((w) => [w.membersVersion, ...w.members.map((m) => m.title)]),
      [
        ["first", "Local title"],
        ["second", "Local title"],
      ],
    );
    await fits(page);
  } finally {
    await close();
  }
});
