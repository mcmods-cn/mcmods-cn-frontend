import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { contrast } from "./contrast.mts";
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
const project = {
  ...{
    projectType: "plugin",
    siteId: "sample",
    defaultLocale: "en-US",
    abbreviation: "",
    localizations: [
      { locale: "en-US", name: "My plugin", summary: "English summary", bodyMarkdown: "English content" },
    ],
    minecraftVersions: ["1.21"],
    loaders: ["paper"],
    categories: [],
    features: [],
    resolution: "",
    performance: "",
    mapSize: "",
    officialStatus: "development",
    sourceStatus: "unknown",
    license: "Custom",
    curseforgeProjectId: "",
    modrinthProjectId: "",
    iconUrl: "",
    searchKeywords: [],
    submissionMethod: "manual",
    authors: [],
    links: [{ type: "official", url: "https://example.test/", note: "" }],
    galleryImages: [],
    parentProjects: [],
  },
  id: "plugin001",
  primaryName: "My plugin",
  canEdit: false,
  reviewStatus: "approved",
  publishedRevisionId: "pub000001",
  updatedAt: "2026-12-01T00:00:00Z",
};
const files = "/api/v1/projects/plugin/plugin001/files";
const endpoint = "/api/v1/content-projects/plugin/sample";
const stamp = "2026-12-01T00:00:00Z";
const filename = "sample-" + "long".repeat(48) + ".jar";
const reads: string[] = [];
function filePage(source: string, index: number) {
  const internal = source === "internal",
    found = index >= 4;
  const versions = found ? ["older"] : ["1.21"],
    loaders = ["fabric", "paper"];
  const items = internal
    ? [
        {
          id: "file0000" + index,
          displayName: "Sample download",
          fileName: found ? filename : "current.jar",
          gameVersions: versions,
          loaders,
          releaseChannel: "release",
          versionName: "Release",
          source,
          publishedAt: stamp,
          sizeBytes: 40,
          downloadCount: 2,
          scanStatus: "clean",
        },
      ]
    : [];
  return {
    items,
    hasMore: internal && !found,
    nextCursor: internal && !found ? "p" + (index + 1) : "",
    versions,
    loaders,
    source,
    limit: 20,
    canUpload: false,
    warnings: {},
    providers: {},
  };
}
before(() =>
  fixture.start(({ path, url, headers, method }) => {
    if (path === files) {
      assert.equal(method, "GET");
      assert.equal(headers.cookie, undefined);
      assert.equal(headers.authorization, undefined);
      const q = url.searchParams;
      assert.equal(q.get("limit"), "20");
      assert(!q.has("loader") && !q.has("version"));
      const source = q.get("source")!;
      const cursor = q.get("cursor") || "p0";
      reads.push(source + ":" + cursor);
      return { data: filePage(source, Number(cursor.slice(1))) };
    }
    if (path === endpoint) return { data: project };
    if (path === "/api/v1/content-projects/addon/sample") {
      assert.equal(method, "GET");
      return { data: { ...project, projectType: "addon" } };
    }
    if (path === "/api/v1/site/config") return { data: {} };
    if (path.startsWith("/api/v1/changelogs/") || path.startsWith("/api/v1/creators/"))
      return { status: 404, error: "No public preview" };
  }),
);
after(() => fixture.close());
const support: APIHandler = ({ path, url }) => {
  if (path === endpoint || path === endpoint + "/editor") return { data: project };
  if (path === files) return { data: filePage(url.searchParams.get("source")!, 0) };
  if (path.endsWith("/auth/me"))
    return {
      data: {
        id: "waveuser1",
        username: "Viewer",
        roleCodes: [],
        permissionVersion: 1,
        rbacVersion: 1,
        permissionRules: [{ code: "project.editor.apply", priority: 100, allow: true }],
      },
    };
  if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
  if (path.endsWith("/markdown/config")) return { data: {} };
  if (path.endsWith("/minecraft/versions"))
    return { data: { versions: [{ code: "1.21", type: "release" }, { code: "older", type: "release" }], loaders: [] } };
  if (path.endsWith("/creator-roles") || path.endsWith("/users/me/drafts"))
    return { data: { items: [], id: "draft0001", version: 1, updatedAt: stamp } };
  if (path.endsWith("/plugin001/follow")) return { data: { followed: false, notificationsEnabled: false } };
  if (path.startsWith("/api/v1/review-locks/")) return { data: { locked: false } };
  if (path.startsWith("/api/v1/content-metrics/") || path.startsWith("/api/v1/ratings/"))
    return { status: 404, error: "No data" };
  if (path.startsWith("/api/v1/comment-targets/"))
    return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
};
test("M-207 M-742 M-1529 real Next server filter walks sparse pages without credentials or false empty state", async () => {
  const { page, close } = await fixture.page(support, mobile);
  try {
    await page.goto(fixture.origin + "/plugins/sample?tab=downloads");
    await page.getByText("current.jar", { exact: true }).waitFor();
    const form = page.getByRole("form", { name: "Project files" });
    await form.getByRole("button", { name: /Minecraft version/ }).click();
    await page.locator('dialog [data-version="older"]').click();
    await form.locator('button[name="loader"]').click();
    await form.getByRole("option", { name: "paper", exact: true }).click();
    const first = page.waitForResponse(
      (r) => r.url().includes("/api/project-files?") && r.url().includes("source=internal"),
    );
    await form.locator("button[type=submit]").click();
    const response = await first;
    assert.equal(response.status(), 200);
    const data = (await response.json()).data;
    assert.equal(data.hasMore, true);
    assert.deepEqual(data.items, []);
    await page.getByText(/More files remain to search/).waitFor();
    assert.equal(await page.getByText(/No downloadable files/).count(), 0);
    const stale = new URL(response.url());
    stale.searchParams.set("loader", "fabric");
    stale.searchParams.set("cursor", data.nextCursor);
    assert.equal((await page.request.get(stale.href)).status(), 400);
    await page.getByRole("button", { name: "Load more files" }).click();
    await page.getByRole("heading", { name: "paper older" }).waitFor();
    await page.getByText(filename, { exact: true }).waitFor();
    assert.deepEqual(
      reads.filter((x) => x.startsWith("internal:")),
      ["internal:p0", "internal:p1", "internal:p2", "internal:p3", "internal:p4"],
    );
    await fits(page);
  } finally {
    await close();
  }
});
test("M-359 M-1414 pending receipt prevents duplicate proof forms, rejected material can be reused and a 409 refreshes ownership", async () => {
  let state = "pending",
    writes = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/editor-applications/application001")) {
      assert.equal(req.method, "PATCH");
      const input = JSON.parse(req.body);
      assert.equal(input.revision, "r1");
      if (input.action === "correct") {
        assert.equal(input.proofMarkdown, "Correction");
        assert.deepEqual(input.attachmentIds, ["file00001"]);
      } else {
        assert.equal(input.action, "withdraw");
        state = "withdrawn";
      }
      return { data: { id: "application001", status: state } };
    }
    if (!req.path.endsWith("/editor-applications")) return support(req);
    if (req.method === "GET") {
      assert.equal(req.url.searchParams.get("limit"), "1");
      return {
        data: {
          hasMore: false,
          nextCursor: "",
          items: [
            {
              id: state === "pending" ? "application001" : "application002",
              revision: "r1",
              status: state,
              createdAt: stamp,
              proofMarkdown: "Previous evidence",
              reviewNote: state === "rejected" ? "Need evidence" : "",
              attachmentCount: 1,
              attachments: [{ id: "file00001", originalName: "evidence.txt", sizeBytes: 30 }],
            },
          ],
        },
      };
    }
    assert.equal(req.method, "POST");
    assert.deepEqual(JSON.parse(req.body), { proofMarkdown: "Revised evidence", attachmentIds: ["file00001"] });
    writes++;
    state = "pending";
    return { status: 409, error: "Already pending" };
  }, mobile);
  try {
    await page.goto(fixture.origin + "/plugins/sample");
    const open = page.getByRole("button", { name: "Apply to become this project's editor", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/Pending review.*application001/).waitFor();
    assert.equal(await dialog.locator("textarea").count(), 0);
    assert.equal(writes, 0);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Tab");
      assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
    }
    await fits(page);
    state = "rejected";
    await dialog.getByRole("button", { name: "Refresh" }).click();
    await dialog.getByText(/Need evidence/).waitFor();
    await dialog.getByRole("button", { name: "Reuse evidence" }).click();
    await page.waitForFunction(
      () =>
        document.querySelector("dialog textarea")?.matches(":enabled") &&
        (document.querySelector("dialog textarea") as HTMLTextAreaElement).value === "Previous evidence",
    );
    await dialog.locator("textarea").fill("Revised evidence");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await open.click();
    await dialog.locator("textarea").waitFor();
    assert.equal(await dialog.locator("textarea").inputValue(), "Revised evidence");
    await dialog.locator("button[type=submit]").click();
    await dialog.getByText(/Pending review.*application001/).waitFor();
    assert.equal(writes, 1);
    await dialog.getByRole("button", { name: "Correct evidence" }).click();
    await dialog.locator("textarea").fill("Correction");
    await dialog.locator("button[type=submit]").click();
    await dialog.getByRole("status").filter({ hasText: "application001" }).waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await open.click();
    page.once("dialog", prompt => void prompt.accept());
    await dialog.getByRole("button", { name: "Withdraw request" }).click();
    await dialog.getByText(/Withdrawn.*application002/).waitFor();
  } finally {
    await close();
  }
});
test("M-208 M-1418 phone editor focuses a hidden incomplete translation and omits it when cleared", async () => {
  const writes: string[][] = [];
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/auth/me")) return undefined;
    if (req.path === endpoint + "/editor") return { data: { ...project, canEdit: true } };
    if (req.path === endpoint && req.method === "PUT") {
      const { snapshot } = JSON.parse(req.body);
      writes.push(snapshot.localizations.map((item: { locale: string }) => item.locale));
      assert.equal("canEdit" in snapshot, false);
      assert.equal("reviewStatus" in snapshot, false);
      return { status: 400, error: "End of test" };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/plugins/sample/edit");
    const name = page.locator('[data-field="name"]'),
      summary = page.locator('[data-field="summary"]');
    await name.waitFor();
    const english = page.getByRole("tab", { name: /^English/ });
    const chinese = page.getByRole("tab", { name: /^简体中文/ });
    await chinese.click();
    assert.equal(await name.inputValue(), "");
    await summary.fill("Only a summary");
    await english.click();
    const submit = page.locator('main form button[type="submit"]').filter({ hasText: "Save" }).first();
    await submit.click();
    await page.locator('[data-field="name"]:focus').waitFor();
    assert((await contrast(page.locator("main form ul[role=alert] button").first())).ratio >= 4.5);
    assert.equal(await summary.inputValue(), "Only a summary");
    assert.equal(writes.length, 0);
    await summary.fill("");
    await english.click();
    assert.equal(await name.inputValue(), "My plugin");
    await fits(page);
    const response = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith(endpoint));
    await submit.click();
    await response;
    assert.deepEqual(writes, [["en-US"]]);
  } finally {
    await close();
  }
});

