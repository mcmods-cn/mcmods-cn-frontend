import assert from "node:assert/strict";
import test from "node:test";
import { loadPublicBrand } from "./site-brand-metadata.mts";
import { filingDefaults, invalidFilingField, readFilings, validFilingURL } from "./site-filings.mts";

test("only complete, bounded HTTPS filing destinations may be linked", () => {
  for (const url of [...Object.values(filingDefaults), "https://example.test:443/备案?x=1#ok", "https://[::1]:8443/",
    "https://192.0.2.5/", " https://filing.example/42 ", "https://a/" + "a".repeat(2038)]) {
    assert.equal(validFilingURL(url), true, url);
  }
  for (const url of ["", "http://example.com", "//bad.test", "javascript:alert(1)", "data:text/html,bad", "https:///host",
    "https://user@host", "https://user:pass@host/", "https://@host", "https://.test", "https://a..b/",
    "https://-x.test", "https://a-.test", "https://foo_bar", "https://测.test", "https://a.test:",
    "https://[::1", "https://host:0", "https://127.1/", "https://010.0.0.1", "https://1.1.1.1:65536/",
    "https://a.test\\@b.test", "https://a.test/%", "https://a.test/%0d", "https://a.test/ x",
    "https://a.test/\n", "https://a.test/\"onclick", "https://a.test/" + "中".repeat(680)]) {
    assert.equal(validFilingURL(url), false, url.slice(0, 90));
  }
});

test("independent optional filing fields survive SSR, including legacy public config", async t => {
  const legacy = readFilings({});
  assert.deepEqual(legacy, { icpNumber: "", icpUrl: "", publicSecurityNumber: "", publicSecurityUrl: "" });
  const number = "🍃".repeat(128);
  assert.equal(invalidFilingField({ ...legacy, icpNumber: number }), undefined);
  assert.equal(invalidFilingField({ ...legacy, icpNumber: number + "a" }), "icpNumber");
  assert.equal(invalidFilingField({ ...legacy, publicSecurityNumber: "abc\u0000def" }), "publicSecurityNumber");
  assert.equal(invalidFilingField({ ...legacy, publicSecurityUrl: "data:text/plain,1" }), "publicSecurityUrl");
  const data = { revision: 2, siteName: "Site", logoUrl: "", publicSecurityNumber: " 123 ", publicSecurityUrl: "https://example.org" };
  t.mock.method(globalThis, "fetch", async () => Response.json({ data }));
  assert.deepEqual(await loadPublicBrand(path => path), { ...legacy, ...data, publicSecurityNumber: "123" });
});
