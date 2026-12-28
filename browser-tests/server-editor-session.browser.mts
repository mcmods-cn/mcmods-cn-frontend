import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());

const serverID = "r3fixture1";
const serverPath = `/api/v1/servers/${serverID}`;
const serverName = "Synthetic Minecraft server";

function record(name = serverName, canEdit = true) {
  return {
    id: serverID, name, canEdit, reviewStatus: "approved", address: "play.example.invalid:25565",
    shortDescription: "Synthetic public summary", bodyMarkdown: "Synthetic public introduction",
    modded: false, primaryTag: "survival", languages: ["en-US"], minecraftVersions: ["1.20.1"],
    minecraftVersion: "1.20.1", online: true, latencyMs: 10, playersOnline: 2, playersMax: 20,
    dedicatedClient: false, hasWhitelist: false, onlineMode: true, links: [], mods: [], declaredMods: [], detectedMods: [], profileVersion: 1, modListComplete: true,
  };
}

const relatedEndpoints: APIHandler = ({ path }) => {
  if (path === `${serverPath}/history`) return { data: { range: "24h", points: [] } };
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === `/api/v1/projects/${serverID}/follow`) return { data: { followed: false } };
  if (path === "/api/v1/servers/settings") return { data: { maxProofFiles: 5, maxProofTotalBytes: 10485760, nameMaxLength: 80, summaryMaxLength: 240, historyDays: 90, reviewRequired: true } };
  if (path === "/api/v1/minecraft/versions" || path === "/api/v1/markdown/config" || path === "/api/v1/changelogs" || path.startsWith("/api/v1/content-metrics/") || path.startsWith("/api/v1/ratings/")) {
    return { status: 404, error: "No related fixture data" };
  }
};

test("changing the interface language in another tab preserves unsaved server edits", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(request => request.path === serverPath ? { data: record() } : relatedEndpoints(request));
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/servers/${serverID}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const name = page.getByRole("dialog").getByRole("textbox", { name: "Server name", exact: true });
    await name.fill("My unsaved server name");

    const preferencesTab = await page.context().newPage();
    try {
      await preferencesTab.goto(`${fixture.origin}/login`);
      await preferencesTab.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
      const localizedName = page.getByRole("dialog", { name: "编辑 Minecraft 服务器" }).getByRole("textbox", { name: "服务器名称", exact: true });
      assert.equal(await localizedName.inputValue(), "My unsaved server name");
    } finally {
      await preferencesTab.close();
    }
  } finally {
    await browser.close();
  }
});

test("a save reports draft completion failure before closing the server editor", { timeout: 30_000 }, async () => {
  let savedName = serverName;
  const events: string[] = [];
  let completionDraftKey = "";
  const browser = await fixture.page(request => {
    if (request.path === serverPath && request.method === "PATCH") {
      events.push("save server");
      savedName = JSON.parse(request.body).name;
      return { data: { id: serverID } };
    }
    if (request.path === serverPath) return { data: record(savedName) };
    if (request.path === "/api/v1/users/me/drafts/complete" && request.method === "POST") {
      events.push("complete draft");
      completionDraftKey = JSON.parse(request.body).draftKey;
      return { status: 503, error: "Synthetic draft completion failure" };
    }
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      events.push("save recovery draft");
      const { generation, baseRevision, clientSequence } = JSON.parse(request.body);
      return { data: { generation, revision: baseRevision + 1, clientSequence, updatedAt: "2026-10-01T00:00:00Z" } };
    }
    return relatedEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.clock.install();
    await page.goto(`${fixture.origin}/servers/${serverID}`);
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    await edit.waitFor();
    // Keep the periodic autosave pending so this write must come from closing the editor.
    await page.clock.pauseAt(new Date(Date.now() + 200));
    await edit.click();
    const editor = page.getByRole("dialog", { name: "Edit Minecraft server" });
    await editor.getByRole("textbox", { name: "Server name", exact: true }).fill("Saved server name");
    const warnings: string[] = [];
    page.on("dialog", async dialog => {
      events.push("show warning");
      warnings.push(dialog.message());
      await dialog.accept();
    });
    const recoverySave = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/v1/users/me/drafts" && response.request().method() === "POST");
    await editor.getByRole("button", { name: "Save server", exact: true }).click();
    const recoveryResponse = await recoverySave;
    await page.clock.resume();
    await page.getByRole("heading", { name: "Saved server name", exact: true }).waitFor();
    assert.equal(recoveryResponse.status(), 200);
    assert.deepEqual(events, ["save server", "complete draft", "show warning", "save recovery draft"]);
    assert.equal(warnings.length, 1, "a successful server edit with a failed draft completion needs a visible warning");
    assert.match(warnings[0], /saved.*draft/i);
    const recovery = recoveryResponse.request().postDataJSON();
    assert.equal(recovery.projectKey, `server:${serverID}`);
    assert.ok(completionDraftKey.startsWith(`server:${serverID}~`));
    assert.equal(recovery.draftKey, completionDraftKey);
    assert.equal(recovery.payload.draft.name, "Saved server name");
  } finally {
    await browser.close();
  }
});

