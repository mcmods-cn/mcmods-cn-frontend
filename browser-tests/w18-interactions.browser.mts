import plantumlEncoder from "plantuml-encoder/dist/plantuml-encoder.js";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator, Page } from "playwright";
import { type APIHandler, ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());

const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const stamp = "2026-09-05T12:00:00Z";
const newer = "2026-09-06T12:00:00Z";
const id = "synthbp02";
const path = "/api/v1/blueprints/" + id;
const wide = "an_unbroken_identifier".repeat(16);
const documentText = ["# Example", "", "| A | B |", "|---|---|", "| " + wide + " | second |", "", "```", "first", "  indented", "```"].join("\n");
const blueprint = {
  id, title: "Example blueprint", description: documentText, sourceFormat: "nbt", status: "ready",
  size: [1, 1, 1], blockCount: 13, paletteCount: 13, uploader: { id: "actorA", username: "actorA" },
  requiredMods: [], variants: [], materials: Array.from({ length: 13 }, (_, i) => ({ state: "s" + i, blockId: "material" + i, count: 1 })),
};
function comment(n: number, parent?: number) {
  return {
    id: "post" + n, floorNumber: n, body: "Comment body " + n, createdAt: stamp, updatedAt: stamp,
    parentId: parent ? "post" + parent : undefined, depth: parent ? 1 : 0,
    parent: parent ? { id: "post" + parent, authorName: "User" + parent, bodySummary: wide, deleted: false } : undefined,
    author: { id: "user" + n, username: "User" + n, avatarUrl: "" }, attachments: [], reactions: {}, userReactions: [],
    childCount: n === 1 ? 3 : 0, descendantCount: n === 1 ? 3 : 0, hasMoreReplies: n === 1,
    canReply: true, canEdit: true, canReact: true, canReport: true, canWatch: true,
  };
}
const comments = { items: [comment(1), comment(2, 1), comment(3)], total: 3, capabilities: { canCreate: true }, nextCursor: "" };
async function openBlueprint(handler: APIHandler) {
  const browser = await fixture.page(async request => {
    const response = await handler(request);
    if (response) return response;
    if (request.path === path) return { data: blueprint };
    if (request.path === "/api/v1/content/" + id) return { data: {} };
    if (request.path === "/api/v1/users/me/favorites/summary") return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    if (request.path.endsWith("/follow")) return { data: { followed: false } };
    if (request.path.endsWith("/comments")) return { data: comments };
  }, phone);
  await browser.page.goto(fixture.origin + "/blueprints/" + id);
  return browser;
}

async function inViewport(locator: Locator) {
  await locator.waitFor();
  const metrics = await locator.evaluate(element => {
    const box = element.getBoundingClientRect();
    const view = window.visualViewport!;
    return { left: box.left - view.offsetLeft, right: view.offsetLeft + view.width - box.right,
      top: box.top - view.offsetTop, bottom: view.offsetTop + view.height - box.bottom, width: box.width, height: box.height };
  });
  assert(metrics.width > 0 && metrics.height > 0 && Math.min(metrics.left, metrics.right, metrics.top, metrics.bottom) >= -1, JSON.stringify(metrics));
}
async function fits(page: Page, width = 390) {
  assert.deepEqual(await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth, Math.round(visualViewport!.width)]), [width, width, width]);
}

test("M-147 queued conversion survives a reload, prevents resubmission and discovers the ready file", async () => {
  let status = "queued", ready = false, writes = 0;
  const browser = await openBlueprint(({ path: route, body }) => {
    if (route === path) return { data: { ...blueprint, status, variants: ready ? [{ id: "v1", originalName: "converted.schem", format: "schem", status: "ready", sizeBytes: 89 }] : [] } };
    if (route === path + "/convert") {
      writes++;
      assert.deepEqual(JSON.parse(body), { format: "schem" });
      return { status: 202, data: { jobId: "job-938", status: "queued" } };
    }
  });
  const { page } = browser;
  try {
    const convert = page.getByRole("button", { name: "Convert to SCHEM" });
    await convert.waitFor();
    assert(await convert.isDisabled());
    status = "ready";
    await convert.click();
    await page.getByText(/job-938/).waitFor();
    assert(await convert.isDisabled());
    await page.reload();
    await page.getByText(/job-938/).waitFor();
    assert(await convert.isDisabled());
    ready = true;
    await page.getByText(/converted.schem/).waitFor();
    assert.equal(await convert.count(), 0);
    assert.equal(writes, 1);
    const trigger = page.getByRole("button", { name: /Show all 13/ });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.equal(await dialog.locator('a[href="#"]').count(), 0);
    await page.keyboard.press("Escape");
    await trigger.evaluate(el => { if (document.activeElement !== el) throw Error("Lost focus"); });
  } finally { await browser.close(); }
});

