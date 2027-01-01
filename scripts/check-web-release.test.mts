import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { checkWebRelease, verifyOwner } from "./check-web-release.mjs";

test("release verification rejects a one-shot cgroup even if the child PID exists", () => {
  const unit = "mcmods-web@3419.service";
  const properties = { ActiveState: "active", MainPID: "129", ControlGroup: "/system.slice/" + unit };
  assert.equal(verifyOwner(unit, properties, "0::" + properties.ControlGroup + "\n"), "129");
  assert.throws(() => verifyOwner(unit, properties, "0::/system.slice/switch.service"));
  assert.throws(() => verifyOwner(unit, { ...properties, ActiveState: "inactive" }, "0::" + properties.ControlGroup));
});

test("post-switch checks require the web page, its readiness and the independent API across all three samples", async t => {
  const visits: string[] = [];
  function listener(web: boolean) {
    const server = createServer((req, res) => {
      visits.push(req.url!);
      if (web && req.url === "/api/ready") res.end('{"data":{"status":"ready"}}');
      else if (web && req.url === "/") res.end("<main>MCMods</main>");
      else if (!web && req.url === "/ready") res.end("ok");
      else res.writeHead(503).end();
    });
    t.after(() => { server.close(); });
    return server.listen(0, "127.0.0.1");
  }
  const web = listener(true), api = listener(false);
  await Promise.all([once(web, "listening"), once(api, "listening")]);
  const port = (server: typeof web) => (server.address() as { port: number }).port;
  const intervals: number[] = [];
  await checkWebRelease(port(web), port(api), async () => "129", async (ms: number) => { intervals.push(ms); });
  assert.equal(intervals.length, 2);
  for (const path of ["/", "/api/ready", "/ready"]) assert.equal(visits.filter(value => value === path).length, 3);
  await assert.rejects(checkWebRelease(port(web), port(web), async () => "129"), /Failed release probe/);
  let pid = 0;
  await assert.rejects(checkWebRelease(port(web), port(api), async () => String(++pid)), /restarted/);
  await assert.rejects(checkWebRelease("invalid", port(api)), /port/);
});
