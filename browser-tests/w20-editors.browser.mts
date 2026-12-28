import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { contrast } from "./contrast.mts";
import type { Page } from "playwright";
import sharp from "sharp";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
async function fits(page: Page) {
  const { width, viewport, scroll, sources } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return {
      width,
      viewport: window.visualViewport!.width,
      scroll: document.documentElement.scrollWidth,
      sources: [...document.querySelectorAll("main *")]
        .filter((e) => e.getBoundingClientRect().right > width + 1)
        .slice(0, 5)
        .map((e) => e.outerHTML.slice(0, 115)),
    };
  });
  assert.equal(width, 390);
  assert.equal(viewport, 390, JSON.stringify(sources));
  assert(scroll <= width, JSON.stringify(sources));
}

const mod = {
  id: "mod-public",
  uniqueId: "mod-public",
  siteId: "demo",
  primaryName: "Test mod",
  secondaryName: "",
  summary: "Example",
  defaultLocale: "en-US",
  localizations: [],
  modIds: [{ primary: true, identifier: "demo", minecraftVersions: [] }],
  authors: [],
  tags: [],
  searchKeywords: [],
  links: [],
  compatibilities: [],
  relationshipGroups: [],
  galleryImages: [],
  bodyMarkdown: "",
  iconUrl: "",
  reviewStatus: "approved",
  publishedRevisionId: "revision",
};
const version = {
  publicId: "version01",
  label: "Game 1.21",
  status: "active",
  minecraftVersions: ["1.21"],
  loaders: ["fabric"],
  modVersion: "1.0",
};
const section = {
  publicId: "root00001",
  parentPublicId: "",
  templateCode: "item",
  templatePublicId: "template",
  versionPublicId: version.publicId,
  defaultLocale: "en-US",
  displayMode: "large",
  localizations: [{ locale: "en-US", name: "Items" }],
  ordinal: 0,
  resourceCount: 505,
  directCount: 0,
  status: "active",
  publishedRevisionId: "r2",
  layoutGeneration: 7,
};
const categories = [
  {
    ...section,
    publicId: "parent001",
    parentPublicId: "root00001",
    localizations: [{ locale: "en-US", name: "Parent" }],
  },
  {
    ...section,
    publicId: "child0001",
    parentPublicId: "parent001",
    localizations: [{ locale: "en-US", name: "Nested" }],
    directCount: 505,
  },
];
const localization = { locale: "en-US", name: "Published item", summary: "A", contentMarkdown: "Intro" };
const item = {
  entityId: "resource01",
  publicId: "resource01",
  kindCode: "minecraft.item",
  canonicalId: "demo:item",
  capabilities: { editResource: true },
  versions: [{ ...version, hasDetail: true }],
  details: [
    {
      versionPublicId: version.publicId,
      sectionPublicId: "child0001",
      entryTypeCode: "retired",
      status: "active",
      defaultLocale: "en-US",
      definition: {},
      localizations: [localization],
      publishedRevisionId: "r2",
      importGeneration: "g2",
    },
  ],
};
const draft = {
  activeVersionId: version.publicId,
  canonicalId: "demo:item",
  kindCode: "minecraft.item",
  entryTypeCode: "retired",
  selectedSectionId: "child0001",
  defaultLocale: "en-US",
  definition: {},
  publishedRevisionId: "r1",
  importGeneration: "g1",
  iconSmallFilePublicId: "",
  iconFilePublicId: "",
  renderFilePublicId: "",
  reason: "reason",
  localizations: [{ locale: "en-US", provenance: "human", fields: { ...localization, name: "My draft item" } }],
};
const common: APIHandler = ({ path }) => {
  if (path.endsWith("/minecraft/versions"))
    return {
      data: {
        versions: [{ code: "1.21", type: "release" }],
        loaders: [{ code: "fabric", name: "Fabric", versions: ["1.21"] }],
      },
    };
  if (path.endsWith("/anti-abuse/form-token"))
    return { data: { token: "form", fieldName: "contact", expiresAt: "2099-01-01T00:00:00Z" } };
  if (path.endsWith("/creator-roles") || path.endsWith("/users/me/drafts"))
    return { data: { items: [], updatedAt: "2026-12-01T00:00:00Z", id: "draftid", version: 1 } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
  if (path.endsWith("/location")) return { data: { isMainlandChina: false } };
  if (path.endsWith("/markdown/config")) return { data: {} };
  if (path.endsWith("/mods/demo/editor") || path.endsWith("/mods/demo")) return { data: mod };
  if (path.endsWith("/content-versions")) return { data: { items: [version] } };
  if (path.endsWith("/content-sections")) return { data: { items: [section, ...categories] } };
  if (path.endsWith("/content-templates"))
    return {
      data: {
        items: [
          {
            publicId: "template",
            code: "item",
            builtin: true,
            localizations: [],
            names: { "en-US": "Item" },
            definition: {
              fields: [],
              resourceKinds: ["minecraft.item"],
              entryTypes: [
                { code: "active", enabled: true, names: { "en-US": "Current" }, groups: [] },
                { code: "retired", enabled: false, names: { "en-US": "Retired" }, groups: [] },
              ],
            },
          },
        ],
      },
    };
  if (path.endsWith("/content-resources/resource01")) return { data: item };
  if (path.includes("/review-locks/")) return { data: { locked: false } };
};

test("W05 catalog waits for identity and saved sort without losing early input or repeating the first query", async () => {
  const identity = Promise.withResolvers<void>();
  const requests: URL[] = [];
  const { page, close } = await fixture.page(async (req) => {
    if (req.path === "/api/v1/auth/me") await identity.promise;
    if (req.path === "/api/v1/mods") return { data: { items: [], total: 0 } };
    return common(req);
  });
  try {
    await page.addInitScript(() => {
      localStorage.setItem("mcmods-mod-catalog-preferences", JSON.stringify({ sort: "views", pageSize: 40 }));
    });
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname === "/api/v1/mods" && request.method() === "GET") requests.push(url);
    });
    await page.goto(fixture.origin + "/mods", { waitUntil: "domcontentloaded" });
    const search = page.locator("main .catalog-search input:visible");
    await page.locator('main select option[value="views"]:checked').first().waitFor({ state: "attached" });
    await search.fill("mekanism");
    assert.equal(requests.length, 0);
    identity.resolve();
    await page.getByRole("heading", { name: "No mods match the current filters" }).waitFor();
    assert.equal(await search.inputValue(), "mekanism");
    assert.deepEqual(requests.map(url => [url.searchParams.get("sort"), url.searchParams.get("limit")]), [["views", "40"]]);
  } finally {
    identity.resolve();
    await close();
  }
});

test("M-361 M-1384 project editors without creation grants get recovery routes before any form or import", async () => {
  let started = false;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/auth/me"))
      return {
        data: {
          id: "test048u1",
          username: "Editor",
          roleCodes: [],
          permissionVersion: 1,
          rbacVersion: 1,
          permissionRules: [{ code: "project.edit.mod-public", allow: true, priority: 100 }],
        },
      };
    if (req.path.endsWith("/mod-imports")) started = true;
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/mods/new?method=github&url=https://github.com/org/name");
    await page.getByText(/administrator for project.create/).waitFor();
    assert.equal(await page.locator("main form").count(), 0);
    assert.equal(started, false);
    await page.locator('main a[href="/user?section=drafts"]').waitFor();
    await fits(page);
    await page.goto(fixture.origin + "/admin/global-resources?editor=create");
    await page.getByText(/administrator for content.write/).waitFor();
    assert.equal(await page.locator("#resource-definition").count(), 0);
  } finally {
    await close();
  }
});

