import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });

// Real production React and browser focus navigation; only API/provider
// responses are synthetic. These cases do not verify database persistence.
const editorAPI: APIHandler = ({ path, method }) => {
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [
    { code: "1.21", type: "release" }, { code: "1.21.1", type: "release" },
    { code: "24w01a", type: "snapshot" },
  ], loaders: [] } };
  if (path === "/api/v1/creator-roles") return { data: { items: [] } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/users/me/drafts") return { data: method === "POST" ? { updatedAt: "2026-10-02T01:00:00Z" } : { items: [] } };
};

test("FP072 Minecraft picker keeps keyboard focus modal and restores its trigger", { timeout: 30_000 }, async () => {
  for (const [locale, title, search, snapshots, confirm] of [
    ["en-US", "Select Minecraft versions", "Search versions", "Show snapshots", "Confirm"],
    ["zh-CN", "选择 Minecraft 版本", "搜索版本", "显示快照版本", "确定"],
  ]) {
    const browser = await fixture.page(editorAPI);
    try {
      const { page } = browser;
      await page.context().addCookies([{ name: "mcmods-ui-locale", value: locale, url: fixture.origin }]);
      if (locale === "zh-CN") await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${fixture.origin}/plugins/new`);
      const trigger = page.getByTitle(title, { exact: true });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      await dialog.waitFor();
      assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true);
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let index = 0; index < 12; index++) {
          await page.keyboard.press(key);
          assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true, "Tab must not reach the background form");
        }
      }
      const searchInput = dialog.getByRole("textbox", { name: search, exact: true });
      await searchInput.fill("1.21");
      const snapshotToggle = dialog.getByRole("button", { name: snapshots, exact: true });
      assert.equal(await snapshotToggle.getAttribute("aria-pressed"), "false");
      await snapshotToggle.click();
      assert.equal(await snapshotToggle.getAttribute("aria-pressed"), "true");
      await dialog.getByRole("button", { name: /^1\.21\s/ }).click();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
      assert.equal(await trigger.textContent().then(value => value?.includes(title)), true, "Cancel must discard pending selection");
      await page.keyboard.press("Enter");
      await dialog.waitFor();
      await dialog.getByRole("button", { name: /^1\.21\s/ }).click();
      await dialog.getByRole("button", { name: confirm, exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(await page.locator('button[aria-haspopup="dialog"]').filter({ hasText: "1.21" }).count(), 1);
      assert.equal(await page.locator('button[aria-haspopup="dialog"]').filter({ hasText: "1.21" }).evaluate(element => element === document.activeElement), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    } finally { await browser.close(); }
  }
});

test("FP074 mod catalog corrects an out of range URL page and re-fetches its results", { timeout: 30_000 }, async () => {
  const offsets: number[] = [];
  const record = {
    id: "fp074mod1", uniqueId: "fp074mod1", siteId: "fp074-mod", primaryName: "Recovered catalog result",
    secondaryName: "", abbreviation: "FP074", summary: "Synthetic catalog item", defaultLocale: "en-US",
    localizations: [], modIds: [], environment: "bothRequired", primaryCategory: "utility", compatibilities: [],
    officialStatus: "active", sourceStatus: "open", license: "MIT", curseforgeProjectId: "", modrinthProjectId: "",
    githubProjectPath: "", iconUrl: "", bodyMarkdown: "", searchKeywords: [], submissionMethod: "manual",
    reviewStatus: "approved", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
    tags: [], authors: [], links: [], relationshipGroups: [], galleryImages: [],
  };
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/mods") {
      const offset = Number(request.url.searchParams.get("offset"));
      offsets.push(offset);
      assert.equal(request.url.searchParams.get("q"), "recover");
      assert.equal(request.url.searchParams.get("sort"), "updated");
      assert.equal(request.url.searchParams.get("order"), "asc");
      return { data: { items: offset ? [] : [record], total: 10 } };
    }
    if (request.path === "/api/v1/users/me/favorites/summary") return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    return editorAPI(request);
  });
  try {
    await browser.page.goto(`${fixture.origin}/mods?q=recover&sort=updated&order=asc&page=999&size=20`);
    await browser.page.getByRole("heading", { name: "[FP074] Recovered catalog result", exact: true }).waitFor();
    const url = new URL(browser.page.url());
    assert.equal(url.searchParams.get("page"), "1");
    assert.equal(url.searchParams.get("q"), "recover");
    assert.equal(url.searchParams.get("sort"), "updated");
    assert.equal(url.searchParams.get("order"), "asc");
    assert.equal(url.searchParams.get("size"), "20");
    assert.equal(await browser.page.getByRole("searchbox", { name: "Keywords", exact: true }).inputValue(), "recover");
    assert(offsets.includes(19_960), "The initial request must use the original URL page");
    assert(offsets.includes(0), "Correcting the URL must issue a new request for the actual first page");
    const downloads = browser.page.getByRole("link", { name: "Downloads", exact: true });
    assert.equal(await downloads.getAttribute("href"), "/mods/fp074-mod?tab=downloads");
    await downloads.click();
    await browser.page.waitForURL(url => url.pathname === "/mods/fp074-mod" && url.searchParams.get("tab") === "downloads");
  } finally { await browser.close(); }
});

test("FP077 modpack catalog uses its own category vocabulary", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/modpacks") return { data: { total: 1, items: [{
      id: "fp077pack1", siteId: "fp077-pack", primaryName: "Vocabulary fixture pack", secondaryName: "",
      abbreviation: "FP077", summary: "Synthetic modpack", defaultLocale: "en-US", primaryCategory: "skyblock",
      packType: "native", packagingMethod: "other", environment: "bothRequired", compatibilities: [],
      tags: ["kitchen_sink", "chinese"], searchKeywords: [], authors: [], officialStatus: "active",
      sourceStatus: "open", license: "MIT", curseforgeProjectId: "", modrinthProjectId: "", iconUrl: "",
      bodyMarkdown: "", submissionMethod: "manual", reviewStatus: "approved", links: [], hasGallery: false,
      createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
    }] } };
    if (request.path === "/api/v1/users/me/favorites/summary") return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/modpacks`);
    const card = page.locator("article[data-catalog-item]").filter({ has: page.getByRole("heading", { name: "[FP077] Vocabulary fixture pack", exact: true }) });
    assert.equal(await card.locator("h3 a:visible").getAttribute("href"), "/modpacks/fp077-pack");
    await card.getByText("Skyblock", { exact: true }).waitFor();
    await card.getByText("Kitchen sink", { exact: true }).waitFor();
    await card.getByText("Chinese original", { exact: true }).waitFor();
    assert.equal(await card.getByText(/mods\.(tags|categories)\./).count(), 0);
    const downloads = browser.page.getByRole("link", { name: "Downloads", exact: true });
    assert.equal(await downloads.getAttribute("href"), "/modpacks/fp077-pack?tab=downloads");
    await downloads.click();
    await browser.page.waitForURL(url => url.pathname === "/modpacks/fp077-pack" && url.searchParams.get("tab") === "downloads");
  } finally { await browser.close(); }
});

