import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { loopbackOrigin, retryDelay } from "./live-environment.mts";

// Opt-in against a disposable local backend with a fresh, default crawler budget.
test("M-1101 default crawler budget returns 429 and recovers after Retry-After", { timeout: 90_000 }, async t => {
  const base = loopbackOrigin("MCMODS_LIVE_BACKEND_ORIGIN");
  async function read() {
    const response = await fetch(base + "/api/v1/site/config", {
      headers: { "User-Agent": "MCMods-Local-Regression-Bot/1.0" }, redirect: "error", signal: AbortSignal.timeout(3000),
    });
    return { response, body: await response.json() };
  }
  for (let count = 0; count < 60; count++) assert.equal((await read()).response.status, 200);
  const { response, body } = await read();
  assert.equal(response.status, 429);
  assert.equal(body.code, "crawler_rate_limited");
  const wait = retryDelay(response.headers.get("retry-after") ?? undefined);
  t.diagnostic("GET /site/config 429 Retry-After " + wait + " ms");
  await delay(wait);
  assert.equal((await read()).response.status, 200);
});