test("M-211 M-360 M-735 M-361 mobile Chrome validates patterns and keeps focus, data and retry identity", async () => {
  const writes: string[] = [];
  const { page, close } = await fixture.page((req) => {
    if (req.path === "/api/v1/mods" && req.method === "POST") {
      writes.push(req.headers["idempotency-key"]);
      if (writes.length === 1) return { status: 503, error: "Temporarily unavailable" };
      if (writes.length === 2) return { status: 409, error: "siteId already exists", details: { field: "siteId" } };
      return { status: 403, code: "PROJECT_CREATE_FORBIDDEN", error: "permission changed" };
    }
    return common(req);
  }, mobile);
  try {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (/not a valid regular expression|Invalid regular expression/i.test(msg.text())) errors.push(msg.text());
    });
    await page.goto(fixture.origin + "/mods/new");
    const site = page.getByRole("textbox", { name: /^Mod site ID/ });
    const id = page.getByRole("textbox", { name: "Mod ID", exact: true });
    const submit = page.locator('main form button[type="submit"]').first();
    await site.fill("invalid-");
    await id.fill("mod!");
    for (const field of [site, id])
      assert(await field.evaluate((e) => (e as HTMLInputElement).validity.patternMismatch));
    await submit.click();
    await page.locator("#mod-errors").waitFor();
    assert(await site.evaluate((e) => document.activeElement === e));
    assert.equal(writes.length, 0);
    await site.fill("legal-site");
    await id.fill("mod.name-1");
    await page.getByRole("textbox", { name: /^Primary name/ }).fill("Demo");
    await submit.click();
    await page.locator("#mod-errors:focus").waitFor();
    await submit.click();
    await page
      .locator("#mod-errors")
      .getByText(/already in use/)
      .waitFor();
    assert(await site.evaluate((e) => document.activeElement === e && e.getBoundingClientRect().top < innerHeight));
    assert(writes[0] && writes[0] === writes[1]);
    assert((await contrast(page.locator("#mod-errors button").first())).ratio >= 4.5);
    await site.fill("new-site");
    const submits = page.locator('main form button[type="submit"]');
    assert.equal(await submits.count(), 1);
    await submits.last().click();
    await page
      .locator("#mod-errors")
      .getByText(/no longer have permission/)
      .waitFor();
    await page.locator("#mod-errors:focus").waitFor();
    assert(
      await page.locator("#mod-errors").evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= window.innerHeight;
      }),
    );
    assert.notEqual(writes[1], writes[2]);
    assert.equal(await id.inputValue(), "mod.name-1");
    assert.deepEqual(errors, []);
    await fits(page);
  } finally {
    await close();
  }
});

test("M-204 M-1405 failed import and config reads retry independently with typed fields intact", async () => {
  let posts = 0,
    offline = true;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/minecraft/versions") && offline) return { status: 503, error: "config failure" };
    if (req.path.endsWith("/mod-imports"))
      return ++posts === 1
        ? { status: 503, error: "offline" }
        : { data: { id: "done", status: "completed", result: mod } };
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/new?method=github&url=https://github.com/org/name");
    await page.getByText(/Import incomplete/).waitFor();
    assert.equal(await page.getByText(/Imported from GitHub/).count(), 0);
    const name = page.getByRole("textbox", { name: /^Primary name/ });
    await name.fill("Keep this");
    await page.getByText(/Version options are unavailable/).waitFor();
    offline = false;
    await page
      .getByRole("status")
      .filter({ hasText: "Version options" })
      .getByRole("button", { name: "Retry" })
      .click();
    await page.getByText(/Version options are unavailable/).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText(/Imported from GitHub/).waitFor();
    assert.equal(posts, 2);
    assert.equal(await name.inputValue(), "Keep this");
    assert.equal(await page.getByRole("textbox", { name: /^Mod site ID/ }).inputValue(), "demo");
  } finally {
    await close();
  }
});

test("M-159 M-160 manual pack retains requirement flags and its saved category filters the catalog independently of tags", async () => {
  let filter: URLSearchParams | undefined;
  const record = () => ({
    ...mod,
    ...sent,
    id: "pack00001",
    siteId: "testpack",
    primaryName: "Saved test pack",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  });
  let sent: { primaryCategory: string; mods: { clientRequired: boolean; serverRequired: boolean }[] } | undefined;
  const { page, close } = await fixture.page((req) => {
    if (req.path === "/api/v1/mods") return { data: { items: [mod], total: 1 } };
    if (req.path === "/api/v1/modpacks" && req.method === "POST") {
      sent = JSON.parse(req.body);
      return { data: record() };
    }
    if (req.path === "/api/v1/modpacks/testpack") return { data: record() };
    if (req.path === "/api/v1/users/me/favorites/summary" && req.method === "POST")
      return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    if (req.path === "/api/v1/users/me/drafts/complete" && req.method === "POST") return { data: { completed: true } };
    if (req.path === "/api/v1/projects/pack00001/follow") return { data: { followed: false } };
    if (req.path === "/api/v1/comment-targets/modpack/pack00001/comments")
      return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
    if (req.path === "/api/v1/ratings/modpack/pack00001")
      return {
        data: {
          targetType: "modpack",
          targetId: "pack00001",
          ratingCount: 0,
          overallAverage: 0,
          dimensions: [],
          heatScore: 0,
          engagement: { views: 0, downloads: 0, favorites: 0, comments: 0 },
          canRate: false,
          canViewReviews: false,
        },
      };
    if (req.path === "/api/v1/content-metrics/pack00001/view" || req.path === "/api/v1/content-metrics/pack00001")
      return {
        data: {
          id: "pack00001",
          type: "modpack",
          createdAt: record().createdAt,
          editCount: 0,
          directViews: 0,
          childViews: 0,
          totalViews: 0,
          recentEditors: [],
          editors: [],
          developers: [],
          tutorials: [],
          issues: [],
          news: [],
          discussions: [],
        },
      };
    if (req.path === "/api/v1/modpacks") {
      filter = req.url.searchParams;
      const found = filter.get("primary") === sent?.primaryCategory && !filter.has("tag");
      return { data: { items: found ? [record()] : [], total: found ? 1 : 0 } };
    }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/modpacks/new");
    await page.getByRole("combobox", { name: /Primary category/ }).selectOption("magic");
    const open = page.getByRole("button", { name: /^\+ Select .*mods/i });
    await open.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Test mod", { exact: true }).first().click();
    const confirm = dialog.locator("button.button-primary").last();
    await confirm.click();
    const client = page.getByRole("checkbox", { name: "Required on client" });
    await client.uncheck();
    await open.click();
    await confirm.click();
    assert(!(await client.isChecked()));
    assert(await page.getByRole("checkbox", { name: "Required on server" }).isChecked());
    const form = page.locator("main form");
    const required = form.locator("input:required");
    for (const el of await required.all()) await el.fill("testpack");
    for (const el of await form.locator("select:required").all()) await el.selectOption("en-US");
    await form.locator('button[type="submit"]').first().click();
    await page.waitForURL("**/modpacks/testpack");
    await page.goto(fixture.origin + "/modpacks");
    const primary = page.getByRole("group", { name: "Primary category", exact: true });
    const magic = primary.getByRole("radio", { name: "Magic", exact: true });
    await magic.click();
    await page.waitForURL((url) => url.searchParams.get("primary") === "magic");
    const card = page.locator('article[data-catalog-item="testpack"]');
    await card.getByRole("link", { name: "Saved test pack", exact: true }).waitFor();
    await card.getByText("Magic", { exact: true }).waitFor();
    assert(await magic.isChecked());
    assert.equal(filter?.get("primary"), "magic");
    assert.equal(filter?.has("tag"), false);
    assert.equal(sent?.primaryCategory, "magic");
    assert.equal(sent?.mods[0].clientRequired, false);
    assert.equal(sent?.mods[0].serverRequired, true);
  } finally {
    await close();
  }
});

test("M-200 M-202 M-723 M-1321 delayed stale resource draft cannot submit until reviewed and preserves its retired type", async () => {
  const unlock = Promise.withResolvers<void>();
  const { page, close } = await fixture.page(async (req) => {
    if (req.path.endsWith("/drafts/old")) {
      await unlock.promise;
      return {
        data: {
          draftKey: "mod-resource:demo:edit:resource01:version01",
          payload: draft,
          updatedAt: "2026-12-01T00:00:00Z",
        },
      };
    }
    return common(req);
  }, mobile);
  try {
    await page.goto(
      fixture.origin + "/mods/demo/resources/resource01/edit?version=version01&section=root00001&draft=old",
    );
    const submit = page.locator('main button[type="submit"]').first();
    await submit.waitFor();
    assert(await submit.isDisabled());
    const type = page.locator('main select:has(option[value="retired"])');
    assert.equal(await type.inputValue(), "retired");
    unlock.resolve();
    await page.locator("main details:has(a[download]) summary").click();
    const merge = page.getByRole("button", { name: /Apply selected fields/ });
    await merge.waitFor();
    await page.getByText("My draft item", { exact: true }).first().waitFor();
    await page.getByText("Published item", { exact: true }).first().waitFor();
    await fits(page);
    await merge.click();
    assert.equal(await type.inputValue(), "retired");
    await page.locator('input[value="My draft item"]').waitFor();
    await fits(page);
  } finally {
    unlock.resolve();
    await close();
  }
});

test("M-201 M-1471 M-1472 resource creation restores a child category through the original editor key", async () => {
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/drafts/new"))
      return {
        data: {
          draftKey: "mod-resource:demo:create:version01:root00001",
          payload: { ...draft, entryTypeCode: "active", publishedRevisionId: "", importGeneration: "" },
          updatedAt: "2026-12-01T00:00:00Z",
        },
      };
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/demo/resources/new?version=version01&section=parent001&draft=new");
    const select = page.locator('main select:has(option[value="child0001"])');
    await select.waitFor();
    await page.locator('input[value="My draft item"]').waitFor();
    assert.equal(await select.inputValue(), "child0001");
    const aside = page.locator("main form aside").first();
    await aside.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await fits(page);
    const submit = page.locator('main form button[type="submit"]').last();
    assert((await aside.boundingBox())!.y + (await aside.boundingBox())!.height <= (await submit.boundingBox())!.y);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => window.scrollTo(0, 480));
    await page.waitForFunction(() => {
      const aside = document.querySelector("main form aside")!;
      const top = document.querySelector("header.site-header")!.getBoundingClientRect().bottom;
      return (
        getComputedStyle(aside).position === "sticky" &&
        aside.getBoundingClientRect().top >= top &&
        parseFloat(getComputedStyle(aside).top) >= top
      );
    });
  } finally {
    await close();
  }
});

