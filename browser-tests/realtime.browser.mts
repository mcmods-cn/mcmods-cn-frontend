import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIReply } from "./fixture.mts";

type ControlledSource = {
  send: (data: string) => void;
  closed: boolean;
  onerror: ((event: Event) => void) | null;
};
declare global {
  interface Window {
    __test023: { sources: ControlledSource[]; aborted: string[]; visibility: DocumentVisibilityState };
  }
}

const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });

// These are explicit transport substitutes, not copies of any React component.
// Every assertion runs against the production SiteShell and MessagesCenter.
async function controlEventSource(page: Page, uncooperativeConversation = "") {
  await page.addInitScript(({ uncooperativeConversation }) => {
    window.__test023 = { sources: [], aborted: [], visibility: "visible" };
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__test023.visibility });
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/api/v1/realtime/events")) {
        if (init?.credentials !== "include" || init.redirect !== "error") throw new Error("Unexpected SSE credentials");
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            const source: ControlledSource = {
              closed: false,
              send: raw => controller.enqueue(new TextEncoder().encode(raw)),
              onerror: () => { if (!source.closed) controller.error(new Error("Interrupted")); },
            };
            init.signal?.addEventListener("abort", () => {
              source.closed = true;
              controller.error(new DOMException("Aborted", "AbortError"));
            });
            window.__test023.sources.push(source);
            source.send(": connected\n\n");
          },
        });
        return Promise.resolve(new Response(body, { headers: { "Content-Type": "text/event-stream" } }));
      }
      if (uncooperativeConversation && url.includes(`/messages/conversations/${uncooperativeConversation}?`)) {
          init?.signal?.addEventListener("abort", () => window.__test023.aborted.push(url), { once: true });
          // Model an already-dispatched, uncooperative transport completing
          // after cancellation. The actual request-version guards must hold.
          const options = { ...init };
          delete options.signal;
          return nativeFetch(input, options);
        }
      return nativeFetch(input, init);
    };
  }, { uncooperativeConversation });
}

async function emit(page: Page, events: Array<{ id: string; type: string; data: unknown }>) {
  await page.evaluate(events => {
    const source = window.__test023.sources.findLast(source => !source.closed);
    if (!source) throw new Error("Expected a live React EventSource");
    for (const event of events) source.send("id: " + event.id + "\nevent: " + event.type + "\ndata: " + JSON.stringify(event.data) + "\n\n");
  }, events);
}

