import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { oauthProviders } from "../app/_lib/oauth-navigation.mts";
import { uiLocaleCodes } from "../app/_lib/ui-locale.mts";
import { checkFooter, checkPanel, checkTransition, dirty, filings as custom, holdAuthLock, sizes } from "./footer-oauth-checks.mts";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";
import { assertViewport, phone } from "./viewport.mts";

const fixture = new ProductionBrowserFixture();
const providers = oauthProviders.map(({ key }) => key);
const filings = { icpNumber: "京ICP备00000000号", icpUrl: "", publicSecurityNumber: "", publicSecurityUrl: "" };
const brand = { revision: 8, siteName: "MCMods", logoUrl: "", ...filings };
const identities = "/api/v1/users/me/oauth-identities";
const loginAPI: APIHandler = ({ path }) => {
  if (path === "/api/v1/auth/oauth/providers") return { data: { providers } };
  if (path === "/api/v1/site/config") return { data: brand };
};
const userAPI: APIHandler = ({ path }) => {
  if (path === "/api/v1/users/me/profile-settings") return { data: { publicId: "test048u1", username: "Test reviewer",
    timezone: "UTC", signature: "", signatureMaxBytes: 500, publicCardStatSlots: [], cardStatisticOptions: [] } };
  if (path === "/api/v1/users/me/overview") return { data: { followers: 0, following: 0, blocked: 0, aiBalance: null } };
  if (path === "/api/v1/users/me/notification-settings") return { data: { emailEnabled: false, projectUpdatesEnabled: false } };
};

// A hard navigation gets the same published revision through the server transport.
let published = brand;
const publicPages: APIHandler = request => {
  const { path } = request;
  if (path === "/api/v1/site/config") return { data: published };
  if (path === "/api/v1/users/test048u1/profile") return { data: { id: "test048u1", username: "Test reviewer", isOwn: true,
    followers: 0, following: 0, blocked: 0 } };
  if (path === "/api/v1/users/test048u1/showcase") return { data: {} };
  if (path === "/api/v1/users/test048u1/favorite-collections") return { data: { items: [], hasMore: false } };
  if (path.endsWith("/facets/parents")) return { data: { items: [], selectedItems: [], hasMore: false } };
  if (["mods", "modpacks", "servers", "community/posts", "content-projects/plugin", "users/test048u1/player-profiles"]
    .some(endpoint => path === "/api/v1/" + endpoint)) return { data: { items: [], total: 0, hasMore: false } };
  return userAPI(request) ?? loginAPI(request);
};
const auth = { allowRegistration: true, emailPasswordLogin: true, usernamePasswordLogin: true, userIDPasswordLogin: true,
  emailCodeLogin: true, requireEmailVerification: false, passwordMinLength: 8, tokenTTLHours: 24 };
const oauth = { providers: Object.fromEntries(providers.map(code => [code, { enabled: false, clientId: code, redirectUri: "", hasClientSecret: true }])) };
before(() => fixture.start(publicPages));
after(() => fixture.close());

