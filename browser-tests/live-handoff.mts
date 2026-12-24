import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { chromium, type BrowserContext } from "playwright";
import { startLiveStandalone } from "./live-standalone.mts";
import { loopbackOrigin } from "./live-environment.mts";
import { assertViewport, phone } from "./viewport.mts";

test("M-1427 isolated creator, project editor and independent reviewer hand off one mod", { timeout: 90000 }, async t => {
  let origin = loopbackOrigin("MCMODS_LIVE_FRONTEND_ORIGIN"), api = loopbackOrigin("MCMODS_LIVE_API_ORIGIN");
  const password = process.env.MCMODS_LIVE_PASSWORD;
  assert(password && process.env.MCMODS_LIVE_ACCOUNT === "admin");
  const standalone = Boolean(process.env.MCMODS_LIVE_STANDALONE);
  const local = standalone ? await startLiveStandalone(origin, loopbackOrigin("MCMODS_LIVE_BACKEND_ORIGIN")) : null;
  if (local) t.after(local.close);
  const proxy = local && process.env.MCMODS_LIVE_PUBLIC_HOSTS === "1" ? { server: local.server } : undefined;
  if (proxy) { origin = "https://www.example.test"; api = "https://api.example.test"; }
  const browser = await chromium.launch({ headless: true, channel: process.env.MCMODS_BROWSER_CHANNEL });
  t.after(() => browser.close());
  const context = async () => {
    const client = await browser.newContext({ ...phone, proxy, ignoreHTTPSErrors: standalone, locale: "en-US", serviceWorkers: "block" });
    await client.addCookies([{ name: "mcmods-ui-locale", value: "en-US", url: origin }]);
    await client.route(url => ![origin, api].includes(url.origin), route => route.abort());
    return client;
  };
  const admin = await context(), author = await context();
  const clientIds = new Map([[admin, randomUUID()], [author, randomUUID()]]);
  async function call(client: BrowserContext, method: string, path: string, status: number, data?: object): Promise<Record<string, string>> {
    const headers: Record<string, string> = { Origin: origin, "X-Client-ID": clientIds.get(client)!, "Idempotency-Key": randomUUID() };
    const submit = method === "POST" && (path === "mods" || path.endsWith("/revisions"));
    if (submit) {
      const form = await call(client, "GET", "anti-abuse/form-token?" + new URLSearchParams({ action: "review.submit", object: "/api/v1/" + path }), 200);
      headers["X-Anti-Abuse-Form"] = form.token;
      // The real backend's default minimum form age is 800 ms.
      await new Promise(resolve => setTimeout(resolve, 850));
    }
    const send = () => client.request.fetch(api + "/api/v1/" + path, { headers, data, method });
    let response = await send();
    let result = await response.json();
    if (submit && response.status() === 428 && result.code === "challenge_required") {
      const challenge = result.details.challenge;
      assert.equal(challenge.provider, "proof");
      const numbers = challenge.prompt.match(/\d+/g).map(Number);
      assert.equal(numbers.length, 2);
      headers["X-Anti-Abuse-Challenge"] = challenge.id + ":" + (numbers[0] + numbers[1]);
      response = await send();
      result = await response.json();
    }
    assert.equal(response.status(), status, [method, path, response.status(), result.code, result.error, JSON.stringify(result.details)].join(" "));
    if (status === 403) assert(!/block|limit|challenge|duplicate/.test(result.code), "Expected authorization denial, got " + result.code);
    return result.data;
  }
  const key = randomUUID().slice(0, 8), account = "author" + key;
  await call(admin, "POST", "auth/login", 200, { account: "admin", password });
  const created = await call(admin, "POST", "admin/users", 201, { username: account, email: account + "@example.invalid", password });
  const permissions = "admin/users/" + created.id + "/permissions";
  async function grant(allow: boolean, project?: string) {
    const current = await call(admin, "GET", permissions, 200);
    await call(admin, "PUT", permissions, 200, { version: current.version, permissions: [
      { code: "project.create", allow }, { code: "project.create.mod", allow }, ...(project ? [{ code: "project.edit." + project, allow: true }] : []),
      { code: "security.anti-abuse.rate_multiplier.review_submit.400", allow: true },
    ] });
  }
  await grant(true);
  await call(author, "POST", "auth/login", 200, { account, password });
  const world = randomUUID();
  const siteId = "synthetic-" + key;
  const title = "Synthetic bilingual project " + key + " 超长项目标题用于小屏幕验证";
  const snapshot = {
    siteId, primaryName: title, defaultLocale: "en-US", environment: "bothRequired", primaryCategory: "utility",
    modIds: [{ identifier: siteId.replace("-", "_"), primary: true, minecraftVersions: [] }],
    localizations: [{ locale: "en-US", name: title, summary: "World configuration for installation " + world,
      contentMarkdown: "## World " + key + "\nUse the generated world identifier " + world + " when setting up this instance." }],
    compatibilities: [{ loader: "forge", versions: ["1.20.1"] }], officialStatus: "active", sourceStatus: "open",
    license: "MIT", submissionMethod: "manual",
  };
  const mod = await call(author, "POST", "mods", 201, snapshot);
  assert.equal(mod.reviewStatus, "pending");
  assert(mod.submissionRevisionId);
  assert(mod.uniqueId);
  const path = "mods/" + siteId;
  const page = await author.newPage();
  const errors: string[] = [];
  page.on("pageerror", err => errors.push(err.message));
  page.on("response", r => { if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname); });
  async function checkLanding(pending: boolean) {
    const landing = page.waitForResponse(res => new URL(res.url()).pathname === "/api/v1/" + path);
    await page.goto(origin + "/" + path);
    const response = await landing;
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).data.reviewStatus, pending ? "pending" : "approved");
    await page.getByText(title, { exact: true }).first().waitFor();
    const badge = page.getByText("Pending review", { exact: true });
    if (pending) await badge.waitFor();
    else assert.equal(await badge.count(), 0);
    await assertViewport(page);
    assert.deepEqual(errors, []);
  }
  await checkLanding(true);
  await grant(false, mod.uniqueId);
  await call(author, "POST", "mods", 403, { ...snapshot, siteId: "denied-" + key, primaryName: "Separate transport tool " + key,
    localizations: [{ locale: "en-US", name: "Separate transport tool " + key, summary: "Connecting islands by ferry",
      contentMarkdown: "Design a new route by choosing two ports and specifying their timetable." }] });
  await call(admin, "PATCH", path + "/revisions/" + mod.submissionRevisionId, 200, { status: "approved", note: "Reviewed synthetic project" });
  const published = await call(author, "GET", path, 200);
  assert.equal(published.reviewStatus, "approved");
  assert.equal(published.publishedRevisionId, mod.submissionRevisionId);
  const revision = await call(author, "POST", path + "/revisions", 201, {
    baseRevisionId: published.publishedRevisionId, changeReason: "Clarify which release to install",
    snapshot: { ...snapshot, localizations: [{ ...snapshot.localizations[0], summary: "Installation update for " + key, contentMarkdown: "## Upgrading the world\nThe configuration format now stores a profile under " + key + ". Back up your world first." }] },
  });
  assert.equal(revision.status, "pending");
  assert.notEqual(revision.id, mod.submissionRevisionId);
  await checkLanding(false);
  await page.close();
  t.diagnostic("MCMODS_LIVE_PROJECT=" + siteId);
});