async function settledFrames(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

const timestamp = "2026-10-01T00:00:00Z";
const conversations = ["a", "b"].map(name => ({
  id: `conv-${name}`, partnerId: `partner-${name}`, username: `Partner ${name.toUpperCase()}`,
  avatarUrl: "", onlineStatus: "offline", lastMessage: "Preview only", unreadCount: 0, canMessage: true,
}));
const pageOf = (items: unknown[], limit = 100) => ({ items, limit, hasMore: false, nextCursor: "" });
const message = (id: string, conversationId: string, body: string) => ({ id, conversationId, body, senderId: "partner-b", recipientId: "test048u1", createdAt: timestamp });

test("TEST023 actual React clears A and its draft, aborts both A reads, and rejects late A pages after switching to B", { timeout: 30_000 }, async () => {
  let callsA = 0;
  const callsB: string[] = [];
  const requests: string[] = [];
  const lateA = Promise.withResolvers<APIReply>();
  const aStarted = Promise.withResolvers<void>();
  const olderA = Promise.withResolvers<APIReply>();
  const olderStarted = Promise.withResolvers<void>();
  const firstB = Promise.withResolvers<APIReply>();
  const browser = await fixture.page(({ path, method, url }) => {
    requests.push(`${method} ${url.pathname}${url.search}`);
    if (path === "/api/v1/notifications") return { data: pageOf([], 50) };
    if (path === "/api/v1/messages/conversations") return { data: pageOf(conversations, 30) };
    if (/^\/api\/v1\/users\/partner-[ab]\/profile$/.test(path)) return { data: { id: path.split("/")[4], canMessage: true } };
    if (/^\/api\/v1\/messages\/conversations\/conv-[ab]\/read$/.test(path) && method === "POST") return { data: { updated: 1, readAt: timestamp } };
    if (method === "PUT" && path.endsWith("/presence")) return { data: { online: true } };
    if (path.endsWith("/conv-a") && method === "GET") {
      callsA++;
      if (callsA === 1) return { data: { ...pageOf([message("a1", "conv-a", "A private body")]), hasMore: true, nextCursor: "older-a" } };
      if (url.searchParams.get("cursor") === "older-a") {
        olderStarted.resolve();
        return olderA.promise;
      }
      aStarted.resolve();
      return lateA.promise;
    }
    if (path.endsWith("/conv-b") && method === "GET") {
      callsB.push(url.search);
      return firstB.promise;
    }
  });
  const { page } = browser;
  if (process.env.MCMODS_BROWSER_TRACE) await page.context().tracing.start({ snapshots: true, sources: true });
  try {
    await controlEventSource(page, "conv-a");
    await page.goto(`${fixture.origin}/messages`);
    await page.getByRole("button", { name: "Private chats", exact: true }).click();
    await page.getByRole("button", { name: /Partner A/ }).click();
    await page.getByText("A private body", { exact: true }).waitFor();
    await page.getByPlaceholder("Write a private message").fill("A unsent draft");
    await page.getByRole("button", { name: "Load older messages", exact: true }).click();
    await olderStarted.promise;
    await emit(page, [{ id: "late-a", type: "message.created", data: { conversationId: "conv-a" } }]);
    await aStarted.promise;
    await page.getByRole("button", { name: /Partner B/ }).click();
    assert.equal(await page.getByText("A private body", { exact: true }).count(), 0);
    assert.equal(await page.getByPlaceholder("Write a private message").inputValue(), "");
    assert.equal(await page.evaluate(() => window.__test023.aborted.length), 2);
    const response = page.waitForResponse(response => response.url().includes("/conv-a?") && response.url().includes("after=a1"));
    const olderResponse = page.waitForResponse(response => response.url().includes("/conv-a?") && response.url().includes("cursor=older-a"));
    lateA.resolve({ data: pageOf([message("a2", "conv-a", "Late A secret must never show")]) });
    olderA.resolve({ data: pageOf([message("a0", "conv-a", "Older A body must never show")]) });
    await (await response).finished();
    await (await olderResponse).finished();
    await settledFrames(page);
    assert.equal(await page.getByText("Late A secret must never show", { exact: true }).count(), 0);
    assert.equal(await page.getByText("Older A body must never show", { exact: true }).count(), 0);
    firstB.resolve({ data: pageOf([message("b1", "conv-b", "B private body")]) });
    await page.getByText("B private body", { exact: true }).waitFor();
    assert.equal(await page.getByText("B private body", { exact: true }).count(), 1);
    assert.deepEqual(callsB, ["?limit=100"]);
    assert.equal(callsA, 3);
  } catch (error) {
    console.error("TEST023 failed conversation navigation diagnostic", { callsA, callsB, requests, url: page.url() });
    if (process.env.MCMODS_BROWSER_TRACE) await page.context().tracing.stop({ path: process.env.MCMODS_BROWSER_TRACE });
    throw error;
  } finally {
    lateA.resolve({ data: pageOf([]) });
    olderA.resolve({ data: pageOf([]) });
    firstB.resolve({ data: pageOf([]) });
    await browser.close();
  }
});

test("TEST023 actual shell and message center deduplicate echoes and refresh only the affected queries", { timeout: 30_000 }, async () => {
  const calls = { conversations: 0, b: 0, unread: 0, notifications: 0 };
  const browser = await fixture.page(({ path, method, url }) => {
    if (path === "/api/v1/me/unread-summary") { calls.unread++; return { data: { total: 0, notifications: 0 } }; }
    if (path === "/api/v1/notifications") { calls.notifications++; return { data: pageOf([], 50) }; }
    if (path === "/api/v1/messages/conversations") { calls.conversations++; return { data: pageOf(conversations, 30) }; }
    if (/^\/api\/v1\/users\/partner-[ab]\/profile$/.test(path)) return { data: { id: path.split("/")[4], canMessage: true } };
    if (/^\/api\/v1\/messages\/conversations\/conv-[ab]\/read$/.test(path) && method === "POST") return { data: { updated: 1, readAt: timestamp } };
    if (method === "PUT" && path.endsWith("/presence")) return { data: { online: true } };
    if (path.endsWith("/conv-b") && method === "GET") {
      calls.b++;
      // Already-read messages isolate event invalidation from the separate
      // visible-message receipt that refreshes both counts and conversations.
      const current = message(url.searchParams.has("after") ? "b2" : "b1", "conv-b", url.searchParams.has("after") ? "B realtime arrival" : "B initial message");
      return { data: pageOf([{ ...current, readAt: timestamp }]) };
    }
  });
  const { page } = browser;
  try {
    await controlEventSource(page);
    await page.goto(`${fixture.origin}/messages`);
    await page.getByRole("button", { name: "Private chats", exact: true }).click();
    await page.getByRole("button", { name: /Partner B/ }).click();
    await page.getByText("B initial message", { exact: true }).waitFor();
    await settledFrames(page);
    const before = { ...calls };
    await emit(page, Array.from({ length: 3 }, () => ({ id: "same-message-event", type: "message.created", data: { conversationId: "conv-b" } })));
    await page.getByText("B realtime arrival", { exact: true }).waitFor();
    await settledFrames(page);
    assert.deepEqual(calls, { ...before, b: before.b + 1, conversations: before.conversations + 1 });
    const refreshed = { ...calls };
    const unreadResponse = page.waitForResponse(response => response.url().includes("/me/unread-summary"));
    await emit(page, [{ id: "other-conversation-event", type: "message.created", data: { conversationId: "conv-a" } }]);
    await (await unreadResponse).finished();
    await settledFrames(page);
    assert.deepEqual(calls, { ...refreshed, unread: refreshed.unread + 1, conversations: refreshed.conversations + 1 });
  } finally { await browser.close(); }
});

test("TEST023 actual notification view loads one AI balance before any translation and shares unread refresh", { timeout: 30_000 }, async () => {
  const calls = { balance: 0, unread: 0, notifications: 0, translate: 0 };
  let ready = false;
  const browser = await fixture.page(({ path, method }) => {
    if (path === "/api/v1/me/unread-summary") { calls.unread++; return { data: { total: 0, notifications: 0 } }; }
    if (path === "/api/v1/messages/conversations") return { data: pageOf([], 30) };
    if (path === "/api/v1/notifications") {
      calls.notifications++;
      return { data: pageOf(ready ? [{ id: "n1", kind: "system", title: "A translatable notice", body: "Notice body", sourceLocale: "zh-CN", read: true, data: {}, actors: [], createdAt: timestamp, updatedAt: timestamp, translationAllowed: true }] : [], 50) };
    }
    if (path === "/api/v1/notifications/ai-balance") {
      calls.balance++;
      return { data: { usedTokens: 75, reservedTokens: 25, limitTokens: 1000, remainingTokens: 900, unlimited: false } };
    }
    if (method === "POST" && path.endsWith("/translate")) { calls.translate++; return { status: 500, error: "No translation was authorized by this test" }; }
  });
  const { page } = browser;
  try {
    await controlEventSource(page);
    const initialReads = ["/api/v1/me/unread-summary", "/api/v1/notifications"].map((path) =>
      page.waitForResponse((response) =>
        response.request().method() === "GET" && new URL(response.url()).pathname === path)
    );
    await page.goto(`${fixture.origin}/messages`);
    await Promise.all(initialReads.map(async (read) => (await read).finished()));
    await page.getByText("No notifications in this category.", { exact: true }).waitFor();
    await settledFrames(page);
    assert.equal(calls.balance, 0);
    const before = { ...calls };
    ready = true;
    await emit(page, [1, 2].map(() => ({ id: "same-notice-event", type: "notification.created", data: { kind: "system" } })));
    await page.getByText("Today's AI token balance", { exact: true }).waitFor();
    await page.getByText("900", { exact: true }).waitFor();
    await settledFrames(page);
    assert.deepEqual(calls, { balance: 1, unread: before.unread + 1, notifications: before.notifications + 1, translate: 0 });
    await emit(page, [{ id: "unrelated-notice-event", type: "notification.created", data: { kind: "review" } }]);
    await settledFrames(page);
    assert.equal(calls.balance, 1);
    assert.equal(calls.notifications, before.notifications + 1);
    assert.equal(calls.translate, 0);
  } finally { await browser.close(); }
});

test("reopening the realtime stream catches up the active conversation without an event replay", { timeout: 30_000 }, async () => {
  const calls = { unread: 0, conversations: 0, notifications: 0 };
  let offlineMessage = false;
  const browser = await fixture.page(({ path, method, url }) => {
    if (path === "/api/v1/me/unread-summary") {
      calls.unread++;
      return { data: { notifications: 0, messages: 0, total: 0 } };
    }
    if (path === "/api/v1/notifications") {
      calls.notifications++;
      return { data: pageOf([], 50) };
    }
    if (path === "/api/v1/messages/conversations") {
      calls.conversations++;
      return { data: pageOf(conversations, 30) };
    }
    if (/^\/api\/v1\/users\/partner-[ab]\/profile$/.test(path)) return { data: { id: path.split("/")[4], canMessage: true } };
    if (/^\/api\/v1\/messages\/conversations\/conv-[ab]\/read$/.test(path) && method === "POST") return { data: { updated: 1, readAt: timestamp } };
    if (method === "PUT" && path.endsWith("/presence")) return { data: { online: true } };
    if (method === "GET" && path.endsWith("/conv-a")) {
      const after = url.searchParams.get("after");
      if (after) return { data: pageOf(offlineMessage && after === "a1" ? [message("a2", "conv-a", "Arrived while disconnected")] : []) };
      return { data: pageOf([message("a1", "conv-a", "Before disconnect")]) };
    }
  });
  const { page } = browser;
  try {
    await controlEventSource(page);
    await page.goto(`${fixture.origin}/messages`);
    await page.getByRole("button", { name: "Private chats", exact: true }).click();
    await page.getByRole("button", { name: /Partner A/ }).click();
    await page.getByText("Before disconnect", { exact: true }).waitFor();
    const before = { ...calls };
    await page.evaluate(() => window.__test023.sources[0].onerror?.(new Event("error")));
    offlineMessage = true;
    await page.waitForFunction(() => window.__test023.sources.length === 2);
    await page.getByText("Arrived while disconnected", { exact: true }).waitFor({ timeout: 3_000 });
    assert.ok(calls.notifications > before.notifications && calls.conversations > before.conversations && calls.unread > before.unread);
    await page.evaluate(() => window.__test023.sources[0].onerror?.(new Event("error")));
    assert.equal(await page.evaluate(() => window.__test023.sources[1].closed), false);
  } finally { await browser.close(); }
});

test("TEST023 actual realtime lifecycle closes on error/hidden/logout and cancels delayed reconnect", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/notifications") return { data: pageOf([], 50) };
    if (path === "/api/v1/messages/conversations") return { data: pageOf([], 30) };
  });
  const { page } = browser;
  try {
    await page.clock.install();
    await controlEventSource(page);
    await page.goto(`${fixture.origin}/messages`);
    await page.getByText("No notifications in this category.", { exact: true }).waitFor();
    await page.waitForFunction(() => window.__test023.sources.length === 1);
    await page.evaluate(() => window.__test023.sources[0].onerror?.(new Event("error")));
    await page.waitForFunction(() => window.__test023.sources[0].closed);
    await page.clock.fastForward(2100);
    await page.waitForFunction(() => window.__test023.sources.length === 2);
    await page.evaluate(() => { window.__test023.visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); });
    assert.equal(await page.evaluate(() => window.__test023.sources.every(source => source.closed)), true);
    await page.evaluate(() => { window.__test023.visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
    await page.waitForFunction(() => window.__test023.sources.length === 3);
    await page.evaluate(() => {
      window.__test023.sources[2].onerror?.(new Event("error"));
      window.dispatchEvent(new Event("mcmods-auth-expired"));
    });
    await page.getByText("Log in to view the message center.", { exact: true }).waitFor();
    await page.clock.fastForward(30_000);
    assert.equal(await page.evaluate(() => window.__test023.sources.length), 3);
    assert.equal(await page.evaluate(() => window.__test023.sources.every(source => source.closed)), true);
  } finally { await browser.close(); }
});