test("the public footer follows each filing save on home, mods, login and the user profile", { timeout: 60_000 }, async () => {
  published = { ...brand, icpNumber: "" };
  const writes: Array<typeof brand> = [];
  const { page, close } = await fixture.page(request => {
    const { path, method, body } = request;
    if (path === "/api/v1/admin/config/general" && method === "PUT") {
      const draft = JSON.parse(body);
      writes.push(draft);
      published = { ...draft, revision: published.revision + 1 };
      return { data: published };
    }
    return publicPages(request);
  });
  try {
    for (const [index, both] of [false, true, false].entries()) {
      await page.goto(fixture.origin + "/admin?panel=general-settings");
      const draft = { ...custom, ...(!both && { publicSecurityNumber: "", publicSecurityUrl: "" }) };
      for (const [name, value] of Object.entries(draft)) await page.locator(`input[name="${name}"]`).fill(value);
      assert.equal(await page.locator("footer").count(), 0);
      assert(await dirty(page));
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.waitForFunction(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
      assert.deepEqual(writes[index], { ...brand, ...draft, revision: 8 + index });
      await page.locator(".admin-brand a").click();
      await checkFooter(page, both);
      for (const route of ["/mods", "/login", "/user/test048u1"]) {
        await page.goto(fixture.origin + route);
        await page.locator("main").first().waitFor();
        await checkFooter(page, both);
        assert.equal(new URL(page.url()).pathname, route);
      }
    }
    assert.equal(writes.length, 3);
  } finally { published = brand; await close(); }
});

for (const locale of uiLocaleCodes) test("390px public pages, account and admin settings in both themes " + locale,
  { timeout: 60_000 }, async t => {
    published = { ...brand, ...custom };
    t.after(() => { published = brand; });
    for (const colorScheme of ["light", "dark"] as const) {
      const { page, close } = await fixture.page(request => {
        if (request.path === "/api/v1/admin/config/auth") return { data: { auth, oauth } };
        if (request.path === identities) return { data: snapshot(["github"]) };
        return publicPages(request);
      }, { ...phone, locale, colorScheme });
      try {
        await page.goto(fixture.origin + "/user?section=settings");
        await page.locator("#locked-github").waitFor();
        assert(await page.locator('section[aria-labelledby="connected-title"]').evaluate(node =>
          node.nextElementSibling!.getBoundingClientRect().top - node.getBoundingClientRect().bottom >= 16));
        assert.equal(await page.locator("html").getAttribute("lang"), locale);
        assert.equal(await page.locator("html").evaluate(root => root.classList.contains("dark")), colorScheme === "dark");
        await checkFooter(page, true);
        for (const [route, ready] of [["/", "#home-category"], ["/mods", ".catalog-sort"],
          ["/login", ".oauth-trigger"], ["/user/test048u1", "main h1"]]) {
          await page.goto(fixture.origin + route);
          await page.locator(ready).first().waitFor();
          await checkFooter(page, true);
        }
        for (const panel of ["general-settings", "auth"] as const) {
          await page.goto(fixture.origin + "/admin?panel=" + panel);
          await checkPanel(page, panel);
        }
      } finally { await close(); }
    }
  });

test("SSR footer, local brand marks, keyboard tooltip and transition layout across both themes", { timeout: 60_000 }, async () => {
  for (const locale of ["zh-CN", "en-US"]) for (const colorScheme of ["light", "dark"] as const) {
    const { page, close } = await fixture.page(loginAPI, { locale, colorScheme, role: "guest", reducedMotion: "reduce" });
    try {
      const response = await page.goto(fixture.origin + "/login?next=%2Ftools");
      assert.match(await response!.text(), /<footer[\s\S]*?https:\/\/beian\.miit\.gov\.cn\//);
      const footer = page.getByRole("contentinfo");
      assert.equal(await footer.getByRole("navigation").count(), 3);
      assert.equal(await footer.locator('a[target="_blank"]').count(), 1);
      assert.equal(await footer.getByText(brand.icpNumber).locator("..").getAttribute("rel"), "noopener noreferrer");
      assert.equal(await footer.locator('a[href="/reviews"]').count(), 0);
      const links = page.locator("main .oauth-trigger");
      await links.first().waitFor();
      assert.equal(await links.count(), 4);
      for (const [index, code] of providers.entries()) {
        const link = links.nth(index);
        assert.equal(await link.innerText(), "");
        assert.equal(await link.locator("svg").getAttribute("data-provider"), code);
        assert.equal(await link.getAttribute("href"), `/login/provider?provider=${code}&next=%2Ftools`);
        assert.equal((await link.boundingBox())!.width, 44);
        assert.equal((await link.boundingBox())!.height, 44);
        const provider = code === "wechat" && locale === "zh-CN" ? "微信" : oauthProviders[index].label;
        assert.equal(await link.getAttribute("aria-label"), locale === "zh-CN" ? `使用 ${provider} 登录` : `Sign in with ${provider}`);
        await link.hover();
        await page.getByRole("tooltip", { name: provider, exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await page.getByRole("tooltip").waitFor({ state: "hidden" });
      }
      await page.mouse.move(0, 0);
      await links.nth(1).focus();
      await page.keyboard.press("Tab");
      const google = links.nth(2);
      await page.getByRole("tooltip", { name: "Google" }).waitFor();
      assert.equal(await google.getAttribute("aria-label"), locale === "zh-CN" ? "使用 Google 登录" : "Sign in with Google");
      assert.equal(await google.evaluate(node => getComputedStyle(node).outlineWidth), "2px");
      await page.keyboard.press("Escape");
      await page.getByRole("tooltip").waitFor({ state: "hidden" });
      for (const [width, height] of [[1440, 900], [1280, 800], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await assertViewport(page, width);
      }
      await page.goto(fixture.origin + "/login?oauthError=cancelled&provider=google");
      await page.locator('main [data-provider="google"]').waitFor();
      const card = await page.locator("main section").boundingBox();
      assert(card && card.width <= 448 && Math.abs(card.x * 2 + card.width - 390) <= 1);
      await assertViewport(page);
      await page.goto(fixture.origin + "/login?oauth=choose&provider=github&flow=" + "x".repeat(32));
      await page.locator("main form").waitFor();
      await assertViewport(page);
      assert.equal(await page.locator("main input[type=password]").count(), 0);
    } finally { await close(); }
  }
});

test("general settings rejects insecure URLs and merges a conflicting filing without reproducing stale fields", async () => {
  let current = { ...brand };
  const writes: Array<typeof brand> = [];
  const { page, close } = await fixture.page(({ path, method, body }) => {
    if (path === "/api/v1/site/config") return { data: current };
    if (["/api/v1/mods", "/api/v1/modpacks", "/api/v1/content-projects/plugin", "/api/v1/servers", "/api/v1/community/posts"].includes(path)) {
      return { data: { items: [] } };
    }
    if (path === "/api/v1/admin/config/general" && method === "PUT") {
      const value = JSON.parse(body);
      writes.push(value);
      if (writes.length === 1) {
        current = { ...current, revision: 9, icpNumber: "Concurrent" };
        return { status: 409, error: "Conflict", code: "SITE_GENERAL_CONFLICT", details: current };
      }
      current = { ...value, revision: 10 };
      return { data: current };
    }
  });
  try {
    await page.goto(fixture.origin + "/admin?panel=general-settings");
    const other = await page.context().newPage();
    await other.goto(fixture.origin + "/login");
    await other.getByText(brand.icpNumber).waitFor();
    const number = page.locator('[name="publicSecurityNumber"]');
    const url = page.locator('[name="publicSecurityUrl"]');
    const save = page.getByRole("button", { name: "Save", exact: true });
    await number.waitFor();
    assert.equal(await page.locator("footer").count(), 0);
    assert.equal((await number.boundingBox())!.y, (await url.boundingBox())!.y);
    assert.equal(await dirty(page), false);
    await number.fill(" Public filing ");
    await url.fill("http://unsafe.example.org");
    await save.click();
    assert.equal(await url.getAttribute("aria-invalid"), "true");
    assert.equal(writes.length, 0);
    await url.fill("https://example.org/filing");
    await save.click();
    await page.getByRole("alert").getByText("Concurrent").waitFor();
    await page.getByRole("button", { name: "Apply my edits" }).click();
    assert.equal(await dirty(page), true);
    await save.click();
    await page.waitForFunction(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
    assert.deepEqual(writes[1], { ...brand, revision: 9, icpNumber: "Concurrent", publicSecurityNumber: "Public filing", publicSecurityUrl: "https://example.org/filing" });
    await page.setViewportSize(phone.viewport);
    await assertViewport(page);
    await page.locator(".admin-brand a").click();
    for (const tab of [other, page]) {
      const link = tab.getByRole("contentinfo").getByRole("link", { name: "Public filing" });
      await link.waitFor({ timeout: 5000 });
      assert.equal(await link.getAttribute("href"), "https://example.org/filing");
      await tab.getByRole("contentinfo").getByText("Concurrent").waitFor();
    }
    await assertViewport(page);
  } finally { await close(); }
});

test("provider credentials line up and reveal, copy and reverted toggles stay clean", async () => {
  const { page, close } = await fixture.page(({ path }) => {
    if (path === "/api/v1/admin/config/auth") return { data: { auth, oauth } };
  });
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: (url: string) => Reflect.set(window, "copied", url) },
    }));
    await page.goto(fixture.origin + "/admin?panel=auth");
    await page.locator('[name="google.enabled"]').waitFor();
    await page.getByText("Argon2id", { exact: true }).waitFor();
    assert.equal(await page.locator(".admin-workspace").getByText(/^(true|false)$/).count(), 0);
    for (const { width, height } of sizes) {
      await page.setViewportSize({ width, height });
      await assertViewport(page, width);
      for (const code of providers) {
        const id = (await page.locator(`[name="${code}.clientId"]`).boundingBox())!;
        const secret = (await page.locator(`[name="${code}.clientSecret"]`).boundingBox())!;
        assert.equal(id.width, secret.width);
        assert.equal(id.height, secret.height);
        assert.equal(id.height, width === 390 ? 44 : 40);
        if (width === 390) assert(secret.y > id.y + id.height);
        else {
          assert.equal(id.y, secret.y);
          assert(secret.x >= id.x + id.width);
        }
      }
    }
    const google = page.locator('section[aria-labelledby="google-title"]');
    const toggle = google.getByRole("switch");
    await toggle.check();
    assert.equal(await dirty(page), true);
    await toggle.uncheck();
    await google.getByRole("button", { name: "Show password" }).click();
    assert.equal(await google.locator('[name="google.clientSecret"]').getAttribute("type"), "text");
    await google.getByRole("button", { name: "Copy", exact: true }).click();
    await google.getByRole("button", { name: "Copied", exact: true }).waitFor();
    assert.equal(await google.getByRole("status").textContent(), "Copied");
    assert.equal(await page.evaluate(() => Reflect.get(window, "copied")), "https://api.example.test/api/v1/auth/oauth/google/callback");
    assert.equal(await dirty(page), false);
    await assertViewport(page);
  } finally { await close(); }
});

test("OAuth start preserves the safe return and shows a static progress mark with reduced motion", async () => {
  const { page, close } = await fixture.page(request => {
    if (request.path === "/api/v1/auth/oauth/google/start") return { data: {} };
    return loginAPI(request);
  }, { ...phone, reducedMotion: "reduce", role: "guest" });
  try {
    await page.goto(fixture.origin + "/login?next=%2Ftools");
    // Hold the real cross-tab lock until the transition is measured. A delayed
    // network response would already have started the next document navigation.
    const other = await holdAuthLock(page);
    await page.getByRole("link", { name: "Sign in with Google" }).click();
    await page.getByRole("heading", { name: "Connecting to Google…" }).waitFor();
    await checkTransition(page, "google", "Connecting to Google…", true);
    assert.equal(await page.locator("main svg[data-provider=google]").count(), 1);
    assert.equal(await page.locator("main .ui-spinner").evaluate(node => getComputedStyle(node).animationName), "none");
    await assertViewport(page);
    const start = page.waitForRequest(request => request.url().includes("/oauth/google/start"));
    await other.close();
    const request = await start;
    assert(request.isNavigationRequest());
    assert.equal(new URL(request.url()).search, "?next=%2Ftools");
  } finally { await close(); }
});

test("the authenticated choice checks the site password and never creates or replaces a session", async () => {
  let attempts = 0;
  const flow = "c".repeat(32);
  const { page, close } = await fixture.page(request => {
    if (request.path === "/api/v1/auth/oauth/github/link" && request.method === "POST") {
      attempts++;
      assert.deepEqual(JSON.parse(request.body), { flow, password: attempts === 1 ? "wrong" : "correct" });
      if (attempts === 1) return { status: 401, code: "INVALID_CREDENTIALS", error: "Rejected" };
      return { data: { provider: "github", next: "/user?section=settings", linked: true } };
    }
    return userAPI(request);
  }, { role: "reader" });
  try {
    await page.goto(fixture.origin + "/login?oauth=choose&provider=github&flow=" + flow);
    for (const password of ["wrong", "correct"]) {
      await page.locator("#oauth-password").fill(password);
      await page.getByRole("button", { name: "Confirm connection" }).click();
      if (password === "wrong") await page.locator("main form [role=alert]").waitFor();
    }
    await page.waitForURL(fixture.origin + "/user?section=settings");
    await page.getByRole("region", { name: "Connected accounts" }).waitFor();
    assert.equal(attempts, 2);
  } finally { await close(); }
});

function snapshot(linked: string[]) {
  return { hasPassword: false, providers: oauthProviders.map(({ key, label }) => ({
    provider: key, displayName: label, bound: linked.includes(key), enabled: key !== "qq",
    canUnbind: linked.includes(key) && linked.length > 1,
    externalDisplayName: linked.includes(key) ? "Fern" : "", boundAt: linked.includes(key) ? "2026-12-27T08:15:00Z" : null,
  })) };
}

test("authenticated binding, confirmed removal, last-method protection and callback query cleanup", async () => {
  const calls: string[] = [];
  const destination = Promise.withResolvers<URL>();
  const { page, close } = await fixture.page(request => {
    const { path, url, method, body } = request;
    if (path === identities) { calls.push(method); return { data: snapshot(["github", "google"]) }; }
    if (path === identities + "/google") { calls.push(method + body); return { data: snapshot(["github"]) }; }
    if (path === "/api/v1/auth/oauth/google/start") { destination.resolve(url); return { data: {} }; }
    return userAPI(request);
  }, { ...phone, role: "reader" });
  try {
    await page.goto(fixture.origin + "/user?oauth_bound=github&section=settings&keep=1#test");
    const region = page.getByRole("region", { name: "Connected accounts" });
    await region.getByText("Your GitHub account is connected.").waitFor();
    assert.equal(page.url(), fixture.origin + "/user?section=settings&keep=1#test");
    assert.equal(await region.locator("svg[data-provider]").count(), 3);
    assert.equal(await region.getByText("Fern").count(), 2);
    await assertViewport(page);
    const remove = region.getByRole("button", { name: "Disconnect Google" });
    await remove.tap();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).tap();
    assert.deepEqual(calls, ["GET"]);
    await remove.tap();
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).tap();
    await region.getByText("Your Google account is disconnected.").waitFor();
    assert.deepEqual(calls, ["GET", "DELETE"]);
    assert(await region.getByRole("button", { name: "Disconnect GitHub" }).isDisabled());
    await region.getByText(/only sign-in method/).waitFor();
    await region.getByRole("button", { name: "Connect Google" }).tap();
    await page.waitForURL(url => url.pathname.endsWith("/auth/oauth/google/start"));
    assert.equal((await destination.promise).search, "?intent=bind&next=%2Fuser%3Fsection%3Dsettings");
  } finally { await close(); }
});

