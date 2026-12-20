import "../../scripts/node-server-context.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const live = await import("../api/live/route.ts");
const ready = await import("../api/ready/route.ts");

test("probes stay local during an outage, broken configuration and graceful drain", async t => {
  const dir = await mkdtemp(join(tmpdir(), "web-probe-"));
  const original = process.env;
  const marker = join(dir, "drain");
  process.env = { ...original, FRONTEND_DRAIN_FILE: marker, INTERNAL_API_BASE_URL: "http://unavailable" };
  t.after(async () => { process.env = original; await rm(dir, { recursive: true }); });
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Probe made an external request"); });
  async function check(route: typeof live | typeof ready, status: number) {
    assert.equal(route.runtime, "nodejs");
    assert.equal(route.dynamic, "force-dynamic");
    const get = await route.GET(), head = await route.HEAD();
    for (const result of [get, head]) {
      assert.equal(result.status, status);
      assert.equal(result.headers.get("cache-control"), "private, no-store");
      if (status === 503) assert.equal(result.headers.get("retry-after"), "5");
    }
    assert.equal(await head.text(), "");
    assert.equal((await get.json()).data.status, route === live ? "alive" : status === 200 ? "ready" : "not_ready");
  }
  await check(live, 200);
  await check(ready, 200);
  process.env.INTERNAL_API_BASE_URL = "ftp://broken";
  await check(ready, 503);
  process.env.INTERNAL_API_BASE_URL = "http://api:8080";
  await writeFile(marker, "1");
  await check(ready, 503);
  await check(live, 200);
  assert.equal(fetch.mock.callCount(), 0);
});