test("reselecting the current notification category keeps its loaded rows", { timeout: 30_000 }, async () => {
  let reads = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/notifications") {
      reads++;
      return { data: pageOf([{ id: "n1", kind: "system", title: "Synthetic system notice", body: "Notice body", sourceLocale: "en-US", read: true, data: {}, actors: [], createdAt: timestamp, updatedAt: timestamp, translationAllowed: false }], 50) };
    }
    if (path === "/api/v1/messages/conversations") return { data: pageOf([], 30) };
  });
  try {
    const { page } = browser;
    await controlEventSource(page);
    await page.goto(`${fixture.origin}/messages`);
    const notice = page.getByRole("heading", { name: "Synthetic system notice", exact: true });
    await notice.waitFor();
    await page.getByRole("button", { name: "System", exact: true }).click();
    await settledFrames(page);
    assert.equal(await notice.count(), 1);
    assert.equal(reads, 1);
  } finally { await browser.close(); }
});

test("an acknowledged reply does not skip an earlier unread message or disturb history", { timeout: 30_000 }, async () => {
  const earlier = message("b0", "conv-b", "Older chat history");
  const loaded = message("b1", "conv-b", "First loaded message");
  const incoming = message("b2", "conv-b", "Earlier incoming message");
  const outgoing = { ...message("b3", "conv-b", "My acknowledged reply"), senderId: "test048u1", recipientId: "partner-b" };
  const firstRead = Promise.withResolvers<string>();
  const olderStarted = Promise.withResolvers<void>();
  const releaseOlder = Promise.withResolvers<void>();
  let writes = 0;
  const browser = await fixture.page(async ({ path, method, url, body }) => {
    if (path === "/api/v1/notifications") return { data: pageOf([], 50) };
    if (path === "/api/v1/messages/conversations") return { data: pageOf(conversations, 30) };
    if (method === "PUT" && path.endsWith("/presence")) return { data: { active: true } };
    if (path === "/api/v1/users/partner-b/profile") return { data: { id: "partner-b", canMessage: true } };
    if (path.endsWith("/conv-b/read")) return { data: { updated: 1, readAt: timestamp } };
    if (!path.endsWith("/conv-b")) return;
    if (method === "POST") {
      writes++;
      assert.equal(JSON.parse(body).body, outgoing.body);
      return { status: 201, data: { message: outgoing } };
    }
    if (url.searchParams.has("cursor")) {
      assert.equal(url.searchParams.get("cursor"), "older-history");
      olderStarted.resolve();
      await releaseOlder.promise;
      return { data: pageOf([earlier]) };
    }
    const anchor = url.searchParams.get("after");
    if (!anchor) return { data: { ...pageOf([loaded]), hasMore: true, nextCursor: "older-history" } };
    firstRead.resolve(anchor);
    return { data: pageOf(anchor === loaded.id ? [incoming, outgoing] : []) };
  });
  try {
    const { page } = browser;
    await controlEventSource(page);
    await page.goto(`${fixture.origin}/messages`);
    await page.getByRole("button", { name: "Private chats", exact: true }).click();
    await page.getByRole("button", { name: /Partner B/ }).click();
    await page.getByText(loaded.body, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Load older messages", exact: true }).click();
    await olderStarted.promise;
    await page.getByPlaceholder("Write a private message").fill(outgoing.body);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText(outgoing.body, { exact: true }).waitFor();
    await emit(page, [{ id: "incoming-before-acknowledgement", type: "message.created", data: { conversationId: "conv-b" } }]);
    assert.equal(await firstRead.promise, loaded.id);
    await page.getByText(incoming.body, { exact: true }).waitFor();
    releaseOlder.resolve();
    await page.getByText(earlier.body, { exact: true }).waitFor();
    assert.deepEqual(await page.getByText(/^(Older chat history|First loaded message|Earlier incoming message|My acknowledged reply)$/).allTextContents(), [earlier.body, loaded.body, incoming.body, outgoing.body]);
    assert.equal(writes, 1);
  } finally { releaseOlder.resolve(); await browser.close(); }
});

test("comment heartbeats keep SSE open but cannot suppress the quiet-period reconciliation", { timeout: 25000 }, async () => {
  let unread = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/me/unread-summary") { unread++; return { data: { total: 0 } }; }
    if (path === "/api/v1/notifications" || path === "/api/v1/messages/conversations") return { data: pageOf([]) };
  });
  try {
    const { page } = browser;
    await page.clock.install();
    await controlEventSource(page);
    await page.goto(fixture.origin + "/messages");
    await page.getByText("No notifications in this category.", { exact: true }).waitFor();
    await page.waitForFunction(() => window.__test023.sources.length === 1);
    for (let i = 0; i < 4; i++) {
      await page.clock.fastForward(20000);
      await page.evaluate(() => window.__test023.sources[0].send(": heartbeat\n\n"));
    }
    const before = unread;
    const response = page.waitForResponse(r => r.url().endsWith("/me/unread-summary"));
    await page.clock.fastForward(11000);
    await response;
    assert.ok(unread > before);
    assert.equal(await page.evaluate(() => window.__test023.sources.length), 1);
  } finally { await browser.close(); }
});