test("M-373 M-374 M-156 mobile quoted replies, targets, table and plain fenced code", async () => {
  const browser = await openBlueprint(() => undefined);
  const { page } = browser;
  try {
    const child = page.locator('[data-comment-id="post2"]');
    await child.getByRole("button", { name: "Expand quote" }).click();
    await fits(page);
    const table = page.getByRole("region", { name: /Table, scroll/ });
    assert(await table.evaluate(el => { el.scrollLeft = 32; return el.scrollWidth > el.clientWidth && el.scrollLeft > 0 && el.tabIndex === 0; }));
    const code = page.locator("pre code");
    assert.match(await code.innerText(), /first\n  indented/);
    assert.equal(await page.locator("pre .line-numbers").innerText(), "1\n2");
    const reply = child.getByRole("button", { name: "Reply", exact: true });
    const box = await reply.boundingBox();
    assert(box && box.height >= 36 && box.width >= 36);
    const contrast = await reply.evaluate(el => {
      const lightness = (color: string) => color.match(/\d+/g)!.slice(0, 3).reduce((sum, raw, i) => {
        const c = Number(raw) / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
      const fg = lightness(getComputedStyle(el).color), bg = lightness(getComputedStyle(el.closest("article")!).backgroundColor);
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
    assert(contrast >= 4.5, String(contrast));
    assert.equal(await child.locator("[data-comment-actions]").getByRole("button", { name: "Report" }).count(), 1);
    await child.getByRole("button", { name: "Add reaction" }).click();
    await inViewport(page.getByRole("dialog"));
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 360, height: 740 });
    await fits(page, 360);
    assert(await child.evaluate(el => el.scrollWidth <= el.clientWidth));
  } finally { await browser.close(); }
});

test("M-148 M-149 M-350 independent reply drafts, branch cursors and edit conflict rebase", async () => {
  const cursors: (string | null)[] = [];
  const bases: string[] = [];
  const browser = await openBlueprint(({ path, url, method, body }) => {
    if (path.endsWith("/replies")) {
      cursors.push(url.searchParams.get("cursor"));
      return { data: { items: [comment(5, 1)], nextCursor: "old" } };
    }
    if (path === "/api/v1/comments/post1" && method === "PATCH") {
      const patch = JSON.parse(body);
      bases.push(patch.baseUpdatedAt);
      if (bases.length === 1) return { status: 409, error: "Stale", code: "COMMENT_EDIT_CONFLICT", details: { body: "Remote revision", updatedAt: newer, deleted: false } };
      return { data: { ...comment(1), body: patch.body, updatedAt: newer } };
    }
  });
  const { page } = browser;
  try {
    const first = page.locator('[data-comment-id="post1"]');
    const other = page.locator('[data-comment-id="post3"]');
    const reply = (target: Locator) => target.getByRole("button", { name: "Reply", exact: true }).first();
    await reply(first).click();
    await first.locator("textarea").fill("First unsent");
    await reply(other).click();
    await other.locator("textarea").fill("Second unsent");
    await reply(first).click();
    assert.equal(await first.locator("textarea").inputValue(), "First unsent");
    await first.getByRole("button", { name: /Load .* replies/ }).click();
    await page.getByText("Comment body 5", { exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Sort", exact: true }).selectOption("hot");
    await page.getByText("Comment body 5", { exact: true }).waitFor({ state: "detached" });
    await first.getByRole("button", { name: /Load .* replies/ }).click();
    await page.getByText("Comment body 5", { exact: true }).waitFor();
    assert.deepEqual(cursors, [null, null]);
    await first.locator("[data-comment-actions]").getByRole("button", { name: "Edit", exact: true }).click();
    const local = first.getByLabel("Local changes");
    await local.fill("Local revision");
    await first.getByRole("button", { name: "Save", exact: true }).click();
    assert.equal(await first.locator("textarea[readonly]").inputValue(), "Remote revision");
    assert.equal(await local.inputValue(), "Local revision");
    await local.fill("Merged revision");
    page.once("dialog", dialog => dialog.accept());
    await first.getByRole("button", { name: "Confirm merge and save" }).click();
    await first.getByText("Merged revision", { exact: true }).waitFor();
    assert.deepEqual(bases, [stamp, newer]);
  } finally { await browser.close(); }
});

test("M-240 M-375 report field focus, dirty dismissal, receipt, safe viewport and favorites", async () => {
  let attempts = 0;
  let report: Record<string, unknown> = {};
  let evidenceUploads = 0;
  const browser = await openBlueprint(({ path, body }) => {
    if (path === "/api/v1/users/me/favorites") return { data: { saved: true, selected: true } };
    if (path.endsWith("/reports/reasons")) return ++attempts === 1 ? { status: 503, error: "Try later" } :
      { data: { items: [{ code: "other", requiresCustomText: true, i18nKey: "reports.customReason" }, { code: "spam", requiresCustomText: false, i18nKey: "reports.reason" }] } };
    if (path === "/api/v1/reports/evidence/uploads") {
      if (++evidenceUploads === 1) return { status: 422, error: "Retry evidence" };
      return { data: { uploadRequired: false, file: { id: "evidence3", originalName: "proof.png", sizeBytes: 4 } } };
    }
    if (path === "/api/v1/reports/me") return { data: { items: [{ id: "earlier", status: "resolved" }], hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/reports") { report = JSON.parse(body); return { status: 201, data: { id: "report-53", status: "pending" } }; }
    if (path === "/api/v1/users/me/favorite-collections") return { data: { items: Array.from({ length: 30 }, (_, i) => ({ id: String(i), name: "collection " + i })), nextCursor: "", hasMore: false } };
  });
  const { page } = browser;
  try {
    const child = page.locator('[data-comment-id="post2"]');
    const trigger = child.getByRole("button", { name: "Report", exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Retry" }).click();
    const reason = dialog.locator("textarea[required]");
    await reason.fill("   ");
    const submit = dialog.locator('button[type="submit"]');
    await inViewport(submit);
    await submit.focus();
    await page.keyboard.press("Enter");
    assert(await reason.evaluate(el => el === document.activeElement && el.getAttribute("aria-invalid") === "true"));
    await reason.fill("Private discarded text");
    await page.keyboard.press("Escape");
    assert.equal(await reason.inputValue(), "Private discarded text");
    await page.setViewportSize({ width: 390, height: 425 });
    await page.waitForFunction(() => document.querySelector("dialog")!.getBoundingClientRect().bottom <= 425);
    await inViewport(submit);
    await dialog.getByRole("combobox").selectOption("spam");
    assert.equal(await reason.count(), 0);
    await dialog.locator('input[type="file"]').setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: Buffer.from("test") });
    await dialog.getByRole("button", { name: "Retry" }).click();
    await dialog.getByRole("button", { name: "Retry" }).waitFor({ state: "detached" });
    await submit.tap();
    await dialog.getByText(/report-53/).waitFor();
    assert.deepEqual(report.evidenceIds, ["evidence3"]);
    assert.equal(evidenceUploads, 2);
    await dialog.getByText("My reports", { exact: true }).click();
    await dialog.getByText(/earlier/).waitFor();
    assert.equal(report.reasonCode, "spam");
    assert(!("customReason" in report));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Favorite", exact: true }).click();
    await dialog.getByText("collection 20", { exact: true }).waitFor();
    await inViewport(dialog.locator("footer button"));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector("dialog")!.getBoundingClientRect().height > 425);
    await inViewport(dialog.locator("footer button"));
    await dialog.locator('input[type="checkbox"]').first().check();
    await inViewport(dialog.locator("footer button"));
    for (let index = 0; index < 36; index++) await page.keyboard.press("Tab");
    assert(await dialog.evaluate(el => el.contains(document.activeElement)));
    await dialog.locator("footer button").tap();
    await dialog.waitFor({ state: "detached" });
    await fits(page);
  } finally { await browser.close(); }
});

test("M-163 M-164 M-331 mobile draft recovery, suspended preview and placement after a concurrent edit", { timeout: 22000 }, async () => {
  const upload = Promise.withResolvers<void>();
  const writes: string[] = [];
  const browser = await fixture.page(async ({ path, method, body }) => {
    if (path === "/api/v1/users/me/markdown-playground") {
      if (method === "GET") return { data: { content: "initial", revision: 1, updatedAt: stamp } };
      const input = JSON.parse(body);
      writes.push(input.content);
      return { data: { revision: 1 + writes.length, clientSequence: input.clientSequence, updatedAt: newer } };
    }
    if (path.endsWith("/uploads/presign")) {
      await upload.promise;
      return { data: { uploadRequired: false, file: { id: "uploaded03", originalName: "example.txt" } } };
    }
    if (path.endsWith("/stickers")) return { data: { packs: [] } };
  }, phone);
  const { page } = browser;
  const editor = page.locator('textarea[spellcheck="false"]');
  try {
    await page.goto(fixture.origin + "/tools/playground");
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "initial");
    await editor.fill("# recover right now");
    page.once("dialog", dialog => dialog.accept());
    await page.reload();
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "# recover right now");
    const preview = page.locator("article.markdown-preview");
    await editor.fill("# changed");
    assert.equal(await preview.locator("*").count(), 0);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await preview.getByRole("heading", { name: "changed" }).waitFor();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    assert.equal(await preview.locator("*").count(), 0);
    const signing = page.waitForRequest(request => request.url().endsWith("/uploads/presign"));
    await editor.evaluate(input => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["plain"], "example.txt", { type: "text/plain" }));
      input.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    });
    await signing;
    await editor.fill("new body");
    const recovery = await page.evaluate(() => JSON.parse(sessionStorage.getItem("mcmods:recovery:playground:test048u1")!));
    assert.equal(recovery.text, "new body");
    assert.deepEqual(recovery.files, ["example.txt"]);
    await page.waitForTimeout(1950);
    assert.deepEqual(writes, []);
    upload.resolve();
    const insert = page.getByRole("button", { name: "Insert example.txt" });
    await insert.waitFor();
    assert.equal(await editor.inputValue(), "new body");
    await insert.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Saved.", { exact: true }).waitFor();
    assert.deepEqual(writes, [await editor.inputValue()]);
    assert.match(writes[0], /new body.*uploaded03\/content/s);
  } finally { upload.resolve(); await browser.close(); }
});

