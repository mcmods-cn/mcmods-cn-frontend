import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";

const fixture = new ProductionBrowserFixture();
const projectId = "mod000031";
const grant = "project.download.upload." + projectId;
const base = "/api/v1/projects/mod/" + projectId + "/files";
const hub = "/api/v1/my/manageable-file-projects";
const target = "/manage/files?project=" + projectId;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const stamp = "2026-12-29T00:00:00Z";
const project = { projectId, slug: "wave-three", projectType: "mod", reviewStatus: "approved", uploadPermission: grant };
const actor = {
  id: "scope0031", username: "Writer", roleCodes: ["developer"], permissionVersion: 1, rbacVersion: 1,
  permissionRules: [{ code: grant, priority: 100, allow: true }],
};
const file = {
  source: "internal", id: "file00031", displayName: "Stable", fileName: "wave-stable.jar", versionName: "1.0",
  releaseChannel: "release", gameVersions: ["1.21"], loaders: ["fabric"], publishedAt: stamp, status: "active",
  downloadCount: 132, sizeBytes: 2048, sha256: "a".repeat(64), scanStatus: "clean", downloadPath: base + "/file00031/download",
};
const beta = { ...file, id: "file00032", displayName: "New", versionName: "2.0-b1", releaseChannel: "beta",
  gameVersions: ["1.21.1"], loaders: ["Forge"], fileName: "wave-new.jar", downloadPath: base + "/file00032/download" };
function downloads(source: string, canUpload: boolean) {
  return { items: source === "internal" ? [file, beta] : [], source, hasMore: false, nextCursor: "", limit: 20,
    versions: ["1.21", "1.21.1"], loaders: ["fabric", "forge", "Forge"], warnings: {}, providers: {}, canUpload };
}
const records = {
  id: projectId, uniqueId: projectId, siteId: project.slug, primaryName: "Wave Three", secondaryName: "",
  reviewStatus: "approved", summary: "Adventure", defaultLocale: "en-US", tags: [], modIds: [], searchKeywords: [], authors: [],
  compatibilities: [{ loader: "fabric", versions: ["1.21", "1.21.1"] }], environment: "bothRequired", primaryCategory: "utility",
  officialStatus: "active", sourceStatus: "open", license: "MIT", updatedAt: stamp, createdAt: stamp, loaders: ["fabric"],
  categories: [], features: [], parentProjects: [], minecraftVersions: ["1.21"], links: [], galleryImages: [], mods: [],
  bodyMarkdown: "Release overview", relationshipGroups: [], localizations: [],
};
const detail: APIHandler = ({ path, url }) => {
  if (path === "/api/v1/site/config") return { data: { siteName: "MCMods" } };
  if (path === "/api/v1/minecraft/versions") return { data: {
    versions: ["1.21.1", "1.21", "1.20.1"].map(code => ({ code, type: "release" })), loaders: [],
  } };
  if (path.endsWith("/wave-three")) return { data: { ...records, projectType: path.split("/").at(-2),
    localizations: path.includes("/content-projects/") ? [{ locale: "en-US", name: "Wave Three", summary: "Adventure", bodyMarkdown: "Overview" }] : [] } };
  if (path === "/api/v1/content/" + projectId) return { status: 404, error: "No translation" };
  if (path.endsWith("/automation")) return { data: { sources: [], settings: [] } };
  if (path.startsWith("/api/v1/review-locks/")) return { data: { locked: false } };
  if (path.endsWith("/follow")) return { data: { followed: false } };
  if (path.endsWith("/stickers")) return { data: { packs: [] } };
  if (path.startsWith("/api/v1/ratings/")) return { data: {
    targetType: path.split("/").at(-2), targetId: projectId, overallAverage: 4.5, ratingCount: 234, canViewReviews: true,
    heatScore: 3000, engagement: { views: 1234567, favorites: 54, downloads: 888, comments: 9 },
    dimensions: ["content_richness", "gameplay_design", "quest_design", "difficulty_fairness", "compatibility"]
      .map((code, index) => ({ code, average: 5 - index / 2, count: 234 })),
  } };
  if (path.startsWith("/api/v1/content-metrics/")) {
    const editor = { id: "actor", name: "LongName".repeat(12), occurredAt: stamp, url: "/user/actor" };
    return { data: { id: projectId, createdAt: stamp, statisticsAsOf: stamp, lastEditedAt: stamp,
      editCount: 367, directViews: 1743, childViews: 200, totalViews: 1943, heatScore: 88, includesChildren: true,
      recentEditors: [editor], editors: [{ ...editor, role: "developer" }], developers: [{ ...editor, kind: "author" }],
      tutorials: [{ id: "how", title: "Guide".repeat(24), url: "/tutorials/how" }], issues: [], news: [], discussions: [] } };
  }
  if (path.startsWith("/api/v1/comment-targets/")) return { data: { capabilities: { canCreate: false }, items: [], total: 0 } };
  if (path === base) return { data: downloads(url.searchParams.get("source")!, false) };
};
before(() => fixture.start(detail));
after(() => fixture.close());

