import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { listenLoopback } from "./fixture.mts";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exerciseDrain } from "../scripts/drain-fixture.mjs";

async function reserve() {
  const server = createServer();
  return { server, port: await listenLoopback(server) };
}

test("production server finishes in-flight login and Logo through the SIGTERM handler", { timeout: 45_000 }, async () => {
  await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
  await cp("public", ".next/standalone/public", { recursive: true });
  const app = await reserve(), api = await reserve();
  const origin = "http://127.0.0.1:" + app.port;
  const dir = await mkdtemp(join(tmpdir(), "drain-"));
  const marker = join(dir, "marker");
  // Windows cannot deliver a POSIX SIGTERM with child.kill. Invoke Next's
  // actual handler inside the child and observe its socket and exit status.
  const hook = 'process.on("message", m => { if (m === "terminate") process.emit("SIGTERM", "SIGTERM"); });';
  app.server.close();
  api.server.close();
  const child = spawn(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(hook), ".next/standalone/server.js"], {
    windowsHide: true, stdio: ["ignore", "inherit", "inherit", "ipc"],
    env: { ...process.env, INTERNAL_API_BASE_URL: "http://127.0.0.1:" + api.port,
      FRONTEND_DRAIN_FILE: marker, HOSTNAME: "127.0.0.1", PORT: String(app.port) },
  });
  const exited = once(child, "exit");
  try {
    await exerciseDrain({ origin, port: api.port, signal: async () => {
      assert.equal((await fetch(origin + "/api/ready")).status, 200);
      await writeFile(marker, "1");
      assert.equal((await fetch(origin + "/api/ready")).status, 503);
      assert.equal((await fetch(origin + "/api/live")).status, 200);
      child.send("terminate");
    } });
    assert.deepEqual(await exited, [143, null]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    await rm(dir, { recursive: true, force: true });
  }
});
