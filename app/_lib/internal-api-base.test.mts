import "../../scripts/node-server-context.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { serverAPIURL } = await import("./server-api-url.ts");
import { defaultMetadataSiteName, loadMetadataSiteName } from "./site-brand-metadata.mts";

const path = "/api/v1/site/config";

test("runtime bases are independent of HTTPS public config and extend only approved endpoints", t => {
  const original = process.env;
  process.env = { ...original, INTERNAL_API_BASE_URL: " ", NEXT_PUBLIC_API_BASE_URL: "" };
  t.after(() => { process.env = original; });
  assert.equal(serverAPIURL(path), "http://localhost:8080" + path);
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.test/edge/";
  assert.equal(serverAPIURL(path), "https://api.example.test/edge" + path);
  for (const origin of ["http://api:8080", "https://api.zone.svc.custom:8443"]) {
    process.env.INTERNAL_API_BASE_URL = " " + origin + "/zone/service/// ";
    for (const route of [path, "/api/v1/site-affairs/terms?locale=zh-CN", "/api/v1/site-affairs/privacy?locale=en-US", "/api/v1/admin/config/general/logo-upload-access", "/api/v1/admin/config/general/logo", "/api/v1/site/logo/123abc456"]) {
      assert.equal(serverAPIURL(route), origin + "/zone/service" + route);
    }
  }
  for (const route of ["//foreign.test", "/api/v1/site/../config", path + "#", path + "?", path + "\\", "/api/v1/site/logo/%2e", path + "\n", "/api/v1/auth/me", "/api/v1/site-affairs/private?locale=en-US", "/api/v1/site-affairs/terms?locale=zh-CN&draft=1"]) {
    assert.throws(() => serverAPIURL(route));
  }
  for (const base of ["file:///tmp", "http://user:p@api", "https://api?", "http://api#", "https://api/../z", "http://api/%2f", "https:///api", "http://api\\x"]) {
    process.env.INTERNAL_API_BASE_URL = base;
    assert.throws(() => serverAPIURL(path));
  }
});

test("metadata refuses redirects, times out within the two-second budget and hides diagnostics", async t => {
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "http://zone/" + path.slice(1));
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    reads++;
    if (reads === 1) return Response.redirect("https://untrusted.test/");
    if (reads === 2) return new Response("private", { status: 503 });
    if (reads === 3) return Response.json({ data: { siteName: " Zone " } });
    return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("internal"))));
  });
  const read = () => loadMetadataSiteName(route => "http://zone" + route);
  assert.equal(await read(), defaultMetadataSiteName);
  assert.equal(await read(), defaultMetadataSiteName);
  assert.equal(await read(), "Zone");
  const started = Date.now();
  assert.equal(await read(), defaultMetadataSiteName);
  assert.ok(Date.now() - started >= 1900 && Date.now() - started < 4000);
  assert.equal(reads, 4);
});