test("FP084 GitHub-only automation preserves an empty compatibility source and retries failed reads", { timeout: 30_000 }, async () => {
  for (const failFirst of [false, true]) {
    let reads = 0;
    let allowRead = !failFirst;
    const writes: Array<{ items: Array<{ kind: string; sourceType: string }> }> = [];
    const projectId = "fp084p001";
    const base = `/api/v1/projects/plugin/${projectId}/automation`;
    const settings = [
      { updateKind: "minecraft_versions", sourceType: "", interval: "quarter", enabled: false, updatedAt: null },
      { updateKind: "changelog", sourceType: "github", interval: "never", enabled: false, updatedAt: null },
      { updateKind: "site_downloads", sourceType: "github", interval: "never", enabled: false, updatedAt: null },
    ];
    const browser = await fixture.page(request => {
      if (request.path === "/api/v1/content-projects/plugin/github-only") return { data: {
        id: projectId, projectType: "plugin", siteId: "github-only", primaryName: "GitHub-only fixture", abbreviation: "",
        defaultLocale: "en-US", localizations: [], summary: "Synthetic project", bodyMarkdown: "", reviewStatus: "approved",
        canEdit: true, minecraftVersions: [], loaders: [], categories: [], features: [], authors: [], links: [], galleryImages: [],
        parentProjects: [], license: "MIT", iconUrl: "",
      } };
      if (request.path === base && request.method === "GET") {
        reads++;
        if (!allowRead) return { status: 503, error: "Synthetic automation read failure" };
        return { data: { project: { id: projectId, type: "plugin", url: "/plugins/github-only" }, settings,
          sources: [{ sourceType: "github", externalProjectId: "fixture/project", externalProjectUrl: "https://github.com/fixture/project", verifiedAt: "2026-10-02T01:00:00Z" }],
        } };
      }
      if (request.path === base && request.method === "PUT") {
        const payload = JSON.parse(request.body) as { items: Array<{ kind: string; sourceType: string }> };
        writes.push(payload);
        if (payload.items.some(item => item.kind === "minecraft_versions" && item.sourceType === "github")) return { status: 400, error: "Invalid Minecraft compatibility source" };
        return { data: {} };
      }
      if (request.path === `${base}/runs`) return { data: { items: [] } };
      if (request.path === `/api/v1/projects/${projectId}/follow`) return { data: { followed: false, notificationsEnabled: false } };
      if (request.path === `/api/v1/review-locks/plugin/${projectId}`) return { data: { locked: false } };
      if (request.path === `/api/v1/ratings/plugin/${projectId}`) return { data: { dimensions: [], canRate: false, canViewReviews: false,
        ratingCount: 0, overallAverage: 0, heatScore: 0, heatComponents: {}, engagement: {},
      } };
      if (request.path === `/api/v1/content-metrics/${projectId}/view`) return { data: {} };
      if (request.path === `/api/v1/content-metrics/${projectId}`) return { data: { id: projectId, type: "plugin", createdAt: "2026-10-02T01:00:00Z",
        editCount: 0, directViews: 0, childViews: 0, totalViews: 0, recentEditors: [], editors: [], developers: [], tutorials: [], issues: [], news: [], discussions: [],
      } };
      if (request.path === `/api/v1/comment-targets/plugin/${projectId}/comments`) return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
      if (request.path === "/api/v1/anti-abuse/form-token") return { data: { token: "fp084form", fieldName: "contact_reference", expiresAt: "2099-10-02T01:00:00Z" } };
      return editorAPI(request);
    });
    try {
      const { page } = browser;
      await page.goto(`${fixture.origin}/plugins/github-only`);
      const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Project auto updates", exact: true }) });
      if (failFirst) {
        await panel.getByText("Synthetic automation read failure", { exact: true }).waitFor();
        const failedReads = reads;
        allowRead = true;
        await panel.getByRole("button", { name: "Retry", exact: true }).click();
        await panel.getByRole("button", { name: "Save", exact: true }).waitFor();
        assert(reads > failedReads, "Retry must make a new automation settings request");
      }
      const savedResponse = page.waitForResponse(response => new URL(response.url()).pathname === base && response.request().method() === "PUT");
      await panel.getByRole("button", { name: "Save", exact: true }).click();
      assert.equal((await savedResponse).status(), 200, "Saving a GitHub-only project must not submit GitHub as Minecraft compatibility source");
      await panel.getByText("Auto-update settings saved.", { exact: true }).waitFor();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].items.find(item => item.kind === "minecraft_versions")?.sourceType, "");
      assert.equal(writes[0].items.find(item => item.kind === "changelog")?.sourceType, "github");
      assert.equal(writes[0].items.find(item => item.kind === "site_downloads")?.sourceType, "github");
    } finally { await browser.close(); }
  }
});