test("M-355 M-367 M-802 native media dialog above fullscreen and recoverable diagram timeout", async () => {
  const browser = await fixture.page(({ path, url }) => {
    if (path.endsWith("/markdown-playground")) return { data: { revision: 1, content: "unsent text" } };
    if (url.origin === "https://embed.diagrams.net") return { contentType: "text/html", bytes: Buffer.from("<title>no init</title>") };
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/tools/playground");
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "unsent text");
    await page.getByRole("button", { name: "Fullscreen editor" }).click();
    await page.getByRole("button", { name: "More tools" }).click();
    await page.getByRole("combobox", { name: "Insert media" }).selectOption("bilibili");
    const dialog = page.getByRole("dialog", { name: "Insert Bilibili video" });
    await dialog.waitFor();
    assert(await dialog.evaluate(element => element.matches(":modal") && element.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2))));
    await inViewport(dialog);
    await dialog.getByRole("textbox").fill("BVexample");
    await page.keyboard.press("Enter");
    const value = await page.locator("textarea").inputValue();
    assert.match(value, /BVexample/);
    await page.clock.install();
    await page.getByRole("button", { name: "Edit / insert draw.io diagram" }).click();
    assert.equal(await page.locator("iframe").count(), 0);
    const drawio = page.getByRole("dialog", { name: "draw.io visual editor" });
    await drawio.getByText(/unpublished edits/).waitFor();
    await drawio.getByRole("button", { name: "Send diagram and open editor" }).click();
    await drawio.locator("iframe").waitFor();
    await page.clock.fastForward(15500);
    await drawio.getByRole("alert").waitFor();
    await drawio.getByRole("button", { name: "Retry" }).click();
    await drawio.locator("iframe").waitFor();
    await drawio.getByRole("button", { name: "Return to source" }).click();
    assert.equal(await page.locator("iframe").count(), 0);
    assert.equal(await page.locator("textarea").inputValue(), value);
  } finally { await browser.close(); }
});

