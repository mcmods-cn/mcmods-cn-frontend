import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { startLiveStandalone } from "./live-standalone.mts";
import { chromium } from "playwright";

// Opt-in only: this suite uses the application's real API, cookies and DB.
// Supply synthetic credentials from an owned isolated backend environment.
function loopbackOrigin(name: string): string {
  const value = process.env[name];
  assert(value, `${name} is required for the isolated live test`);
  const url = new URL(value);
  assert(url.hostname === "127.0.0.1" && ["http:", "https:"].includes(url.protocol)
    && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash,
  `${name} must be a loopback origin without credentials`);
  return url.origin;
}

test("Live backend: cookie login, persistent favorites, language changes, deletion and logout", { timeout: 120_000 }, async t => {
  const origin = loopbackOrigin("MCMODS_LIVE_FRONTEND_ORIGIN");
  const api = loopbackOrigin("MCMODS_LIVE_API_ORIGIN");
  let account = process.env.MCMODS_LIVE_ACCOUNT;
  const password = process.env.MCMODS_LIVE_PASSWORD;
  assert(account && password, "Synthetic live account credentials are required");
  const standalone = Boolean(process.env.MCMODS_LIVE_STANDALONE);
  if (standalone) t.after(await startLiveStandalone(origin, loopbackOrigin("MCMODS_LIVE_BACKEND_ORIGIN")));
  const browser = await chromium.launch({ headless: true, channel: process.env.MCMODS_BROWSER_CHANNEL });
  t.after(() => browser.close());
  if (account === "admin") {
    const setup = await browser.newContext({ ignoreHTTPSErrors: standalone });
    try {
      const headers = { Origin: origin, "X-Client-ID": randomUUID() };
      const post = (path: string, data: object) => setup.request.post(api + "/api/v1/" + path, { data, headers });
      const login = await post("auth/login", { account, password });
      assert.equal(login.status(), 200);
      const me = await setup.request.get(api + "/api/v1/auth/me");
      const { data: { sessionMarker } } = await me.json();
      account = "live" + randomUUID().slice(0, 8);
      try {
        assert.equal((await post("admin/users", { username: account, email: account + "@example.invalid", password })).status(), 201);
      } finally { assert.equal((await post("auth/logout/if-current", { sessionMarker })).status(), 200); }
    } finally { await setup.close(); }
  }
  const context = await browser.newContext({ ignoreHTTPSErrors: standalone, locale: "en-US", serviceWorkers: "block" });
  await context.addCookies([{ name: "mcmods-ui-locale", value: "en-US", url: origin }]);
  // Own application and API requests remain untouched. Prevent external media
  // from leaving this isolated test; no backend endpoint gets a fixture reply.
  await context.route(url => ![origin, api].includes(url.origin), route => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    assert.equal((await context.request.get(`${api}/api/v1/auth/me`)).status(), 401);
    assert.equal((await context.request.get(api + "/api/v1/admin/users")).status(), 401);
    await page.goto(origin + "/admin");
    await page.waitForURL(url => url.pathname === "/login" && url.searchParams.get("next") === "/admin");
    assert.equal(await page.locator("[data-admin-panel]").count(), 0);
    const violations: string[] = [];
    await page.exposeFunction("reportLiveCSP", (directive: string) => violations.push(directive));
    await page.addInitScript(() => document.addEventListener("securitypolicyviolation", event => {
      if (event.effectiveDirective.startsWith("script-src")) Reflect.get(window, "reportLiveCSP")(event.effectiveDirective);
    }));
    const documentResponse = await page.goto(`${origin}/login?next=${encodeURIComponent("/user?section=favorites")}`);
    assert.equal(documentResponse?.status(), 200);
    const policy = documentResponse?.headers()["content-security-policy"];
    assert(policy && /script-src[^;]*'nonce-[^']+'/.test(policy) && policy.includes(api),
      "The independent Next copy must retain its real nonce CSP and configured API origin");
    assert(policy.includes("'strict-dynamic'"));
    const accountField = page.getByLabel("Account", { exact: true });
    const invalid = "invalid" + randomUUID().slice(0, 8);
    await accountField.fill(invalid);
    await page.locator('input[type="password"]').fill("synthetic-invalid-password");
    const denied = page.waitForResponse(r => r.url() === api + "/api/v1/auth/login" && r.request().method() === "POST");
    await page.locator('form button[type="submit"]').click();
    assert.equal((await denied).status(), 401);
    const denial = await (await denied).json();
    await page.getByText(denial.error, { exact: true }).first().waitFor();
    assert.equal(await accountField.inputValue(), invalid);
    assert.deepEqual(violations, []);
    await accountField.fill(account);
    // Evaluation avoids including a generated credential in action diagnostics.
    await page.locator('input[type="password"]').evaluate((input, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, password);
    const login = page.waitForResponse(r => r.url() === `${api}/api/v1/auth/login` && r.request().method() === "POST");
    await page.locator('form button[type="submit"]').click();
    assert.equal((await login).status(), 200);
    await page.waitForURL(url => url.pathname === "/user" && url.searchParams.get("section") === "favorites");
    const session = (await context.cookies(`${api}/api/v1/auth/me`)).find(cookie => cookie.name === "mcmods_session");
    assert(session?.httpOnly, "The real login must set an HttpOnly session cookie");
    assert.equal(await page.evaluate(() => document.cookie.includes("mcmods_session=")), false);
    assert.equal((await context.request.get(api + "/api/v1/admin/users")).status(), 403);
    await page.goto(origin + "/user?section=settings");
    const signature = "Live profile " + randomUUID().slice(0, 8);
    await page.locator("#profile-signature").fill(signature);
    const saved = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/profile-settings") && r.request().method() === "PUT");
    await page.getByRole("button", { name: "Save profile", exact: true }).click();
    assert.equal((await saved).status(), 200);
    await page.reload();
    await page.waitForFunction(value => document.querySelector<HTMLTextAreaElement>("#profile-signature")?.value === value, signature);
    await page.goto(origin + "/user?section=favorites");
    const name = "W".repeat(60);
    await page.getByRole("textbox", { name: "New collection name", exact: true }).fill(name);
    const created = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/users/me/favorite-collections" && r.request().method() === "POST");
    await page.getByRole("button", { name: "Create collection", exact: true }).click();
    const creation = await created;
    assert.equal(creation.status(), 201);
    assert.equal((await creation.json()).data.isPublic, false);
    const collection = () => page.getByRole("button", { name: new RegExp(`^${name}`) });
    await collection().waitFor();
    await page.reload();
    await collection().waitFor();
    await collection().click();
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    await page.getByRole("heading", { name, exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("header details summary").click();
    await page.locator("header details select").selectOption("en-US");
    await page.waitForFunction(() => document.documentElement.lang === "en-US");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const remove = collection().locator("..").getByRole("button", { name: "Delete", exact: true });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const box = await remove.boundingBox();
      assert(box && box.width >= 44 && box.height >= 44);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      page.once("dialog", dialog => dialog.dismiss());
      await remove.click();
    }
    page.once("dialog", dialog => dialog.dismiss());
    await collection().locator("..").getByRole("button", { name: "Delete", exact: true }).click();
    await collection().waitFor();
    const deleted = page.waitForResponse(r => new URL(r.url()).pathname.startsWith("/api/v1/users/me/favorite-collections/") && r.request().method() === "DELETE");
    page.once("dialog", dialog => dialog.accept());
    await collection().locator("..").getByRole("button", { name: "Delete", exact: true }).click();
    assert.equal((await deleted).status(), 204);
    await collection().waitFor({ state: "detached" });
    // Account setup, repeated profile reads and the public catalog share this loopback budget.
    // Start the final persistence and anonymous checks in a fresh server rate window.
    await new Promise(resolve => setTimeout(resolve, 61_000));
    const restoredSession = page.waitForResponse(response => response.url() === api + "/api/v1/auth/me" && response.request().method() === "GET");
    await page.reload();
    await page.getByRole("textbox", { name: "New collection name", exact: true }).waitFor();
    assert.equal(await collection().count(), 0);
    const me = await restoredSession;
    assert.equal(me.status(), 200);
    const { data: identity } = await me.json();
    assert(typeof identity.sessionMarker === "string" && identity.sessionMarker.length > 0);
    const logoutRequests: string[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.origin === api && url.pathname.startsWith("/api/v1/auth/logout") && request.method() === "POST") {
        logoutRequests.push(url.pathname);
      }
    });
    await page.locator("header").getByRole("button", { name: identity.username, exact: true }).click();
    const confirmed = page.waitForResponse(response => response.url() === `${api}/api/v1/auth/logout/if-current`
      && response.request().method() === "POST");
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    const logout = await confirmed;
    assert.equal(logout.status(), 200);
    assert(logout.request().postDataJSON()?.sessionMarker === identity.sessionMarker, "Bind logout to the displayed session");
    assert.equal(Boolean(await logout.headerValue("set-cookie")), false);
    await page.waitForURL(url => url.origin === origin && url.pathname === "/");
    assert.deepEqual(logoutRequests, ["/api/v1/auth/logout/if-current"]);
    assert.equal((await context.request.get(`${api}/api/v1/auth/me`)).status(), 401);
    await page.goto(`${origin}/user?section=favorites`);
    await page.getByRole("heading", { name: "Please log in", exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    const directoryURL = origin + "/mods?q=synthetic&sort=updated";
    await context.addCookies([{ name: "mcmods-ui-locale", value: "zh-CN", url: origin }]);
    const directory = () => page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/mods" && r.request().method() === "GET");
    const initialDirectory = directory();
    await page.goto(directoryURL);
    const response = await initialDirectory;
    assert.equal(response.status(), 200);
    assert(Array.isArray((await response.json()).data.items));
    await page.locator("header details summary").click();
    await page.locator("header details select").selectOption("en-US");
    await page.waitForFunction(() => document.documentElement.lang === "en-US");
    assert.equal(page.url(), directoryURL);
    const refreshedDirectory = directory();
    await page.reload();
    assert.equal((await refreshedDirectory).status(), 200);
    assert.equal(page.url(), directoryURL);
    assert.equal(await page.locator("html").getAttribute("lang"), "en-US");
    assert.equal(await page.locator("header details select").inputValue(), "en-US");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, [], "The actual application must not throw during this journey");
  } finally {
    await context.close();
  }
});