test("SSE observes admission Retry-After, keeps the session and grows backoff across short opens", { timeout: 30000 }, async () => {
  let connections = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/notifications" || path === "/api/v1/messages/conversations") return { data: pageOf([]) };
    if (path === "/api/v1/realtime/events") {
      connections++;
      if (connections === 1) return { status: 503, code: "rate_limit_unavailable", error: "unavailable", retryAfter: 1,
        headers: { "Access-Control-Expose-Headers": "Retry-After", "Retry-After": "10" } };
      if (connections === 2) return { status: 429, code: "REALTIME_CONNECTION_LIMIT", error: "limited", retryAfter: 7 };
      return { contentType: "text/event-stream", bytes: new TextEncoder().encode(": connected\n\n") };
    }
  });
  try {
    const { page } = browser;
    await page.clock.install();
    const next = () => page.waitForResponse(r => r.url().endsWith("/realtime/events") && r.request().method() === "GET", { timeout: 4000 });
    const first = next();
    await page.goto(fixture.origin + "/messages");
    assert.equal((await first).status(), 503);
    await page.getByText("No notifications in this category.", { exact: true }).waitFor();
    for (const [count, minimum, extra] of [[1, 9000, 2500], [2, 6000, 3200], [3, 3000, 5300]]) {
      await page.clock.runFor(80);
      await page.clock.fastForward(minimum);
      await page.clock.runFor(80);
      assert.equal(connections, count);
      const further = next();
      await page.clock.fastForward(extra);
      assert.equal((await further).status(), count === 1 ? 429 : 200);
    }
    assert.ok(await page.getByText("No notifications in this category.", { exact: true }).isVisible());
  } finally { await browser.close(); }
});