test("M-198 M-199 M-721 M-919 partial layout uses absolute positions and removes nested categories atomically", async () => {
  const writes: Array<{
    resources: { ordinal: number }[];
    removedCategories?: string[];
    baseLayoutGeneration: number;
  }> = [];
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/layout")) {
      if (req.method === "PATCH") {
        writes.push(JSON.parse(req.body));
        return { status: 503, error: "Retry layout" };
      }
      const offset = req.url.searchParams.has("cursor") ? 500 : 0;
      return {
        data: {
          section,
          categories,
          capabilities: { manageLayout: true },
          items: [0, 1].map((n) => ({
            resourcePublicId: "r" + (n + offset),
            label: "Item" + (n + offset),
            sectionPublicId: "child0001",
            ordinal: n + offset,
            similarGroupId: "",
          })),
          total: 505,
          hasMore: !offset,
          nextCursor: offset ? "" : "later",
        },
      };
    }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/demo/data/sections/root00001/arrange");
    const save = page.getByRole("button", { name: "Submit layout for review" }).first();
    await page.getByText("Item0", { exact: true }).first().waitFor();
    assert(await save.isDisabled());
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Item500", { exact: true }).first().waitFor();
    const down = page.getByRole("button", { name: "Move down", exact: true }).first();
    await down.click();
    await page.getByRole("button", { name: "Undo last change" }).click();
    assert(await save.isDisabled());
    assert(await page.getByRole("button", { name: "Previous", exact: true }).isEnabled());
    await down.click();
    await save.click();
    await page.getByText("Retry layout").first().waitFor();
    assert.deepEqual(writes[0].resources.map((row) => row.ordinal).sort(), [500, 501]);
    assert.equal(writes[0].baseLayoutGeneration, 7);
    await page.getByRole("button", { name: "Reset layout" }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete", exact: true }).last().click();
    await save.click();
    await page.getByText("Retry layout").first().waitFor();
    assert.deepEqual(writes[1].removedCategories, ["child0001"]);
    assert.deepEqual(writes[1].resources, []);
  } finally {
    await close();
  }
});

test("M-203 M-731 M-1396 M-1402 workspace retries read, distinguishes ZIP storage, manages scoped receipts and opens only the selected importer", async () => {
  let reads = 0,
    deleted = "",
    jobs = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/content-versions") && !reads++) return { status: 503, error: "Read failure" };
    if (req.path.includes("/catalog-imports/")) {
      jobs++;
      return { data: { jobs: [], hasMore: false } };
    }
    if (req.path.endsWith("/users/me/files") && req.method === "DELETE") {
      deleted = JSON.parse(req.body).objectKey;
      return { data: { deleted: true } };
    }
    return common(req);
  }, mobile);
  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        JSON.stringify(["staged-icon", "test048u1", "demo", "version01"]),
        JSON.stringify([{ name: "icons.zip", id: "file01", objectKey: "owned/files.zip", scanStatus: "clean" }]),
      ),
    );
    await page.goto(fixture.origin + "/mods/demo/data/edit?version=version01&import=icon");
    await page.getByText("Read failure").first().waitFor();
    assert.equal(await page.locator('main input[type="file"]').count(), 0);
    await page.getByRole("button", { name: "Retry" }).first().click();
    await page.getByText(/stores the IconExporter ZIP only/).waitFor();
    await page.getByRole("button", { name: "Download stored file" }).waitFor();
    assert.equal(jobs, 0);
    await fits(page);
    page.once("dialog", (d) => d.accept());
    await page.locator("article").filter({ hasText: "icons.zip" }).getByRole("button", { name: "Delete" }).click();
    await page.getByText("icons.zip").waitFor({ state: "hidden" });
    assert.equal(deleted, "owned/files.zip");
    await page.getByRole("button", { name: "IconRenderer", exact: true }).click();
    await page
      .getByText(/one JSON object per line/)
      .first()
      .waitFor();
  } finally {
    await close();
  }
});

