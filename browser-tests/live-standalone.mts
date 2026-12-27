import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { prepareStandalone } from "./fixture.mts";
import { readFile } from "node:fs/promises";
import { createServer as createHTTP, request, type RequestListener } from "node:http";
import { createServer } from "node:https";
import { connect, createServer as reservePort, type Socket } from "node:net";
import { fileURLToPath } from "node:url";

// The HTTPS listener passes bytes to the actual Go API or the production Next server.
export async function startLiveStandalone(origin: string, backend: string, authorizeGitHub?: RequestListener) {
  const address = new URL(origin);
  assert.equal(address.protocol, "https:");
  assert.equal(address.hostname, "127.0.0.1");
  assert.equal(new URL(backend).hostname, "127.0.0.1");
  const credentials = { key: await readFile(process.env.MCMODS_LIVE_TLS_KEY!), cert: await readFile(process.env.MCMODS_LIVE_TLS_CERT!) };
  const next = new URL("../.next/standalone/", import.meta.url);
  await prepareStandalone(fileURLToPath(next));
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
    if (req.headers.host === "github.com" && authorizeGitHub) return authorizeGitHub(req, res);
    const base = req.url?.startsWith("/api/v1/") || req.url === "/ready" ? backend : app;
    const target = request(base + req.url, { method: req.method, headers: req.headers }, upstream => {
      res.writeHead(upstream.statusCode!, upstream.headers);
      upstream.pipe(res);
    });
    target.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on("close", () => target.destroy());
    req.pipe(target);
  });
  // No external dial. Only the OAuth suite also handles the provider's
  // authorization navigation, at the same local TLS listener.
  const tunnels = new Set<Socket>();
  const forward = createHTTP((_request, response) => response.writeHead(403).end());
  forward.on("connect", (req, socket, head) => {
    if (!["api.example.test:443", "www.example.test:443"].includes(req.url ?? "") &&
      !(authorizeGitHub && req.url === "github.com:443")) return socket.destroy();
    const upstream = connect(Number(address.port || 443), "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    tunnels.add(upstream);
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.on("close", () => { tunnels.delete(upstream); socket.destroy(); });
  });
  async function close() {
    for (const tunnel of tunnels) tunnel.destroy();
    forward.closeAllConnections();
    if (forward.listening) await new Promise<void>(resolve => forward.close(() => resolve()));
    proxy.closeAllConnections();
    if (proxy.listening) await new Promise<void>(resolve => proxy.close(() => resolve()));
    if (child.exitCode === null && !child.signalCode) { const exited = once(child, "exit"); child.kill(); await exited; }
  }
  try {
    proxy.listen(Number(address.port || 443), address.hostname);
    await once(proxy, "listening");
    forward.listen(0, "127.0.0.1");
    await once(forward, "listening");
    const server = "http://127.0.0.1:" + (forward.address() as { port: number }).port;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error("Standalone exited during startup");
      if ((await fetch(app + "/login").catch(() => null))?.ok) return { close, server };
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error("Standalone did not become ready");
  } catch (error) { await close(); throw error; }
}
