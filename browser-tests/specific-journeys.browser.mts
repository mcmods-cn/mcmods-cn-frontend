import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
const common: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
};
const controlled = (handler: APIHandler) => fixture.page(async request => await handler(request) ?? common(request));
before(async () => fixture.start());
after(async () => fixture.close());

// These use the shipped production components and native browser events.
// API responses are synthetic, including OSS deduplication and import results;
// they do not establish database persistence, real translation, or ZIP parsing.
test("FP012 content-language selections survive a UI language switch and save the selected values", { timeout: 30_000 }, async () => {
  let reads = 0;
  const saves: unknown[] = [];
  const settings = { primaryLocale: "en-US", secondaryLocale: "zh-CN", editableLocales: ["en-US", "zh-CN", "fr-FR", "ja-JP"] };
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/users/me/content-languages") {
      if (method === "PUT") { const payload = JSON.parse(body); saves.push(payload); return { data: { ...settings, ...payload } }; }
      reads++; return { data: settings };
    }
    if (path === "/api/v1/users/me/profile-settings") return { data: { publicId: "test048u1", username: "Test reviewer", signature: "Synthetic signature", signatureMaxBytes: 1000, avatarUrl: "", profileBackgroundUrl: "", timezone: "UTC", messageReceive: true, showOnlineStatus: false, onlineStatus: "hidden", publicCardStatSlots: [], cardStatisticOptions: [], canUpdateAvatar: false, canUseAnimatedAvatar: false } };
    if (path === "/api/v1/users/me/notification-settings") return { data: { emailEnabled: false, projectUpdatesEnabled: true } };
    if (path === "/api/v1/users/me/overview") return { data: { followers: 0, following: 0, blocked: 0, aiBalance: { limitTokens: 0, remainingTokens: 0, usedTokens: 0, reservedTokens: 0, unlimited: false } } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user?section=settings`);
    let preferences = page.getByRole("heading", { name: "Content language preferences", exact: true }).locator("xpath=ancestor::section[1]");
    const selectLanguage = async (index: number, name: string) => {
      await preferences.locator("button.field").nth(index).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("button[aria-pressed]").filter({ hasText: name }).click();
      await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    };
    await selectLanguage(0, "Français (France)");
    await selectLanguage(1, "日本語 (日本)");
    assert.match(await preferences.locator("button.field").nth(0).innerText(), /Français \(France\)/);
    assert.match(await preferences.locator("button.field").nth(1).innerText(), /日本語 \(日本\)/);
    const readsBeforeLanguageSwitch = reads;
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    preferences = page.getByRole("heading", { name: "内容语言偏好", exact: true }).locator("xpath=ancestor::section[1]");
    assert.match(await preferences.locator("button.field").nth(0).innerText(), /Français \(France\)/);
    assert.match(await preferences.locator("button.field").nth(1).innerText(), /日本語 \(日本\)/);
    assert.equal(reads, readsBeforeLanguageSwitch, "Changing UI language must not reload and overwrite selected content languages");
    await preferences.getByRole("button", { name: "保存语言偏好", exact: true }).click();
    await preferences.getByText("内容语言偏好已保存。", { exact: true }).waitFor();
    assert.deepEqual(saves, [{ primaryLocale: "fr-FR", secondaryLocale: "ja-JP" }]);
    await page.setViewportSize({ width: 390, height: 844 });
    const navigation = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "用户设置", exact: true }) });
    // ResizeObserver mounts the paging controls when the desktop row becomes
    // scrollable. Measure the phone track after those controls take their space.
    await navigation.getByRole("button").first().waitFor();
    assert.equal(await navigation.locator('a[aria-current="page"]').innerText(), "用户设置");
    const layout = await navigation.locator(".section-track").evaluate(nav => ({
      width: nav.clientWidth,
      content: nav.scrollWidth,
      pageFits: document.documentElement.scrollWidth <= window.innerWidth,
      selectedInView: (() => {
        const selected = nav.querySelector('a[aria-current="page"]')!.getBoundingClientRect();
        const area = nav.getBoundingClientRect();
        return selected.left >= area.left && selected.right <= area.right;
      })(),
      singleLine: Array.from(nav.querySelectorAll("a")).every(link => {
        const range = document.createRange();
        range.selectNodeContents(link);
        return range.getClientRects().length === 1;
      }),
    }));
    assert(layout.pageFits && layout.content > layout.width && layout.selectedInView && layout.singleLine, JSON.stringify(layout));
  } finally { await browser.close(); }
});

test("FP051 imported recipe edit opens its actual type and preserves the draft through a failed write", { timeout: 40_000 }, async () => {
  const recipeId = "recipe-real-01";
  const typeId = "type-real-01";
  const canonicalType = "minecraft:crafting";
  const templateId = "template-real-01";
  const typeOptions = Promise.withResolvers<APIReply>();
  const typeOptionsStarted = Promise.withResolvers<void>();
  const typeOptionsReply = { data: { items: [{ publicId: typeId, canonicalId: canonicalType, name: "Synthetic crafting" }], total: 1 } };
  let recipeReads = 0;
  const writes: Array<Record<string, unknown>> = [];
  const popupErrors: string[] = [];
  const template = { publicId: templateId, recipeTypePublicId: typeId, templateKey: "synthetic_crafting", canvas: { width: 176, height: 86, imageScale: 1 }, slots: [{ slotKey: "result", role: "output", outputIndex: 0, rect: { x: 100, y: 20, width: 18, height: 18 } }] };
  const browser = await controlled(({ path, method, body, url }) => {
    if (path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [] } };
    if (path === "/api/v1/mods/fixture-mod/content-resources/resource01") return { data: { entityId: "resource01", kindCode: "minecraft.item", canonicalId: "fixture:item", capabilities: { editResource: false }, versions: [{ publicId: "version01", label: "1.21", hasDetail: true, registry: "minecraft:item", revisionId: "export-revision-01" }], details: [{ versionPublicId: "version01", sectionPublicId: "section01", entryTypeCode: "default", defaultLocale: "en-US", definition: {}, localizations: [{ locale: "en-US", name: "Synthetic item", summary: "", contentMarkdown: "" }] }] } };
    if (path === "/api/v1/mods/fixture-mod/content-resources/resource01/similar") return { data: { groupId: "", items: [] } };
    if (path === "/api/v1/export-revisions/export-revision-01/entry-detail") {
      assert.equal(url.searchParams.get("publicId"), "resource01");
      return { data: { publicId: "resource01", data: {}, modelAvailable: false, modelAssetPaths: [], recipes: [{ publicId: recipeId, recipeId: "fixture:crafting_source", type: canonicalType, jeiLayout: { underlying_recipe_type_id: canonicalType, layout_kind: "unknown", slots: [] } }], uses: [], versions: [] } };
    }
    if (path === "/api/v1/content-metrics/resource01/view") return { data: {} };
    if (path === "/api/v1/content-metrics/resource01") return { status: 503, error: "Synthetic unrelated metrics unavailable" };
    if (path === "/api/v1/comment-targets/mod_resource/resource01~version01/comments") return { data: { items: [], total: 0, nextCursor: "", capabilities: { canCreate: false } } };
    if (path === `/api/v1/catalog/recipes/${recipeId}`) {
      if (method === "PUT") {
        writes.push(JSON.parse(body));
        if (writes.length === 1) return { status: 503, error: "Controlled recipe write failure" };
        return { data: { objectPublicId: recipeId, revisionId: "revision-after", reviewStatus: "approved" } };
      }
      recipeReads++;
      if (recipeReads === 1) return { status: 503, error: "Controlled recipe resolution failure" };
      return { data: { publicId: recipeId, recipeTypePublicId: typeId, templatePublicId: templateId, canonicalSourceId: "fixture:crafting_source", applicableVersions: ["1.21"], defaultLocale: "en-US", localizations: [{ locale: "en-US", name: "Synthetic imported recipe", summary: "", contentMarkdown: "", provenance: "import", reviewStatus: "approved", editable: true }], publishedRevisionId: "revision-before", reviewStatus: "approved", definition: {}, bindings: { result: { candidates: [{ resourcePublicId: "resource01", canonicalId: "fixture:item", kindCode: "minecraft.item", name: "Synthetic item", amount: null }] } } } };
    }
    if (path === "/api/v1/recipe-types") { typeOptionsStarted.resolve(); return typeOptions.promise; }
    if (path === "/api/v1/catalog/recipe-source-versions") return { data: { items: [] } };
    if (path === `/api/v1/recipe-types/${typeId}/templates`) return { data: { items: [template] } };
    if (path === `/api/v1/recipe-templates/${templateId}`) return { data: template };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01?version=version01&section=section01`);
    const edit = page.locator(`a[href*="recipePublicId=${recipeId}"][target="_blank"]`);
    await edit.waitFor();
    const entryURL = new URL((await edit.getAttribute("href"))!, fixture.origin);
    assert.equal(entryURL.searchParams.has("publicId"), false, "The imported canonical type must not masquerade as a public ID");
    const opened = page.waitForEvent("popup");
    await edit.click();
    const popup = await opened;
    popup.setDefaultTimeout(5000);
    popup.on("pageerror", error => popupErrors.push(error.message));
    await popup.getByText("The editor data could not be loaded. Try again.", { exact: true }).waitFor();
    await popup.getByRole("button", { name: "Retry", exact: true }).click();
    assert.equal(new URL(popup.url()).searchParams.get("recipePublicId"), recipeId);
    const name = popup.getByLabel("Localized name", { exact: true });
    await name.waitFor();
    assert.equal(await name.inputValue(), "Synthetic imported recipe");
    await typeOptionsStarted.promise;
    const typeSelect = popup.getByLabel(/^Recipe methods/);
    assert.equal(await typeSelect.isDisabled(), true, "the imported recipe's type cannot be changed while its independent options request is pending");
    assert.equal(await typeSelect.locator("option").count(), 1);
    assert.match(await typeSelect.locator("option").innerText(), /Loading recipe methods/);
    typeOptions.resolve(typeOptionsReply);
    await typeSelect.locator(`option[value="${typeId}"]`).waitFor({ state: "attached" });
    assert.equal(await typeSelect.inputValue(), typeId);
    assert.equal(await popup.getByLabel("Canonical source ID", { exact: true }).inputValue(), "fixture:crafting_source");
    const amount = popup.getByLabel("Amount", { exact: true });
    assert.equal(await amount.inputValue(), "", "unknown imported amounts must not become one");
    await name.fill("Edited imported recipe");
    assert.equal(await popup.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    await amount.fill("0");
    assert.equal(await amount.inputValue(), "0");
    assert.equal(await popup.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    await amount.fill("2.5");
    await popup.getByRole("button", { name: "Save", exact: true }).click();
    await popup.getByText("Controlled recipe write failure", { exact: true }).waitFor();
    assert.equal(await name.inputValue(), "Edited imported recipe", "An unsuccessful mutation keeps the user's input");
    const closed = popup.waitForEvent("close");
    await popup.getByRole("button", { name: "Save", exact: true }).click();
    await closed;
    assert.equal(recipeReads, 2, "the editor reuses the recipe loaded by the successful retry");
    assert.equal(writes.length, 2);
    for (const write of writes) {
      assert.equal(write.recipeTypePublicId, typeId);
      assert.equal(write.templatePublicId, templateId);
      assert.equal(write.baseRevisionId, "revision-before");
      assert.deepEqual(write.applicableVersionIds, ["1.21"]);
      assert.equal((write.bindings as Record<string, { candidates: { amount: number }[] }>).result.candidates[0].amount, 2.5);
      assert.deepEqual(write.localizations, [{ locale: "en-US", name: "Edited imported recipe", summary: "", contentMarkdown: "" }]);
    }
    assert.deepEqual(popupErrors, []);
  } finally { typeOptions.resolve(typeOptionsReply); await browser.close(); }
});