async function fits(page: Page) {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    controls: Array.from(document.querySelectorAll<HTMLElement>(
      "main aside :is(section, h2, h3, dt, dd, button, [class*=button]), main form, main form :is(label, button), main li, dialog[open]",
    )).filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1 && !el.matches(".truncate,.sr-only"))
      .map(el => el.outerHTML.slice(0, 120)).slice(0, 4),
  }));
  assert.deepEqual(overflow, { document: 0, controls: [] }, page.url() + " " + JSON.stringify(overflow));
}
async function shot(page: Page, name: string) {
  if (process.env.W3_PREVIEW) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: ".next/cache/" + name + ".png", fullPage: true });
  }
}

test("Wave 3 sidebar fits all project families in eight locales, both themes and around lg", { timeout: 180_000 }, async () => {
  for (const locale of uiLocaleCodes) {
    const { page, close } = await fixture.page(detail, { role: "guest", locale, reducedMotion: "reduce" });
    const { ownMessages } = await loadLocaleDictionary(locale);
    try {
      for (const route of ["mods", "modpacks", "plugins", "resource-packs", "shaders", "datapacks", "maps", "addons"]) {
        await page.goto(fixture.origin + "/" + route + "/wave-three");
        const aside = page.locator("main aside").filter({ has: page.locator("#ratings") });
        await aside.locator("[data-content-metrics]").waitFor();
        assert.equal(await page.locator("main #ratings").count(), 1);
        assert.equal(await page.locator("main [data-content-metrics]").count(), 1);
        for (const key of ["ratings.title", "contentMetrics.title", "contentMetrics.recentEditors"]) {
          assert.equal(await aside.getByRole("heading", { name: readMessage(ownMessages, key), exact: true }).count(), 1);
        }
        if (route === "mods") {
          await aside.locator("#ratings summary").press("Enter");
          await aside.locator("#ratings svg").waitFor();
          assert.equal(await aside.getByRole("progressbar").count(), 5);
        }
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
          const widths = route === "mods" ? [1440, 1280, 1024, 1023, 390] : [1024, 390];
          for (const width of widths) {
            await page.setViewportSize({ width, height: width === 1440 ? 900 : width === 390 ? 844 : 800 });
            const boxes = await aside.evaluate(el => {
              const main = el.previousElementSibling!.getBoundingClientRect();
              const stats = el.querySelector("[data-content-metrics]")!.getBoundingClientRect();
              const rating = el.querySelector("#ratings")!.getBoundingClientRect();
              const rail = el.getBoundingClientRect();
              return { columns: rail.left > main.right, stacked: rail.top > main.bottom,
                aligned: stats.left === rating.left && stats.width === rating.width && stats.top > rating.bottom };
            });
            assert.deepEqual(boxes, { columns: width >= 1024, stacked: width < 1024, aligned: true }, [locale, route, width].join(" "));
            await fits(page);
            if (locale === "en-US" && route === "mods" && width === 1280 && colorScheme === "light") await shot(page, "sidebar");
          }
        }
      }
    } finally { await close(); }
  }
});

