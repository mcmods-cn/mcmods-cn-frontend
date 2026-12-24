import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { BrowserContext } from "playwright";
import { setTimeout as delay } from "node:timers/promises";

export function loopbackOrigin(name: string): string {
  const value = process.env[name];
  assert(value, name + " is required for the isolated live test");
  const url = new URL(value);
  assert(url.hostname === "127.0.0.1" && ["http:", "https:"].includes(url.protocol)
    && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash,
  name + " must be a loopback origin without credentials");
  return url.origin;
}

export function retryDelay(header: string | undefined) {
  assert(header, "429 requires Retry-After");
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  assert(ms > 0 && ms <= 60000, "Retry-After outside the one minute test budget");
  return ms;
}

// Forward the real GET response. Never replay login, writes, streams or unsafe redirects.
export async function liveBudget(context: BrowserContext, api: string, t: TestContext, readToken?: string) {
  let backoff: Promise<void> | undefined;
  const cancel = new AbortController();
  context.once("close", () => cancel.abort());
  await context.route(url => url.origin === api && url.pathname.startsWith("/api/v1/") && !url.pathname.includes("/realtime/"), async route => {
    if (route.request().method() !== "GET") return route.continue();
    if (readToken) {
      const headers = { ...await route.request().allHeaders(), "X-MCMods-Bot-Token": readToken };
      const response = await route.fetch({ headers, maxRedirects: 0 });
      return route.fulfill({ response });
    }
    if (backoff) await backoff;
    if (cancel.signal.aborted) return;
    let response = await route.fetch({ maxRedirects: 0 });
    if (response.status() === 429) {
      const wait = retryDelay(response.headers()["retry-after"]);
      if (!backoff) {
        t.diagnostic("GET " + new URL(route.request().url()).pathname + " 429 Retry-After " + wait + " ms");
        backoff = delay(wait, undefined, { signal: cancel.signal }).catch(error => {
          if (!cancel.signal.aborted) throw error;
        });
      }
      await backoff;
      if (cancel.signal.aborted) return;
      response = await route.fetch({ maxRedirects: 0 });
    }
    await route.fulfill({ response });
  });
}