test("FP068 two native ZIP drops cannot start another import while the initial job POST is pending", { timeout: 35_000 }, async () => {
  const initialJob = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const completed = Promise.withResolvers<APIReply>();
  const presigns: Array<Record<string, unknown>> = [];
  const creations: unknown[] = [];
  let polled = 0;
  const job = { id: "job-one", modSiteId: "fixture-mod", packageId: "package-one", targetVersionPublicId: "version01", overwriteExistingImportData: false, status: "ready", progress: 100, currentStage: "ready", errorCode: "", errorDetail: {}, deduplicated: false, reviewRequired: false, configuredModids: [], detectedModids: [], primaryDetectedModid: "", modidConfirmationRequired: false, createdAt: "2026-10-02T00:00:00Z", updatedAt: "2026-10-02T00:00:00Z" };
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/mods/fixture-mod/editor") return { data: { uniqueId: "fixturemod", siteId: "fixture-mod", primaryName: "Fixture mod", compatibilities: [] } };
    if (path === "/api/v1/mods/fixture-mod/content-versions") return { data: { items: [{ publicId: "version01", label: "Fixture version", minecraftVersions: ["1.21"], loaders: [], modVersion: "1", status: "active" }] } };
    if (path === "/api/v1/mods/fixture-mod/content-templates" || path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [] } };
    if (path === "/api/v1/mods/fixture-mod/export-imports/active") return { data: { job: null } };
    if (path === "/api/v1/mods/fixture-mod/export-imports/uploads/presign" && method === "POST") {
      const payload = JSON.parse(body); presigns.push(payload);
      return { data: { uploadRequired: false, originalName: payload.originalName, sizeBytes: payload.sizeBytes, file: { id: "file-one" } } };
    }
    if (path === "/api/v1/mods/fixture-mod/export-imports" && method === "POST") { creations.push(JSON.parse(body)); started.resolve(); return initialJob.promise; }
    if (path === "/api/v1/mods/fixture-mod/export-imports/job-one" && method === "GET") { polled++; return completed.promise; }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?version=version01&import=exporter`);
    await page.getByRole("button", { name: "mcmods_exporter", exact: true }).click();
    const input = page.locator('input[accept=".zip,application/zip"]').first();
    await page.waitForFunction(() => (document.querySelector('input[accept=".zip,application/zip"]') as HTMLInputElement | null)?.disabled === false);
    const dropZone = input.locator("..");
    await page.getByText("The source ZIP is private.", { exact: false }).waitFor();
    assert.equal(await page.getByRole("link", { name: /Back to Fixture mod/ }).getAttribute("href"), "/mods/fixture-mod");
    await page.getByText("1.21 · 1", { exact: true }).waitFor();
    await input.setInputFiles({ name: "readme.txt", mimeType: "text/plain", buffer: Buffer.from("test") });
    await page.getByText(/Choose a ZIP exported by mcmods_exporter/i).waitFor();
    assert.equal(presigns.length, 0);

    await dropZone.evaluate(node => {
      for (const filename of ["first.zip", "second.zip"]) {
        const data = new DataTransfer();
        data.items.add(new File(["synthetic importer bytes"], filename, { type: "application/zip" }));
        node.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
      }
    });
    await started.promise;
    assert.equal(await input.isDisabled(), true);
    await dropZone.evaluate(async node => {
      const data = new DataTransfer();
      data.items.add(new File(["third synthetic ZIP"], "third.zip", { type: "application/zip" }));
      node.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    assert.equal(presigns.length, 1, "The second same-tick drop must not start a second persisted upload");
    assert.equal(presigns[0].originalName, "first.zip");
    assert.deepEqual(creations, [{ ossFileId: "file-one", targetVersionPublicId: "version01", overwriteExistingImportData: false }]);
    assert.equal(polled, 0, "The job response is still pending");
    initialJob.resolve({ status: 202, data: { ...job, status: "queued", currentStage: "queued", progress: 0, reviewRequired: true } });
    await page.getByText("Queued", { exact: true }).waitFor();
    assert.equal(await page.getByText(/awaiting review/i).count(), 0);
    completed.resolve({ data: { ...job, status: "partial", currentStage: "review", reviewRequired: true } });
    await page.getByText("Partial import complete", { exact: true }).waitFor();
    await page.getByText("This import is awaiting review.", { exact: false }).waitFor();
    assert.equal(await page.getByText("File uploaded. You can close this window.", { exact: false }).count(), 0);
    await page.waitForFunction(() => (document.querySelector('input[accept=".zip,application/zip"]') as HTMLInputElement | null)?.disabled === false);
    assert.equal(polled, 1, "Only the returned job is monitored to completion");
    assert.equal(presigns.length, 1);
    assert.equal(creations.length, 1);
  } finally { initialJob.resolve({ data: job }); completed.resolve({ data: job }); await browser.close(); }
});

for (const [source, endpoint, fileName] of [
  ["exporter", "export-imports", "test.zip"],
  ["iconrenderer", "catalog-imports", "icons.json"],
] as const) {
  test(`committed ${source} imports recover status without creating or uploading again`, { timeout: 35_000 }, async () => {
    const id = "8f5bb7b3-0541-4eb1-9471-77cc7e8a5d1f";
    const root = `/api/v1/mods/fixture-mod/${endpoint}`;
    const writes: string[] = [];
    let statusReads = 0;
    const browser = await controlled(({ path, method }) => {
      if (path === "/api/v1/mods/fixture-mod/editor") return { data: { uniqueId: "fixturemod", siteId: "fixture-mod", primaryName: "Fixture mod", compatibilities: [] } };
      if (path === "/api/v1/mods/fixture-mod/content-versions") return { data: { items: [{ publicId: "version01", label: "Fixture version", minecraftVersions: ["1.21"], loaders: [], modVersion: "1", status: "active" }] } };
      if (path === "/api/v1/mods/fixture-mod/content-templates" || path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [] } };
      if (path === "/api/v1/mods/fixture-mod/export-imports/active") return { data: { job: null } };
      if (method === "POST" && path.startsWith(root)) {
        writes.push(path);
        if (path === `${root}/uploads/presign`) return { data: { uploadRequired: false, file: { id: "file-receipt" } } };
        if (path === root) return { status: 500, error: "Import accepted; status unavailable", code: "import_job_accepted_status_unavailable", details: { jobId: id } };
      }
      if (method === "GET" && path === `${root}/${id}`) {
        statusReads++;
        if (statusReads === 1) return { status: 503, error: "Temporary status outage" };
        return { data: { id, status: "ready", progress: 100, currentStage: "ready", reviewRequired: true, errorDetail: {}, detectedModids: [], configuredModids: [] } };
      }
    });
    try {
      const { page } = browser;
      await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?version=version01&import=${source}`);
      const selector = source === "exporter" ? 'input[accept=".zip,application/zip"]' : 'input[accept=".json,.ndjson"]';
      const input = page.locator(selector).first();
      await input.locator("..").waitFor({ state: "visible" });
      await page.waitForFunction(selector => document.querySelector<HTMLInputElement>(selector)?.disabled === false, selector);
      await input.setInputFiles({ name: fileName, mimeType: source === "exporter" ? "application/zip" : "application/json", buffer: Buffer.from(source === "exporter" ? "synthetic exporter bytes" : "[{}]") });
      const notice = page.getByText(`Import ${id} was accepted. Its status is temporarily unavailable.`, { exact: true });
      await notice.waitFor({ timeout: 8000 });
      assert.equal(await input.isDisabled(), true);
      if (source === "iconrenderer") {
        await page.reload();
        await notice.waitFor();
        assert.equal(await input.isDisabled(), true);
      }
      await page.getByRole("button", { name: "Check import status", exact: true }).click();
      await page.getByText(source === "exporter" ? /This import is awaiting review/ : /awaiting review|pending review|submitted for review/i).first().waitFor();
      await page.waitForFunction(selector => document.querySelector<HTMLInputElement>(selector)?.disabled === false, selector);
      assert.deepEqual(writes, [`${root}/uploads/presign`, root]);
      assert.equal(statusReads, 2);
    } finally { await browser.close(); }
  });
}