test("M-352 M-658 M-155 log names, expiry, deletion and file reselection retain the right content", async () => {
  let creates = 0, deleted = false, reads = 0;
  const browser = await fixture.page(({ path, method, body, url }) => {
    if (path.endsWith("/uploads/presign")) {
      const { originalName } = JSON.parse(body);
      return { data: { uploadRequired: false, file: { id: originalName.split(".")[0], originalName } } };
    }
    if (path === "/api/v1/log-shares/files") {
      creates++;
      return { data: { items: JSON.parse(body).fileIds.map((fileId: string) => ({ fileId, publicCode: fileId + "12345", status: "ready", expiresAt: newer })) } };
    }
    if (path.endsWith("/log-shares/me")) return { data: { items: !creates || deleted ? [] : [
      { public_code: "alpha12345", original_name: "alpha.log", source_type: "file", status: "ready", created_at: stamp, expires_at: newer },
    ] } };
    if (path.endsWith("/log-shares/alpha12345") && method === "DELETE") { deleted = true; return { data: { deleted: true } }; }
    if (path.endsWith("/log-shares/s/beta12345")) return { data: {
      title: "Two entries", createdAt: stamp, expiresAt: newer, redactionVersion: 1,
      entries: ["first.log", "second.log"].map((name, index) => ({ index, name, lineCount: 3, byteSize: 82 })),
    } };
    if (path.includes("/beta12345/entries/")) {
      reads++;
      const second = !!url.searchParams.get("cursor");
      return { data: { text: "ignore\nERROR " + (second ? "second" : "first"), characterOffset: second ? 82 : 0, hasMore: !second, nextCursor: second ? "" : "page2" } };
    }
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/tools/logs");
    await page.getByRole("button", { name: "Upload files" }).click();
    await page.locator('input[type="file"]').setInputFiles(["alpha.log", "beta.log"].map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from("line " + name) })));
    await page.getByRole("button", { name: "Redact and save" }).click();
    const alpha = page.locator("article", { hasText: "1. alpha.log" });
    const beta = page.locator("article", { hasText: "2. beta.log" });
    await alpha.locator('a[href="/log/s/alpha12345"]').waitFor();
    await beta.locator('a[href="/log/s/beta12345"]').waitFor();
    assert.match(await beta.innerText(), /2026/);
    const remove = page.getByRole("button", { name: "Delete share" });
    await remove.scrollIntoViewIfNeeded();
    await inViewport(remove);
    page.once("dialog", dialog => dialog.accept());
    await remove.click();
    await alpha.waitFor({ state: "detached" });
    assert(deleted);
    await beta.locator("a").click();
    await page.locator("pre").getByText(/ERROR first/).waitFor();
    await page.locator('main input[type="search"]').fill("ERROR");
    await page.getByRole("button", { name: "first.log" }).click();
    assert.equal(await page.locator("pre").innerText(), "ERROR first");
    assert.equal(reads, 1);
    await page.getByRole("button", { name: /Continue searching/ }).click();
    await page.locator("pre").getByText("ERROR second").waitFor();
    assert.equal(await page.locator('main input[type="search"]').inputValue(), "ERROR");
  } finally { await browser.close(); }
});

test("Tools navigation and reversible PlantUML reset on a hidden mobile preview", async () => {
  const browser = await fixture.page(() => undefined, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/tools");
    const plantuml = page.locator('main a[href="/tools/plantuml"]').first();
    await plantuml.getByText(/proxy is disabled/).waitFor();
    await plantuml.click();
    const editor = page.locator("main textarea");
    await editor.fill("@startuml\nA -> B\n@enduml");
    assert.equal(await page.locator('main img[src*="/svg/"]').count(), 0);
    await page.getByRole("button", { name: "Reset example" }).click();
    assert.match(await editor.inputValue(), /Mcmods-cn/);
    await page.getByRole("button", { name: "Undo" }).click();
    assert.match(await editor.inputValue(), /A -> B/);
    await fits(page);
  } finally { await browser.close(); }
});