test("a read-only server detail retries transient failure without opening a previous draft", { timeout: 30_000 }, async () => {
  let reads = 0;
  let draftReads = 0;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") {
      return { data: { id: "readonlyactor", username: "Read-only user", email: "readonly@example.invalid", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1, sessionMarker: "r".repeat(43) } };
    }
    if (request.path === serverPath) {
      reads += 1;
      return reads === 1 ? { status: 503, error: "Synthetic server detail outage" } : { data: record(serverName, false) };
    }
    if (request.path === "/api/v1/users/me/drafts/previous-draft") {
      draftReads += 1;
      return { status: 404, error: "No editable draft" };
    }
    return relatedEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/servers/${serverID}?draft=previous-draft`);
    await page.getByText("Synthetic server detail outage", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("heading", { name: serverName, exact: true }).waitFor();
    assert.equal(await page.getByRole("dialog", { name: "Edit Minecraft server" }).count(), 0);
    assert.equal(reads, 2);
    assert.equal(draftReads, 0);
  } finally {
    await browser.close();
  }
});

test("server editing can select Minecraft's bundled US English language", { timeout: 30_000 }, async () => {
  let languages = ["fr-FR"];
  const writes: string[][] = [];
  const browser = await fixture.page(request => {
    if (request.path === serverPath && request.method === "PATCH") {
      languages = JSON.parse(request.body).languages;
      writes.push(languages);
      return { data: { id: serverID } };
    }
    if (request.path === serverPath) return { data: { ...record(), languages } };
    if (request.path === "/api/v1/users/me/drafts/complete") return { data: { completed: true } };
    return relatedEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/servers/${serverID}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Edit Minecraft server" });
    await editor.locator("button.field").filter({ hasText: "Français (France)" }).click();
    const picker = page.getByRole("dialog").filter({ has: page.getByPlaceholder("Search language name or region") });
    await picker.getByPlaceholder("Search language name or region").fill("en_us");
    await picker.getByRole("button", { name: "Search", exact: true }).click();
    const option = picker.getByRole("button", { name: "English (United States)", exact: true });
    await option.or(picker.getByText("No matching languages.", { exact: true })).waitFor();
    assert.equal(await option.count(), 1);
    await option.click();
    await picker.getByRole("button", { name: "Confirm", exact: true }).click();
    await editor.getByRole("button", { name: "Save server", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(writes, [["fr-FR", "en-US"]]);
  } finally { await browser.close(); }
});

test("server editing requires a settings snapshot and retries unavailable limits", { timeout: 30_000 }, async () => {
  let reads = 0;
  const writes: Array<{ name: string; shortDescription: string }> = [];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/drafts/complete") return { data: { completed: true } };
    if (request.path === serverPath) {
      if (request.method === "PATCH") writes.push(JSON.parse(request.body));
      return { data: record() };
    }
    if (request.path === "/api/v1/servers/settings") {
      if (++reads === 1) return { status: 503, code: "HTTP_503", error: "Synthetic settings unavailable" };
      return { data: { maxProofFiles: 8, maxProofTotalBytes: 10485760, nameMaxLength: 160, summaryMaxLength: 1000, historyDays: 90, reviewRequired: true } };
    }
    return relatedEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/servers/${serverID}`);
    const failedRead = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/servers/settings" && response.status() === 503);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await failedRead;
    const editor = page.getByRole("dialog", { name: "Edit Minecraft server" });
    assert.equal(await editor.getByRole("button", { name: "Save server", exact: true }).count(), 0);
    const failure = editor.getByRole("alert");
    await failure.getByText("This service is temporarily unavailable. Try again later.", { exact: true }).waitFor();
    await failure.getByRole("button", { name: "Retry", exact: true }).click();
    const name = editor.getByRole("textbox", { name: "Server name", exact: true });
    await name.waitFor();
    assert.equal(await name.inputValue(), serverName);
    const save = editor.getByRole("button", { name: "Save server", exact: true });
    const summary = editor.getByRole("textbox", { name: /List summary/ });
    await name.fill("🌲".repeat(161)); await save.click();
    await editor.getByText("The server name cannot exceed 160 characters", { exact: true }).waitFor();
    await name.fill("🌲".repeat(160));
    await summary.fill("🌱".repeat(1001)); await save.click();
    await editor.getByText("The list summary cannot exceed 1000 characters", { exact: true }).waitFor();
    assert.equal(reads, 2); assert.equal(writes.length, 0);
    await summary.fill("🌱".repeat(1000)); await save.click();
    await editor.waitFor({ state: "detached" });
    assert.deepEqual(writes.map(({ name, shortDescription }) => [Array.from(name).length, Array.from(shortDescription).length]), [[160, 1000]]);
  } finally { await browser.close(); }
});

