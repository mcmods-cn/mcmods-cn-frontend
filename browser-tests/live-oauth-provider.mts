import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { listenLoopback } from "./fixture.mts";
import { loopbackOrigin } from "./live-environment.mts";
import { startLiveStandalone } from "./live-standalone.mts";

export const site = "https://www.example.test";
export const api = "https://api.example.test/api/v1";
const callback = api + "/auth/oauth/github/callback";

// Chrome follows the real 302 chain through the loopback TLS proxy. The Go
// test command routes only the two provider API calls to this local server.
export async function startOAuthStack(cleanup: AsyncDisposableStack) {
  const binary = process.env.MCMODS_LIVE_OAUTH_BINARY;
  const backend = loopbackOrigin("MCMODS_LIVE_BACKEND_ORIGIN");
  const frontend = loopbackOrigin("MCMODS_LIVE_FRONTEND_ORIGIN");
  assert(binary && process.env.APP_ENV === "test" && process.env.MCMODS_RUN_DB_INTEGRATION === "1");
  assert.equal(process.env.INTERNAL_API_BASE_URL, backend);
  const secret = randomUUID();
  const codes = new Set<string>(), tokens = new Set<string>();
  const events: string[] = [];
  const id = randomInt(10_000_000, 99_999_999);
  const authorize: RequestListener = (req, res) => {
    const url = new URL(req.url!, "https://github.com");
    const params = url.searchParams;
    const state = params.get("state");
    if (req.method !== "GET" || url.pathname !== "/login/oauth/authorize" || !state || state.length !== 32 ||
      params.get("client_id") !== "mcmods-github" || params.get("redirect_uri") !== callback) {
      res.writeHead(400).end();
      return;
    }
    const code = randomUUID();
    codes.add(code);
    events.push("authorize");
    res.writeHead(302, { location: callback + "?" + new URLSearchParams({ code, state }), "cache-control": "no-store" }).end();
  };
  const provider = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.method === "POST" && req.url === "/login/oauth/access_token") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const form = new URLSearchParams(body);
      if (form.get("client_id") === "mcmods-github" && form.get("client_secret") === secret &&
        form.get("redirect_uri") === callback && codes.delete(form.get("code") ?? "")) {
        const token = randomUUID();
        tokens.add("Bearer " + token);
        events.push("exchange");
        res.end(JSON.stringify({ access_token: token, scope: "read:user" }));
        return;
      }
    } else if (req.method === "GET" && req.url === "/user" && tokens.delete(req.headers.authorization ?? "")) {
      events.push("profile");
      res.end(JSON.stringify({ id, login: "RiverFern" }));
      return;
    }
    res.writeHead(403).end();
  });
  const port = await listenLoopback(provider);
  cleanup.defer(async () => {
    provider.closeAllConnections();
    await new Promise<void>(resolve => provider.close(() => resolve()));
  });
  const child = spawn(binary, [], {
    windowsHide: true, stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, APP_ADDR: new URL(backend).host, MCMODS_LIVE_PROVIDER: "127.0.0.1:" + port },
  });
  await once(child, "spawn");
  cleanup.defer(async () => {
    if (child.exitCode === null && !child.signalCode) {
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    }
  });
  for (let attempt = 0; ; attempt++) {
    assert(child.exitCode === null && attempt < 100, "Isolated Go API did not become ready");
    const ready = await fetch(backend + "/ready", { signal: AbortSignal.timeout(1500) }).catch(() => null);
    await ready?.body?.cancel();
    if (ready?.ok) break;
    await delay(200);
  }
  const local = await startLiveStandalone(frontend, backend, authorize);
  cleanup.defer(local.close);
  return { proxy: { server: local.server }, secret, events };
}
