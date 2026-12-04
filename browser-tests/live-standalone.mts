import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, readFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:https";
import { createServer as reservePort } from "node:net";
import { fileURLToPath } from "node:url";

// The HTTPS listener passes bytes to the actual Go API or the production Next server.
export async function startLiveStandalone(origin: string, backend: string) {
  const address = new URL(origin);
  assert.equal(address.protocol, "https:");
  assert.equal(address.hostname, "127.0.0.1");
  assert.equal(new URL(backend).hostname, "127.0.0.1");
  const credentials = { key: await readFile(process.env.MCMODS_LIVE_TLS_KEY!), cert: await readFile(process.env.MCMODS_LIVE_TLS_CERT!) };
  const next = new URL("../.next/standalone/", import.meta.url);
  for (const dir of ["public/", ".next/static/"]) await cp(new URL("../" + dir, import.meta.url), new URL(dir, next), { recursive: true });
  const reservation = reservePort();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const child = spawn(process.execPath, [fileURLToPath(new URL("server.js", next))], {
    windowsHide: true, stdio: "inherit", env: { ...process.env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port) },
  });
  const app = "http://127.0.0.1:" + port;
  const proxy = createServer(credentials, (req, res) => {
    const base = req.url?.startsWith("/api/v1/") || req.url === "/ready" ? backend : app;
    const target = request(base + req.url, { method: req.method, headers: req.headers }, upstream => {
      res.writeHead(upstream.statusCode!, upstream.headers);
      upstream.pipe(res);
    });
    target.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on("close", () => target.destroy());
    req.pipe(target);
  });
  async function close() {
    proxy.closeAllConnections();
    if (proxy.listening) await new Promise<void>(resolve => proxy.close(() => resolve()));
    if (child.exitCode === null && !child.signalCode) { const exited = once(child, "exit"); child.kill(); await exited; }
  }
  try {
    proxy.listen(Number(address.port || 443), address.hostname);
    await once(proxy, "listening");
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error("Standalone exited during startup");
      if ((await fetch(app + "/login").catch(() => null))?.ok) return close;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error("Standalone did not become ready");
  } catch (error) { await close(); throw error; }
}