test("Mod detail stays at device width in all ten tabs with Chinese and long URL quotes", async () => {
  const browser = await fixture.page(({ path, url }) => {
    if (path === "/api/v1/projects/mod/example01/automation") return { data: { project: { type: "mod", id: "example01", url: "/mods/example" }, settings: [], sources: [] } };
    if (path === "/api/v1/projects/mod/example01/automation/runs") return { data: { items: [], hasMore: false, nextCursor: "" } };
    if (path === "/api/v1/ratings/mod/example01") return { data: { dimensions: [], canRate: false, canViewReviews: false, ratingCount: 0, overallAverage: 0, heatScore: 0, heatComponents: {}, engagement: {} } };
    if (path.endsWith("/projects/mod/example01/files")) return { data: { source: url.searchParams.get("source"), limit: 20, items: [], versions: [], loaders: [], hasMore: false, nextCursor: "", providers: { internal: true }, warnings: {}, canUpload: false } };
    if (path === "/api/v1/mods/example") return { data: {
      primaryName: "Example", siteId: "example", uniqueId: "example01", primaryCategory: "tools", summary: "Synthetic", license: "MIT", environment: "both", officialStatus: "official", sourceStatus: "open", tags: [], searchKeywords: [],
      modIds: [], links: [], galleryImages: [], relationshipGroups: [], authors: [], compatibilities: [], createdAt: stamp,
      updatedAt: stamp, bodyMarkdown: documentText.replace("second", "超长列".repeat(80)), stats: {}, reviewStatus: "approved",
    } };
    if (path.endsWith("/comments")) return { data: { ...comments, items: [comment(1),
      { ...comment(2, 1), parent: { ...comment(2, 1).parent, bodySummary: "中文引用".repeat(42) } },
      { ...comment(3, 1), parent: { ...comment(3, 1).parent, bodySummary: "https://www.example.test/" + wide } }] } };
    if (path.endsWith("/follow")) return { data: { followed: false } };
    if (path.startsWith("/api/v1/review-locks/")) return { data: { locked: false } };
    if (path === "/api/v1/content/example01") return { data: {} };
    if (path.startsWith("/api/v1/content-metrics/")) return { status: 404, error: "No metrics" };
    if (path.endsWith("/favorites/summary")) return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    if (/\/(community\/posts|content-versions|content-sections|content-templates|changelogs|categories|downloads|releases)$/.test(path)) return { data: { target: { canEdit: false, name: "Example", type: "mod", id: "example01", url: "/mods/example" }, items: [], categories: [], hasMore: false, nextCursor: "" } };
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/mods/example");
    const tabs = page.locator("main nav").filter({ has: page.locator('button[aria-current="page"]') }).first().locator("button[data-project-tab]");
    await tabs.first().waitFor();
    assert.equal(await tabs.count(), 10);
    await page.locator("main nav button[aria-expanded=false]").first().tap();
    await page.getByRole("button", { name: "Expand quote" }).first().tap();
    await page.getByRole("button", { name: "Expand quote" }).last().tap();
    for (let i = 0; i < 10; i++) {
      await tabs.nth(i).tap();
      await page.waitForFunction(i => document.querySelector('main nav button[aria-current="page"]') === document.querySelectorAll("main nav button[data-project-tab]")[i], i);
      await fits(page);
      assert.equal(await page.getByRole("treeitem").count(), 3);
    }
  } finally { await browser.close(); }
});

test("Comment attachments retry only failed files and thread replies share the write cooldown", async () => {
  const attempts: string[] = [];
  let posts = 0;
  const browser = await fixture.page(({ path, method, body, headers }) => {
    if (path.endsWith("/post1/thread")) return { data: { ...comments, target: { type: "blueprint", key: id, title: "Example", url: "/blueprints/" + id } } };
    if (path.endsWith("/uploads/presign")) {
      const { originalName } = JSON.parse(body);
      attempts.push(originalName);
      if (attempts.length === 2) return { status: 422, error: "Try attachment again" };
      return { data: { uploadRequired: false, file: { id: "asset" + attempts.length, originalName } } };
    }
    if (path.endsWith("/comments") && method === "POST") {
      assert(headers["idempotency-key"]);
      assert.equal(JSON.parse(body).parentId, "post1");
      posts++;
      return { status: 429, code: "RATE_LIMITED", retryAfter: 60, error: "Slow down" };
    }
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/comments/post1");
    const first = page.locator('[data-comment-id="post1"]');
    await first.getByRole("button", { name: "Reply", exact: true }).click();
    await first.locator("textarea").fill("## thread reply");
    await first.getByRole("combobox", { name: "Text size" }).selectOption("body");
    assert.equal(await first.locator("textarea").inputValue(), "thread reply");
    await first.locator('input[type="file"]').setInputFiles(["one.png", "two.png"].map(name => ({ name, mimeType: "image/png", buffer: Buffer.from(name) })));
    await first.getByRole("button", { name: "Retry" }).click();
    await first.getByRole("button", { name: "Retry" }).waitFor({ state: "detached" });
    await first.locator('button[type="submit"]').click();
    await first.locator('button[type="submit"]:disabled').filter({ hasText: /\d+/ }).waitFor();
    assert.deepEqual(attempts, ["one.png", "two.png", "two.png"]);
    assert.equal(posts, 1);
    assert.equal(await first.locator("textarea").inputValue(), "thread reply");
  } finally { await browser.close(); }
});

test("Moderation retries the same mutation with its note without resetting pagination", async () => {
  let lists = 0;
  const actions: unknown[] = [];
  const browser = await fixture.page(({ path, body }) => {
    if (path.endsWith("/admin/comments/pending")) {
      lists++;
      return { data: { items: [{ id: "row" + lists, authorId: "owner", body: "body" + lists, createdAt: stamp, targetUnavailable: false, target: { type: "blueprint", url: "/blueprints/" + id, title: "Example", key: id }, canApprove: true, canReject: false }], hasMore: lists === 1, nextCursor: lists === 1 ? "next" : "" } };
    }
    if (path.endsWith("/comments/row2/review")) {
      actions.push(JSON.parse(body));
      return actions.length === 1 ? { status: 503, error: "review failed" } : { data: { updated: true } };
    }
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/comments/moderation");
    await page.getByRole("button", { name: "Load more comments" }).click();
    const row = page.locator("article").filter({ hasText: "body2" });
    await row.locator("textarea").fill("valid note");
    await row.getByRole("button", { name: /Approve/ }).click();
    await row.getByRole("button", { name: /Retry/ }).click();
    await row.waitFor({ state: "detached" });
    assert.equal(lists, 2);
    assert.deepEqual(actions, Array(2).fill({ status: "approved", note: "valid note" }));
    await page.getByText("body1").waitFor();
  } finally { await browser.close(); }
});

test("Claim focus, profile creation return path and mobile skin/profile titles", async () => {
  const owner = { id: "owner", username: "Owner" };
  const browser = await fixture.page(({ path }) => {
    if (path.endsWith("/follow")) return { data: { followed: false } };
    if (path === "/api/v1/creators/example01") return { data: {
      creator: { publicId: "example01", name: "One Author", kind: "author" }, canClaim: true, members: [], links: [], works: [], collaborators: [], teams: [], descriptionMarkdown: "",
    } };
    if (path === "/api/v1/skins/example01") return { data: { publicId: "example01", kind: "skin", name: "Example skin", owner, canUse: true, reviewStatus: "approved", description: wide, tags: [], downloads: 2, visibility: "public", createdAt: stamp } };
    if (path.endsWith("/player-profiles/example01")) return { data: { publicId: "example01", name: "Example player", owner, createdAt: stamp, visibility: "public" } };
    if (path === "/api/v1/users/me/player-profiles" || path === "/api/v1/creator-roles") return { data: { items: [] } };
    if (path === "/api/v1/content/example01" || path.startsWith("/api/v1/review-locks/")) return { data: {} };
    if (path.endsWith("/comments")) return { data: comments };
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/authors/example01");
    const claim = page.getByRole("button", { name: "Claim", exact: true });
    await claim.click();
    await page.locator("dialog:modal textarea").waitFor();
    await page.keyboard.press("Escape");
    assert(await claim.evaluate(el => document.activeElement === el));
    await page.goto(fixture.origin + "/skins/example01");
    await inViewport(page.getByRole("heading", { name: "Example skin" }));
    await page.getByText(/No profiles yet/).waitFor();
    await page.locator('main a[href="/user?section=players"][target="_blank"]').waitFor();
    await page.getByText(/First-time collectors/).waitFor();
    await fits(page);
    await page.goto(fixture.origin + "/players/example01");
    await inViewport(page.getByRole("heading", { name: "Example player" }));
    await fits(page);
  } finally { await browser.close(); }
});

test("Uploads focus the missing default name and retain validated file dimensions", async () => {
  const browser = await fixture.page(() => undefined, phone);
  const { page } = browser;
  try {
    for (const kind of ["blueprints", "skins"]) {
      await page.goto(fixture.origin + "/" + kind + "/upload");
      await page.getByRole("combobox", { name: "Default content language" }).selectOption("zh-CN");
      const hint = page.getByRole("button", { name: /required zh-CN name/ });
      await hint.waitFor();
      assert(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
      await hint.click();
      await page.locator('input[maxlength="' + (kind === "skins" ? "80" : "120") + '"]:focus').waitFor();
      if (kind === "skins") {
        const png = await page.evaluate(() => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          return canvas.toDataURL().split(",")[1];
        });
        await page.locator('main input[type="file"]').first().setInputFiles({ name: "chosen.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
        await page.getByRole("status").filter({ hasText: /chosen.png.*64 × 64/ }).waitFor();
        await hint.waitFor({ state: "detached" });
      }
    }
  } finally { await browser.close(); }
});

test("Applied library links replay fresh cursors, restore the selected card and lazily fetch public artwork", async () => {
  let covers = 0, textures = 0;
  const item = { publicId: "skin00001", name: "Page two skin", kind: "skin", model: "slim", owner: { username: "Owner" }, canUse: true, visibility: "public", tags: [], reviewStatus: "approved", createdAt: stamp, downloads: 1 };
  const browser = await fixture.page(({ path: endpoint, url }) => {
    const more = !url.searchParams.has("cursor");
    if (endpoint === "/api/v1/blueprints") {
      const items = more ? Array.from({ length: 16 }, (_, i) => ({ ...blueprint, id: "item" + i, coverUrl: "/covers/" + i, requiredMods: Array.from({ length: 7 }, (_, i) => ({ projectCode: String(i), siteId: "mod" + i })) })) : [blueprint];
      return { data: { items, hasMore: more, nextCursor: more ? "cursor" : "" } };
    }
    if (endpoint.startsWith("/covers/")) { covers++; return { status: 204 }; }
    if (endpoint === path) return { data: blueprint };
    if (endpoint.startsWith("/api/v1/content/")) return { data: {} };
    if (endpoint.endsWith("/follow")) return { data: { followed: false } };
    if (endpoint.endsWith("/favorites/summary")) return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
    if (endpoint.endsWith("/comments")) return { data: comments };
    if (endpoint === "/api/v1/skins") {
      const items = more ? Array.from({ length: 20 }, (_, i) => ({ ...item, name: "Texture " + i, publicId: "item" + i, textureHash: "tex" + i })) : [item];
      return { data: { items, hasMore: more, nextCursor: more ? "skinCursor" : "" } };
    }
    if (endpoint.startsWith("/api/yggdrasil/textures/")) { textures++; return { status: 404, error: "Missing texture" }; }
    if (endpoint === "/api/v1/users/me/player-profiles") return { data: { items: [] } };
    if (endpoint === "/api/v1/skins/skin00001") return { data: item };
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/blueprints?q=red&sort=views&order=asc");
    await page.waitForFunction(() => Array.from(document.querySelectorAll("input")).some(input => input.value === "red"));
    assert.equal(await page.locator('main input[type="search"][name="q"]').inputValue(), "red");
    const card = page.locator("main article").first();
    await card.waitFor();
    assert.equal(await card.locator('a[href^="/mods/"]').count(), 3);
    await card.getByRole("button", { name: "+4" }).click();
    assert.equal(await card.locator('a[href^="/mods/"]').count(), 7);
    assert(covers > 0 && covers < 16);
    await page.getByRole("button", { name: "Load more blueprints" }).click();
    await page.locator("#card-" + id).getByRole("link", { name: "Open blueprint" }).click();
    const back = page.locator('main a[href^="/blueprints?"]');
    await back.waitFor();
    assert.match((await back.getAttribute("href"))!, /page=2#card-synthbp02/);
    await back.click();
    await page.locator("#card-" + id).waitFor();
    await page.goto(fixture.origin + "/skins?kind=skin&model=slim&q=green");
    const kind = page.getByRole("combobox", { name: "Texture type" });
    const model = page.getByRole("combobox", { name: "Player model" });
    await page.getByText("Texture unavailable").first().waitFor();
    assert(textures > 0 && textures < 20);
    await kind.selectOption("cape");
    assert(await model.isDisabled());
    assert.equal(await model.inputValue(), "");
    await kind.selectOption("skin");
    assert.equal(await model.inputValue(), "slim");
    await page.getByRole("button", { name: /Next/ }).last().click();
    await page.getByRole("link", { name: item.name, exact: true }).click();
    const skinBack = page.getByRole("link", { name: /Back to Skin Library/ });
    assert.match((await skinBack.getAttribute("href"))!, /q=green.*page=2#card-skin00001/);
    await skinBack.click();
    await page.locator("#card-" + item.publicId).getByRole("link", { name: item.name, exact: true }).waitFor();
    assert.equal(await page.getByRole("searchbox", { name: /creators, or public/ }).inputValue(), "green");
    await page.getByRole("button", { name: /Previous/ }).last().click();
    await page.getByText("Texture 0", { exact: true }).first().waitFor();
  } finally { await browser.close(); }
});

test("Repeated introductions share a read, heading anchors stay unique, temporary recipe errors retry directly", async () => {
  let introductions = 0, recipes = 0;
  const browser = await openBlueprint(async ({ path: endpoint }) => {
    if (endpoint === path) return { data: { ...blueprint, description: "## Shared\n\n[intro:source001]\n\n[intro:source001]\n\n[recipe:recipe001]\n\n![picture](https://api.example.test/photo.png)" } };
    if (endpoint === "/photo.png") return { contentType: "image/png",
      bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64") };
    if (endpoint === "/api/v1/content/source001") {
      introductions++;
      await new Promise(resolve => setTimeout(resolve, 250));
      return { data: { publicId: "source001", entityType: "mod", localization: {
        locale: "en-US", name: "Original", provenance: "original", reviewStatus: "approved", contentMarkdown: "## Shared",
      } } };
    }
    if (endpoint === "/api/v1/catalog/recipes/recipe001/render") {
      recipes++;
      return { status: 503, error: "Temporary recipe outage" };
    }
    if (endpoint.endsWith("/comments")) return { data: { ...comments, items: [{ ...comment(3), body: "## Shared" }] } };
  });
  const { page } = browser;
  try {
    await page.locator("#shared").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => Array.from(document.querySelectorAll("main :is(h1,h2,h3,h4,h5,h6)[id]")).filter(h => h.textContent === "Shared").length === 4);
    const headings = await page.getByRole("heading", { name: "Shared", exact: true }).evaluateAll(nodes => nodes.map(node => node.id));
    assert.equal(new Set(headings).size, 4);
    assert.equal(introductions, 1);
    const image = page.getByAltText("picture");
    assert.equal(await image.getAttribute("loading"), "lazy");
    assert.equal(await image.getAttribute("decoding"), "async");
    await page.getByText("Temporary recipe outage", { exact: true }).scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText("Temporary recipe outage", { exact: true }).waitFor();
    assert.equal(recipes, 2);
  } finally { await browser.close(); }
});

test("Guest can save identical content again after blocked storage and align a mixed wrapped line", async () => {
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
  });
  const { page } = browser;
  try {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      let failed = false;
      Storage.prototype.setItem = function(key, value) {
        if (key === "mcmods-markdown-playground-draft" && !failed) { failed = true; throw new DOMException("Denied", "SecurityError"); }
        original.call(this, key, value);
      };
    });
    await page.goto(fixture.origin + "/tools/playground");
    const editor = page.locator('textarea[spellcheck="false"]');
    const text = "long words and 混合换行 ".repeat(28) + "\n\nreference point\n\n" + "other paragraphs\n\n".repeat(48);
    await editor.fill(text);
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click();
    await page.getByText(/blocks persistent storage/).waitFor();
    await page.getByRole("button", { name: "Export draft" }).waitFor();
    await save.click();
    assert.equal(await page.evaluate(() => localStorage.getItem("mcmods-markdown-playground-draft")), text);
    const target = page.locator("article p").filter({ hasText: "reference point" });
    await target.waitFor();
    await editor.evaluate((input: HTMLTextAreaElement) => {
      input.focus();
      input.scrollTop = 0;
      input.setSelectionRange(input.value.indexOf("reference point"), input.value.indexOf("reference point"));
      input.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowDown", bubbles: true }));
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const field = await editor.boundingBox(), aligned = await target.boundingBox();
    assert(field && aligned && aligned.y > field.y + 80 && aligned.y < field.y + field.height, JSON.stringify({ field, aligned }));
  } finally { await browser.close(); }
});

test("M-647 M-648 M-1468 list retry, quote return and one-shot floor focus", async () => {
  let attempts = 0;
  const browser = await openBlueprint(({ path }) => {
    if (path.endsWith("/comments") && ++attempts === 1) return { status: 503, error: "List offline" };
    if (path.endsWith("/comments/floors/2")) return { data: { comment: comment(2, 1) } };
    if (path.endsWith("/replies")) return { data: { items: [comment(6, 1)], nextCursor: "" } };
  });
  const { page } = browser;
  try {
    const section = page.locator('section[aria-labelledby="comments-blueprint-synthbp02"]');
    await section.getByRole("alert").filter({ hasText: "Failed to load comments." }).waitFor();
    assert.doesNotMatch(await section.innerText(), /No comments yet|does not have permission/);
    await section.getByRole("button", { name: "Retry" }).click();
    const source = page.locator("#comment-post2");
    const quote = source.getByRole("button", { name: /@User1/ });
    await quote.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const offset = await source.evaluate(el => el.getBoundingClientRect().top);
    await quote.click();
    await page.locator("#comment-post1:focus").waitFor();
    await page.getByRole("button", { name: "Return to previous position" }).click();
    await page.waitForFunction(top => Math.abs(document.querySelector("#comment-post2")!.getBoundingClientRect().top - top) < 2, offset);
    assert(await quote.evaluate(el => el === document.activeElement));
    await page.evaluate(() => { location.hash = "floor-2"; });
    await page.locator("#comment-post2:focus").waitFor();
    const more = section.getByRole("button", { name: "Load 3 replies" });
    await more.click();
    await page.getByText("Comment body 6", { exact: true }).waitFor();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await source.evaluate(el => el === document.activeElement), false);
    assert.equal(attempts, 2);
  } finally { await browser.close(); }
});

test("M-1327 draw.io preview preserves XML on timeout and releases its frame after retry", async () => {
  const xml = '<mxfile><diagram id="drawing1">diagram</diagram></mxfile>';
  const browser = await fixture.page(({ path, url }) => {
    if (path.endsWith("/markdown-playground")) return { data: { revision: 1, content: ["```drawio", xml, "```"].join("\n") } };
    if (url.origin === "https://embed.diagrams.net") return { contentType: "text/html", bytes: Buffer.from("<title>unresponsive</title>") };
  });
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/tools/playground");
    const preview = page.locator("figure.drawio-preview");
    await preview.waitFor();
    await page.clock.install();
    await preview.getByRole("button").click();
    const frame = preview.locator("iframe");
    await frame.waitFor({ state: "attached" });
    await page.clock.fastForward(15500);
    await preview.getByRole("alert").waitFor();
    assert.equal(await frame.count(), 0);
    await preview.locator("summary").click();
    assert.equal(await preview.locator("pre").innerText(), xml);
    await preview.getByRole("button", { name: "Retry" }).click();
    await frame.contentFrame().locator("body").evaluate(() => {
      window.parent.postMessage(JSON.stringify({ event: "export", data: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"></svg>' }), "*");
    });
    await preview.locator("img").waitFor();
    assert.equal(await frame.count(), 0);
  } finally { await browser.close(); }
});

test("M-1074 enabled PlantUML defers SVG until visible, retries the same request and rejects oversized source", async () => {
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/markdown/config") return { data: { plantUML: true, plantUMLServer: "/plantuml" } };
  }, { ...phone, expectedFailures: [
    { method: "GET", path: "/plantuml/svg/" + plantumlEncoder.encode("@startuml\nA -> B: preview\n@enduml"), status: 503, count: 1 },
  ] });
  const { page } = browser;
  const requests: string[] = [];
  try {
    await page.route("**/plantuml/svg/*", route => {
      requests.push(route.request().url());
      if (requests.length === 1) return route.fulfill({ status: 503 });
      return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>' });
    });
    await page.goto(fixture.origin + "/tools/plantuml");
    const editor = page.locator("main textarea");
    await editor.fill("@startuml\nA -> B: preview\n@enduml");
    await page.getByText(/proxy is disabled/).waitFor({ state: "detached" });
    await page.clock.install();
    await page.clock.fastForward(800);
    assert.deepEqual(requests, []);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.clock.fastForward(450);
    await page.getByRole("alert").getByRole("button", { name: "Retry" }).click();
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('main img[src*="/svg/"]')?.naturalWidth === 10);
    assert.equal(requests.length, 2);
    assert.equal(requests[0], requests[1]);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await editor.fill("A".repeat(32769));
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByText(/Shorten the diagram/).waitFor();
    await page.clock.fastForward(500);
    assert.equal(requests.length, 2);
    assert.equal(await page.locator('main img[src*="/svg/"]').count(), 0);
  } finally { await browser.close(); }
});

test("M-1313 blueprint bytes, registration, metadata retry and public reuse respect the upload disposition", async () => {
  const completed = Promise.withResolvers<void>();
  const metadata = Promise.withResolvers<void>();
  let signs = 0, uploads = 0, writes = 0;
  const browser = await fixture.page(async ({ path: route, method, body }) => {
    if (route.endsWith("/uploads/presign")) {
      signs++;
      const input = JSON.parse(body);
      assert.equal(input.source, "blueprint");
      assert.equal(input.uploadTransport, "relay");
      if (signs > 1) return { data: { uploadRequired: false, file: { id: "publicfile" },
        blueprint: { id, status: "ready", canEdit: false, disposition: "public", nextAction: "view" }, blueprintId: id } };
      return { data: { ...input, uploadRequired: true, method: "PUT", objectKey: "objects/test.nbt", url: "/api/v1/blueprints/uploads/content",
        category: "blueprint", headers: { "Content-Type": "application/octet-stream", "X-Upload-Ticket": "synthetic" } } };
    }
    if (route === "/api/v1/blueprints/uploads/content") {
      assert.equal(method, "PUT");
      uploads++;
      return { status: 204 };
    }
    if (route.endsWith("/uploads/complete")) {
      assert.equal(JSON.parse(body).objectKey, "objects/test.nbt");
      await completed.promise;
      return { data: { id: "asset0001", blueprintId: id, blueprint: { id, status: "queued", jobId: "queue0001", disposition: "new", canEdit: true, nextAction: "edit" } } };
    }
    if (route === path && method === "PUT") {
      writes++;
      assert.equal(JSON.parse(body).title, "example");
      await metadata.promise;
      if (writes === 1) return { status: 409, code: "BLUEPRINT_UPLOAD_INCOMPLETE", error: "Retry metadata" };
      return { data: { reviewRequired: true } };
    }
    if (route === path) return { data: blueprint };
    if (route === "/api/v1/content/" + id) return { data: {} };
    if (route.endsWith("/follow")) return { data: { followed: false } };
    if (route.endsWith("/comments")) return { data: comments };
    if (route.endsWith("/favorites/summary")) return { data: { entityPublicIds: [], collectionIdsByEntity: {} } };
  }, phone);
  const { page } = browser;
  const submit = page.getByRole("button", { name: "Upload blueprint", exact: true });
  async function upload(name: string) {
    await page.goto(fixture.origin + "/blueprints/upload");
    await page.getByRole("button", { name: /Drop a blueprint file/ }).setInputFiles({
      name: name + ".nbt", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, name.charCodeAt(0)),
    });
    await submit.click();
  }
  try {
    await upload("example");
    await page.locator('main [role="progressbar"][aria-valuenow="4096"][aria-valuemax="4096"]').waitFor();
    completed.resolve();
    await page.getByText(/Saving title, description and cover/).waitFor();
    metadata.resolve();
    await page.getByRole("alertdialog").getByRole("button").click();
    await submit.click();
    await page.waitForURL("**/blueprints/" + id);
    assert.deepEqual([signs, uploads, writes], [1, 1, 2]);
    const leave = page.waitForEvent("dialog");
    page.once("dialog", dialog => dialog.accept());
    await upload("publicduplicate");
    assert.equal((await leave).type(), "confirm");
    await page.waitForURL("**/blueprints/" + id);
    assert.deepEqual([signs, uploads, writes], [2, 1, 2]);
  } finally { completed.resolve(); metadata.resolve(); await browser.close(); }
});