test("Only repeated visible, online failures show a notice, and recovery or suspension clears it", async () => {
  const { page, close } = await fixture.page(({ path }) => {
    if (path.endsWith("/notifications") || path.endsWith("/messages/conversations")) return { data: pageOf([]) };
  });
  try {
    await page.clock.install();
    await controlEventSource(page);
    await page.addInitScript(() => {
      const send = window.fetch.bind(window);
      const state = { attempts: 0, online: true };
      Object.assign(window, { retryTest: state });
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => state.online });
      window.fetch = (input, init) => {
        if (String(input).endsWith("/realtime/events") && ++state.attempts <= 5)
          return Promise.resolve(new Response("{}", { status: 503, headers: { "Retry-After": "1" } }));
        return send(input, init);
      };
    });
    await page.goto(fixture.origin + "/messages");
    await page.getByText("No notifications in this category.", { exact: true }).waitFor();
    const notice = page.getByText("Reconnecting to live updates…", { exact: true });
    const attempts = () => page.evaluate(() => Reflect.get(window, "retryTest").attempts);
    assert.equal(await attempts(), 1);
    assert.equal(await notice.count(), 0);
    for (const delay of [2100, 4100, 8100, 16100]) {
      await page.clock.fastForward(delay);
      if (delay < 16100) assert.equal(await notice.count(), 0);
    }
    await notice.waitFor();
    assert.equal(await attempts(), 5);
    await page.clock.fastForward(30100);
    await notice.waitFor({ state: "detached" });
    assert.equal(await attempts(), 6);
    await page.evaluate(() => {
      Reflect.get(window, "retryTest").online = false;
      window.dispatchEvent(new Event("offline"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.clock.fastForward(120000);
    assert.equal(await attempts(), 6);
    assert(await page.evaluate(() => window.__test023.sources.every(source => source.closed)));
    await page.evaluate(() => {
      Reflect.get(window, "retryTest").online = true;
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("pageshow"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForFunction(() => window.__test023.sources.length === 2);
    assert.equal(await attempts(), 7);
    assert.equal(await notice.count(), 0);
    assert.equal(await page.evaluate(() => window.__test023.sources.filter(source => !source.closed).length), 1);
  } finally { await close(); }
});