test("M-1089 M-1410 M-1411 M-740 M-741 M-1412 M-1528 a tag draft keeps both languages and the exact instant, then returns to a persistent receipt and a deep version", async () => {
  const target = { type: "plugin", id: project.id, name: "Example", url: "/plugins/sample", canEdit: true };
  const instant = "2026-12-01T03:42:57.423162Z";
  const entry = {
    id: "entry0001",
    eventAt: instant,
    minecraftVersions: ["1.21"],
    projectVersion: "Release",
    bodyExcerpt: "English",
    defaultLocale: "en-US",
    publishedRevisionId: "version01",
    localizations: [
      { locale: "en-US", bodyMarkdown: "English" },
      { locale: "zh-CN", bodyMarkdown: "中文" },
    ],
  };
  const reads: string[] = [];
  let writes = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/auth/me")) return undefined;
    if (req.path === "/api/v1/changelogs/entry0001") {
      if (req.method === "GET") return { data: { target, item: entry } };
      assert.equal(req.method, "PUT");
      const input = JSON.parse(req.body);
      assert.equal(input.eventAt, instant);
      assert.equal(input.newCategory.defaultLocale, "zh-CN");
      assert.equal(input.newCategory.localizations.length, 2);
      assert.deepEqual(input.newCategory.localizations.map((row: { name: string }) => row.name).sort(), [
        "English tag",
        "中文分类",
      ]);
      assert(!("categoryId" in input));
      writes++;
      return { data: { id: entry.id, reviewStatus: "pending", changeRequestId: "request01" } };
    }
    if (req.path === "/api/v1/changelogs/categories")
      return { data: { target, categories: [], hasMore: false, nextCursor: "" } };
    if (req.path === "/api/v1/changelogs") {
      const cursor = req.url.searchParams.get("cursor") || "";
      reads.push(cursor);
      const next = {
        ...entry,
        id: "entry0002",
        minecraftVersions: ["1.16.5"],
        projectVersion: "Long" + "release".repeat(15),
        bodyExcerpt: "Previous version",
      };
      return {
        data: {
          target,
          items: [{ ...(cursor ? next : entry), createdById: "author001", createdByName: "Tester" }],
          categories: [],
          hasMore: !cursor,
          nextCursor: cursor ? "" : "later",
          limit: 20,
        },
      };
    }
    if (req.path.endsWith("/plugin001/automation")) return { data: { settings: [], sources: [] } };
    if (req.path.includes("/users/me/drafts/")) return { data: { status: "completed" } };
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/changelogs/entry0001/edit");
    const create = page.getByRole("button", { name: "Create tag", exact: true });
    await create.click();
    await page.locator("#log-newCategory").fill("English tag");
    await page.getByRole("button", { name: "Group by Minecraft version" }).click();
    await create.click();
    assert.equal(await page.locator("#log-newCategory").inputValue(), "English tag");
    await page.locator("#log-defaultLocale").selectOption("zh-CN");
    const submit = page.locator("main").getByRole("button", { name: "Submit", exact: true });
    await submit.click();
    await page.locator("#log-newCategory:focus").waitFor();
    assert.equal(writes, 0);
    await page.locator("#log-newCategory").fill("中文分类");
    assert.deepEqual(reads, []);
    await submit.click();
    await page.getByText(/Submitted for review.*Request ID.*request01/).waitFor();
    assert.equal(writes, 1);
    await page.getByRole("button", { name: "Load more changelogs" }).click();
    await page.getByRole("button", { name: "1.16.5", exact: true }).click();
    await page.waitForURL(/changelogVersion=1.16.5/);
    await page.getByText("Previous version").waitFor();
    assert.deepEqual(reads, ["", "later"]);
    await fits(page);
  } finally {
    await close();
  }
});
test("M-206 M-738 same-kind conflicts prevent writes, and a changed binding after PUT prevents queuing", async () => {
  const base = "/api/v1/projects/plugin/plugin001/automation";
  let puts = 0,
    runs = 0,
    version = 1;
  const states = ["minecraft_versions", "changelog", "site_downloads"].map((updateKind) => ({
    updateKind,
    sourceType: "modrinth",
    enabled: false,
    interval: "never",
    updatedAt: stamp,
  }));
  const data = () => ({
    sources: [{ sourceType: "modrinth", externalProjectId: "project" + version }],
    settings: states,
  });
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/auth/me")) return undefined;
    if (req.path === base) {
      if (req.method === "PUT") {
        puts++;
        const saved = data();
        const items = JSON.parse(req.body).items;
        assert.deepEqual(items.map((item: {kind: string}) => item.kind), ["changelog"]);
        states[1].interval = items[0].interval;
        version++;
        return { data: saved };
      }
      return { data: data() };
    }
    if (req.path === base + "/runs") {
      runs++;
      return { data: { id: "run000001" } };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/plugins/sample");
    const panel = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: "Project auto updates", exact: true }) });
    const row = panel.locator("article").nth(1);
    const schedule = row.getByRole("combobox").nth(1);
    const enabled = row.getByRole("checkbox").first();
    await enabled.waitFor();
    assert(await enabled.isDisabled());
    const save = panel.getByRole("button", { name: "Save", exact: true });
    assert.ok(await save.isDisabled(), "persisted settings must not dispatch an empty batch");
    await schedule.selectOption("week");
    await enabled.check();
    await schedule.selectOption("never");
    assert(!(await enabled.isChecked()));
    assert(await enabled.isDisabled());
    await schedule.selectOption("week");
    states[1].updatedAt = "2026-12-02T00:00:00Z";
    const run = row.getByRole("button", { name: "Save and run" });
    await run.click();
    const conflict = panel.locator("section").filter({ hasText: "Published version" }).last();
    await conflict.waitFor();
    assert.equal(puts, 0);
    assert.equal(runs, 0);
    await conflict.getByRole("button").first().click();
    await run.click();
    await panel.getByRole("alert").first().waitFor();
    assert.equal(puts, 1);
    assert.equal(runs, 0);
    await fits(page);
  } finally {
    await close();
  }
});