test("private comment watches can continue an empty visible page and a stale filter cannot replace unread results", { timeout: 30_000 }, async () => {
  const mutedStarted = Promise.withResolvers<void>();
  const mutedReply = Promise.withResolvers<APIReply>();
  const reads: string[] = [];
  let marked = 0;
  const stamp = "2026-11-01T00:00:00Z";
  const watch = (id: string, title: string) => ({ id, comment: { id: id + "-comment", author: { username: "Test author" }, body: "Test body" },
    target: { title, url: "/mods/fixture" }, mutedForever: false, unreadCount: 1, watchedReplies: 1, createdAt: stamp, lastActivityAt: stamp });
  const browser = await controlled(({ path, method, url }) => {
    if (path === "/api/v1/users/me/profile-settings" || path === "/api/v1/users/me/overview" || path === "/api/v1/users/me/notification-settings")
      return { status: 503, error: "Independent account panel unavailable" };
    if (path === "/api/v1/users/me/comment-watches") {
      const filter = url.searchParams.get("filter");
      const cursor = url.searchParams.get("cursor") ?? "";
      reads.push(filter + "/" + cursor);
      if (filter === "muted") { mutedStarted.resolve(); return mutedReply.promise; }
      if (filter === "unread") return { data: { items: marked ? [] : [watch("unread", "Unread branch")], nextCursor: "" } };
      return { data: cursor ? { items: [watch("visible", "Visible later branch")], nextCursor: "" } : { items: [], nextCursor: "opaque+/=" } };
    }
    if (path === "/api/v1/comment-watches/unread/read" && method === "POST") { marked++; return { data: {} }; }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user?section=comment-watches`);
    const panel = page.getByRole("heading", { name: "My watches", exact: true }).locator("xpath=ancestor::section[1]");
    await panel.getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByRole("link", { name: "Visible later branch" }).waitFor();
    await panel.getByRole("button", { name: "Previous", exact: true }).click();
    await panel.getByRole("button", { name: "Next", exact: true }).waitFor();
    const filter = panel.getByRole("combobox", { name: "Filter watches" });
    await filter.selectOption("muted"); await mutedStarted.promise;
    await filter.selectOption("unread");
    await panel.getByRole("link", { name: "Unread branch" }).waitFor();
    mutedReply.resolve({ data: { items: [watch("late", "Stale muted branch")], nextCursor: "" } });
    await panel.getByRole("button", { name: "Mark read", exact: true }).click();
    await panel.getByText("No comment branches are being watched.", { exact: true }).waitFor();
    assert.equal(marked, 1);
    assert.ok(reads.includes("all/opaque+/=")); assert.equal(reads.at(-1), "unread/");
    assert.equal(await panel.getByRole("link", { name: "Stale muted branch" }).count(), 0);
  } finally { mutedReply.resolve({ data: { items: [], nextCursor: "" } }); await browser.close(); }
});

test("the selected activity range never labels a previous total and retries its own failed read", { timeout: 30_000 }, async () => {
  let sevenDayReads = 0;
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/users/me/profile-settings" || path === "/api/v1/users/me/overview" || path === "/api/v1/users/me/notification-settings")
      return { status: 503, error: "Independent account panel unavailable" };
    if (path !== "/api/v1/users/me/statistics") return;
    const range = url.searchParams.get("range");
    if (range === "7d" && ++sevenDayReads === 1) return { status: 503, error: "Range temporarily unavailable" };
    return { data: { range, selectedRange: { actionCount: range === "all" ? 777 : 0 }, contentCreation: [], community: {},
      level: { level: 1, experience: 0, experienceInLevel: 0, experienceToNextLevel: 10, lifetimeExperience: 0, progressPercent: 0 } } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user?section=statistics`);
    await page.getByText("777", { exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Time range" }).selectOption("7d");
    const error = page.getByRole("alert").filter({ hasText: "Range temporarily unavailable" });
    await error.waitFor();
    assert.equal(await page.getByText("777", { exact: true }).count(), 0);
    await error.getByRole("button", { name: "Retry" }).click();
    const operations = page.getByText("Operations", { exact: true }).locator("..").filter({ has: page.locator("strong") });
    await operations.locator("strong").filter({ hasText: /^0$/ }).waitFor();
    assert.equal(sevenDayReads, 2);
  } finally { await browser.close(); }
});

test("removing the only blocked user on the last page returns to the remaining users", async () => {
  const users = Array.from({ length: 25 }, (_, index) => ({ id: `user-${index + 1}`, username: `Blocked user ${index + 1}`, signature: "", avatarUrl: "" }));
  const pages: number[] = [];
  let deletions = 0;
  const browser = await controlled(({ path, method, url }) => {
    if (path === "/api/v1/users/test048u1/profile") return { data: { id: "test048u1", username: "Reviewer", isOwn: true, followers: 0, following: 0, blocked: users.length } };
    if (path === "/api/v1/users/me/blocks") {
      const page = Number(url.searchParams.get("page"));
      pages.push(page);
      return { data: { items: users.slice((page - 1) * 24, page * 24), total: users.length, page, pageSize: 24 } };
    }
    if (path === "/api/v1/users/user-25/block" && method === "DELETE") {
      deletions++;
      users.splice(24, 1);
      return { data: { blocked: false } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user/test048u1/blocked`);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const last = page.getByRole("article").filter({ hasText: "Blocked user 25" });
    await last.getByRole("button", { name: "Unblock" }).click();
    await page.getByText("Blocked user 1", { exact: true }).waitFor({ timeout: 5_000 });
    assert.equal(await page.getByRole("article").count(), 24);
    assert.equal(await page.getByText("Blocked user 25", { exact: true }).count(), 0);
    assert.equal(deletions, 1);
    assert.deepEqual(pages, [1, 2, 1]);
  } finally { await browser.close(); }
});

test("a rejected community submission shows the review decision to its author", async () => {
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/users/me/content-languages") return { data: { primaryLocale: "en-US", secondaryLocale: "", editableLocales: ["en-US"] } };
    if (path === "/api/v1/review-locks/community_post/testpost1") return { data: { blocked: false } };
    if (path === "/api/v1/projects/testpost1/follow") return { data: { following: false } };
    if (path === "/api/v1/comment-targets/community_post/testpost1/comments") return { data: { items: [], total: 0, capabilities: { canCreate: false } } };
    if (path === "/api/v1/community/posts/testpost1") return { data: { id: "testpost1", kind: "tutorial", title: "My submission", sourceLocale: "en-US",
      bodyMarkdown: "Tutorial draft", minecraftVersions: [], authorId: "test048u1", authorName: "Test reviewer", reviewStatus: "rejected",
      projects: [], resources: [], canEdit: true, canResolve: false } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tutorials/testpost1`);
    const header = page.getByRole("heading", { name: "My submission", exact: true }).locator("xpath=ancestor::header");
    await header.getByText("Rejected", { exact: true }).waitFor({ timeout: 5_000 });
    assert.equal(await header.getByText("Pending review", { exact: true }).count(), 0);
  } finally { await browser.close(); }
});

test("recipe shopping quantities preserve range text and case-sensitive units when combining matching inputs", async () => {
  const quantities = [
    { amount_text: "1–3" }, { amount_text: "1–3" }, { amount: 2, unit: "mB" }, { amount: 3, unit: "mB" }, { amount: 1, unit: "MB" }, { amount: 0 }, {},
  ];
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/catalog/recipes/ingredient/render") return { data: {
      publicId: "ingredient", recipeId: "fixture:amounts", revisionId: "revision1",
      layout: { canvas: { width: 150, height: 18 }, slots: quantities.map((quantity, index) => ({
        role: "input", slot_id: String(index), rect: { x: index * 18, y: 0, width: 18, height: 18 },
        alternatives: [{ id: "fixture:material", kind: "item", ...quantity }],
      })) },
    } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/recipe-types?recipePublicId=ingredient");
    const rows = page.locator("#recipe-ingredient aside li");
    await rows.first().waitFor();
    assert.deepEqual(await rows.locator("strong").locator("..").allTextContents(), [
      "fixture:material× 1–3", "fixture:material× 1–3", "fixture:material× 5mB", "fixture:material× 1MB", "fixture:material× 0", "fixture:material",
    ]);
  } finally { await browser.close(); }
});

test("switching the skin uploader account cancels before skin metadata creation", async () => {
  let actor = "uploaderA";
  const uploadRules = [{ code: "skin.library.upload", allow: true, priority: 100 }];
  let writes = 0;
  const presign = Promise.withResolvers<APIReply>();
  const pending = Promise.withResolvers<void>();
  const browser = await controlled(({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, permissionRules: uploadRules, roleCodes: [], permissionVersion: 1, rbacVersion: 1 } };
    if (path === "/api/v1/users/me/oss/uploads/presign") { pending.resolve(); return presign.promise; }
    if (path === "/api/v1/skins" && method === "POST") { writes++; return { status: 409, error: "Unexpected old texture write" }; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/skins/upload");
    const bytes = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 64;
      return canvas.toDataURL("image/png").split(",")[1];
    }), "base64");
    await page.locator('input[type=file]').setInputFiles({ name: "my-skin.png", mimeType: "image/png", buffer: bytes });
    await page.getByText("64 × 64", { exact: true }).waitFor();
    const requestFailed = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === "/api/v1/users/me/oss/uploads/presign", timeout: 5000 });
    await page.getByRole("button", { name: "Submit texture" }).click();
    await pending.promise;
    actor = "uploaderB";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:controlled-other-user" })));
    await page.getByRole("button", { name: "Submit texture" }).waitFor();
    const cancelled = await requestFailed;
    assert.equal(cancelled.failure()?.errorText, "net::ERR_ABORTED");
    presign.resolve({ data: { uploadRequired: false, file: { id: "texture-a", originalName: "my-skin.png" } } });
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.equal(writes, 0);
    assert.equal(await page.getByRole("textbox", { name: "Name (en-US)", exact: true }).inputValue(), "");
  } finally { presign.resolve({ status: 503, error: "Test finished" }); await browser.close(); }
});

