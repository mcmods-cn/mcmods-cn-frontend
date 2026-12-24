import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { ProductionBrowserFixture } from "./fixture.mts";

const a = new ProductionBrowserFixture(), b = new ProductionBrowserFixture();
before(async () => {
  for (const [fixture, zone] of [[a, "East"], [b, "West"]] as const) {
    await fixture.start(({ path }) => path === "/api/v1/site/config" ? { data: { siteName: zone } } : undefined);
  }
});
after(async () => { await Promise.all([a.close(), b.close()]); });

test("two replicas of one standalone artifact resolve independent zones at runtime", async () => {
  for (const [fixture, zone] of [[a, "East"], [b, "West"], [a, "East"]] as const) {
    const browser = await fixture.page(() => undefined);
    try {
      const response = await browser.page.goto(fixture.origin + "/login");
      assert.ok(response);
      const title = (await response.text()).match(/<title>([^<]+)<\/title>/)?.[1];
      assert(title, "Login HTML must contain the localized, branded title");
      assert.match(title, /^.+ \| /);
      assert.equal(title.split(" | ").at(-1), zone);
      assert.equal((await (await browser.page.request.get(fixture.origin + "/authentication-write-config")).json()).apiBaseURL, "https://api.example.test");
    } finally { await browser.close(); }
  }
});

test("NATS rolling deployment shows target, failure, missing members and actual limits until GET convergence", { timeout: 30000 }, async () => {
  const jet = { enabled: true, stream: "TASKS", maxDeliver: 8, ackWaitSeconds: 300, publishTimeoutSeconds: 5,
    newStreamMaxBytes: 4294967296, maxBytes: 4294967296, replicas: 1, maxAgeSeconds: 86400, deadLetterMaxAgeSeconds: 604800, deadLetterMaxBytes: 536870912 };
  const task = { code: "ai", enabled: true, subject: "ai.tasks", queueGroup: "ai", maxConcurrent: 2, timeoutSeconds: 300 };
  const writes: Array<Record<string, unknown>> = [];
  function settings(converged: boolean) {
    const revision = writes.length ? "target-2" : "target-1";
    const instance = { instanceId: "worker-east", role: "worker", desiredRevision: revision, appliedRevision: converged ? revision : "old", state: converged ? "applied" : "failed", failureCode: converged ? "" : "stream_drift", connected: true };
    return { revision, enabled: true, url: "nats://example.invalid", username: "worker", hasPassword: true, hasToken: false,
      subjectPrefix: "events", tasks: [task], outboxEnabled: true, realtime: true,
      jetStream: { ...jet, replicas: writes.length ? 3 : 1 }, status: { enabled: true, connected: true, jetStream: true, dispatchPaused: !converged, tasks: null },
      fleet: converged ? { expected: 3, missing: 0, applied: 3, pending: 0, failed: 0, instances: [instance, { ...instance, instanceId: "api-west" }, { ...instance, instanceId: "api-east" }] }
        : { expected: 3, missing: 1, applied: 0, pending: 1, failed: 1, instances: [instance, { ...instance, instanceId: "api-west", state: "pending", failureCode: "" }] } };
  }
  const browser = await a.page(({ path, method, body }) => {
    if (path === "/api/v1/admin/infrastructure/dead-letters") return { data: { items: [], limit: 50 } };
    if (path === "/api/v1/admin/infrastructure/metrics") return { data: { queue: { stream: { name: "TASKS", bytes: 3333, maxBytes: 4294967296, maxAgeSeconds: 86400, replicas: 3, capacityState: "ok" } } } };
    if (path === "/api/v1/admin/config/nats") {
      if (method === "PUT") { writes.push(JSON.parse(body)); return { data: settings(false) }; }
      return { data: settings(Boolean(writes.length)) };
    }
  });
  try {
    const { page } = browser;
    await page.goto(a.origin + "/admin");
    await page.locator('[data-admin-group="infrastructure"]').click();
    await page.locator('[data-admin-panel="nats"]').click();
    await page.getByText(/Pending 1 · Failed 1 · Missing 1/).waitFor();
    await page.getByText(/stream_drift/).first().waitFor();
    await page.getByRole("combobox", { name: "Replicas", exact: true }).selectOption("3");
    await page.getByLabel("Retention (seconds)", { exact: true }).fill("300");
    const save = page.getByRole("button", { name: "Save NATS settings" });
    assert.ok(await save.isDisabled());
    await page.getByLabel("Retention (seconds)", { exact: true }).fill("7200");
    await save.click();
    await page.getByText(/Applied 3 · Pending 0 · Failed 0 · Missing 0/).waitFor({ state: "attached" });
    await page.getByText(/3333 \/ 4294967296/).waitFor({ state: "attached" });
    assert.equal(writes.length, 1);
    assert.equal(writes[0].revision, "target-1");
    assert.deepEqual(writes[0].tasks, [task]);
    assert.ok(!("fleet" in writes[0]) && !("status" in writes[0]));
    const payload = writes[0].jetStream as Record<string, number>;
    assert.equal(payload.replicas, 3);
    assert.equal(payload.maxAgeSeconds, 7200);
    assert.equal(payload.maxBytes, 4294967296);
    assert.ok(!("newStreamMaxBytes" in payload));
  } finally { await browser.close(); }
});

test("legacy NATS replies never acquire new fields or simulated fleet counts", async () => {
  const browser = await b.page(({ path }) => {
    if (path.endsWith("/dead-letters")) return { data: { items: [], limit: 50 } };
    if (path.endsWith("/config/nats")) return { data: { revision: "old", enabled: false, url: "", username: "", hasPassword: false, hasToken: false, subjectPrefix: "events", tasks: [], realtime: false, jetStream: { enabled: false, stream: "TASKS", maxDeliver: 8, ackWaitSeconds: 300, publishTimeoutSeconds: 5 }, status: { enabled: false, connected: false, tasks: [] } } };
  });
  try {
    const { page } = browser;
    await page.goto(b.origin + "/admin");
    await page.locator('[data-admin-group="infrastructure"]').click();
    await page.locator('[data-admin-panel="nats"]').click();
    await page.getByText("Instance status · Unknown").waitFor();
    assert.equal(await page.getByLabel("Replicas").count(), 0);
  } finally { await browser.close(); }
});