test("12 · picker clear and listbox keyboard behavior in both themes, locales and mobile reflow", async () => {
  for (const locale of ["zh-CN", "en-US"] as const) {
    const { page, close } = await fixture.page(detail, { locale, role: "guest", reducedMotion: "reduce" });
    const { ownMessages } = await loadLocaleDictionary(locale);
    const all = readMessage(ownMessages, "minecraftVersionPicker.allVersions")!;
    try {
      await page.goto(fixture.origin + "/mods/wave-three?tab=downloads");
      await page.getByText(file.fileName, { exact: true }).waitFor();
      const form = page.locator("main form").filter({ has: page.locator('[name="channel"]') });
      const picker = form.locator('button[aria-haspopup="dialog"]');
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
        for (const width of [1440, 1280, 390]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : width === 1440 ? 900 : 800 });
          await picker.press("Enter");
          await page.locator('dialog [data-version="1.20.1"]').click();
          assert.match(await picker.innerText(), /1\.20\.1/);
          await picker.press("Enter");
          await page.getByRole("dialog").getByRole("button", { name: all, exact: true }).click();
          assert((await picker.innerText()).includes(all));
          for (const name of ["loader", "channel", "source"]) {
            const field = form.locator(`button[name="${name}"]`);
            await field.press("End");
            const list = form.locator('[data-open="true"] [role="listbox"]');
            await list.waitFor();
            const info = await list.evaluate(el => {
              const box = el.getBoundingClientRect();
              const probe = document.createElement("span");
              probe.style.backgroundColor = "var(--floating)";
              document.body.appendChild(probe);
              const theme = getComputedStyle(probe).backgroundColor;
              probe.remove();
              return { width: box.width, left: box.left, right: box.right, height: box.height, theme,
                actual: getComputedStyle(el.parentElement!).backgroundColor };
            });
            assert.equal(info.actual, info.theme, JSON.stringify({ locale, width, name, info }));
            assert(info.width > 0 && info.right <= width && info.left >= 0 && info.height > 0, JSON.stringify(info));
            if (process.env.W3_PREVIEW && width === 1280 && name === "loader" && locale === "zh-CN") {
              await page.screenshot({ path: "node_modules/.cache/w3/options-" + colorScheme + ".png" });
            }
            await field.press("Escape");
            assert.equal(await field.getAttribute("aria-expanded"), "false");
            assert(await field.evaluate(node => document.activeElement === node));
          }
          const loader = form.locator('[name="loader"]');
          await loader.press("f");
          await loader.press("Enter");
          assert.equal(await loader.getAttribute("value"), "fabric", [locale, colorScheme, width].join(" "));
          await loader.press("Home");
          await loader.press("Enter");
          assert.equal(await loader.getAttribute("value"), "");
          await fits(page);
        }
      }
      await page.emulateMedia({ forcedColors: "active" });
      const channel = form.locator("button[name=channel]");
      await channel.press("ArrowDown");
      await channel.press("ArrowDown");
      await channel.press("Enter");
      assert.equal(await channel.getAttribute("value"), "beta");
      await channel.press("Space");
      await channel.press("Tab");
      assert.equal(await channel.getAttribute("aria-expanded"), "false");
    } finally { await close(); }
  }
});