test("a confirmed block with an unavailable profile refresh offers a read-only retry", async () => {
  const operations: string[] = [];
  let profileReads = 0;
  const browser = await controlled(({ path, method }) => {
    if (path === "/api/v1/users/testother/profile") {
      profileReads++;
      if (profileReads === 2) return { status: 503, error: "Profile refresh unavailable" };
      const blocked = operations.length > 0;
      return { data: { id: "testother", username: "Community member", createdAt: "2026-10-01", onlineStatus: "hidden",
        canBlock: true, canMessage: !blocked, canFollow: !blocked, isFollowing: !blocked, isBlocked: blocked, followers: blocked ? 1 : 2, following: 0 } };
    }
    if (path === "/api/v1/users/testother/block") { operations.push(method); return { data: { blocked: true } }; }
    if (path === "/api/v1/users/testother/player-profiles") return { data: { items: [] } };
    if (path === "/api/v1/users/testother/showcase") return { data: { claimedAuthors: [], developerProjects: [], editorProjects: [], uploads: [], posts: [], contributions: { year: 2026, from: "2026-01-01", to: "2026-01-02", years: [2026], total: 0, days: [], recentActivity: [] } } };
    if (path === "/api/v1/users/testother/favorite-collections") return { data: { items: [], hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/user/testother");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Block", exact: true }).click();
    await page.getByText("Profile refresh unavailable", { exact: true }).waitFor();
    await page.getByText("User blocked.", { exact: true }).waitFor({ timeout: 5_000 });
    assert.equal(await page.getByRole("button", { name: "Unblock", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("link", { name: "Private message", exact: true }).count(), 0);
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(button => button.textContent?.trim() === "Unblock" && !button.disabled));
    assert.equal(await page.getByRole("link", { name: "Private message", exact: true }).count(), 0);
    assert.deepEqual(operations, ["PUT"]); assert.equal(profileReads, 3);
  } finally { await browser.close(); }
});

test("registration measures username code points and lets the backend decide reserved names", async () => {
  const submissions: string[] = [];
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/auth/register" && method === "POST") {
      const value = JSON.parse(body).username as string;
      submissions.push(value);
      return { status: 400, error: value === "settings" ? "Reserved by the site" : "Synthetic validation reached" };
    }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/login");
    await page.getByRole("tab", { name: "Register", exact: true }).click();
    const form = page.locator("main form");
    const username = form.getByRole("textbox", { name: "Username", exact: true });
    await form.locator('input[type=email]').fill("member@example.invalid");
    await form.locator('input[pattern]').fill("000000");
    await form.locator('input[type=password]').fill("fixture-password");
    const submit = form.locator("button[type=submit]");
    const joined = "🧑‍🔧";
    for (const value of ["administrator", joined, "🧑".repeat(32), "settings"]) {
      await username.fill(value);
      assert.equal(await username.inputValue(), value);
      const response = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/auth/register", { timeout: 5000 });
      await Promise.all([response, submit.click()]);
      await page.getByRole("alert").filter({ hasText: "Sign-in is temporarily unavailable." }).waitFor();
      assert.equal(submissions.at(-1), value);
    }
    await username.fill("a".repeat(33));
    await submit.click();
    assert.deepEqual(submissions, ["administrator", joined, "🧑".repeat(32), "settings"]);
  } finally { await browser.close(); }
});