test("M-351 M-652 M-653 M-1597 failed recipe detail retries without erasing an edited output, template copies remain independent", async () => {
  const recipeTypePublicId = "type00001";
  const templates = ["template1", "template2"].map((publicId) => ({
    publicId,
    templateKey: publicId,
    recipeTypePublicId,
  }));
  let failures = 0;
  const { page, close } = await fixture.page((req) => {
    const { path } = req;
    if (path.endsWith("/catalog/recipes/recipe001"))
      return {
        data: {
          recipeTypePublicId,
          templatePublicId: "template1",
          defaultLocale: "en-US",
          bindings: {
            product: {
              candidates: [
                {
                  canonicalId: "demo:result",
                  resourcePublicId: "resource1",
                  amount: 4,
                  probability: 0.3,
                  byproduct: true,
                },
              ],
            },
          },
        },
      };
    if (path.endsWith("/recipe-types"))
      return { data: { items: [{ publicId: recipeTypePublicId, canonicalId: "demo:recipe" }], total: 1 } };
    if (path.endsWith("/templates")) return { data: { items: templates } };
    if (path.endsWith("/recipe-source-versions")) return { data: { items: [], hasMore: false } };
    const template = templates.find((row) => path.endsWith("/recipe-templates/" + row.publicId));
    if (template) {
      if (template.publicId === "template2" && !failures++) return { status: 503, error: "Template unavailable" };
      return {
        data: {
          ...template,
          slots: [{ slotKey: "product", role: "output", rect: { x: 3, y: 1, width: 16, height: 16 } }],
        },
      };
    }
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/recipe-types?editor=recipe-edit&publicId=type00001&recipePublicId=recipe001");
    const amount = page.locator('article input[type="number"]').first();
    await amount.fill("13");
    await page
      .getByText(/1 used, 255 remaining/)
      .first()
      .waitFor();
    const select = page.locator('select:has(option[value="template2"])');
    await select.selectOption("template2");
    await page
      .getByRole("alert")
      .filter({ hasText: "Template unavailable" })
      .getByRole("button", { name: "Retry" })
      .click();
    await page.getByRole("button", { name: /Copy matching slots/ }).click();
    assert.equal(await amount.inputValue(), "13");
    await amount.fill("2");
    await page.getByRole("button", { name: "Undo switch" }).click();
    await page.locator('article input[value="13"]').waitFor();
    assert.equal(await select.inputValue(), "template1");
    assert.equal(await page.locator('article input[type="number"]').last().inputValue(), "30");
    assert(await page.locator('article input[type="checkbox"]').isChecked());
    await select.selectOption("template2");
    await page.locator('article input[value="2"]').waitFor();
    await fits(page);
  } finally {
    await close();
  }
});

test("M-654 template key validation counts UTF-8 bytes and links back to the invalid slot", async () => {
  const { page, close } = await fixture.page(common);
  try {
    await page.goto(fixture.origin + "/recipe-types?editor=template-create&publicId=type00001");
    await page.getByRole("button", { name: /0\/512/ }).click();
    const key = page.locator("#recipe-slot-key");
    await key.fill("模".repeat(43));
    assert.equal(await key.getAttribute("aria-invalid"), "true");
    await page.getByRole("button", { name: /128 bytes/ }).click();
    await key.and(page.locator(":focus")).waitFor();
    await key.fill("x".repeat(128));
    assert.equal(await key.getAttribute("aria-invalid"), "false");
  } finally {
    await close();
  }
});

test("M-1385 M-1386 manual resource creation validates JSON before save and offers an image picker", async () => {
  const { page, close } = await fixture.page(common, mobile);
  try {
    await page.goto(fixture.origin + "/admin/global-resources?editor=create");
    const area = page.locator("#resource-definition");
    await area.fill('{\n"page": ]}');
    await page.getByRole("button", { name: /Line 2, column/ }).click();
    assert(await area.evaluate((e) => document.activeElement === e));
    await area.fill("{}");
    assert.equal(await page.getByText(/Line 2, column/).count(), 0);
    await page.getByText("Select from my images").first().waitFor();
    await fits(page);
  } finally {
    await close();
  }
});

test("M-708 M-1387 M-1519 binding failures retire old rows, preserve catalog search and wrap large definitions", async () => {
  let attempts = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/catalog/resources/resource1"))
      return { data: { ...item, publicId: "resource1", definition: { long: "x".repeat(400) }, localizations: [] } };
    if (req.path.endsWith("/resource1/bindings")) {
      const filtered = req.url.searchParams.get("q");
      if (filtered && !attempts++) return { status: 503, error: "Binding read failed" };
      return {
        data: {
          items: [
            {
              resourceName: "Item",
              projectSiteId: "demo",
              projectName: filtered ? "New mod" : "Old mod",
              projectType: "mod",
              versionId: "version01",
              versionLabel: "Game version",
              minecraftVersions: ["1.21"],
              status: "active",
              createdAt: "2026-10-01",
              updatedAt: "2026-10-02",
            },
          ],
          total: 1,
          offset: 0,
          limit: 50,
        },
      };
    }
    if (req.path.includes("/content/")) return { data: { localizations: [] } };
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/admin/global-resources?publicId=resource1&q=original&kind=item");
    await page.getByText("Old mod").first().waitFor();
    await page.locator("main summary").first().click();
    await fits(page);
    const input = page.locator('main input[type="search"]');
    await input.fill("new");
    await input.press("Enter");
    await page
      .getByRole("alert").filter({ hasText: "Unable to load. Please try again." })
      .first()
      .waitFor();
    assert.equal(await page.getByText("Old mod").count(), 0);
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByText("New mod").first().waitFor();
    assert.equal(await page.locator('a[href*="q=original"][href*="#resource-resource1"]').count(), 1);
  } finally {
    await close();
  }
});

test("M-1087 M-729 M-730 M-1397 graph pages honor explicit groups and reset paging before searching with no repeated card requests", async () => {
  let cards = 0;
  const graphs: string[] = [];
  const graph = { ...section, templateCode: "advancement" };
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/root00001/resources")) {
      cards++;
      return { data: { section: graph, items: [], total: 3 } };
    }
    if (req.path.endsWith("/resource-graph")) {
      const term = req.url.searchParams.get("q") || "";
      const cursor = req.url.searchParams.get("cursor") || "";
      graphs.push(term + "|" + cursor);
      return {
        data: {
          section: graph,
          items: [0, 1, 2].map((i) => ({
            resourcePublicId: "resource" + i,
            label: (term || cursor || "Graph") + i,
            advancement: {
              x: i,
              y: 0,
              groupId: i === 2 ? "second" : "first",
              parentResourcePublicId: i === 2 ? "resource1" : "",
            },
          })),
          total: 3,
          hasMore: !cursor,
          nextCursor: "after",
        },
      };
    }
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/mods/demo/data/sections/root00001");
    await page.getByRole("link", { name: /Graph0/ }).waitFor();
    const groups = page.locator("main section:has(ul:visible)");
    assert.equal(await groups.count(), 2);
    assert.equal(await groups.first().getByRole("link").count(), 2);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("link", { name: /after0/ }).waitFor();
    const search = page.locator('main input[type="search"]');
    await search.fill("fresh");
    assert(await page.getByRole("button", { name: "Previous", exact: true }).isDisabled());
    await page.getByRole("link", { name: /fresh0/ }).waitFor();
    assert.equal(cards, 1);
    assert.deepEqual(graphs, ["|", "|after", "fresh|"]);
    assert.match(
      (await page.getByRole("link", { name: /fresh0/ }).getAttribute("href")) || "",
      /section=root00001&q=fresh/,
    );
    await fits(page);
  } finally {
    await close();
  }
});

test("M-1397 M-1522 retried secondary details keep original navigation and use the target version section", async () => {
  let retries = 0,
    loads = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/content-resources/resource01")) {
      loads++;
      return {
        data: {
          ...item,
          versions: [
            { ...version, hasDetail: true, registry: "items", revisionId: "revision1" },
            { ...version, publicId: "version02", hasDetail: true },
          ],
          details: [
            ...item.details,
            { ...item.details[0], versionPublicId: "version02", sectionPublicId: "section02" },
          ],
        },
      };
    }
    if (req.path.endsWith("/entry-detail"))
      return !retries++
        ? { status: 503, error: "API unavailable" }
        : { data: { recipes: [], uses: [], modelAvailable: false, modelAssetPaths: [] } };
    if (req.path.endsWith("/similar") || req.path.endsWith("/comments"))
      return { data: { items: [], capabilities: { canCreate: false }, total: 0 } };
    if (req.path.includes("/content-metrics")) return { status: 404, error: "No metrics" };
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/demo/resources/resource01?version=version01&section=root00001&q=demo");
    await page.getByText(/Could not load models/).waitFor();
    assert.match(
      (await page.getByRole("link", { name: /Back to section/ }).getAttribute("href")) || "",
      /root00001\?focus=resource01&q=demo/,
    );
    assert.equal(await page.locator('a[href*="version=version02&section=section02"]').count(), 1);
    await page.getByRole("alert").filter({ hasText: "models" }).getByRole("button", { name: "Retry" }).click();
    await page.getByText(/Loading models/).waitFor({ state: "hidden" });
    assert.equal(loads, 1);
    assert.equal(retries, 2);
  } finally {
    await close();
  }
});