test("long server history keeps continuously observed players on one line and separates gaps from missing counts", { timeout: 30_000 }, async () => {
  const first = Date.UTC(2026, 9, 1);
  const points = Array.from({ length: 1805 }, (_, index) => ({
    checkedAt: new Date(first + (index * 8 + (index >= 1400 ? 30 : 0)) * 60_000).toISOString(),
    online: true, latencyMs: 10, playersOnline: index === 901 || index === 1804 ? null : 2, playersMax: 20,
  }));
  const browser = await fixture.page(request => {
    if (request.path === serverPath) return { data: record() };
    if (request.path === `${serverPath}/history`) return { data: { range: "30d", generatedAt: points.at(-1)!.checkedAt, points } };
    return relatedEndpoints(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/servers/${serverID}?range=30d`);
    const chart = page.locator('svg[role="img"][tabindex="0"]');
    await chart.waitFor();
    assert.equal(await chart.locator("path").count(), 3);
    for (const path of await chart.locator("path").all()) assert.match(await path.getAttribute("d") ?? "", /L/);
    const readout = page.locator('[aria-live="polite"]').filter({ hasText: /Online · Players —/ });
    await readout.waitFor();
    await chart.focus(); await page.keyboard.press("ArrowLeft");
    assert.equal(await readout.count(), 0);
  } finally { await browser.close(); }
});

test("server directory retries its initial read with the current filters", { timeout: 30_000 }, async () => {
  const queries: string[] = [];
  const browser = await fixture.page(request => {
    if (request.path !== "/api/v1/servers") return relatedEndpoints(request);
    queries.push(request.url.searchParams.get("q") || "");
    if (queries.length === 1) return { status: 503, error: "Directory briefly unavailable" };
    return { data: { items: [record()], nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/servers?q=lantern`);
    await page.getByRole("alert").filter({ hasText: "Unable to load. Please try again." }).getByRole("button", { name: "Retry" }).click();
    await page.getByRole("heading", { name: serverName, exact: true }).waitFor();
    assert.deepEqual(queries, ["lantern", "lantern"]);
  } finally { await browser.close(); }
});

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test("M-161 M-330 M-1335 server history keeps a narrow peak, chart scale and segmented mod browsing", async () => {
  const mods = Array.from({ length: 4096 }, (_, i) => ({
    id: "mod_" + i, modSlug: "mod-" + i, modName: "Addon " + i, resolved: true, iconUrl: "/api/v1/mods/mod-" + i + "/icon",
  }));
  const at = (index: number) => new Date(1700000000000 + index * 1000).toISOString();
  const points = Array.from({ length: 1200 }, (_, i) => ({
    checkedAt: at(i), online: i !== 500, gapBefore: i === 550, playersOnline: i === 197 ? 100 : i === 198 ? 0 : 7, playersMax: 100,
  }));
  const icons = new Set<string>();
  const browser = await fixture.page(request => {
    const { path, url } = request;
    if (path === serverPath) return { data: { ...record(), mods, modded: true } };
    if (path === serverPath + "/history") {
      assert.equal(url.searchParams.get("resolution"), "900");
      return { data: { range: "24h", generatedAt: at(1200), start: at(0), end: at(1200), points } };
    }
    if (path.endsWith("/icon")) {
      icons.add(path);
      return { contentType: "image/png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") };
    }
    return relatedEndpoints(request);
  }, phone);
  try {
    const { page } = browser;
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (value: string) => { document.body.dataset.copied = value; } } }));
    await page.goto(fixture.origin + "/servers/" + serverID + "?from=" + encodeURIComponent("q=hello&pages=2&next=bad"));
    await page.getByRole("button", { name: "Copy address" }).click();
    assert.equal(await page.locator("body").getAttribute("data-copied"), record().address);
    assert.equal(await page.locator('a[href*="focus="]').getAttribute("href"), "/servers?q=hello&pages=2&focus=" + serverID);
    const chart = page.locator("svg[role=img][tabindex]");
    await chart.waitFor();
    await page.waitForFunction(() => {
      const text = document.querySelector<SVGTextElement>("svg[role=img][tabindex] text");
      return Math.abs((text?.getScreenCTM()?.a ?? 0) - 1) < 0.005;
    });
    assert.equal(await chart.locator("path").count(), 3);
    assert.match(await chart.locator("path").first().getAttribute("d") ?? "", /,18\.00 L[\d.]+,242\.00/);
    assert.ok(await chart.locator("text").evaluateAll(ticks => ticks.every(node => parseFloat(getComputedStyle(node).fontSize) >= 12)));
    const marker = chart.locator("line[stroke-dasharray]");
    const latest = Number(await marker.getAttribute("x1"));
    await chart.hover({ position: { x: 1, y: 45 } });
    await page.waitForFunction(x => Number(document.querySelector("svg[tabindex] line[stroke-dasharray]")?.getAttribute("x1")) < x / 2, latest);
    const first = Number(await marker.getAttribute("x1"));
    await chart.focus();
    await page.keyboard.press("ArrowRight");
    assert.ok(Number(await marker.getAttribute("x1")) > first);
    await page.keyboard.press("ArrowLeft");
    assert.ok(await chart.evaluate(node => node.matches(":focus-visible")));
    const list = page.locator("[data-mod-list]");
    await list.getByText("1–24 of 4096").waitFor();
    assert.equal(await list.getByRole("link").count(), 24);
    assert.ok(icons.size < 24);
    await list.getByRole("button", { name: "Browse full list" }).click();
    await list.getByText("25–48 of 4096").waitFor();
    assert.equal(await list.getByRole("link").count(), 24);
    await list.getByRole("searchbox").fill("mod_4095");
    await list.getByText("Addon 4095").waitFor();
    assert.equal(await list.getByRole("link").count(), 1);
    await list.locator('img[loading="lazy"]').waitFor();
    await list.getByRole("searchbox").fill("Addon 3000");
    await list.getByText("Addon 3000").waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  } finally { await browser.close(); }
});