test("empty provider list still explains binding errors without echoing arbitrary URL values", async () => {
  const { page, close } = await fixture.page(userAPI, { role: "reader" });
  try {
    await page.goto(fixture.origin + "/user?section=settings&oauth_bind_error=already_bound_other");
    const region = page.getByRole("region", { name: "Connected accounts" });
    await region.getByText(/connected to another user/).waitFor();
    await region.getByText(/hasn’t enabled/).waitFor();
    assert.equal(page.url(), fixture.origin + "/user?section=settings");
    assert.equal(await region.getByRole("button").count(), 0);
  } finally { await close(); }
});

test("a server refusal refreshes eligibility and a forged callback cannot announce a connection", async () => {
  let reads = 0;
  const { page, close } = await fixture.page(request => {
    if (request.path === identities) return { data: snapshot(++reads === 1 ? ["github", "google"] : ["github"]) };
    if (request.path === identities + "/github" && request.method === "DELETE") {
      return { status: 409, error: "Rejected", code: "CANNOT_UNBIND_LAST_LOGIN_METHOD" };
    }
    return userAPI(request);
  }, { ...phone, role: "reader" });
  try {
    await page.goto(fixture.origin + "/user?section=settings&oauth_bound=wechat");
    const region = page.getByRole("region", { name: "Connected accounts" });
    await region.getByText(/connection status changed/).waitFor();
    await region.getByRole("button", { name: "Disconnect GitHub" }).tap();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await region.getByRole("button", { name: "Disconnect GitHub" }).tap();
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).tap();
    await region.getByRole("alert").getByText(/only sign-in method/).waitFor();
    await region.getByRole("button", { name: "Connect Google" }).waitFor();
    assert(await region.getByRole("button", { name: "Disconnect GitHub" }).isDisabled());
    assert.equal(reads, 2);
  } finally { await close(); }
});

test("guest choice creates only on explicit submission and confirms the new session before continuing", async () => {
  const calls: string[] = [];
  const flow = "q".repeat(32);
  const { page, close } = await fixture.page(request => {
    if (request.path === "/api/v1/auth/oauth/qq/create") {
      assert.equal(request.method, "POST");
      assert.deepEqual(JSON.parse(request.body), { flow });
      calls.push("create");
      return { data: { linked: true, provider: "qq", next: "/user?section=settings" } };
    }
    if (request.path === "/api/v1/auth/me" && calls.length) {
      calls.push("verify");
      return { data: { id: "test048u1", username: "Test reviewer", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 } };
    }
    return userAPI(request);
  }, { role: "guest" });
  try {
    await page.goto(fixture.origin + "/login?oauth=choose&provider=qq&flow=" + flow);
    await page.locator("main form").waitFor();
    assert.deepEqual(calls, []);
    await page.locator("main form button[type=submit]").click();
    await page.getByRole("region", { name: "Connected accounts" }).waitFor();
    assert.equal(page.url(), fixture.origin + "/user?section=settings");
    assert.deepEqual(calls.slice(0, 2), ["create", "verify"]);
    assert.equal(calls.filter(call => call === "create").length, 1);
  } finally { await close(); }
});
