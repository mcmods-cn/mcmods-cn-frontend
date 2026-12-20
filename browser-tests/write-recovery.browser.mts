import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start(() => ({ data: { siteName: "Recovery" } })));
after(() => fixture.close());

const article: APIHandler = ({ path }) => {
  if (path === "/api/v1/community/posts/recover01") return { data: { id: "recover01", kind: "tutorial", title: "Recovery", sourceLocale: "en-US", bodyMarkdown: "Test article", category: "", minecraftVersions: [], authorId: "author003", authorName: "Author", reviewStatus: "approved", projects: [], resources: [], createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", canEdit: false, canResolve: false } };
  if (path === "/api/v1/users/me/content-languages") return { data: { primaryLocale: "en-US", secondaryLocale: "zh-CN", editableLocales: ["en-US", "zh-CN"] } };
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path.endsWith("/follow")) return { data: { followed: false, notificationsEnabled: true } };
  if (path.includes("/review-locks/")) return { data: { locked: false, subscribed: false, canSubscribe: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
};

test("ambiguous comment writes preserve the draft, confirm identity and capabilities before same-key replay, and isolate a new user", { timeout: 30000 }, async () => {
  let actor = "actor0001";
  let available = true;
  const calls: string[] = [], keys: string[] = [];
  const browser = await fixture.page(request => {
    const { path, method, headers, body } = request;
    if (path === "/api/v1/auth/me") {
      calls.push(actor);
      return { data: { id: actor, username: actor, roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 } };
    }
    if (path === "/api/v1/comment-targets/community_post/recover01/comments") {
      calls.push(method);
      if (method === "GET") return available ? { data: { items: [], total: 0, capabilities: { canCreate: true } } } : { status: 503, error: "unavailable" };
      const key = headers["idempotency-key"];
      assert.equal(JSON.parse(body).idempotencyKey, key);
      keys.push(key);
      if (keys.length < 3) return { status: 503, error: "Temporary", code: "rate_limit_unavailable", headers: { "X-MCMods-Auth-State": "invalid" } };
      return { status: 200, data: { id: "posted001", status: "pending", moderation: true } };
    }
    return article(request);
  });
  try {
    const { page } = browser;
    const draft = "Same private draft";
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const submit = page.getByRole("button", { name: "Comment", exact: true });
    await page.goto(fixture.origin + "/tutorials/recover01");
    const publish = async () => {
      await editor.fill(draft);
      await submit.click();
      await page.waitForFunction(() => document.querySelector("textarea")?.value === "" || [...document.querySelectorAll("button")].some(b => b.textContent === "Comment" && !b.disabled));
    };
    await publish();
    assert.equal(await editor.inputValue(), draft);
    assert.equal(keys.length, 1);
    available = false;
    await publish();
    assert.deepEqual(calls.slice(-2), [actor, "GET"]);
    assert.equal(keys.length, 1);
    available = true;
    await page.reload();
    await publish();
    assert.deepEqual(calls.slice(-3), [actor, "GET", "POST"]);
    assert.deepEqual(keys, [keys[0], keys[0]]);
    actor = "actor0002";
    await page.reload();
    await publish();
    assert.equal(keys.length, 3);
    assert.notEqual(keys[2], keys[0]);
    await page.getByText(/submitted for review/).waitFor();
    assert.equal(await editor.inputValue(), "");
  } finally { await browser.close(); }
});

test("a lost export completion receipt survives reload without a second PUT or a new ticket", { timeout: 30000 }, async () => {
  const root = "/api/v1/mods/fixture-mod/export-imports";
  const calls: string[] = [];
  const completions: string[] = [];
  let received = false;
  const browser = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/mods/fixture-mod/editor") return { data: { uniqueId: "fixturemod", siteId: "fixture-mod", primaryName: "Fixture mod", compatibilities: [] } };
    if (path === "/api/v1/mods/fixture-mod/content-versions") return { data: { items: [{ publicId: "version01", label: "Fixture version", minecraftVersions: ["1.21"], loaders: [], modVersion: "1", status: "active" }] } };
    if (path === "/api/v1/mods/fixture-mod/content-templates" || path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [] } };
    if (path === root + "/active") { calls.push("active"); return { data: { job: null } }; }
    if (path === root + "/uploads/presign") {
      calls.push("presign");
      const fields = JSON.parse(body);
      return { data: { ...fields, bucket: "owned", objectKey: "import/owned", url: "https://api.example.test/test-object", method: "PUT",
        expiresAt: new Date(Date.now() + 60000).toISOString(), uploadRequired: true } };
    }
    if (path === "/test-object" && method === "PUT") {
      calls.push("put");
      return { status: 200, data: {} };
    }
    if (path === root + "/uploads/complete") {
      calls.push("complete");
      completions.push(body);
      return received ? { data: { id: "file-owned", idempotent: true } } : { status: 503, code: "HTTP_503", error: "Unknown receipt", retryAfter: 1 };
    }
    if (path === root && method === "POST") {
      calls.push("submit");
      assert.equal(JSON.parse(body).ossFileId, "file-owned");
      return { data: { id: "job-one" } };
    }
    if (path === root + "/job-one") return { data: { id: "job-one", status: "ready", currentStage: "ready", reviewRequired: true, progress: 100, errorDetail: {} } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/mods/fixture-mod/data/edit?version=version01&import=exporter");
    const input = page.locator('input[accept=".zip,application/zip"]').first();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[accept=".zip,application/zip"]')?.disabled === false);
    const failure = page.waitForResponse(r => r.url().endsWith("/uploads/complete") && r.status() === 503);
    await input.setInputFiles({ name: "fixture.zip", mimeType: "application/zip", buffer: Buffer.from("synthetic exporter upload") });
    await failure;
    assert.deepEqual(calls, ["active", "presign", "put", "complete"]);
    received = true;
    await page.reload();
    await page.getByText(/This import is awaiting review/).first().waitFor();
    assert.deepEqual(calls, ["active", "presign", "put", "complete", "active", "complete", "submit"]);
    assert.equal(completions[0], completions[1]);
  } finally { await browser.close(); }
});

test("permission withdrawal cancels a queued comment before another tab releases its authentication lock", { timeout: 30000 }, async () => {
  let revoked = false, writes = 0;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/auth/me") {
      return { data: { id: "actor0001", username: "Actor", roleCodes: [], permissionRules: [], permissionVersion: revoked ? 2 : 1, rbacVersion: 1 } };
    }
    if (request.path === "/api/v1/comment-targets/community_post/recover01/comments") {
      if (request.method === "POST") { writes++; return { status: 403 }; }
      return { data: { items: [], total: 0, capabilities: { canCreate: !revoked } } };
    }
    return article(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/tutorials/recover01");
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    await editor.fill("queued before revocation");
    await page.evaluate(() => new Promise<void>(acquired => {
      void navigator.locks.request("mcmods-authentication-write-v1", () => new Promise<void>(release => {
        window.addEventListener("test-unlock", () => release(), { once: true });
        acquired();
      }));
    }));
    try {
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      await page.waitForFunction(async () => (await navigator.locks.query()).pending?.some(lock => lock.name === "mcmods-authentication-write-v1"));
      revoked = true;
      await page.evaluate(() => window.dispatchEvent(new Event("mcmods-permissions-changed")));
      await page.waitForFunction(async () => !(await navigator.locks.query()).pending?.some(lock => lock.name === "mcmods-authentication-write-v1"));
    } finally {
      await page.evaluate(() => window.dispatchEvent(new Event("test-unlock")));
    }
    await page.evaluate(() => navigator.locks.request("mcmods-authentication-write-v1", () => undefined));
    assert.equal(writes, 0);
  } finally { await browser.close(); }
});