test("M-751 M-1640 M-1673 a guest can submit after login, reveal remaining versions and clear a text-only search", async () => {
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
    if (request.path === "/api/v1/servers") return { data: { items: [{ ...record(), minecraftVersions: ["1.18", "1.19", "1.20", "1.21", "1.22"] }], hasMore: false, nextCursor: "", limit: 20 } };
    return relatedEndpoints(request);
  }, phone);
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/servers?q=hello");
    const card = page.locator("#server-" + serverID);
    await card.waitFor();
    await page.locator('a[href="/login?next=%2Fservers%2Fnew"]').waitFor();
    await card.getByRole("button", { name: "+2" }).click();
    assert.match(await card.innerText(), /1\.22/);
    const href = await card.getByRole("link", { name: serverName }).getAttribute("href");
    assert.equal(new URL(href!, page.url()).searchParams.get("from"), "q=hello&pages=1");
    await page.locator("#server-search").fill("unsubmitted draft");
    await page.getByRole("button", { name: "Reset search and filters" }).first().click();
    await page.waitForURL(url => !url.searchParams.has("q"));
    assert.equal(await page.locator("#server-search").inputValue(), "");
    await page.goto(fixture.origin + "/servers?version=1.22");
    await card.waitFor();
    assert.match(await card.innerText(), /1\.22/);
  } finally { await browser.close(); }
});