test("M-361 mod catalog refuses a manual create flow for edit-only users and restores keyboard focus", async () => {
  let providers = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/auth/me"))
      return {
        data: {
          id: "ordinary1",
          username: "Editor",
          roleCodes: [],
          permissionVersion: 1,
          rbacVersion: 1,
          permissionRules: [{ code: "project.edit", priority: 100, allow: true }],
        },
      };
    if (req.path.endsWith("/mods")) return { data: { items: [], total: 0 } };
    if (req.path.endsWith("/providers")) {
      providers++;
      return { data: {} };
    }
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/mods");
    const open = page.getByRole("button", { name: "Add Mod", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/administrator for project.create/).waitFor();
    assert.equal(providers, 0);
    await page.keyboard.press("Tab");
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await fits(page);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert(await open.evaluate((el) => el === document.activeElement));
  } finally {
    await close();
  }
});

test("M-204 simple project import rechecks the accepted ID without a duplicate POST and can continue manually", async () => {
  const requests: string[] = [];
  const { page, close } = await fixture.page((req) => {
    if (req.path.includes("content-project-imports/plugin")) {
      requests.push(req.method + " " + req.path);
      return { data: { id: "task001", status: "failed", error: "Provider timeout" } };
    }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/plugins/new?method=modrinth&url=https://modrinth.com/plugin/sample");
    await page
      .getByText(/Provider timeout/)
      .first()
      .waitFor();
    await page.getByRole("button", { name: "Check again" }).click();
    await page.getByRole("button", { name: "Continue manually" }).click();
    assert.deepEqual(requests, [
      "POST /api/v1/content-project-imports/plugin",
      "GET /api/v1/content-project-imports/plugin/task001",
    ]);
    assert.equal(await page.getByText(/Provider timeout/).count(), 0);
    await page.locator("main form input").first().waitFor();
  } finally {
    await close();
  }
});

test("M-1406 M-1407 M-1524 M-1650 history enforces scoped deny, shows review notes, paths and a target-version link", async () => {
  const before = { modId: "project01", version: 1, snapshot: { primaryName: "Old" } };
  const after = { modId: "project01", version: 2, snapshot: { primaryName: "New" } };
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/auth/me"))
      return {
        data: {
          id: "ordinary1",
          username: "Reader",
          roleCodes: [],
          permissionVersion: 1,
          rbacVersion: 1,
          permissionRules: [
            { code: "project.edit", allow: true, priority: 100 },
            { code: "project.edit.project01", allow: false, priority: 100 },
            { code: "project.editor.apply", allow: true, priority: 50 },
          ],
        },
      };
    if (req.path.endsWith("/revisions"))
      return {
        data: {
          items: [
            {
              ...after,
              id: "revision2",
              status: "rejected",
              reviewNote: "Review note " + "a".repeat(150),
              changeReason: "Add translation",
              createdAt: "2026-12-01T00:00:00Z",
            },
          ],
          hasMore: false,
          limit: 50,
        },
      };
    if (req.path.endsWith("/revisions/compare"))
      return {
        data: {
          before,
          after,
          changedFields: ["primaryName"],
          changes: [{ path: "/primaryName", operation: "replace", before: "Old", after: "New" }],
        },
      };
    if (req.path.endsWith("/export-revisions/revision1"))
      return {
        data: {
          id: "revision1",
          modSiteId: "demo",
          revisionNo: 7,
          status: "approved",
          sourceKind: "irr",
          targetVersionPublicId: "version01",
          resourceChanges: { added: 3 },
        },
      };
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/mods/demo/history");
    await page
      .getByText(/Review note aaaaa/)
      .first()
      .waitFor();
    assert.equal(await page.locator('main a[href="/mods/demo/edit"]').count(), 0);
    await fits(page);
    await page.goto(fixture.origin + "/mods/demo/compare?before=revision1&after=revision2");
    await page.getByRole("heading", { name: "replace /primaryName" }).waitFor();
    assert.deepEqual(await page.locator("main pre").allTextContents(), ["Old", "New"]);
    await fits(page);
    await page.goto(fixture.origin + "/mods/demo/history?importRevisionId=revision1");
    await page.locator('a[href="/mods/demo?tab=data&version=version01"]').waitFor();
    await page.getByText(/Current data may have changed/).waitFor();
  } finally {
    await close();
  }
});

test("M-1521 advancement canvas fits a phone, locates and moves a node with the keyboard then resets", async () => {
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/layout"))
      return {
        data: {
          section: { ...section, templateCode: "advancement" },
          items: [0, 1].map((i) => ({
            resourcePublicId: "resource" + i,
            label: "Node" + i,
            sectionPublicId: "root00001",
            ordinal: i,
            advancement: { groupId: "group", x: 2 + i * 4, y: 1, parentResourcePublicId: "", frame: "task" },
          })),
          categories: [],
          total: 2,
          hasMore: false,
          capabilities: { manageLayout: true },
        },
      };
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/mods/demo/data/sections/root00001/arrange");
    const locate = page.getByRole("combobox", { name: "Locate node" });
    await locate.selectOption("resource1");
    const node = page.locator('[data-advancement-node="resource1"] [data-move]');
    await page.locator("[data-move]:focus").waitFor();
    await node.press("ArrowRight");
    const reset = page.getByRole("button", { name: "Reset layout" });
    assert(await reset.isEnabled());
    await reset.click();
    await page.getByRole("button", { name: "Fit to view" }).click();
    assert(await reset.isDisabled());
    await fits(page);
  } finally {
    await close();
  }
});

test("M-732 M-1400 version edits survive a mode switch and accepted writes are never repeated on refresh failure", async () => {
  let reads = 0,
    writes = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/content-versions") && ++reads === 2)
      return { status: 503, error: "Read after save failed" };
    if (req.path.endsWith("/content-versions/version01") && req.method === "PUT") {
      writes++;
      assert.equal(JSON.parse(req.body).modVersion, "manual edits");
      return { data: { publicId: "version01", reviewStatus: "pending", changeRequestId: "request01" } };
    }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/demo/data/edit?version=version01");
    const edit = page.getByRole("button", { name: "Edit version" });
    await edit.click();
    const input = page.getByPlaceholder("Mod version (optional)");
    await input.fill("manual edits");
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "IconExporter", exact: true }).click();
    await edit.click();
    assert.equal(await input.inputValue(), "manual edits");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText(/Saved, but the list/).waitFor();
    await page.getByText(/request01/).waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await edit.waitFor();
    assert.equal(writes, 1);
    assert.equal(reads, 3);
  } finally {
    await close();
  }
});

