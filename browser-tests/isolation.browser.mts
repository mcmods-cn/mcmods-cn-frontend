import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProductionBrowserFixture, type APIReply } from "./fixture.mts";
import { assertPublic, checkBuild } from "../scripts/check-build.mjs";

const fixture = new ProductionBrowserFixture();
const dir = await mkdtemp(join(tmpdir(), "frontend-isolation-"));
const marker = join(dir, "draining");
const secret = "upstream-" + crypto.randomUUID() + ".svc.test";
let upstreamCalls = 0;

before(async () => {
  await fixture.start(({ path, headers }): APIReply | undefined => {
    upstreamCalls++;
    if (path === "/api/v1/site/config") {
      assert.equal(headers.cookie, undefined);
      return { data: { siteName: "Runtime Brand" } };
    }
    if (path === "/api/v1/admin/config/general/logo-upload-access") return {
      status: 503, code: "ERR_" + secret, error: "http://" + secret, headers: { "Retry-After": "5", "X-Secret": secret },
    };
    if (path === "/api/v1/site/logo/abc123xyz") return { status: 307, headers: { Location: "https://" + secret + "/private" } };
  }, [], { FRONTEND_DRAIN_FILE: marker });
});
after(async () => { await fixture.close(); await rm(dir, { recursive: true }); });

function privateResponse(headers: Record<string, string>) {
  assert.match(headers["cache-control"], /private/);
  assert.match(headers["cache-control"], /no-store/);
  assert.doesNotMatch(headers["cache-control"], /public|s-maxage/);
  assertPublic(JSON.stringify(headers), [fixture.privatePrefix, secret]);
}

test("real GET and HEAD probes bypass rendering and drain only readiness", async () => {
  const start = upstreamCalls;
  const browser = await fixture.page(() => undefined);
  try {
    for (const drain of [false, true]) {
      if (drain) await writeFile(marker, "1");
      for (const path of ["live", "ready"]) for (const method of ["GET", "HEAD"]) {
        const response = await browser.page.request.fetch(fixture.origin + "/api/" + path, { method });
        privateResponse(response.headers());
        assert.equal(response.status(), drain && path === "ready" ? 503 : 200);
        if (method === "HEAD") assert.equal(await response.text(), "");
        assert.equal(response.headers()["content-security-policy"], undefined);
      }
    }
    assert.equal(upstreamCalls, start);
  } finally { await rm(marker, { force: true }); await browser.close(); }
});

test("two users and two locales isolate HTML, RSC and prefetch responses and pair each script nonce", { timeout: 30000 }, async () => {
  const nonces = new Set<string>();
  const sessions = [];
  try {
    for (const locale of ["en-US", "zh-CN"]) {
      const name = "reviewer-" + locale;
      const browser = await fixture.page(({ path }) => {
        if (path === "/api/v1/auth/me") return { data: { id: name, username: name, roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 } };
      });
      sessions.push(browser);
      await browser.page.context().addCookies([{ name: "mcmods-ui-locale", value: locale, url: fixture.origin },
        { name: "mcmods_session", value: "session-" + name, httpOnly: true, url: fixture.origin }]);
      const navigation = await browser.page.goto(fixture.origin + "/login");
      assert.ok(navigation);
      await browser.page.locator('header button[title="' + name + '"]').waitFor();
      assert.equal(await browser.page.locator("html").getAttribute("lang"), locale);
    }
    for (const index of [0, 1, 0, 1]) {
      const locale = index ? "zh-CN" : "en-US";
      for (const headers of [{}, { RSC: "1" }, { RSC: "1", "Next-Router-Prefetch": "1", Purpose: "prefetch" }] as Array<Record<string, string>>) {
        const response = await sessions[index].page.request.get(fixture.origin + "/login", { headers });
        const h = response.headers();
        privateResponse(h);
        assert.match(h.vary, /\brsc\b/i);
        assert.match(h.vary, /next-router-state-tree/i);
        const nonce = /'nonce-([^']+)'/.exec(h["content-security-policy"])?.[1];
        assert.ok(nonce && !nonces.has(nonce));
        nonces.add(nonce);
        const body = await response.text();
        assertPublic(body, [fixture.privatePrefix, secret, "session-reviewer-", "reviewer-" + (index ? "en-US" : "zh-CN")]);
        if (headers.RSC) {
          assert.match(h["content-type"], /text\/x-component/);
          if (headers.Purpose && !body.includes('"initialLocale"')) {
            // Next 16 may prefetch only the segment tree. It must be data-free.
            assert.match(body, /__PAGE__/);
            assert.doesNotMatch(body, /initialMessages|en-US|zh-CN|reviewer-/);
          } else assert.ok(body.includes('"initialLocale":"' + locale + '"'), "RSC locale " + locale);
        } else {
          assert.ok(body.includes('lang="' + locale + '"'));
          assert.ok(body.includes("Runtime Brand"));
          const scripts = [...body.matchAll(/<script\b[^>]*\bnonce="([^"]+)"/g)];
          assert.ok(scripts.length > 0 && scripts.every(match => match[1] === nonce));
        }
      }
    }
  } finally { for (const session of sessions) await session.close(); }
});

test("bundle, worker, browser requests, OAuth, errors and redirects cannot disclose server targets", { timeout: 30000 }, async () => {
  const markers = [fixture.privatePrefix, secret, "wave4-sentinel.private"];
  assert.ok(await checkBuild(".", markers) > 0);
  const browser = await fixture.page(() => undefined);
  const urls: string[] = [];
  const { page } = browser;
  page.on("request", request => urls.push(request.url()));
  try {
    await page.goto(fixture.origin + "/login");
    for (const path of ["/authentication-write-config", "/authentication-write-worker.js", "/login/provider?provider=github&next=%2Fadmin", "/site-assets/site-logo-abc123xyz.png", "/api/site-logo"]) {
      const response = await page.request.fetch(fixture.origin + path, {
        method: path.startsWith("/api/") ? "POST" : "GET", headers: { Authorization: "SiteLogo test" }, maxRedirects: 0,
      });
      const body = await response.text();
      assertPublic(body + JSON.stringify(response.headers()), markers);
      if (path.endsWith("config")) assert.equal(JSON.parse(body).apiBaseURL, "https://api.example.test");
      if (path.startsWith("/login")) assert.ok(body.includes("https://api.example.test/api/v1/auth/oauth/github/start"));
      if (path.startsWith("/site-assets")) assert.equal(response.status(), 502);
      if (path.startsWith("/api/")) {
        assert.equal(response.status(), 503);
        assert.equal(response.headers()["retry-after"], "5");
      }
    }
    assertPublic(JSON.stringify(urls), markers);
  } finally { await browser.close(); }
});