for (const reviewRequired of [false, true]) test("M-162 repeat probe protects manual declarations, separates versions and validates fields, review=" + reviewRequired, async () => {
  let probes = 0;
  const writes: Record<string, unknown>[] = [], uploads: string[] = [];
  const browser = await fixture.page(request => {
    const { path, method, body } = request;
    if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
    if (path === "/api/v1/servers/settings") return { data: { maxProofFiles: 5, maxProofTotalBytes: 10485760, nameMaxLength: 80, summaryMaxLength: 240, historyDays: 90, reviewRequired } };
    if (path === "/api/v1/servers/probe") {
      const address = JSON.parse(body).address;
      probes++;
      return { data: { address, normalizedAddress: address.toLowerCase(), motd: "Detected " + probes, detectedMinecraftVersion: "1.21", minecraftVersion: "1.21", mods: [{ id: "probe" + probes, version: "2" }] } };
    }
    if (path === "/api/v1/servers" && method === "POST") { writes.push(JSON.parse(body)); return { status: 503, error: "Write paused" }; }
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      uploads.push(JSON.parse(body).originalName);
      return { status: 400, error: "Controlled file failure" };
    }
    if (path === "/api/v1/users/me/drafts" && method === "POST") return { data: { updatedAt: new Date().toISOString() } };
    return relatedEndpoints(request);
  }, phone);
  const { page } = browser;
  try {
    await page.goto(fixture.origin + "/servers/new");
    const address = page.locator("#server-address");
    const connect = page.getByRole("button", { name: "Connect and check" });
    const previous = page.getByRole("button", { name: "Previous", exact: true });
    const name = page.locator('[data-server-field="name"]'), summary = page.locator('[data-server-field="summary"]');
    const mods = page.locator('[data-server-field="mods"]');
    await address.fill("play.example.invalid:25565");
    await connect.click();
    await name.fill("Manual name");
    await summary.fill("Old summary");
    assert.doesNotMatch(await mods.innerText(), /probe1/);
    await page.getByText(/Detected mods \(read only\)/).click();
    await page.getByRole("button", { name: "Merge detections into declarations" }).click();
    assert.match(await mods.innerText(), /probe1/);
    await previous.click();
    await connect.click();
    await page.getByText(/New or changed detections probe2.*probe1/).waitFor();
    assert.equal(await name.inputValue(), "Manual name");
    assert.equal(await summary.inputValue(), "Old summary");
    assert.match(await mods.innerText(), /probe1/);
    assert.doesNotMatch(await mods.innerText(), /probe2/);
    await page.getByRole("button", { name: "+ Add", exact: true }).click();
    const link = page.locator('[data-server-field="url-0"]');
    await link.fill("javascript:bad");
    const advance = page.getByRole("button", { name: reviewRequired ? "Next" : "Submit", exact: true });
    await advance.click();
    await page.locator('[data-server-field="url-0"][aria-invalid=true]:focus').waitFor();
    assert.equal(await link.getAttribute("aria-describedby"), "server-field-error");
    assert.equal(writes.length, 0);
    await link.fill("https://example.invalid");
    assert.equal(await link.inputValue(), "https://example.invalid");
    await advance.click();
    if (reviewRequired) {
      const proof = page.locator('[data-server-field="proofText"]');
      await proof.fill("证".repeat(3334));
      await page.getByText("10002/10000 UTF-8 B").waitFor();
      await page.getByRole("button", { name: "Submit for review" }).click();
      await page.locator('[data-server-field="proofText"][aria-invalid=true]:focus').waitFor();
      const files = ["one", "two"].map(name => ({ name: name + ".png", mimeType: "image/png", buffer: Buffer.from(name) }));
      await page.locator("input[multiple][type=file]").setInputFiles(files);
      const retry = page.getByRole("button", { name: "Retry", exact: true });
      await retry.nth(1).waitFor();
      assert.deepEqual(uploads.slice().sort(), ["one.png", "two.png"]);
      await retry.first().click();
      await retry.nth(1).waitFor();
      assert.deepEqual(uploads.slice(2), ["one.png"]);
      await previous.click();
    } else {
      await page.getByText("Write paused").waitFor();
      assert.equal(writes.length, 1);
      assert.deepEqual(writes[0].declaredMods, [{ id: "probe1", version: "2" }]);
      assert.ok(!("mods" in writes[0]));
    }
    await previous.click();
    await address.fill("new.example.invalid:25565");
    page.once("dialog", dialog => dialog.accept());
    await connect.click();
    assert.equal(await name.inputValue(), "Detected 3");
    assert.equal(await summary.inputValue(), "");
    assert.doesNotMatch(await mods.innerText(), /probe1/);
    assert.equal(await link.count(), 0);
    if (reviewRequired) {
      await advance.click();
      assert.equal(await page.locator('[data-server-field="proofText"]').inputValue(), "");
      assert.equal(await page.getByRole("button", { name: "Retry", exact: true }).count(), 0);
    }
  } finally { await browser.close(); }
});