test("Wave 3 one version field, loader, channel, build and source narrow files and support history and copy", async () => {
  const { page, close } = await fixture.page(detail, { ...phone, role: "guest", permissions: ["clipboard-read", "clipboard-write"] });
  try {
    await page.goto(fixture.origin + "/mods/wave-three?tab=downloads");
    await page.getByText(file.fileName, { exact: true }).waitFor();
    const form = page.getByRole("form", { name: "Project files" });
    const version = form.getByRole("button", { name: /Minecraft version/ });
    assert.equal(await version.count(), 1);
    assert.equal(await form.getByRole("combobox").count(), 3);
    assert.equal(await form.locator("select, datalist, input[list]").count(), 0);
    assert.equal(await page.locator('main input[type="file"], main a[href^="/manage/files"]').count(), 0);
    assert.equal(await page.getByText(/Search all pages by exact/).count(), 0);
    await version.tap();
    await page.locator('dialog [data-version="1.21.1"]').tap();
    for (const [name, option] of [["loader", "forge"], ["channel", "Beta"], ["source", "On-site download"]]) {
      await form.locator(`[name="${name}"]`).tap();
      const choice = form.getByRole("option", { name: new RegExp("^" + option + "$", "i") });
      await choice.waitFor();
      assert.equal(await choice.count(), 1);
      await choice.tap();
    }
    await form.locator('[name="build"]').fill("2.0-B");
    await form.getByRole("button", { name: "Search" }).tap();
    await page.waitForURL(/fileMC=1.21.1/);
    await page.getByText(beta.fileName, { exact: true }).waitFor();
    assert.equal(await page.getByText(file.fileName, { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Copy version", exact: true }).tap();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), beta.versionName);
    await fits(page);
    await shot(page, "downloads");
    await form.getByRole("button", { name: "Clear" }).tap();
    await page.getByText(file.fileName, { exact: true }).waitFor();
    await page.goBack();
    await page.getByText(beta.fileName, { exact: true }).waitFor();
    assert.equal(await form.locator('[name="loader"]').getAttribute("value"), "forge");
    assert.equal(await form.locator('[name="build"]').inputValue(), "2.0-B");
    assert.equal(await page.getByText(file.fileName, { exact: true }).count(), 0);
  } finally { await close(); }
});

const managed = (items = [project]) => ({ data: { items, limit: 100, hasMore: false, nextCursor: "" } });
const manager: APIHandler = req => {
  const { path, url } = req;
  if (path === "/api/v1/auth/me") return { data: actor };
  if (path === hub) return managed();
  if (path === "/api/v1/minecraft/versions") return { data: { versions: ["1.21", "1.21.1"].map(code => ({ code, type: "release" })),
    loaders: [{ code: "fabric", name: "Fabric", versions: ["1.21"] }] } };
  if (path === base) return url.searchParams.has("manage")
    ? { data: { canUpload: true, items: [], hasMore: false, nextCursor: "", source: "internal" } }
    : { data: downloads(url.searchParams.get("source")!, true) };
  return detail(req);
};

test("A scoped file manager can retry a failed follow lookup but a denied lookup has no retry action", async () => {
  let lookups = 0;
  const { page, close } = await fixture.page(req => {
    if (req.path === "/api/v1/projects/" + projectId + "/follow") {
      lookups++;
      if (lookups === 1) return { status: 500, error: "Unavailable" };
      if (lookups === 2) return { status: 403, code: "HTTP_403", error: "permission denied" };
    }
    return manager(req);
  }, { role: "reader" });
  try {
    await page.goto(fixture.origin + "/mods/wave-three");
    const header = page.locator("main header");
    const retry = header.getByRole("button", { name: "Retry" });
    const denied = page.waitForResponse(r => r.url().endsWith("/follow") && r.status() === 403);
    await retry.click();
    await denied;
    const follow = header.getByRole("button", { name: /^(Follow|Following)$/ });
    await follow.waitFor({ state: "detached" });
    await header.locator('a[href="' + target + '"]').waitFor();
    assert.equal(await header.getByRole("alert").count(), 0);
    assert.equal(await follow.count(), 0);
    await header.getByRole("button", { name: "Favorite", exact: true }).waitFor();
    assert.equal(lookups, 2);
    await page.reload();
    await header.getByRole("button", { name: "Follow", exact: true }).waitFor();
  } finally { await close(); }
});

test("Wave 3 guests, explicit denials, unrelated projects and revoked managers cannot access controls", async () => {
  for (const role of ["guest", "denied", "other", "revoked"]) {
    const calls: string[] = [];
    const { page, close } = await fixture.page(req => {
      if (req.path === "/api/v1/auth/me" && role === "guest") return;
      if (req.path === "/api/v1/auth/me" && role === "denied") return { data: { ...actor, roleCodes: ["editor"],
        permissionRules: [{ code: "project.edit." + projectId, allow: true, priority: 10 }, { code: grant, allow: false, priority: 100 }] } };
      if (req.path === hub) {
        calls.push("index");
        if (role === "denied") return { status: 403, error: "Forbidden" };
      }
      if (req.path.startsWith(base) && req.url.searchParams.has("manage")) {
        calls.push("private");
        return { status: 403, error: "Revoked" };
      }
      if (role === "denied" && req.path === base) return detail(req);
      return manager(req);
    }, { role: role === "guest" ? "guest" : "reader", ...phone, locale: "zh-CN" });
    try {
      await page.goto(fixture.origin + (role === "other" ? "/manage/files?project=unrelated" : target));
      await page.locator("main [role=alert]").waitFor();
      assert.equal(await page.locator("main form, main input[type=file]").count(), 0);
      if (role === "guest") {
        assert.equal(await page.locator('main a[href^="/login"]').getAttribute("href"), "/login?next=" + encodeURIComponent(target));
        assert.deepEqual(calls, []);
      } else {
        assert.match(await page.locator("main").innerText(), /403.*上传权限/);
        assert.deepEqual(calls, role === "revoked" ? ["index", "private"] : ["index"]);
      }
      if (role === "denied") {
        await page.goto(fixture.origin + "/mods/wave-three?tab=downloads");
        await page.getByText(file.fileName, { exact: true }).waitFor();
        assert.equal(await page.locator('main a[href^="/manage/files"]').count(), 0);
        await page.locator(".account-trigger:visible").tap();
        await page.locator(".account-content nav").waitFor();
        assert.deepEqual(calls, ["index"]);
        assert.equal(await page.locator('a[href="/manage/files"]').count(), 0);
      }
    } finally { await close(); }
  }
});

test("Wave 3 menu, scoped shortcuts, paginated search, deep links and archive rules", async () => {
  const otherId = "abc000001";
  const map = { ...project, projectId: otherId, projectType: "map", slug: "green-valley", uploadPermission: "project.download.upload." + otherId };
  const { page, close } = await fixture.page(req => {
    if (req.path === hub && !req.url.searchParams.get("cursor")) return { data: { items: [map], hasMore: true, nextCursor: otherId } };
    if (req.path === "/api/v1/projects/map/" + otherId + "/files") return { data: { canUpload: true, items: [], hasMore: false } };
    return manager(req);
  }, { role: "reader", colorScheme: "dark", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + "/mods/wave-three");
    await page.locator('main header a[href="' + target + '"]').waitFor();
    await page.locator(".account-trigger:visible").focus();
    await page.locator('.account-content a[href="/manage/files"]').click();
    await page.getByText(project.slug, { exact: true }).waitFor();
    await page.getByText("green-valley", { exact: true }).waitFor();
    await page.locator('main input[name="q"]').fill("wave");
    await page.locator('main select[name="type"]').selectOption("mod");
    await page.locator("main form button[type=submit]").click();
    await page.waitForURL(/q=wave/);
    assert.equal(await page.getByText("green-valley", { exact: true }).count(), 0);
    await page.getByText(project.slug, { exact: true }).click();
    await page.locator('main input[type="file"][accept*=".jar"]').waitFor();
    await page.goto(fixture.origin + "/manage/files?project=green-valley");
    await page.locator('main input[type="file"][accept*=".zip"]').waitFor();
    assert.equal(await page.locator('input[name="loaders"]').count(), 0);
    await page.goto(fixture.origin + "/mods/wave-three?tab=downloads");
    await page.locator('main a[href="' + target + '"]').waitFor();
    assert.equal(await page.locator('main input[type=file], main input[type=checkbox]').count(), 0);
    await page.locator('main a[href="' + target + '"]').click();
    await page.locator('main form input[type="file"]').waitFor();
    assert.equal(new URL(page.url()).searchParams.get("project"), projectId);
  } finally { await close(); }
});

test("Wave 3 manager layout and live locale switching keep the upload draft across all language packs", async () => {
  const { page, close } = await fixture.page(manager, { role: "reader", viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(fixture.origin + target);
    await page.locator('input[name="version"]').fill("draft.1");
    for (const locale of uiLocaleCodes) {
      const dictionary = (await loadLocaleDictionary(locale)).ownMessages;
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.locator(".language-picker select:visible").selectOption(locale);
      await page.getByRole("heading", { name: readMessage(dictionary, "releases.menu"), exact: true }).waitFor();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
        for (const width of [1440, 1024, 390]) {
          await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
          assert.equal(await page.locator('input[name="version"]').inputValue(), "draft.1");
          assert.doesNotMatch(await page.locator("main").innerText(), /(?:releases|mods\.detail|minecraftVersionPicker)\./);
          await fits(page);
        }
      }
    }
  } finally { await close(); }
});

test("Wave 3 drag, validate, upload, edit, archive and restore using only the Wave 1 file contract", { timeout: 45_000 }, async () => {
  const writes: string[] = [];
  const finish = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const packets: Record<string, string>[] = [];
  let restored = false;
  const { page, close } = await fixture.page(async req => {
    const { path, url, method, body } = req;
    if (path === "/api/v1/mods") return { data: { items: [{ ...records, id: "lib000031", siteId: "wave-lib", primaryName: "Wave Library" }], total: 1 } };
    if (path === base && method === "GET") {
      assert.equal(url.searchParams.get("source"), "internal");
      assert.equal(url.searchParams.get("manage"), "1");
      return { data: { source: "internal", items: [file, { ...beta, mirrored: true }], canUpload: true, hasMore: false } };
    }
    if (path === base + "/uploads/presign") {
      const packet = JSON.parse(body);
      packets.push(packet);
      writes.push("presign");
      return { data: { ...packet, url: "https://api.example.test/synthetic-upload", objectKey: "staged/test.jar", method: "PUT" } };
    }
    if (path === "/synthetic-upload") {
      writes.push(method);
      assert.equal(body, "synthetic");
      started.resolve();
      await finish.promise;
      return { data: {} };
    }
    if (path === base + "/uploads/complete") {
      packets.push(JSON.parse(body));
      writes.push("complete");
      return { status: 201, data: { id: "oss000031" } };
    }
    if (path === base && method === "POST") {
      writes.push("publish");
      packets.push(JSON.parse(body));
      return { status: 201, data: { ...file, status: "processing" } };
    }
    if (path === base + "/" + file.id + "/metadata") {
      writes.push(method + " metadata");
      const metadata = JSON.parse(body);
      assert.equal(metadata.changelog, "");
      assert.equal(metadata.ossFileId, undefined);
      assert.equal(metadata.status, undefined);
      return { data: metadata };
    }
    if (path === base + "/" + file.id) {
      writes.push(method);
      if (method === "GET") return { data: { status: "deleted", canRestore: true } };
      if (method === "PATCH") restored = true;
      return { data: { deleted: !restored, retainUntil: restored ? undefined : "2027-01-30T00:00:00Z" } };
    }
    return manager(req);
  }, { role: "reader", ...phone, colorScheme: "dark", reducedMotion: "reduce" });
  try {
    await page.goto(fixture.origin + target);
    const form = page.locator("main form").first();
    const submit = form.getByRole("button", { name: "Upload and publish" });
    await submit.tap();
    const input = form.locator('input[type="file"]');
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    await input.setInputFiles({ name: "wrong.zip", mimeType: "application/zip", buffer: Buffer.from("bad") });
    await submit.tap();
    assert.deepEqual(writes, []);
    await input.evaluate(el => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(["synthetic"], "wave.jar", { type: "application/java-archive" }));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    });
    assert.equal(await form.locator('[name="displayName"]').inputValue(), "wave");
    await form.locator('[name="version"]').fill("1.2");
    await form.locator('[name="releaseChannel"]').selectOption("beta");
    await form.locator("[data-versions] button").tap();
    const picker = page.getByRole("dialog");
    await picker.getByRole("button", { name: /^1\.21\.1/ }).tap();
    await picker.getByRole("button", { name: "Confirm", exact: true }).tap();
    await form.locator('[name="loaders"]').fill("fabric, forge");
    const notes = form.locator("textarea");
    await notes.fill("新".repeat(22000));
    await submit.tap();
    await form.getByRole("alert").waitFor();
    assert.deepEqual(writes, []);
    await notes.fill("**A fix**");
    await form.getByRole("button", { name: "Dependencies" }).tap();
    await picker.getByRole("button", { name: /Wave Library/ }).tap();
    await picker.getByRole("button", { name: "Insert", exact: true }).tap();
    assert.match(await notes.inputValue(), /\[Wave Library\]\(\/mods\/wave-lib\)/);
    await form.getByRole("button", { name: "Preview", exact: true }).tap();
    await form.getByText("A fix", { exact: true }).waitFor();
    await fits(page);
    await shot(page, "release-phone");
    await submit.tap();
    await Promise.race([started.promise, page.waitForTimeout(3000)]);
    assert.deepEqual(writes, ["presign", "PUT"]);
    await form.getByRole("progressbar").waitFor();
    assert.equal(await input.isDisabled(), true);
    finish.resolve();
    await page.getByText(/will be published after/).waitFor();
    assert.deepEqual(writes, ["presign", "PUT", "complete", "publish"]);
    assert.equal(packets[0].originalName, "wave.jar");
    assert.match(packets[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal(packets[1].sha256, packets[0].sha256);
    assert.equal(packets[1].objectKey, "staged/test.jar");
    assert.equal(packets[2].ossFileId, "oss000031");
    assert.deepEqual(packets[2].loaders, ["fabric", "forge"]);
    assert.deepEqual(new Set(packets[2].gameVersions), new Set(["1.21", "1.21.1"]));
    assert.equal(packets[2].releaseChannel, "beta");
    assert.match(packets[2].changelog, /wave-lib/);
    const row = page.locator("main li").filter({ hasText: file.fileName });
    await row.getByText(file.sha256, { exact: true }).waitFor();
    assert.equal(await page.locator("main li").filter({ hasText: beta.fileName }).getByRole("button", { name: "Edit" }).count(), 0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot(page, "release-wide");
    await row.getByRole("button", { name: "Edit" }).click();
    await picker.locator('[name="version"]').waitFor();
    await fits(page);
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });
    assert.equal(await row.getByRole("button", { name: "Edit" }).evaluate(el => document.activeElement === el), true);
    await page.keyboard.press("Enter");
    await picker.locator('[name="version"]').fill("1.0.1");
    await picker.getByRole("button", { name: "Save", exact: true }).click();
    await row.getByText(/Stable · 1.0.1/).waitFor();
    page.once("dialog", d => d.dismiss());
    await row.getByRole("button", { name: "Delete" }).click();
    assert.equal(writes.at(-1), "PATCH metadata");
    page.once("dialog", d => d.accept());
    await row.getByRole("button", { name: "Delete" }).click();
    await row.getByText("Archived", { exact: true }).waitFor();
    page.once("dialog", d => d.accept());
    await row.getByRole("button", { name: "Restore release" }).click();
    await row.getByText("Published", { exact: true }).waitFor();
    assert.deepEqual(writes.slice(-4), ["PATCH metadata", "DELETE", "GET", "PATCH"]);
    assert(restored);
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await fits(page);
  } finally { finish.resolve(); await close(); }
});

test("Wave 3 scoped editor and admin grants never bypass a write denial or an expired archive", async () => {
  for (const code of [grant, "admin.*"]) {
    let patches = 0;
    const { page, close } = await fixture.page(req => {
      if (req.path === "/api/v1/auth/me") return { data: { ...actor, roleCodes: [code === grant ? "editor" : "admin"],
        permissionRules: [{ code, allow: true, priority: 50 }] } };
      if (req.path === base && req.method === "GET") return { data: { canUpload: true, hasMore: false, items: [
        { ...file, status: "deleted" }, beta, { ...file, id: "failed", fileName: "failed.jar", status: "rejected" },
      ] } };
      if (req.path === base + "/" + file.id && req.method === "GET") return { data: { canRestore: false } };
      if (req.path === base + "/" + beta.id + "/metadata" && req.method === "PATCH") {
        patches++;
        return { status: 403, error: "Permission removed" };
      }
      return manager(req);
    }, { role: "reader" });
    try {
      await page.goto(fixture.origin + "/manage/files?project=wave-three");
      await page.getByText("Scan failed", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Restore release" }).click();
      await page.getByText(/retention period has ended/).waitFor();
      assert.equal(await page.getByRole("button", { name: "Restore release" }).count(), 0);
      await page.locator("main li").filter({ hasText: beta.fileName }).getByRole("button", { name: "Edit" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.locator("textarea").fill("Review changes");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await page.locator("main [role=alert]").filter({ hasText: /403/ }).waitFor();
      assert.equal(await page.locator("main form, main li, dialog").count(), 0);
      assert.equal(patches, 1);
    } finally { await close(); }
  }
});