for (const tag of [true, false])
  test(
    "M-1171 M-1386 M-707 " +
      (tag ? "tag" : "recipe method") +
      " localized name follows language selection and pending submission closes the form",
    async () => {
      let writes = 0;
      const { page, close } = await fixture.page((req) => {
        if (req.path === (tag ? "/api/v1/tags" : "/api/v1/recipe-types") && req.method === "POST") {
          writes++;
          assert.equal(JSON.parse(req.body).defaultLocale, "zh-CN");
          return { data: { reviewStatus: "pending", objectPublicId: "catalog01", changeRequestId: "review001" } };
        }
        return common(req);
      }, mobile);
      try {
        await page.goto(fixture.origin + (tag ? "/mods-tag" : "/recipe-types") + "?editor=create");
        await page.getByPlaceholder(tag ? "forge:ingots/iron" : "minecraft:crafting").fill("demo:test");
        const name = page.getByRole("textbox", { name: /Localized name/ }).first();
        await name.fill("English name");
        await page.getByRole("combobox", { name: /Default content language/ }).selectOption("zh-CN");
        assert.equal(await name.inputValue(), "");
        const submit = page.locator('main button[type="submit"]').first();
        assert(await submit.isDisabled());
        await name.fill("中文名称");
        await submit.click();
        await page
          .getByText(/review001/)
          .first()
          .waitFor();
        assert.equal(await name.count(), 0);
        assert.equal(writes, 1);
        await fits(page);
      } finally {
        await close();
      }
    },
  );

test("M-733 expired catalog receipts require a status check and confirmation before reselecting, retaining the ID", async () => {
  let checked = 0;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/catalog-imports/failed001")) {
      checked++;
      return { status: 410, error: "Expired" };
    }
    return common(req);
  }, mobile);
  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        JSON.stringify(["catalog-import", "test048u1", "demo", "version01", "iconrenderer"]),
        "failed001",
      ),
    );
    await page.goto(fixture.origin + "/mods/demo/data/edit?version=version01&import=iconrenderer");
    const retry = page.getByRole("button", { name: "Check import status" });
    const release = page.getByRole("button", { name: "Keep receipt and choose another file" });
    const file = page.locator('main input[type="file"]').first();
    await retry.waitFor();
    assert.equal(checked, 0);
    assert.equal(await release.count(), 0);
    assert(await file.isDisabled());
    await retry.click();
    await page.getByText(/Job expired or not found/).waitFor();
    assert.equal(checked, 1);
    page.once("dialog", (d) => d.dismiss());
    await release.click();
    assert(await file.isDisabled());
    page.once("dialog", (d) => d.accept());
    await release.click();
    await page.getByRole("button", { name: /Resume job.*failed001/ }).waitFor();
    assert(await file.isEnabled());
    await fits(page);
  } finally {
    await close();
  }
});

test("M-724 M-1399 M-1398 switching restores typed ranges, reports either bad bound and leaves a read-only receipt", async () => {
  let saved: { definition: { power: number[] } } | undefined;
  const { page, close } = await fixture.page((req) => {
    if (req.path.endsWith("/content-templates"))
      return {
        data: {
          items: [
            {
              publicId: "template",
              code: "item",
              builtin: true,
              localizations: [],
              names: { "en-US": "Item" },
              definition: {
                fields: [],
                resourceKinds: ["minecraft.item"],
                entryTypes: [
                  {
                    code: "active",
                    enabled: true,
                    names: { "en-US": "Current" },
                    groups: [
                      {
                        code: "parts",
                        names: { "en-US": "Parts" },
                        fields: [{ code: "power", names: { "en-US": "Power" }, type: "range", editable: true }],
                      },
                      {
                        code: "hidden",
                        names: { "en-US": "Hidden group" },
                        fields: [{ code: "hiddenValue", names: { "en-US": "Disabled name" }, type: "text", enabled: false }],
                      },
                    ],
                  },
                  { code: "other", enabled: true, names: { "en-US": "Other" }, groups: [] },
                ],
              },
            },
          ],
        },
      };
    if (req.path.endsWith("/content-resources/resource01")) {
      if (req.method === "PUT") {
        saved = JSON.parse(req.body);
        return { data: { reviewStatus: "pending", publicId: "resource01", changeRequestId: "request002" } };
      }
      return { data: { ...item, details: [{ ...item.details[0], entryTypeCode: "active", definition: { hiddenValue: "historical" } }] } };
    }
    if (req.path.endsWith("/users/me/drafts/complete") && req.method === "POST") return { data: { completed: true } };
    return common(req);
  }, mobile);
  try {
    await page.goto(fixture.origin + "/mods/demo/resources/resource01/edit?version=version01&section=root00001");
    const min = page.getByRole("spinbutton", { name: "Power Minimum" });
    const max = page.getByRole("spinbutton", { name: "Power Maximum" });
    const submit = page.locator('main form button[type="submit"]').first();
    await min.fill("4");
    assert.doesNotMatch(await page.locator("main").innerText(), /Disabled name|Hidden group|historical/);
    await page.getByText(/Enter both bounds/).waitFor();
    await page.getByRole("button", { name: /Go to the first/ }).click();
    assert(await max.evaluate((el) => el === document.activeElement));
    assert(await submit.isDisabled());
    await max.fill("2");
    await page.getByText(/minimum must not exceed/).waitFor();
    assert(await submit.isDisabled());
    await max.fill("8");
    const types = page.locator('main select:has(option[value="other"])');
    let warning = "";
    page.once("dialog", async (d) => {
      warning = d.message();
      await d.accept();
    });
    await types.selectOption("other");
    assert.match(warning, /power.*4.*8/);
    await min.waitFor({ state: "hidden" });
    await types.selectOption("active");
    assert.equal(await min.inputValue(), "4");
    assert.equal(await max.inputValue(), "8");
    await fits(page);
    await submit.click();
    await page.getByText(/Review request ID.*request002/).waitFor();
    assert.deepEqual(saved?.definition, { power: [4, 8] });
    assert.equal(await page.locator("main form").count(), 0);
    await page.getByRole("button", { name: "Copy to a new draft" }).waitFor();
    await fits(page);
  } finally {
    await close();
  }
});

test("W05 imported icon, rejected form token and policy denial preserve the business intent", async () => {
  const writes: { key: string; token: string; body: string }[] = [];
  let issued = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/anti-abuse/form-token")) {
      assert.equal(req.url.searchParams.get("object"), "/api/v1/mods");
      assert.equal(req.url.searchParams.get("action"), "review.submit");
      return { data: { token: "one-time-" + (++issued), fieldName: "contact" + issued, expiresAt: "2099-01-01T00:00:00Z" } };
    }
    if (req.path.endsWith("/mod-imports")) return { data: { id: "done", status: "completed", result: {
      ...mod, iconUrl: "https://api.example.test/fixture-icon", submissionMethod: "modrinth", modrinthProjectId: "m3kaN1sm",
    } } };
    if (req.path === "/fixture-icon") return { bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xwfi3gAAAABJRU5ErkJggg==", "base64"), contentType: "image/png" };
    if (req.path === "/api/v1/mods" && req.method === "POST") {
      writes.push({ key: req.headers["idempotency-key"], token: req.headers["x-anti-abuse-form"], body: req.body });
      if (writes.length === 1) return { status: 502, error: "iconURL", code: "PROJECT_IMAGE_FETCH_FAILED",
        details: { retryable: true, canRemoveIcon: true, requestId: "request01" } };
      if (writes.length === 2) return { status: 409, error: "expired", code: "FORM_TOKEN_INVALID",
        details: { refreshFormToken: true, accepted: false } };
      if (writes.length === 3) return { status: 422, error: "iconURL", code: "PROJECT_IMAGE_STORAGE_DISABLED",
        details: { retryable: false, canRemoveIcon: true } };
      return { status: 403, error: "denied", code: "duplicate_content", details: { requestId: "request04" } };
    }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/new?method=modrinth&url=https://modrinth.com/mod/mekanism");
    await page.getByText(/Imported from Modrinth/).waitFor();
    const icon = page.locator(".editor-icon");
    const site = page.locator('input[data-field="siteId"]');
    await site.fill("working-site");
    await page.locator('main form button[type="submit"]').last().click();
    await icon.getByText(/request01/).waitFor();
    await icon.locator("button:focus").waitFor();
    assert.doesNotMatch(await page.locator("#mod-errors").innerText(), /iconUrl/i);
    await icon.getByRole("button", { name: "Retry" }).click();
    await icon.getByText(/Image storage is off/).waitFor();
    assert.equal(await icon.locator("input[type=file]").isDisabled(), true);
    assert.equal(await icon.locator("button:visible").count(), 1);
    assert.equal(await icon.locator("button:focus").innerText(), "Remove icon and submit");
    assert.equal(writes.length, 3);
    assert(writes[0].key);
    assert.equal(new Set(writes.map(row => row.key)).size, 1);
    assert.equal(new Set(writes.map(row => row.body)).size, 1);
    page.once("dialog", dialog => dialog.dismiss());
    const remove = icon.getByRole("button", { name: "Remove icon and submit" });
    await remove.click();
    assert.equal(writes.length, 3);
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    const problem = page.locator("#mod-errors");
    await problem.getByText(/matching submission/).waitFor();
    assert.doesNotMatch(await problem.innerText(), /permission/);
    assert.equal(await site.inputValue(), "working-site");
    assert.equal(writes.length, 4);
    assert.deepEqual(writes.map(row => row.token), ["one-time-1", "one-time-2", "one-time-3", "one-time-4"]);
    assert.notEqual(writes[0].key, writes[3].key);
    const previous = JSON.parse(writes[0].body);
    assert(previous.iconUrl);
    assert.equal(previous.modrinthProjectId, "m3kaN1sm");
    assert.deepEqual(JSON.parse(writes[3].body), { ...previous, iconUrl: "" });
  } finally { await close(); }
});