test("a committed Mod ID confirmation recovers the job without resending the decision", { timeout: 35_000 }, async () => {
  const root = "/api/v1/mods/fixture-mod/export-imports";
  const id = "8f5bb7b3-0541-4eb1-9471-77cc7e8a5d1f";
  const pending = {
    id, modSiteId: "fixture-mod", targetVersionPublicId: "version01", status: "confirmation_required", progress: 30,
    currentStage: "confirmation_required", actions: ["confirm", "cancel"], modidConfirmationRequired: true, modidAnalysisHash: "fixture-analysis",
    primaryDetectedModid: "fixtureother", configuredModids: ["fixturemod"], detectedModids: [], errorDetail: {}, reviewRequired: true,
  };
  let writes = 0;
  let readsAfterConfirmation = 0;
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/mods/fixture-mod/editor") return { data: { uniqueId: "fixturemod", siteId: "fixture-mod", primaryName: "Fixture mod", compatibilities: [] } };
    if (path === "/api/v1/mods/fixture-mod/content-versions") return { data: { items: [{ publicId: "version01", label: "Fixture version", minecraftVersions: ["1.21"], loaders: [], modVersion: "1", status: "active" }] } };
    if (path === "/api/v1/mods/fixture-mod/content-templates" || path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [] } };
    if (path === root + "/active") return { data: { job: pending } };
    if (path === root + "/" + id + "/confirm-modid" && method === "POST") {
      writes++;
      assert.deepEqual(JSON.parse(body), { confirmModidMismatch: true, analysisHash: pending.modidAnalysisHash });
      return { status: 500, error: "Decision accepted", code: "import_job_accepted_status_unavailable", details: { jobId: id } };
    }
    if (path === root + "/" + id && method === "GET") {
      if (!writes) return { data: pending };
      if (++readsAfterConfirmation === 1) return { status: 503, error: "Temporary status outage" };
      return { data: { ...pending, status: "ready", progress: 100, currentStage: "ready", modidConfirmationRequired: false } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?version=version01&import=exporter`);
    const confirm = page.getByRole("button", { name: "Continue import anyway" });
    await confirm.click();
    await page.getByText(`Import ${id} was accepted. Its status is temporarily unavailable.`, { exact: true }).waitFor();
    assert.equal(await confirm.count(), 0);
    await page.getByRole("button", { name: "Check import status", exact: true }).click();
    await page.getByText(/This import is awaiting review/).first().waitFor();
    assert.equal(writes, 1);
    assert.equal(readsAfterConfirmation, 2);
  } finally { await browser.close(); }
});

test("skin results retain the confirmed cursor on a failed next page and reset when filters change", { timeout: 30_000 }, async () => {
  const queries: string[] = [];
  let failNext = true;
  const browser = await controlled(({ path, url }) => {
    if (path !== "/api/v1/skins") return;
    const cursor = url.searchParams.get("cursor") || "";
    const kind = url.searchParams.get("kind") || "";
    queries.push(kind + ":" + cursor);
    if (cursor && failNext || kind === "cape") return { status: 503, error: "Fixture skin page unavailable" };
    const texture = { publicId: cursor ? "skin00002" : "skin00001", kind: "skin", model: "default", name: cursor ? "Second texture" : "First texture",
      tags: [], downloads: 0, createdAt: "", textureHash: "" };
    return { data: { items: [texture], hasMore: !cursor, nextCursor: cursor ? "" : "after-first", limit: 36 } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/skins");
    await page.getByRole("heading", { name: "First texture" }).waitFor();
    const next = page.getByRole("navigation", { name: "Skin library pages" }).getByRole("button", { name: "Next" });
    await next.click();
    await page.getByRole("alert").getByText("Failed to load the skin library.").waitFor();
    assert.equal(await page.getByRole("heading", { name: "First texture" }).isVisible(), true);
    assert.equal(await next.isDisabled(), true);
    failNext = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("heading", { name: "Second texture" }).waitFor();
    await page.locator('select').filter({ has: page.locator('option[value="cape"]') }).selectOption("cape");
    await page.getByRole("alert").getByText("Failed to load the skin library.").waitFor();
    assert.equal(await page.getByRole("heading", { name: "Second texture" }).count(), 0);
    assert.equal(await next.count(), 0);
    assert.deepEqual(queries, [":", ":after-first", ":after-first", "cape:"]);
  } finally { await browser.close(); }
});

test("a profile reader keeps the player list and has no skin, profile or launcher write action", { timeout: 30_000 }, async () => {
  const writes: string[] = [];
  const browser = await controlled(({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: { id: "reader001", username: "Profile reader", roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/skin-service") return { data: { enabled: true, profileLimit: 5, launcher: { enabled: true } } };
    if (path === "/api/v1/users/me/profile-settings") return { data: { username: "Profile reader", publicId: "reader001", timezone: "UTC", publicCardStatSlots: [], cardStatisticOptions: [] } };
    if (path === "/api/v1/users/me/overview") return { data: { followers: 0, following: 0, blocked: 0, aiBalance: null } };
    if (path === "/api/v1/users/me/notification-settings") return { data: {} };
    if (path === "/api/v1/users/me/player-profiles" && method === "GET") return { data: { items: [{ publicId: "player001", uuid: "0123456789", name: "FixturePlayer", bio: "", visibility: "public", isDefault: true }] } };
    if (path === "/api/v1/users/me/skin-wardrobe" || path === "/api/v1/users/me/launcher-sessions") return { data: { items: [], total: 0, hasMore: false, nextCursor: "" } };
    if (method !== "GET" && (path.includes("player-profiles") || path.includes("/oss/") || path === "/api/v1/skins")) { writes.push(path); return { status: 403, error: "unexpected write" }; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/skins/upload");
    await page.getByRole("heading", { name: "Permission required" }).waitFor();
    assert.equal(await page.locator('input[type="file"]').count(), 0);
    await page.goto(fixture.origin + "/user?section=players");
    await page.getByRole("button", { name: /FixturePlayer/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Create", exact: true }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: "Delete player profile", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "Third-party launcher login", exact: true }).click();
    assert.equal(await page.locator('input[autocomplete="new-password"]').isDisabled(), true);
    assert.deepEqual(writes, []);
  } finally { await browser.close(); }
});