test("Minecraft language selection keeps keyboard focus and search within the registration picker", { timeout: 30_000 }, async () => {
  let registrations = 0;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/register") { registrations++; return { status: 400, error: "Unexpected registration" }; }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/login`);
    await page.getByRole("button", { name: "Register", exact: true }).click();
    const trigger = page.locator("label").filter({ has: page.getByText("Primary content language", { exact: true }) }).getByRole("button");
    await trigger.click();
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Select the first content language", exact: true }) });
    const search = dialog.getByPlaceholder("Search language name or region");
    await search.fill("en_us"); await search.press("Enter");
    const option = dialog.getByRole("button", { name: "English (United States)", pressed: true, exact: true });
    await option.waitFor();
    assert.equal(await page.getByText("Username must be 1 to 32 characters.", { exact: true }).count(), 0);
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await close.focus(); await page.keyboard.press("Shift+Tab");
    assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
    assert.equal(await page.getByText("Username must be 1 to 32 characters.", { exact: true }).count(), 0);
    const timezoneTrigger = page.locator("label").filter({ hasText: "Timezone" }).getByRole("button");
    await timezoneTrigger.click();
    const timezone = page.getByRole("dialog").filter({ hasText: "Set account timezone" });
    const timezoneSearch = timezone.getByRole("searchbox");
    await timezoneSearch.fill("Shanghai");
    await timezoneSearch.press("Enter");
    await timezone.getByRole("button", { name: /Shanghai/ }).waitFor();
    await timezone.getByRole("button", { name: "Search", exact: true }).click();
    assert.equal(await timezone.evaluate(element => element.matches("dialog:modal")), true);
    await timezone.getByRole("button", { name: "Close", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(await timezone.getByRole("button", { name: "Confirm", exact: true }).evaluate(element => element === document.activeElement), true);
    await page.keyboard.press("Escape");
    await timezone.waitFor({ state: "detached" });
    assert.equal(await timezoneTrigger.evaluate(element => element === document.activeElement), true);
    assert.equal(await page.getByText("Username must be 1 to 32 characters.", { exact: true }).count(), 0);
    assert.equal(registrations, 0);
  } finally { await browser.close(); }
});

test("creator details keep the recorded member role while its translated role list is unavailable", { timeout: 30_000 }, async () => {
  const role = { id: "role1", code: "artist", name: "Original role", description: "", custom: true, translations: { "en-US": { name: "Translated role" } } };
  let details = 0, roles = 0;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/creators/team001") {
      if (++details === 1) return { status: 503, code: "HTTP_503", error: "Temporary profile failure" };
      return { data: { creator: { publicId: "team001", kind: "team", name: "Recorded team" }, descriptionMarkdown: "", members: [{ creatorId: "member01", name: "Recorded member", role }],
        links: [], collaborators: [], teams: [], works: [], canEditProfile: false, canManageMembers: false } };
    }
    if (request.path === "/api/v1/comment-targets/creator/team001/comments") return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
    if (request.path === "/api/v1/creator-roles") {
      if (++roles === 1) return { status: 503, code: "HTTP_503", error: "Temporary roles failure" };
      return { data: { items: [role] } };
    }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/teams/team001`);
    await page.getByText("This service is temporarily unavailable. Try again later.", { exact: true }).waitFor();
    assert.equal(await page.getByText("This author or team could not be found.", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("heading", { name: "Recorded team" }).waitFor();
    await page.getByText("Original role", { exact: true }).waitFor();
    await page.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("Translated role", { exact: true }).waitFor();
    assert.equal(details, 2); assert.equal(roles, 2);
  } finally { await browser.close(); }
});

test("cancelling a creator insertion drops pending team details and new searches own their cursors", { timeout: 30_000 }, async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const team = { publicId: "team001", kind: "team", name: "Inline team", avatarUrl: "", claimed: false };
  const queries: Array<[string, string]> = [];
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/creators") {
      const query = request.url.searchParams.get("query") || "", cursor = request.url.searchParams.get("cursor") || "";
      queries.push([query, cursor]);
      return { data: { items: [team], nextCursor: query ? "" : "unfiltered-cursor", hasMore: !query } };
    }
    if (request.path === "/api/v1/creators/team001") {
      started.resolve(); await release.promise;
      return { data: { creator: team, members: [] } };
    }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/new`);
    await page.getByRole("button", { name: /Add author/ }).click();
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Add an author or team" }) });
    const more = dialog.getByRole("button", { name: "Load more authors and teams", exact: true });
    await more.waitFor();
    await page.clock.install();
    await dialog.getByRole("textbox").fill("filtered");
    assert.equal(await more.count(), 0, "old cursor is hidden as soon as the scope changes");
    await page.clock.runFor(250);
    await dialog.getByRole("button", { name: /Inline team/ }).click();
    await dialog.getByRole("button", { name: "Insert selected" }).click();
    await started.promise;
    const aborted = page.waitForEvent("requestfailed", request => new URL(request.url()).pathname === "/api/v1/creators/team001");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    release.resolve();
    await aborted;
    await page.getByText("No authors or teams have been added.", { exact: true }).waitFor();
    assert.deepEqual(queries, [["", ""], ["filtered", ""]]);
  } finally { release.resolve(); await browser.close(); }
});

