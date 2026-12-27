import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { chromium, type BrowserContext, type Locator, type Page } from "playwright";
import { oauthProviders, settingsPath } from "../app/_lib/oauth-navigation.mts";
import { readIdentities } from "../app/_lib/oauth-identities.mts";
import { contrast } from "./contrast.mts";
import { checkFooter, checkPanel, checkTransition, dirty, filings, holdAuthLock, panels, sizes } from "./footer-oauth-checks.mts";
import { api, site, startOAuthStack } from "./live-oauth-provider.mts";
import { liveBudget } from "./live-environment.mts";
import { assertViewport, phone, tabReachable } from "./viewport.mts";

const identities = api + "/users/me/oauth-identities";
const github = api + "/auth/oauth/github/";
const headers = { Origin: site, "X-Client-ID": randomUUID() };
const output = process.env.MCMODS_LIVE_SCREENSHOTS;

async function signIn(context: BrowserContext, account: string, password: string) {
  const response = await context.request.post(api + "/auth/login", { headers, data: { account, password } });
  assert.equal(response.status(), 200, "password sign-in " + account);
  const me = await context.request.get(api + "/auth/me");
  assert.equal(me.status(), 200);
  return (await me.json()).data;
}

async function capture(page: Page, name: string, anchor?: Locator, align: ScrollLogicalPosition = "center",
  check?: () => Promise<void>, viewports = sizes) {
  console.log(name);
  await page.mouse.move(0, 0);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, colorScheme === "dark");
      await check?.();
      await page.evaluate(async () => {
        await document.fonts.ready;
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
          .map(a => a.finished.catch(() => undefined)));
      });
      if (anchor && align === "start") await anchor.evaluate(node => {
        const rail = document.querySelector(".site-header") ?? (innerWidth < 1024 ? document.querySelector(".admin-sidebar") : null);
        const top = rail?.getBoundingClientRect().height ?? 0;
        window.scrollBy({ top: node.getBoundingClientRect().top - top - 16, behavior: "instant" });
      });
      else if (anchor) await anchor.evaluate((node, block) => node.scrollIntoView({ block, behavior: "instant" }), align);
      else await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await assertViewport(page, viewport.width);
      if (output) await page.screenshot({ path: join(output, `${name}-${viewport.width}x${viewport.height}-${colorScheme}.png`),
        scale: "css", caret: "hide" });
    }
  }
  await page.setViewportSize(sizes[0]);
  await page.emulateMedia({ colorScheme: "light" });
}

async function saveFilings(page: Page, both: boolean) {
  const draft = { siteName: "MCMods", ...filings, ...(!both && { publicSecurityNumber: "", publicSecurityUrl: "" }) };
  for (const [name, value] of Object.entries(draft)) await page.locator(`main [name="${name}"]`).fill(value);
  const saved = page.waitForResponse(r => r.url() === api + "/admin/config/general" && r.request().method() === "PUT");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 200);
  const receipt = (await response.json()).data;
  for (const [name, value] of Object.entries(draft)) assert.equal(receipt[name], value);
  await page.waitForFunction(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  const published = await page.request.get(api + "/site/config");
  assert.deepEqual((await published.json()).data, receipt);
}