test("M-1413 M-743 deleting a later file preserves prior rows, replacement filenames respect manual edits", async () => {
  const reads: string[] = [];
  let deleted = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path === "/api/v1/my/manageable-file-projects") return { data: { items: [{
      projectId: "plugin001", slug: "sample", projectType: "plugin", reviewStatus: "approved",
      uploadPermission: "project.download.upload.plugin001",
    }], hasMore: false } };
    if (req.path === files + "/file00004" && req.method === "DELETE") {
      deleted++;
      return { data: { status: "deleted" } };
    }
    if (req.path === files) {
      const source = req.url.searchParams.get("source")!,
        cursor = req.url.searchParams.get("cursor") || "";
      if (source === "internal") reads.push(cursor);
      assert.equal(req.url.searchParams.get("manage"), "1");
      const result = filePage(source, cursor ? 4 : 0);
      return { data: { ...result, items: result.items.map(file => ({ ...file, status: "active" })), loaders: ["paper"], canUpload: true } };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/manage/files?project=sample");
    await page.getByRole("button", { name: "Load more files" }).click();
    const later = page.getByRole("checkbox", { name: filename, exact: true });
    const beforeDeletion = reads.slice();
    assert.equal(beforeDeletion.at(-1), "p1");
    await later.check();
    page.once("dialog", (alert) => alert.accept());
    await page.getByRole("button", { name: "Delete (1)" }).click();
    await later.waitFor({ state: "detached" });
    await page.getByText("current.jar", { exact: true }).waitFor();
    assert.equal(deleted, 1);
    assert.deepEqual(reads, beforeDeletion, "deleting a later file does not reread page one");
    await page.getByText("Upload an on-site release file", { exact: true }).waitFor();
    const input = page.locator("main input[type=file]");
    const name = page.getByRole("textbox", { name: "Display name" });
    for (const label of ["first", "second", "third"]) {
      if (label === "third") await name.fill("custom");
      await input.setInputFiles({
        name: label + ".jar",
        mimeType: "application/java-archive",
        buffer: Buffer.from("archive"),
      });
      assert.equal(await name.inputValue(), label === "third" ? "custom" : label);
    }
    assert.equal(await page.locator('input[name="loaders"]').inputValue(), "paper");
    assert.equal(await page.locator("[data-versions] button").getAttribute("title"), "1.21");
    await fits(page);
  } finally {
    await close();
  }
});
test("M-1082 M-714 M-715 M-1531 team insert limits parallel reads, retries only failures and gallery undo keeps file order", async () => {
  const teams = Array.from({ length: 5 }, (_, i) => ({
    publicId: "team0000" + i,
    name: "Squad " + i,
    kind: "team",
    avatarUrl: "",
    claimed: false,
  }));
  const wait = Promise.withResolvers<void>();
  const counts = new Map<string, number>();
  let offline = true;
  let active = 0,
    peak = 0,
    roles = 0;
  const { page, close } = await fixture.page(async (req) => {
    if (req.path.endsWith("/auth/me")) return undefined;
    if (req.path === endpoint + "/editor")
      return {
        data: {
          ...project,
          canEdit: true,
          galleryImages: [
            {
              fileId: "image0001",
              publicId: "asset0001",
              name: "Readable gallery.png",
              url: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
            },
          ],
        },
      };
    if (req.path.endsWith("/creator-roles")) {
      roles++;
      return offline ? { status: 500, error: "Unavailable" } : { data: { items: [] } };
    }
    if (req.path.endsWith("/creators")) return { data: { items: teams, hasMore: false, nextCursor: "" } };
    if (req.path.includes("/creators/team")) {
      assert.equal(req.url.searchParams.get("limit"), "1");
      const id = req.path.split("/").at(-1)!;
      counts.set(id, (counts.get(id) || 0) + 1);
      peak = Math.max(peak, ++active);
      await wait.promise;
      active--;
      if (id === "team00003" && counts.get(id) === 1) return { status: 500, error: "Temporary team read error" };
      return { data: { members: [], creator: teams.find((team) => team.publicId === id) } };
    }
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/plugins/sample/edit");
    const gallery = page.locator('[data-field="gallery"]');
    await gallery.getByRole("button", { name: "1. Readable gallery.png" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await gallery.getByRole("button", { name: "Delete" }).click();
    await gallery.getByRole("button", { name: /Undo removal/ }).click();
    await gallery.getByRole("button", { name: "1. Readable gallery.png" }).waitFor();
    const roleRetry = page.locator("main [role=alert]").getByRole("button", { name: "Retry" });
    await roleRetry.waitFor();
    const beforeRetry = roles;
    offline = false;
    await roleRetry.click();
    await page.getByRole("button", { name: /Add author/ }).click();
    const dialog = page.getByRole("dialog");
    for (const team of teams)
      await dialog
        .getByRole("button", { name: new RegExp(team.name) })
        .first()
        .click();
    await dialog.getByRole("button", { name: "Insert selected" }).click();
    assert(
      await dialog
        .getByRole("button", { name: /Squad 0/ })
        .first()
        .isDisabled(),
    );
    wait.resolve();
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(peak, 3);
    assert.equal(roles, beforeRetry + 1, "opening and closing the picker reuses the successful role read");
    assert.deepEqual(
      teams.map((t) => counts.get(t.publicId)),
      [1, 1, 1, 2, 1],
    );
    await fits(page);
  } finally {
    wait.resolve();
    await close();
  }
});

test("M-712 M-747 M-1179 M-1417 detail retains translated text, falls back per field and distinguishes team roles and links", async () => {
  const { page, close } = await fixture.page((req) => {
    if (req.path !== endpoint) return support(req);
    return {
      data: {
        ...project,
        defaultLocale: "zh-CN",
        localizations: [
          { locale: "zh-CN", name: "Sample", summary: "Original summary", bodyMarkdown: "Default introduction" },
          { locale: "en-US", name: "My plugin", summary: "Translated summary", bodyMarkdown: "  " },
        ],
        authors: [
          {
            creatorId: "team00001",
            kind: "team",
            name: "Studio",
            role: "Maintainer",
            roleId: "role00001",
            members: [
              { creatorId: "author001", name: "Member", roleId: "role00002", role: "Translation" },
              { creatorId: "author001", name: "Member", roleId: "role00003", role: "Development" },
            ],
          },
        ],
        links: [
          { type: "official", url: "https://primary.example.test/", note: "Main website" },
          { type: "official", url: "https://docs.example.test/", note: "Documentation site" },
        ],
      },
    };
  }, mobile);
  try {
    await page.goto(fixture.origin + "/plugins/sample");
    await page.getByText("Translated summary", { exact: true }).first().waitFor();
    await page.locator('main [lang="zh-CN"]').getByText("Default introduction", { exact: true }).first().waitFor();
    await page.locator('main a[href="/teams/team00001"]').filter({ hasText: "Studio" }).first().waitFor();
    const member = page.locator('main a[href="/authors/author001"]');
    assert.equal(await member.count(), 2);
    assert.match((await member.allInnerTexts()).join(" "), /Translation[\s\S]+Development/);
    for (const [host, note] of [
      ["primary", "Main website"],
      ["docs", "Documentation site"],
    ]) {
      const link = page.locator('main a[href="https://' + host + '.example.test/"]').filter({ hasText: note });
      assert((await link.innerText()).includes(host + ".example.test"));
    }
    await fits(page);
  } finally {
    await close();
  }
});

test("M-1093 M-1566 M-1689 catalog displays parent names, separate tag counts and a removable version mode", async () => {
  let facets = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/facets/parents")) {
      facets++;
      assert.equal(req.url.searchParams.get("selected"), "mod:parent001");
      return {
        data: {
          items: [],
          selectedItems: [{ key: "mod:parent001", label: "Selected parent" }],
          hasMore: false,
          nextCursor: "",
        },
      };
    }
    if (req.path.endsWith("/content-projects/addon"))
      return {
        data: {
          total: 1,
          items: [
            {
              ...project,
              projectType: "addon",
              categories: ["adventure", "magic", "storage", "worldgen", "utility"],
              features: [],
              minecraftVersions: ["1.21", "1.20", "1.19", "1.18", "1.17", "1.16"],
            },
          ],
        },
      };
    return support(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/addons?parent=mod%3Aparent001&version=1.21,1.20&versionMode=all");
    const card = page.locator('article[data-catalog-item="sample"]');
    await card.waitFor();
    await page.getByRole("button", { name: "Remove filter Selected parent", exact: true }).waitFor();
    const more = card.getByRole("button", { name: "+1", exact: true });
    await more.click();
    assert.equal(await card.locator("button[aria-expanded=true]").count(), 1);
    await card.locator("summary").filter({ hasText: "+1" }).click();
    assert.match(await card.innerText(), /1\.16/);
    await fits(page);
    const chips = page.getByRole("button", { name: /^Remove filter / });
    await chips.filter({ hasText: /^All/ }).click();
    await page.waitForURL((url) => !url.searchParams.has("versionMode"));
    await chips.filter({ hasText: /^Any/ }).waitFor();
    assert.equal(facets, 1);
    assert.equal(new URL(page.url()).searchParams.get("version"), "1.21,1.20");
  } finally {
    await close();
  }
});