test("M-330 public HTML includes just one page of a 4096-mod server, with one anonymous read and a retriable full list", async () => {
  const server = new ProductionBrowserFixture();
  const path = "/api/v1/servers/public001";
  const data = {
    ...record("Public server", false), id: "public001", modded: true,
    mods: Array.from({ length: 4096 }, (_, i) => ({ id: "library_" + i, modName: "Dependency " + i, resolved: false })),
    declaredMods: [{ id: "declarationEvidence" }], detectedMods: [{ id: "detectionEvidence" }],
  };
  let internalReads = 0, browserReads = 0;
  await server.start(request => {
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers.authorization, undefined);
    if (request.path === "/api/v1/site/config") return { data: { siteName: "Server fixture" } };
    if (request.path === path) { internalReads++; return { data }; }
  });
  try {
    const browser = await server.page(request => {
      if (request.path === "/api/v1/auth/me") return { status: 401, error: "Guest" };
      if (request.path === path) return ++browserReads === 1 ? { status: 503, error: "Unavailable" } : { data };
      if (request.path === path + "/history") return { data: { points: [] } };
      return relatedEndpoints(request);
    }, phone);
    try {
      const { page } = browser;
      const response = await page.goto(server.origin + "/servers/public001");
      const list = page.locator("[data-mod-list]");
      await list.getByText("1–24 of 4096").waitFor();
      const html = await response!.text();
      assert.match(html, /library_23/);
      assert.doesNotMatch(html, /library_24|library_4095|declarationEvidence|detectionEvidence/);
      assert.equal(internalReads, 1);
      assert.equal(browserReads, 0);
      await list.getByRole("button", { name: "Browse full list" }).click();
      await list.getByRole("button", { name: "Retry" }).click();
      await list.getByText("25–48 of 4096").waitFor();
      await list.getByRole("searchbox").fill("Dependency 4095");
      await list.getByText("Dependency 4095").waitFor();
      assert.equal(browserReads, 2);
    } finally { await browser.close(); }
  } finally { await server.close(); }
});