// Opt in with an empty registered PostgreSQL test installation and its bootstrap
// admin. All mutations belong to this disposable instance, including the new
// passwordless user created through the normal provider choice screen.
test("Chrome + standalone + Go + PostgreSQL: filing lifecycle, OAuth callback, unlink and lockout", { timeout: 300_000 }, async t => {
  const cleanup = new AsyncDisposableStack();
  t.after(() => cleanup.disposeAsync());
  const { proxy, events, secret } = await startOAuthStack(cleanup);
  const browser = await chromium.launch({ channel: process.env.MCMODS_BROWSER_CHANNEL, headless: true });
  console.log("Chromium engine", browser.version());
  cleanup.defer(() => browser.close());
  const problems: string[] = [];
  const readToken = randomUUID();
  async function open(mobile = false) {
    const context = await browser.newContext({ proxy, ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "zh-CN",
      ...(mobile ? phone : { viewport: sizes[0] }) });
    await context.addCookies([{ name: "mcmods-ui-locale", value: "zh-CN", url: site }]);
    await liveBudget(context, new URL(api).origin, t, readToken);
    // Leave all OAuth requests on the browser's native navigation and cookie path.
    await context.route(api + "/auth/oauth/**", route => route.continue());
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on("pageerror", e => problems.push(e.message));
    page.on("dialog", dialog => { problems.push(dialog.type()); void dialog.dismiss(); });
    page.on("response", r => {
      if (r.status() >= 400 && !(r.status() === 401 && r.url() === api + "/auth/me")) {
        problems.push(r.status() + " " + new URL(r.url()).pathname);
        console.log(problems.at(-1));
      }
    });
    return page;
  }
  const password = process.env.MCMODS_LIVE_PASSWORD;
  assert(password);
  const admin = await open();
  await signIn(admin.context(), "admin", password);
  // Use the same registered loopback crawler read budget as live-backend.mts.
  // This has no effect on session, origin, CSRF or mutation checks.
  const rules = api + "/admin/anti-abuse/bot-rules";
  const enrolled = await admin.request.post(rules, { headers, data: {
    kind: "allowed_bot", label: "OAuth browser " + randomUUID().slice(0, 8), matcher: "127.0.0.1", token: readToken,
  } });
  assert.equal(enrolled.status(), 201);
  const rule = (await enrolled.json()).data.id;
  assert(rule);
  cleanup.defer(async () => {
    assert.equal((await admin.request.delete(rules + "/" + rule, { headers })).status(), 200);
  });
  const account = "fern" + randomUUID().slice(0, 8);
  const create = await admin.request.post(api + "/admin/users", { headers, data: { username: account, email: account + "@example.invalid", password } });
  assert.equal(create.status(), 201);
  const config = await admin.request.patch(api + "/admin/config/oauth", {
    headers, data: { providers: Object.fromEntries(oauthProviders.map(({ key }) => [key, {
      enabled: true, clientId: "mcmods-" + key, clientSecret: secret, redirectUri: api + "/auth/oauth/" + key + "/callback",
    }])) },
  });
  assert.equal(config.status(), 200);
  assert(!(await config.text()).includes(secret));
  const guest = await open();
  await admin.goto(site + "/admin?panel=general-settings");
  await saveFilings(admin, false);
  for (const both of [false, true]) {
    if (both) await saveFilings(admin, true);
    await guest.goto(site + "/mods");
    await guest.locator(".catalog-sort").waitFor();
    await checkFooter(guest, both);
    const footer = guest.getByRole("contentinfo");
    await capture(guest, both ? "item1-footer-both-filings" : "item1-footer-icp-only", footer, "end", async () => {
      await checkFooter(guest, both);
      for (const link of await footer.locator('a[target="_blank"]').all()) assert((await contrast(link)).ratio >= 4.5);
    });
    if (both) {
      await capture(admin, "item1-admin-general-filing", undefined, "center", () => checkPanel(admin, "general-settings"));
      await saveFilings(admin, false);
      await guest.reload();
      await checkFooter(guest, false);
    }
  }
  await guest.goto(site + "/");
  await guest.locator("#home-category").waitFor();
  await checkFooter(guest, false);
  await guest.goto(site + "/login");
  await guest.locator("main .oauth-trigger").first().waitFor();
  await checkFooter(guest, false);
  for (const { key, label } of oauthProviders) {
    const provider = key === "wechat" ? "微信" : label;
    const trigger = guest.getByRole("link", { name: "使用 " + provider + " 登录" });
    assert.equal(await trigger.innerText(), "");
    assert.equal(await trigger.locator("svg").getAttribute("data-provider"), key);
    const hint = guest.getByRole("tooltip", { name: provider, exact: true });
    await trigger.hover();
    await hint.waitFor();
    await guest.keyboard.press("Escape");
    await hint.waitFor({ state: "hidden" });
    await guest.mouse.move(0, 0);
    await tabReachable(trigger);
    await hint.waitFor();
    assert.equal(await trigger.evaluate(el => getComputedStyle(el).outlineWidth), "2px");
    await guest.keyboard.press("Escape");
  }
  await capture(guest, "item2-login-oauth-icons");
  const lock = await holdAuthLock(guest);
  try {
    await guest.getByRole("link", { name: "使用 Google 登录" }).click();
    await guest.getByRole("heading", { name: "正在前往 Google 安全授权…" }).waitFor();
    await capture(guest, "item5-oauth-processing", undefined, "center", () =>
      checkTransition(guest, "google", "正在前往 Google 安全授权…", false));
    await guest.getByRole("link", { name: "返回登录" }).click();
    await guest.waitForURL(site + "/login");
  } finally { await lock.close(); }

  const names = { auth: "oauth-config", mail: "mail", "oss-config": "oss", nats: "nats", "ai-providers": "ai" };
  for (const panel of Object.keys(names) as Array<keyof typeof names>) {
    await admin.goto(site + "/admin?panel=" + panel);
    const field = admin.locator(`main input[name="${panels[panel][0][0]}"]`).first();
    await field.waitFor();
    const heading = admin.getByRole("heading", { name: "第三方登录配置", exact: true });
    if (panel === "auth") await heading.waitFor();
    const anchor = panel === "auth" ? heading.locator("..") : panel === "nats" ? field.locator("xpath=ancestor::fieldset[1]") : undefined;
    await capture(admin, "item3-admin-" + names[panel], anchor, "start",
      () => checkPanel(admin, panel));
    assert.equal(await dirty(admin), false);
  }

  const member = await open();
  const original = await signIn(member.context(), account, password);
  await member.goto(site + "/user/" + original.id);
  await member.getByRole("heading", { name: account }).first().waitFor();
  await checkFooter(member, false);
  await member.goto(site + settingsPath);
  const region = member.getByRole("region", { name: "第三方账号绑定" });
  const bind = region.getByRole("button", { name: "绑定 GitHub 账号", exact: true });
  await bind.waitFor();
  assert.equal(await region.locator("svg[data-provider]").count(), 4);
  const callback = member.waitForResponse(r => r.url().startsWith(github + "callback?"));
  const start = member.waitForResponse(r => r.url().startsWith(github + "start?"));
  await bind.click();
  const flow = await start;
  assert(flow.request().isNavigationRequest());
  assert.equal(flow.status(), 302);
  assert.equal(new URL(flow.url()).search, "?intent=bind&next=%2Fuser%3Fsection%3Dsettings");
  assert(/mcmods_oauth_state_.*HttpOnly.*SameSite=Lax/i.test(await flow.headerValue("set-cookie") ?? ""));
  const result = await callback;
  assert.equal(result.status(), 302);
  assert.equal(new URL(result.headers().location).searchParams.get("oauth_bound"), "github");
  await region.getByText("已成功绑定 GitHub 账号。").waitFor();
  await region.getByText("已绑定", { exact: true }).waitFor();
  await region.getByText("RiverFern", { exact: true }).waitFor();
  assert.equal(member.url(), site + settingsPath);
  assert.deepEqual(events, ["authorize", "exchange", "profile"]);
  const me = (await (await member.request.get(api + "/auth/me")).json()).data;
  assert(me.sessionMarker && me.sessionMarker === original.sessionMarker && me.id === original.id);
  const replay = await member.request.get(result.url(), { maxRedirects: 0 });
  assert.equal(replay.status(), 400);
  assert.equal((await replay.json()).code, "OAUTH_STATE");
  await capture(member, "item4-user-settings-oauth-bind", region.locator(".."), "start");
  await region.getByRole("button", { name: "解绑 GitHub 账号" }).click();
  const removed = member.waitForResponse(r => r.url() === identities + "/github" && r.request().method() === "DELETE");
  await member.getByRole("dialog").getByRole("button", { name: "解绑", exact: true }).click();
  assert.equal((await removed).status(), 200);
  await region.getByText("已解绑 GitHub 账号。").waitFor();
  await bind.waitFor();
  await member.reload();
  await bind.waitFor();
  assert.equal(await region.getByText("已绑定", { exact: true }).count(), 0);

  const only = await open(true);
  await only.goto(site + "/login?next=" + encodeURIComponent(settingsPath));
  await only.getByRole("link", { name: "使用 GitHub 登录" }).tap();
  await only.waitForURL(url => url.searchParams.get("oauth") === "choose");
  await only.locator("main form button[type=submit]").tap();
  await only.waitForURL(site + settingsPath);
  await only.locator("#locked-github").waitFor();
  assert(await only.getByRole("button", { name: "解绑 GitHub 账号" }).isDisabled());
  await assertViewport(only);
  const refusal = await only.request.delete(identities + "/github", { headers });
  assert.equal(refusal.status(), 409);
  assert.equal((await refusal.json()).code, "CANNOT_UNBIND_LAST_LOGIN_METHOD");
  const snapshot = readIdentities((await (await only.request.get(identities)).json()).data);
  assert.equal(snapshot.hasPassword, false);
  const row = snapshot.providers.find(p => p.provider === "github");
  assert(row?.bound && !row.canUnbind);
  await capture(only, "item4-user-settings-oauth-lockout", only.getByRole("region", { name: "第三方账号绑定" }).locator(".."),
    "start", undefined, [phone.viewport]);
  assert.deepEqual(events, ["authorize", "exchange", "profile", "authorize", "exchange", "profile"]);
  assert.deepEqual(problems, []);
});
