import assert from "node:assert/strict";
import test from "node:test";
import { apiImageURL } from "./api-image-url.mts";
import { apiRecord, apiStringRecord, apiText } from "./api-normalizers.ts";
import { parseLocalizedContentVersion } from "./localization-boundary.mts";

test("image URLs retain the configured proxy prefix and accept only HTTP(S) assets", () => {
  const before = process.env.NEXT_PUBLIC_API_BASE_URL;
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://assets.example.test/proxy";
  try {
    assert.equal(apiImageURL(" /api/icon?id=1 "), "https://assets.example.test/proxy/api/icon?id=1");
    assert.equal(apiImageURL("https://cdn.example.test/i.png"), "https://cdn.example.test/i.png");
    for (const path of ["", "relative", "//cdn.example", "data:,x", "blob:local", "javascript:void(0)", "/\\\\host", undefined]) assert.equal(apiImageURL(path), "");
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
    else process.env.NEXT_PUBLIC_API_BASE_URL = before;
  }
});

test("lenient API fields preserve empty strings while localization errors include the field path", () => {
  for (const input of [false, [], null, undefined, 4]) {
    assert.deepEqual(apiRecord(input), {});
    assert.deepEqual(apiStringRecord(input), {});
    assert.equal(apiText(input), "");
    assert.throws(() => parseLocalizedContentVersion(input, "items[2]"), /items\[2\]/);
  }
  assert.deepEqual(apiStringRecord({ a: "", b: null, c: " C " }), { a: "", c: " C " });
});