test("creator name limit counts UTF-8 bytes before saving a multibyte name", { timeout: 30_000 }, async () => {
  const writes: string[] = [];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/creators" && request.method === "POST") {
      writes.push(JSON.parse(request.body).name);
      return { status: 503, error: "End of name limit fixture" };
    }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/authors/new`);
    const name = page.locator('form input[required][maxlength="160"]');
    const save = page.getByRole("button", { name: "Create", exact: true });
    await name.fill("🌲".repeat(41));
    await page.getByText("The name cannot exceed 160 UTF-8 bytes.", { exact: true }).waitFor();
    assert.equal(await save.isEnabled(), true);
    await save.click();
    assert.equal(await name.evaluate(node => document.activeElement === node), true);
    assert.equal(await name.getAttribute("aria-invalid"), "true");
    assert.equal(writes.length, 0);
    await name.fill("🌲".repeat(40));
    const response = page.waitForResponse(value => new URL(value.url()).pathname === "/api/v1/creators" && value.request().method() === "POST");
    await save.click(); await response;
    assert.deepEqual(writes, ["🌲".repeat(40)]);
  } finally { await browser.close(); }
});

test("creator profile conflicts keep the draft until its published revision has been compared", { timeout: 30_000 }, async () => {
  const id = "author004";
  const path = "/api/v1/creators/" + id;
  const writes: Array<{ name: string; baseRevisionId: string;links:Array<{url:string}> }> = [];
  let revision = "first0001";
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/review-locks/creator/" + id) return { data: { locked: false } };
    if (request.path === path) {
      if (request.method === "GET") return { data: { creator: { publicId: id, kind:"author", name: revision === "first0001" ? "First publication" : "Another editor", avatarUrl:"" }, descriptionMarkdown: "", defaultLocale:"en-US", localizations:[], links:revision==="first0001"?[]:[{type:"other",url:"https://example.test/remote",label:"Remote"}], canEditProfile:true,publishedRevisionId:revision } };
      assert.equal(request.method,"PUT");
      writes.push(JSON.parse(request.body));
      revision = "next00002";
      return writes.length === 1 ? { status:409,code:"CREATOR_EDIT_CONFLICT",error:"Changed publication" } : { status:503,error:"End of review fixture" };
    }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/authors/" + id + "/edit");
    const name = page.locator('form input[required][maxlength="160"]');
    await name.fill("Preserved local draft");
    const save = page.getByRole("button", { name:"Save",exact:true });
    await save.click();
    await page.getByRole("button", { name:"Read published profile",exact:true }).click();
    await page.locator("details").filter({hasText:"Another editor"}).locator("summary").click();
    await page.locator("pre").filter({hasText:"Another editor"}).waitFor();
    assert.equal(await name.inputValue(), "Preserved local draft");
    assert.equal(await save.isDisabled(), true);
    assert.deepEqual(writes.map(value => value.baseRevisionId), ["first0001"]);
    const merge=page.getByRole("button",{name:"Apply selected fields and update the baseline"});
    assert(await merge.isDisabled());
    await page.getByRole("radio",{name:/My draft.*Preserved local draft/}).check();
    await merge.click();
    const response = page.waitForResponse(value => new URL(value.url()).pathname === path && value.request().method() === "PUT");
    await save.click(); await response;
    assert.equal(writes[1].links[0].url,"https://example.test/remote");
    assert.deepEqual(writes.map(value => [value.baseRevisionId,value.name]), [["first0001","Preserved local draft"],["next00002","Preserved local draft"]]);
  } finally { await browser.close(); }
});

test("P1 public comments preserve a located floor across a late first page and honor site Markdown settings", { timeout: 30_000 }, async () => {
  const firstPage = Promise.withResolvers<void>();
  let configReads = 0;
  const comment = (id: string, floorNumber: number, body: string) => ({
    id, floorNumber, body, author: { id: "author001", username: "Author", avatarUrl: "", onlineStatus: "offline" },
    reactions: {}, userReactions: [], attachments: [], childCount: 0, descendantCount: 0, depth: 0,
    createdAt: "2026-10-02T00:00:00Z", updatedAt: "2026-10-02T00:00:00Z",
  });
  const comments = "/api/v1/comment-targets/creator/team00001/comments";
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/markdown/config") { configReads++; return { data: { abbreviations: false, enhancedTables: false } }; }
    if (request.path === "/api/v1/review-locks/creator/team00001") return { data: { locked: false } };
    if (request.path === "/api/v1/creators/team00001") return { data: { creator: { publicId: "team00001", kind: "team", name: "Floor team" },
      descriptionMarkdown: "*[API]: Keep this definition", members: [], links: [], collaborators: [], teams: [], works: [] } };
    if (request.path === comments + "/floors/75") return { data: { comment: comment("comment75", 75, "Located floor 75") } };
    if (request.path === comments) {
      await firstPage.promise;
      return { data: { items: [comment("comment01", 1, "First page comment")], total: 75, capabilities: { canCreate: false }, nextCursor: "" } };
    }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/teams/team00001#floor-75");
    await page.getByText("Located floor 75", { exact: true }).waitFor();
    firstPage.resolve();
    await page.getByText("First page comment", { exact: true }).waitFor();
    const floor = page.locator("input[id^=comment-floor-]");
    for (const [language, error] of [["en-US","Enter a valid positive integer floor number."],["zh-CN","请输入有效的正整数楼层。"]]) {
      await page.locator("header select:visible").first().selectOption(language);
      await page.waitForFunction(lang => document.documentElement.lang === lang, language);
      await floor.fill("");
      await floor.locator("..").locator("button[type=submit]").click();
      await page.getByText(error, { exact:true }).waitFor();
    }
    await page.locator("header select:visible").first().selectOption("en-US");
    assert.equal(await page.getByText("Located floor 75", { exact: true }).isVisible(), true);
    await page.getByText("*[API]: Keep this definition", { exact: true }).waitFor();
    assert.equal(configReads, 1);
  } finally { firstPage.resolve(); await browser.close(); }
});

test("P1 media insert via Enter or the dialog button leaves the surrounding project form open", { timeout: 30_000 }, async () => {
  let writes = 0;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/content-projects/plugin" && request.method === "POST") {
      writes++;
      return { status: 422, error: "Unexpected project submission" };
    }
    return editorAPI(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/plugins/new");
    const editor = page.getByRole("textbox", { name: /^Full introduction \(/ });
    await page.getByRole("button", { name: "More tools" }).click();
    for (const trigger of ["button", "enter"]) {
      await page.getByRole("combobox", { name: "Insert media", exact: true }).selectOption("bilibili");
      const dialog = page.getByRole("dialog", { name: "Insert Bilibili video", exact: true });
      const field = dialog.getByRole("textbox");
      await field.fill("BV" + trigger);
      if (trigger === "button") await dialog.getByRole("button", { name: "Insert", exact: true }).click();
      else await field.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      assert.ok((await editor.inputValue()).includes("BV" + trigger));
      assert.equal(await page.locator("form > fieldset > [role=alert]").count(), 0);
    }
    assert.equal(writes, 0);
  } finally { await browser.close(); }
});