test("W05 one introduction and one outer halo, selection and draft survive locale history", async () => {
  const { page, close } = await fixture.page(common, { ...mobile, locale: "zh-CN", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + "/mods/new");
    const field = page.locator('input[data-field="secondaryName"]');
    await field.fill("简体名称");
    assert.equal(await page.locator("main").count(), 1);
    assert.equal(await page.locator("h1").count(), 1);
    assert.equal((await page.locator("body").innerText()).split("正文介绍").length, 2);
    assert.deepEqual(await field.evaluate(node => {
      const style = getComputedStyle(node);
      return [style.fontSize, style.outlineWidth, style.outlineOffset, style.boxShadow];
    }), ["16px", "2px", "2px", "none"]);
    const body = page.locator(".markdown-editor textarea").first();
    await body.fill("Draft");
    await body.press("Control+a");
    await body.press("Control+b");
    assert.equal(await body.inputValue(), "**Draft**");
    await page.locator('[role=toolbar] button[aria-pressed=true]').click();
    assert.equal(await body.inputValue(), "Draft");
    await page.locator('.locale-tabs [aria-selected=true]').press("ArrowRight");
    await page.waitForURL(/editLocale=zh-TW/);
    await body.fill("另一份草稿");
    await page.goBack();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".markdown-editor textarea")?.value === "Draft");
    assert.equal(await field.inputValue(), "简体名称");
    await page.goForward();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".markdown-editor textarea")?.value === "另一份草稿");
    await fits(page);
  } finally { await close(); }
});

