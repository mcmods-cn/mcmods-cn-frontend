import "../../scripts/node-server-context.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { GET } = await import("../site-assets/[fileName]/route.ts");
const { POST } = await import("../api/site-logo/route.ts");
const { publicAssetLocation } = await import("./server-api-url.ts");

test("asset redirects bind exact public schemes, ports and hosts, preserve opaque signatures and filter failures", async t => {
  const original = process.env;
  process.env = { ...original, INTERNAL_API_BASE_URL: "http://secret:8080/p", SITE_ASSET_ORIGINS: "https://oss.mcmods.cn,https://cdn.example.test:8443,http://localhost:9000" };
  t.after(() => { process.env = original; });
  let location = "https://cdn.example.test:8443/image?signature=%2Fa+b";
  let status = 307;
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    if (status === 0) throw new DOMException("private", "TimeoutError");
    return new Response(null, { status, headers: { location } });
  });
  const get = () => GET(new Request("https://www.example.test/"), { params: Promise.resolve({ fileName: "site-logo-abc123xyz.png" }) });
  const response = await get();
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), location);
  assert.equal(fetch.mock.calls[0].arguments[0], "http://secret:8080/p/api/v1/site/logo/abc123xyz");
  assert.equal(fetch.mock.calls[0].arguments[1]?.redirect, "manual");
  assert.ok(publicAssetLocation("http://localhost:9000/k"));
  for (location of ["https://cdn.example.test/x", "https://cdn.example.test.evil:8443/", "http://secret:8080", "/relative", "https://user@oss.mcmods.cn/x", "https://oss.mcmods.cn/#x", "https://oss.mcmods.cn\\@evil"]) {
    const result = await get();
    assert.equal(result.status, 502);
    assert.equal(result.headers.get("location"), null);
  }
  for (status of [401, 403, 404, 503, 504, 0]) {
    const result = await get();
    assert.equal(result.status, status || 504);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
  }
  process.env = { ...original, NODE_ENV: "production", SITE_ASSET_ORIGINS: "http://localhost:9000" };
  assert.throws(() => publicAssetLocation("http://localhost:9000/k"));
});

test("standalone logo BFF accepts only the public cookie origin and sanitizes upstream text, code and retry headers", async t => {
  const env = process.env;
  process.env = { ...env, NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://site.example.test", INTERNAL_API_BASE_URL: "http://secret:8080/p" };
  t.after(() => { process.env = env; });
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "secret", code: "SECRET" }, {
    status: 503, headers: { "Retry-After": "secret", "X-MCMods-RBAC-Version": "4", "Set-Cookie": "secret" },
  }));
  const post = (origin: string) => POST(new Request("http://container:3000/api/site-logo", { method: "POST", headers: { Origin: origin, Cookie: "mcmods_session=ok; private=excluded" } }));
  assert.equal((await post("http://container:3000")).status, 403);
  const result = await post("https://site.example.test");
  assert.equal(result.status, 503);
  assert.equal(result.headers.get("X-MCMods-RBAC-Version"), "4");
  assert.equal(result.headers.get("Retry-After"), null);
  assert.doesNotMatch(JSON.stringify([...result.headers]) + await result.text(), /secret/i);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, "http://secret:8080/p/api/v1/admin/config/general/logo-upload-access");
  assert.equal(init?.redirect, "error");
  assert.equal(new Headers(init?.headers).get("cookie"), "mcmods_session=ok");
});