for (const dpr of [1, 1.5, 3]) test(`F07 W05 real WebP, PNG and JPEG crops at DPR ${dpr}`, async () => {
  const origin = process.env.NEXT_PUBLIC_API_BASE_URL || "https://api.example.test";
  let written: Buffer | undefined;
  let receipts = 0;
  let reused = false;
  const { page, close } = await fixture.page(req => {
    const receipt = { accessUrl: origin + "/fixture-preview", storageUrl: "/api/v1/oss/files/id/content" };
    if (req.path.endsWith("/oss/uploads/presign")) {
      const ticket = JSON.parse(req.body);
      assert.equal(ticket.contentType, "image/png");
      assert.equal(ticket.originalName, "crop-128x128.png");
      return { data: reused ? { ...receipt, file: { id: "reused" }, uploadRequired: false }
        : { ...ticket, url: origin + "/fixture-put", objectKey: "staging", uploadRequired: true } };
    }
    if (req.path === "/fixture-put") return { data: {} };
    if (req.path.endsWith("/oss/uploads/complete")) {
      const payload = JSON.parse(req.body);
      assert.equal(payload.sizeBytes, written?.length);
      receipts++;
      return { status: 201, data: { id: String(receipts), ...receipt } };
    }
    if (req.path === "/fixture-preview") return { contentType: "image/png", bytes: written };
    return common(req);
  }, { ...(dpr === 3 ? mobile : { viewport: { width: dpr === 1 ? 1440 : 1280, height: dpr === 1 ? 900 : 800 } }),
    deviceScaleFactor: dpr, colorScheme: dpr === 1 ? "light" : "dark", reducedMotion: dpr === 3 ? "reduce" : "no-preference" });
  page.on("request", request => {
    if (request.method() === "PUT" && request.url().endsWith("/fixture-put")) written = request.postDataBuffer() ?? undefined;
  });
  try {
    await page.goto(fixture.origin + "/mods/new");
    const field = page.locator(".editor-icon");
    const input = field.locator("input[type=file]");
    const dialog = page.locator("dialog.crop-dialog");
    const canvas = dialog.locator("canvas[tabindex]");
    const pixels = Buffer.alloc(640 * 320 * 4);
    for (let y = 0; y < 320; y++) for (let x = 0; x < 640; x++) {
      const k = (y * 640 + x) * 4;
      pixels[k] = Math.round(255 * x / 640);
      pixels[k + 1] = Math.round(255 * y / 320);
      pixels[k + 3] = Math.abs(x - 320) < 40 ? 0 : Math.abs(x - 320) < 70 ? 128 : 255;
    }
    const raw = { width: 640, height: 320, channels: 4 as const };
    const source = sharp(pixels, { raw });
    const animation = sharp(Buffer.concat([pixels, Buffer.alloc(pixels.length, 255)]), {
      raw: { ...raw, height: 640, pageHeight: 320 },
    });
    const png = await source.clone().png().toBuffer();
    for (const [name, buffer] of [
      ["alpha.webp", await source.clone().webp().toBuffer()],
      ["opaque.webp", await source.clone().removeAlpha().webp().toBuffer()],
      ["lossless.webp", await source.clone().webp({ lossless: true }).toBuffer()],
      ["first.webp", await animation.webp({ delay: [60, 60], lossless: true }).toBuffer()],
      ["alpha.png", png],
      ["opaque.jpeg", await source.clone().jpeg().toBuffer()],
    ] as const) {
      const chooser = page.waitForEvent("filechooser");
      await field.locator("button").first().click();
      await (await chooser).setFiles({ name, mimeType: "image/" + name.split(".")[1], buffer });
      await canvas.waitFor();
      const frame = dialog.locator(".crop-frame");
      const handle = frame.locator('[data-handle="nw"]');
      await handle.waitFor();
      await dialog.evaluate(async el => Promise.all(el.getAnimations().map(a => a.finished)));
      if (name === "alpha.webp") {
        if (dpr === 3) {
          await fits(page);
          assert.equal(await dialog.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
        }
        for (const target of [dialog.locator("h2"), dialog.locator("output"), dialog.locator("footer .button-primary")]) {
          const sample = await contrast(target);
          assert.equal(sample.computedTheme, dpr === 1 ? "light" : "dark");
          assert(sample.ratio >= 4.5, JSON.stringify(sample));
        }
      }
      assert.equal(await dialog.locator("input[type=range]").count(), 0);
      assert.equal(await frame.locator(".crop-handle:visible").count(), 8);
      const corner = (await handle.boundingBox())!;
      assert(corner.width >= (dpr === 3 ? 44 : 28) && corner.height >= (dpr === 3 ? 44 : 28));
      const before = (await frame.boundingBox())!;
      const preview = () => dialog.locator(".crop-tools canvas").evaluate(c => (c as HTMLCanvasElement).toDataURL());
      const initial = await preview();
      const start = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 };
      const end = { x: start.x + 18, y: start.y + 18 };
      if (dpr === 3) {
        const session = await page.context().newCDPSession(page);
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await session.detach();
      } else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 6 });
        await page.mouse.up();
      }
      await page.waitForFunction(width => document.querySelector(".crop-frame")!.getBoundingClientRect().width < width - 15, before.width);
      const resized = (await frame.boundingBox())!;
      assert(Math.abs(resized.width - resized.height) < .1 && Math.abs(before.x + before.width - resized.x - resized.width) < .2);
      assert.notEqual(await preview(), initial);
      await dialog.getByRole("button", { name: "Reset crop" }).click();
      assert.equal(await preview(), initial);
      await canvas.press("-");
      await canvas.press("-");
      await canvas.press("+");
      await canvas.press("-");
      await canvas.scrollIntoViewIfNeeded();
      const rect = (await canvas.boundingBox())!;
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 6, y + 3, { steps: 4 });
      await page.mouse.up();
      await canvas.press("Shift+ArrowRight");
      const selection = async () => (await dialog.locator("output").innerText()).match(/\d+/g)!.map(Number);
      const [left, top, percent, movedSide] = await selection();
      assert(left > (640 - movedSide) / 2 && top > 0 && percent < 100);
      // Leave this resize in the exported image. The opposite corner must stay fixed.
      const se = (await frame.locator('[data-handle="se"]').boundingBox())!;
      await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
      await page.mouse.down();
      await page.mouse.move(se.x + se.width / 2 - 16, se.y + se.height / 2 - 16, { steps: 4 });
      await page.mouse.up();
      const [finalX, finalY, , side, height] = await selection();
      assert.deepEqual([finalX, finalY, height], [left, top, side]);
      assert(side < movedSide, name);
      const check = await canvas.evaluate(element => {
        const c = element as HTMLCanvasElement;
        return [c.width, Math.round(c.clientWidth * devicePixelRatio), getComputedStyle(c.parentElement!).outlineWidth,
          c.getContext("2d")!.getImageData(c.width / 2, c.height / 2, 1, 1).data[3]];
      });
      assert.equal(check[0], check[1]);
      assert.equal(check[2], "2px");
      if (!name.startsWith("opaque")) assert.equal(check[3], 0);
      if (name === "alpha.webp" && process.env.P2_SCREENSHOTS) {
        await dialog.screenshot({ path: process.env.P2_SCREENSHOTS + "/crop-" + dpr + ".png", scale: "css" });
      }
      const complete = page.waitForResponse(response => response.url().endsWith("/oss/uploads/complete"));
      await dialog.locator("footer .button-primary").click();
      await complete;
      await field.getByText("Uploaded to this site").waitFor();
      assert(written);
      assert.equal((await sharp(written).metadata()).format, "png");
      const { data, info } = await sharp(written).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([info.width, info.height], [128, 128]);
      if (!name.startsWith("opaque")) {
        assert.equal(data[4 * (64 * 128 + 64) + 3], 0);
        assert(data.some((alpha, k) => k % 4 === 3 && alpha > 120 && alpha < 136));
      }
      const sample = (16 * 128 + 16) * 4;
      assert(Math.abs(data[sample] - 255 * (left + 16.5 / 128 * side) / 640) < 5);
      assert(Math.abs(data[sample + 1] - 255 * (top + 16.5 / 128 * side) / 320) < 5);
      const bottom = data[4 * (112 * 128 + 112) + 1];
      const expected = (size: number) => 255 * (top + 112.5 / 128 * size) / 320;
      assert(Math.abs(bottom - expected(side)) < 5 && Math.abs(bottom - expected(movedSide)) > 5, name);
    }
    for (const buffer of [Buffer.from("broken"), await source.clone().resize(64, 64).png().toBuffer()]) {
      await input.setInputFiles({ name: "same.png", mimeType: "image/png", buffer });
      await dialog.getByRole("alert").waitFor();
      assert.equal(await canvas.count(), 0);
      assert(await dialog.locator("footer .button-primary").isDisabled());
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    }
    reused = true;
    await input.setInputFiles({ name: "same.png", mimeType: "image/png", buffer: png });
    await dialog.locator("footer .button-primary").click();
    await field.getByText("Uploaded to this site").waitFor();
    assert.equal(receipts, 6);
    assert.equal(await field.getByRole("alert").count(), 0);
  } finally { await close(); }
});

test("W05 failed token preparation can be retried, replaces the trap and respects a write cooldown", async () => {
  let issues = 0;
  let writes = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/anti-abuse/form-token")) {
      if (++issues === 1) return { status: 503, error: "unavailable", code: "FORM_TOKEN_UNAVAILABLE", retryAfter: 1 };
      return { data: { token: "credential" + issues, fieldName: "trap" + issues, expiresAt: "2099-01-01T00:00:00Z" } };
    }
    if (req.method === "POST" && req.path === "/api/v1/mods") {
      writes++;
      return { status: 429, error: "limited", code: "rate_limited", retryAfter: 2 };
    }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/new");
    const verify = page.locator(".editor-actions");
    await verify.getByText(/Submission verification is unavailable/).waitFor();
    const site = page.locator('input[data-field="siteId"]');
    await site.fill("keep-site");
    await page.locator('input[data-field="primaryName"]').fill("Keep name");
    await page.getByRole("textbox", { name: "Mod ID", exact: true }).fill("kept");
    await verify.getByRole("button", { name: "Retry" }).click();
    await verify.locator('[name="trap2"]').waitFor({ state: "attached" });
    await verify.locator('[type="submit"]').click();
    await page.locator("#mod-errors").waitFor();
    assert(await verify.locator('[type="submit"]').isDisabled());
    await page.waitForTimeout(700);
    assert.equal(issues, 2);
    await verify.locator('[name="trap3"]').waitFor({ state: "attached" });
    assert.equal(writes, 1);
    assert.equal(await site.inputValue(), "keep-site");
    assert.equal(await verify.locator('[name="trap2"]').count(), 0);
    assert.doesNotMatch(await page.locator("#mod-errors").innerText(), /permission/);
  } finally { await close(); }
});

test("M-388 a failed cropped icon stays staged and blocks submission until explicitly discarded", async () => {
  let tickets = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path.endsWith("/oss/uploads/presign")) { tickets++; return { status: 422, code: "OSS_RASTER_INVALID", error: "Bad upload" }; }
    return common(req);
  });
  try {
    await page.goto(fixture.origin + "/mods/new");
    const submit = page.locator("main form button[type=submit]");
    const field = page.locator(".editor-icon");
    const buffer = await sharp({create: {width:256, height:256, channels:4, background:"#146a4a"}}).png().toBuffer();
    await field.locator("input[type=file]").setInputFiles({name:"square.png", mimeType:"image/png", buffer});
    await page.locator("dialog.crop-dialog footer .button-primary").click();
    await field.getByRole("alert").waitFor();
    assert.ok(await submit.isDisabled());
    await field.getByRole("button", {name:"Retry", exact:true}).click();
    await field.getByRole("alert").waitFor();
    assert.ok(await submit.isDisabled());
    assert.equal(tickets, 2);
    await field.getByRole("button", {name:"Discard this upload", exact:true}).click();
    await field.getByRole("alert").waitFor({state:"hidden"});
    assert.ok(await submit.isEnabled());
  } finally { await close(); }
});
