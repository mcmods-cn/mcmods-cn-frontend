import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

type User = { id: string; username: string; email: string; roleCodes: string[]; permissionRules: Array<{ code: string; priority: number; allow: boolean }>; permissionVersion: number; rbacVersion: number; projectAclVersion?: number };
const user = (id: string): User => ({ id, username: id, email: "synthetic@example.test", roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 });
const marker = (session: string) => createHash("sha256").update(session).digest("base64url");
const response = (data: User, sessionMarker = marker(data.id)) => Response.json({ data: { ...data, sessionMarker } });
const isLogout = (url: string) => url.endsWith("/auth/logout") || url.endsWith("/auth/logout/if-current");

// Exercise the real auth module with only the HTTP boundary replaced. The
// bootstrap export exists in this in-memory test module, never in the app API.
async function fixture(logout = async () => new Response(JSON.stringify({ data: { ok: true } })), storage = new Map<string, string>()) {
  const pending: Array<(value: Response) => void> = [];
  const harnessKey = `mcmods-auth-test-${crypto.randomUUID()}`;
  const states: Array<{ value: { ready: boolean; generation: number; loginRevision: number; token: string; user: User | null; permissionsStale?: boolean; logoutStatus?: string } }> = [];
  const effects: Array<() => void | (() => void)> = [];
  const requests: string[] = [];
  const headers: Headers[] = [];
  const writes: { url: string; options?: RequestInit }[] = [];
  const harness = { states, effects, renderedToken: "", fetch: (url: string, options?: RequestInit) => {
    requests.push(url);
    headers.push(new Headers(options?.headers));
    if (!isLogout(url)) return new Promise<Response>((resolve) => pending.push(resolve));
    writes.push({ url, options });
    return logout();
  } };
  Reflect.set(globalThis, harnessKey, harness);
  const backendStatusURL = `data:text/javascript;base64,${Buffer.from("export const reportBackendAvailability=()=>{};").toString("base64")}`;
  const apiSource = ts.transpileModule((await readFile(new URL("./api.ts", import.meta.url), "utf8"))
    .replace('from "./backend-status"', `from ${JSON.stringify(backendStatusURL)}`)
    .replaceAll('from "./browser-storage.mts"', `from ${JSON.stringify(new URL("./browser-storage.mts", import.meta.url).href)}`)
    .replaceAll('from "./api-error.mts"', `from ${JSON.stringify(new URL("./api-error.mts", import.meta.url).href)}`)
    .replaceAll('from "./deployment-env.mts"', `from ${JSON.stringify(new URL("./deployment-env.mts", import.meta.url).href)}`)
    .replace('fetcher: typeof fetch = fetch', `fetcher: typeof fetch = globalThis[${JSON.stringify(harnessKey)}].fetch`),
    { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;

  const apiURL = `data:text/javascript;base64,${Buffer.from(apiSource).toString("base64")}`;
  const api = await import(apiURL) as { API_BASE_URL: string; backendFetch: (path: string, options?: RequestInit & { protectedSession?: boolean }) => Promise<Response>; apiRequest: (path: string, options?: RequestInit) => Promise<unknown> };
  const reactSource = `const harness=globalThis[${JSON.stringify(harnessKey)}];export function useState(initial){const rendered=harness.renderedToken ? {...initial,token:harness.renderedToken} : initial;const state={value:rendered};harness.states.push(state);return [rendered,(next)=>{state.value=next;}];}export function useEffect(effect){harness.effects.push(effect);}`;
  const reactURL = `data:text/javascript;base64,${Buffer.from(reactSource).toString("base64")}`;
  const source = (await readFile(new URL("./auth.ts", import.meta.url), "utf8"))
    .replace('from "react"', `from ${JSON.stringify(reactURL)}`)
    .replace('from "./browser-storage.mts"', `from ${JSON.stringify(new URL('./browser-storage.mts', import.meta.url).href)}`)
    .replace('from "./api-error.mts"', `from ${JSON.stringify(new URL('./api-error.mts', import.meta.url).href)}`)
    .replace('from "./realtime-query-cache.mts"', `from ${JSON.stringify(new URL('./realtime-query-cache.mts', import.meta.url).href)}`)
    .replace('from "./session-activity.mts"', `from ${JSON.stringify(new URL('./session-activity.mts', import.meta.url).href)}`)
    .replace('from "./authentication-mutation.mts"', `from ${JSON.stringify(new URL('./authentication-mutation.mts', import.meta.url).href)}`)
    .replace('from "./api"', `from ${JSON.stringify(apiURL)}`) + "\nexport { bootstrapAuth };";
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const auth = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`) as {
    canAccessReviewQueue: (actor: User | null) => boolean;
    canCreateMod: (actor: User | null) => boolean;
    canCreateProject: (actor: User | null, kind: string) => boolean;
    retryAuthentication: () => Promise<User | null>;
    bootstrapAuth: (force?: boolean) => Promise<User | null>;
    useAuthSnapshot: () => { ready: boolean; token: string; user: User | null };
    clearAuth: () => Promise<boolean>;
    signOutCurrentBrowserSession: () => Promise<boolean>;
    acceptOAuthSession: (isCurrent: () => boolean) => Promise<User | null>;
    continueVerifiedLogin(token: string, initial: { signal: AbortSignal }): Promise<{ isCurrent(): boolean }>;
    captureAuthenticatedSession: (token: string, subject: string) => { signal: AbortSignal; isCurrent(): boolean };
    updateAuthProfile: (previous: { isCurrent(): boolean }, fields: { username: string }) => void;
    saveAuth: (value: { user: User; token?: string; sessionMarker?: string }) => void;
  };
  const fakeWindow = new EventTarget();
  Object.assign(fakeWindow, { atob, clearTimeout, setTimeout, localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) } });
  const oldFetch = globalThis.fetch;
  Reflect.set(globalThis, "fetch", harness.fetch);
  const oldWindow = Reflect.get(globalThis, "window");
  Reflect.set(globalThis, "window", fakeWindow);
  return { auth, api, pending, fakeWindow, states, storage, requests, headers, writes, mount(count: number, renderedToken = "") {
    harness.renderedToken = renderedToken;
    for (let index = 0; index < count; index++) auth.useAuthSnapshot();
    const cleanup = effects.splice(0).map((effect) => effect());
    return () => { for (const dispose of cleanup) dispose?.(); };
  }, cleanup() { globalThis.fetch = oldFetch; Reflect.deleteProperty(globalThis, harnessKey); if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window"); else Reflect.set(globalThis, "window", oldWindow); } };
}

test("a credential-free bootstrap is a ready guest and a late guest response cannot clear a new login", async () => {
  const f = await fixture();
  const unmount = f.mount(1);
  try {
    assert(f.requests[0].endsWith("/auth/me?optional=1"));
    f.pending.shift()!(new Response(null, { status: 204 }));
    assert.equal(await f.auth.bootstrapAuth(), null);
    const snapshot = f.states[0].value;
    assert(snapshot.ready && !snapshot.user && !snapshot.token);
    const old = f.auth.bootstrapAuth(true);
    f.auth.saveAuth({ user: user("new") });
    f.pending.shift()!(new Response(null, { status: 204 }));
    await old;
    assert.equal(f.states[0].value.user?.id, "new");
  } finally { unmount(); f.cleanup(); }
});

test("a pending me response cannot restore the user after logout", async () => {
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: user("old"), sessionMarker: marker("first-login") });
    const old = f.auth.bootstrapAuth(true);
    const logout = f.auth.clearAuth();
    assert.equal(await f.auth.bootstrapAuth(true), null);
    f.pending.shift()!(response(user("old")));
    assert.equal(await old, null);
    assert.equal(await logout, true);
    const current = f.auth.bootstrapAuth();
    assert.equal(f.pending.length, 1, "logout must leave no cached authenticated user");
    f.pending.shift()!(new Response("{}", { status: 401 }));
    assert.equal(await current, null);
  } finally { f.cleanup(); }
});

test("an old bootstrap cannot overwrite a new login", async () => {
  const f = await fixture();
  try {
    const old = f.auth.bootstrapAuth();
    f.auth.saveAuth({ user: user("new") });
    f.pending.shift()!(response(user("old")));
    assert.equal(await old, null);
    assert.equal((await f.auth.bootstrapAuth())?.id, "new");
  } finally { f.cleanup(); }
});

test("an obsolete request finalizer cannot clear the current in-flight request", async () => {
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: user("old"), sessionMarker: marker("first-login") });
    const old = f.auth.bootstrapAuth(true);
    assert.equal(await f.auth.clearAuth(), true);
    const current = f.auth.bootstrapAuth();
    f.pending.shift()!(response(user("old")));
    await old;
    const duplicate = f.auth.bootstrapAuth();
    assert.equal(f.pending.length, 1, "current bootstrap remains deduplicated");
    f.pending.shift()!(response(user("current")));
    assert.equal((await current)?.id, "current");
    assert.equal((await duplicate)?.id, "current");
  } finally { f.cleanup(); }
});


test("one cross-tab login invalidates once and publishes the new actor to every hook", async () => {
  const f = await fixture();
  const unmount = f.mount(3);
  try {
    assert.equal(f.pending.length, 1, "initial bootstrap is shared by all consumers");
    f.pending.shift()!(response(user("old-actor")));
    await f.auth.bootstrapAuth();
    await Promise.resolve();
    assert.deepEqual(f.states.map((state) => state.value.user?.id), ["old-actor", "old-actor", "old-actor"]);
    const event = new Event("storage");
    Object.assign(event, { key: "mcmods-auth-sync", newValue: "login:new-actor" });
    f.fakeWindow.dispatchEvent(event);
    assert.equal(f.pending.length, 1, "one storage event must create one shared authentication request");
    assert(f.states.every((state) => state.value.user === null), "old actor is removed before the new read");
    f.pending.shift()!(response(user("new-actor")));
    await f.auth.bootstrapAuth();
    await Promise.resolve();
    assert.deepEqual(f.states.map((state) => state.value.user?.id), ["new-actor", "new-actor", "new-actor"]);
  } finally { unmount(); f.cleanup(); }
});

test("local logout publishes an empty session without bootstrapping the old cookie", async () => {
  const f = await fixture();
  const unmount = f.mount(2);
  try {
    f.pending.shift()!(response(user("old-actor")));
    await f.auth.bootstrapAuth();
    const logout = f.auth.clearAuth();
    assert.equal(f.pending.length, 0, "logout must not issue me before the logout response clears the cookie");
    assert(f.states.every((state) => state.value.ready && state.value.user === null && state.value.token === ""));
    assert.equal(await logout, true);
  } finally { unmount(); f.cleanup(); }
});

for (const invalidHeader of [false, true]) {
  test(`a late ${invalidHeader ? "invalid header" : "401"} from the old session cannot clear a new login`, async () => {
    const f = await fixture();
    const unmount = f.mount(1);
    try {
      f.auth.saveAuth({ user: user("new-session") });
      f.pending.shift()!(new Response("{}", { status: invalidHeader ? 200 : 401, headers: invalidHeader ? { "x-mcmods-auth-state": "invalid" } : {} }));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(f.states.at(-1)!.value.user?.id, "new-session");
    } finally { unmount(); f.cleanup(); }
  });
}

test("current invalid headers still expire the session", async () => {
  const f = await fixture();
  const unmount = f.mount(1);
  try {
    f.pending.shift()!(response(user("current")));
    await f.auth.bootstrapAuth();
    const current = f.auth.bootstrapAuth(true);
    f.pending.shift()!(new Response("{}", { headers: { "x-mcmods-auth-state": "invalid" } }));
    await current;
    assert.equal(f.states.at(-1)!.value.user, null);
  } finally { unmount(); f.cleanup(); }
});

for (const signedIn of [false, true]) {
  test(`repeated invalid cookie responses settle on one guest snapshot after ${signedIn ? "revocation" : "a guest bootstrap"}`, async () => {
    const f = await fixture();
    const unmount = f.mount(2);
    try {
      f.pending.shift()!(signedIn ? response(user("current")) : new Response(null, { status: 401 }));
      await f.auth.bootstrapAuth();
      const initial = f.states[0].value;
      const session = f.auth.captureAuthenticatedSession(initial.token, "current");
      assert.equal(session.isCurrent(), signedIn);

      const readPublicPage = async (path: string) => {
        const page = f.api.apiRequest(path);
        const data = { items: [], hasMore: false, nextCursor: "" };
        f.pending.shift()!(Response.json({ data }, { headers: { "X-MCMods-Auth-State": "invalid" } }));
        assert.deepEqual(await page, data);
      };
      await readPublicPage("/api/v1/community/posts?kind=tutorial");
      const guest = f.states[0].value;
      assert.ok(guest.ready && !guest.user && !guest.token);
      assert.equal(session.signal.aborted, signedIn);
      assert.equal(guest.generation, initial.generation + Number(signedIn));
      assert.equal(guest.loginRevision, initial.loginRevision + Number(signedIn));
      await readPublicPage("/api/v1/servers");
      const protectedRead = f.api.apiRequest("/api/v1/me/unread-summary");
      f.pending.shift()!(new Response(null, { status: 401 }));
      await assert.rejects(protectedRead, { status: 401 });
      for (const state of f.states) assert.equal(state.value, guest, "no repeated publication to subscribers");
      assert.equal(f.requests.filter(url => url.endsWith("/auth/me?optional=1")).length, 1);
    } finally { unmount(); f.cleanup(); }
  });
}

test("a transient 429 exposes recovery and retries only the identity read", async () => {
  const f = await fixture();
  const unmount = f.mount(1);
  try {
    f.pending.shift()!(new Response("{}", { status: 429, headers: { "retry-after": "0" } }));
    await f.auth.bootstrapAuth();
    assert.equal((f.states.at(-1)!.value as { error?: string }).error, "429");
    assert.equal(f.states.at(-1)!.value.ready, false, "uncertain identity must not become an authenticated guest conclusion");
    assert.equal(f.pending.length, 0, "no automatic retry loop");
    const retry = f.auth.retryAuthentication();
    assert.equal(f.pending.length, 1);
    f.pending.shift()!(response(user("recovered")));
    await retry;
    assert.equal(f.states.at(-1)!.value.user?.id, "recovered");
  } finally { unmount(); f.cleanup(); }
});

test("only a rejected OAuth link password keeps the verified session, never an expired session or an unbind 401", async () => {
  for (const [path, code, invalid, keep] of [
    ["/api/v1/auth/oauth/google/link", "INVALID_CREDENTIALS", false, true],
    ["/api/v1/auth/oauth/google/link", "INVALID_CREDENTIALS", true, false],
    ["/api/v1/auth/oauth/google/link", "OAUTH_SESSION", false, false],
    ["/api/v1/users/me/oauth-identities/google", "INVALID_CREDENTIALS", false, false],
  ] as const) {
    const f = await fixture();
    const unmount = f.mount(1);
    try {
      f.pending.shift()!(response(user("existing")));
      await f.auth.bootstrapAuth();
      const attempt = f.api.apiRequest(path, { method: path.endsWith("/link") ? "POST" : "DELETE" });
      f.pending.shift()!(Response.json({ code, error: "Rejected" }, {
        status: 401, headers: invalid ? { "x-mcmods-auth-state": "invalid" } : {},
      }));
      await assert.rejects(attempt, { status: 401, code });
      assert.equal(f.states.at(-1)!.value.user?.id, keep ? "existing" : undefined);
    } finally { unmount(); f.cleanup(); }
  }
});

for (const path of ["/api/v1/auth/login", "/api/v1/auth/email-login", "/api/v1/auth/register"]) {
  test(`invalid submitted credentials at ${path} preserve a current valid identity`, async () => {
    const f = await fixture();
    const unmount = f.mount(1);
    try {
      f.pending.shift()!(response(user("valid-B")));
      await f.auth.bootstrapAuth();
      const attempt = f.api.apiRequest(path, { method: "POST", body: JSON.stringify({ account: "invalid-submission" }) });
      f.pending.shift()!(new Response(JSON.stringify({ error: "Invalid submitted credentials" }), { status: 401 }));
      await assert.rejects(attempt, { status: 401 });
      assert.equal(f.states.at(-1)!.value.user?.id, "valid-B");
      assert.equal((await f.auth.bootstrapAuth())?.id, "valid-B");
    } finally { unmount(); f.cleanup(); }
  });
}

for (const invalidHeader of [false, true]) {
  test(`a genuinely current ${invalidHeader ? "invalid header on credential submission" : "protected 401"} still expires the identity`, async () => {
    const f = await fixture();
    const unmount = f.mount(1);
    try {
      f.pending.shift()!(response(user("revoked-B")));
      await f.auth.bootstrapAuth();
      const attempt = f.api.apiRequest(invalidHeader ? "/api/v1/auth/login" : "/api/v1/notifications", { method: invalidHeader ? "POST" : "GET" });
      f.pending.shift()!(new Response(JSON.stringify({ error: "Current session invalid" }), { status: 401, headers: invalidHeader ? { "x-mcmods-auth-state": "invalid" } : {} }));
      await assert.rejects(attempt, { status: 401 });
      assert.equal(f.states.at(-1)!.value.user, null);
    } finally { unmount(); f.cleanup(); }
  });
}
for (const sample of [
  { configured: "https://api.example.test/", normalized: "https://api.example.test" },
  { configured: "https://api.example.test/v1/", normalized: "https://api.example.test/v1" },
  { configured: "HTTPS://API.example.test:443/v1/", normalized: "https://api.example.test/v1" },
]) {
  test(`the real API module preserves supported public base normalization: ${sample.configured}`, async () => {
    const previous = process.env.NEXT_PUBLIC_API_BASE_URL;
    process.env.NEXT_PUBLIC_API_BASE_URL = sample.configured;
    const f = await fixture();
    try {
      assert.equal(f.api.API_BASE_URL, sample.normalized);
      const attempt = f.api.apiRequest("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ account: "synthetic" }) });
      assert.equal(f.requests.at(-1), sample.normalized + "/api/v1/auth/login");
      f.pending.shift()!(response(user("normalized-B")));
      await attempt;
    } finally {
      f.cleanup();
      if (previous === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
      else process.env.NEXT_PUBLIC_API_BASE_URL = previous;
    }
  });
}

const logoutFailure = (committed: boolean) => Response.json(committed
  ? { code: "SECURITY_VERSION_REFRESH_FAILED", details: { committed: true, operation: "logout" } }
  : { error: "Session storage unavailable" }, { status: 503 });

for (const committed of [false, true]) {
  test(`unconfirmed sign-out survives reload and retries the logout endpoint (committed=${committed})`, async () => {
    const storage = new Map<string, string>();
    const f = await fixture(async () => logoutFailure(committed), storage);
    const unmount = f.mount(1);
    try {
      f.pending.shift()!(response(user("A")));
      await f.auth.bootstrapAuth();
    const previous = f.auth.captureAuthenticatedSession("cookie-session", "A");
      const attempt = f.auth.clearAuth();
      assert.equal(f.auth.clearAuth(), attempt, "repeated clicks share the in-flight write");
      assert.equal(f.states[0].value.logoutStatus, "pending");
      assert.equal(await attempt, false);
      f.auth.updateAuthProfile(previous, { username: "Late profile save" });
      assert.equal(await f.auth.retryAuthentication(), null, "permission refresh must not reuse the old cookie");
      assert.equal(f.states[0].value.logoutStatus, committed ? "revoked" : "retry");
      assert.equal(f.states[0].value.user, null);
      assert.equal(f.requests.filter(isLogout).length, 1);
    } finally { unmount(); f.cleanup(); }
    const fresh = await fixture(async () => committed ? new Response("{}", { status: 401 }) : Response.json({ data: { ok: true } }), storage);
    const dispose = fresh.mount(1);
    try {
      assert.equal(fresh.states[0].value.logoutStatus, committed ? "revoked" : "retry");
      assert.equal(fresh.requests.length, 0, "reload must not bootstrap the cookie while logout is unresolved");
      assert.equal(await fresh.auth.clearAuth(), true);
      assert.equal(fresh.states[0].value.logoutStatus, undefined);
      assert.equal(fresh.states[0].value.user, null);
      assert.equal(fresh.requests.length, 1);
      assert.equal(new URL(fresh.writes[0].url).pathname, "/api/v1/auth/logout/if-current");
      assert.deepEqual(JSON.parse(String(fresh.writes[0].options?.body)), { sessionMarker: marker("A") });
      assert.match(storage.get("mcmods-auth-sync")!, /^logout:/);
    } finally { dispose(); fresh.cleanup(); }
  });
}

test("a retry for the previous actor cannot send a write after another tab published a newer login", async () => {
  const f = await fixture(async () => logoutFailure(false));
  try {
    f.auth.saveAuth({ user: user("A"), sessionMarker: marker("first-login") });
    await f.auth.bootstrapAuth();
    const previous = f.auth.captureAuthenticatedSession("cookie-session", "A");
    assert.equal(await f.auth.clearAuth(), false);
    f.storage.set("mcmods-auth-sync", "login:newer"); // storage event still queued in this tab
    assert.equal(await f.auth.clearAuth(), false);
    assert.equal(f.requests.filter(isLogout).length, 1);
    f.auth.saveAuth({ user: user("B") });
    f.auth.updateAuthProfile(previous, { username: "Old actor" });
    assert.equal((await f.auth.bootstrapAuth())?.id, "B");
  } finally { f.cleanup(); }
});

test("a superseded sign-out never publishes over a newer session", async () => {
  const entered = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<Response>();
  const f = await fixture(async () => { entered.resolve(); return reply.promise; });
  try {
    f.auth.saveAuth({ user: user("A"), sessionMarker: marker("first-login") });
    const attempt = f.auth.clearAuth();
    await entered.promise;
    f.auth.saveAuth({ user: user("B") });
    const newerHint = f.storage.get("mcmods-auth-sync");
    reply.resolve(Response.json({ data: { ok: true } }));
    assert.equal(await attempt, false);
    assert.equal(f.storage.get("mcmods-auth-sync"), newerHint);
    assert.equal((await f.auth.bootstrapAuth())?.id, "B");
  } finally { f.cleanup(); }
});

test("an expired bearer only dismisses its own local identity and never sends a logout write", async () => {
  const token = `test.${Buffer.from(JSON.stringify({ exp: 1 })).toString("base64url")}.test`;
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: user("A"), token });
    f.mount(1, token)();
    assert.equal(f.states[0].value.user, null);
    assert.equal(f.states[0].value.logoutStatus, undefined);
    f.auth.saveAuth({ user: user("B") });
    f.mount(1, token)(); // A timer from A fires after B signed in.
    assert.equal((await f.auth.bootstrapAuth())?.id, "B");
    assert.equal(f.requests.length, 0);
  } finally { f.cleanup(); }
});

test("a new tab cannot confirm a legacy bearer sign-out by sending an unrelated cookie", async () => {
  const storage = new Map([["mcmods-auth-sync", "logout-pending:bearer:synthetic"]]);
  const f = await fixture(undefined, storage);
  const unmount = f.mount(1);
  try {
    assert.equal(await f.auth.clearAuth(), false);
    assert.equal(f.states[0].value.logoutStatus, "source");
    assert.equal(f.requests.length, 0);
  } finally { unmount(); f.cleanup(); }
});

test("OAuth cookie confirmation cannot publish an older callback after sign-out or a subsequent login", async () => {
  const f = await fixture(async () => logoutFailure(false));
  try {
    const accepted = f.auth.acceptOAuthSession(() => true);
    f.pending.shift()!(response(user("A")));
    assert.equal((await accepted)?.id, "A", "a genuine current callback publishes its actor");
    const interrupted = f.auth.acceptOAuthSession(() => true);
    const oldCookieReply = f.pending.shift()!;
    await f.auth.clearAuth();
    oldCookieReply(response(user("A")));
    assert.equal(await interrupted, null);
    const reads = f.requests.length;
    assert.equal(await f.auth.acceptOAuthSession(() => true), null, "re-opening the callback URL must not restore A");
    assert.equal(f.requests.length, reads);
    f.auth.saveAuth({ user: user("B") });
    assert.equal((await f.auth.bootstrapAuth())?.id, "B", "an explicit new credential write may succeed");
    const stale = f.auth.acceptOAuthSession(() => true);
    f.storage.set("mcmods-auth-sync", "login:newer");
    f.pending.shift()!(response(user("old")));
    assert.equal(await stale, null);
    assert.equal((await f.auth.bootstrapAuth())?.id, "B");
  } finally { f.cleanup(); }
});

for (const account of ["A", "B"]) {
  test(`a different session for account ${account} survives a stale client's conditional logout`, async () => {
    const f = await fixture(async () => Response.json({ error: "Changed session", code: "AUTH_SESSION_CHANGED" }, { status: 409 }));
    try {
      f.auth.saveAuth({ user: user("A"), sessionMarker: marker("original login") });
      const dispose = f.mount(1);
      const attempt = f.auth.clearAuth();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(f.states[0].value.logoutStatus, "checking");
      assert.equal(f.writes.length, 1);
      assert.equal(new URL(f.writes[0].url).pathname, "/api/v1/auth/logout/if-current");
      assert.deepEqual(JSON.parse(String(f.writes[0].options?.body)), { sessionMarker: marker("original login") });
      assert.equal(f.pending.length, 1);
      f.pending.shift()!(response(user(account), marker("replacement login")));
      assert.equal(await attempt, false, "a replacement session cannot be reported as signed out");
      assert.equal(f.states[0].value.user?.id, account);
      assert.equal(f.states[0].value.logoutStatus, undefined);
      dispose();
    } finally { f.cleanup(); }
  });
}

for (const status of [404, 405]) {
  test(`a replica without conditional logout (${status}) offers only a session read`, async () => {
    const f = await fixture(async () => Response.json({}, { status }));
    try {
      f.auth.saveAuth({ user: user("A"), sessionMarker: marker("old") });
      const dispose = f.mount(1);
      assert.equal(await f.auth.clearAuth(), false);
      assert.equal(f.states[0].value.logoutStatus, "check");
      assert.equal(await f.auth.signOutCurrentBrowserSession(), false);
      const inspect = f.auth.clearAuth();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(f.pending.length, 1);
      f.pending.shift()!(response(user("B"), ""));
      assert.equal(await inspect, false);
      assert.equal(f.states[0].value.user?.id, "B");
      assert.equal(f.writes.length, 1, "no unconditional fallback at an old replica");
      dispose();
    } finally { f.cleanup(); }
  });
}

test("an earlier unbound cookie intent can inspect a session, including after a failed read", async () => {
  const f = await fixture(undefined, new Map([["mcmods-auth-sync", "logout-pending:cookie:old-client"]]));
  const dispose = f.mount(1);
  try {
    for (const status of [503, 401]) {
      const inspect = f.auth.clearAuth();
      await new Promise(resolve => setImmediate(resolve));
      f.pending.shift()!(Response.json({}, { status }));
      assert.equal(await inspect, status === 401);
      assert.equal(f.states[0].value.logoutStatus, status === 401 ? undefined : "check");
    }
    assert.equal(f.writes.length, 0);
  } finally { dispose(); f.cleanup(); }
});

test("an explicit legacy current-browser logout is used once and never becomes a retry", async () => {
  const f = await fixture(async () => logoutFailure(false));
  try {
    f.auth.saveAuth({ user: user("A") }); // No capability on this older backend.
    const dispose = f.mount(1);
    assert.equal(await f.auth.clearAuth(), false);
    assert.equal(f.states[0].value.logoutStatus, "choose");
    assert.equal(f.writes.length, 0);
    assert.equal(await f.auth.signOutCurrentBrowserSession(), false);
    assert.equal(f.states[0].value.logoutStatus, "check");
    assert.equal(await f.auth.signOutCurrentBrowserSession(), false);
    const inspect = f.auth.clearAuth();
    await new Promise(resolve => setImmediate(resolve));
    f.pending.shift()!(response(user("B"), ""));
    assert.equal(await inspect, false);
    assert.equal(f.states[0].value.user?.id, "B");
    assert.equal(f.writes.length, 1);
    assert.equal(new URL(f.writes[0].url).pathname, "/api/v1/auth/logout");
    dispose();
  } finally { f.cleanup(); }
});

test("a legacy bearer can revoke its own session without sending or receiving a cookie", async () => {
  const f = await fixture();
  try {
    const token = "header.payload.signature";
    f.auth.saveAuth({ user: user("A"), token });
    assert.equal(await f.auth.clearAuth(), true);
    assert.equal(f.writes[0].options?.credentials, "omit");
    assert.equal(new Headers(f.writes[0].options?.headers).get("Authorization"), `Bearer ${token}`);
    assert(!f.storage.get("mcmods-auth-sync")?.includes(token));
  } finally { f.cleanup(); }
});

test("review queue admits an independently effective admin wildcard using normal deny precedence", async () => {
  const f = await fixture();
  try {
    const actor = user("reviewer");
    actor.permissionRules = ["content.review", "project.review", "project.review.*"].map(code => ({ code, allow: false, priority: 8 }));
    assert.equal(f.auth.canAccessReviewQueue(actor), false);
    actor.permissionRules.push({ code: "admin.*", allow: true, priority: 1 });
    assert.equal(f.auth.canAccessReviewQueue(actor), true);
    actor.permissionRules.push({ code: "admin.*", allow: false, priority: 2 });
    assert.equal(f.auth.canAccessReviewQueue(actor), false);
  } finally { f.cleanup(); }
});

test("plain binary 401 expires its own session and ignores a response from the previous login", async () => {
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: user("old") });
    f.mount(1);
    const download = () => f.api.backendFetch("/api/v1/favorites/download", { protectedSession: true });
    const first = download();
    f.auth.saveAuth({ user: user("new") });
    f.pending.shift()!(new Response(null, { status: 401 }));
    await first;
    assert.equal(f.states[0].value.user?.id, "new");
    const second = download();
    f.pending.shift()!(new Response(null, { status: 401 }));
    await second;
    assert.equal(f.states[0].value.user, null);
  } finally { f.cleanup(); }
});

test("a project ACL version change rechecks identity even during an older me read, and legacy headers keep its baseline", async () => {
  const f = await fixture();
  try {
    const actor = { ...user("editor"), projectAclVersion: 4 };
    f.auth.saveAuth({ user: actor });
    f.mount(1);
    const refresh = f.auth.bootstrapAuth(true);
    const oldRead = f.pending.shift()!;
    const read = async (acl?: string) => {
      const pending = f.api.backendFetch("/api/v1/mods/fixture");
      const headers = new Headers({ "X-MCMods-Permission-Version": "1", "X-MCMods-RBAC-Version": "1" });
      if (acl) headers.set("X-MCMods-Project-ACL-Version", acl);
      f.pending.shift()!(new Response(null, { status: 204, headers }));
      await pending;
    };
    const beforeRevocation = f.auth.captureAuthenticatedSession("cookie-session", actor.id);
    assert.equal(beforeRevocation.isCurrent(), true);
    await read("5");
    assert.equal(beforeRevocation.signal.aborted, true, "cancel before the pending identity response");
    assert.equal(beforeRevocation.isCurrent(), false);
    await read("5");
    oldRead(response(actor));
    await refresh;
    assert.equal(f.pending.length, 1, "one fresh me read is required");
    f.pending.shift()!(response({ ...actor, projectAclVersion: 5 }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.states[0].value.user?.projectAclVersion, 5);
    await read();
    await read("5");
    assert.equal(f.pending.length, 0);
  } finally { f.cleanup(); }
});

test("legacy me keeps this session's latest header ACL and a different actor starts with an unknown ACL", async () => {
  const f = await fixture();
  try {
    f.mount(1);
    const actor = user("first");
    const headers = { "X-MCMods-Permission-Version": "1", "X-MCMods-RBAC-Version": "1", "X-MCMods-Project-ACL-Version": "12" };
    f.pending.shift()!(Response.json({ data: actor }, { headers }));
    await f.auth.bootstrapAuth();
    assert.equal(f.states[0].value.user?.projectAclVersion, 12);
    const read = f.api.backendFetch("/api/v1/mods/fixture");
    f.pending.shift()!(new Response(null, { status: 204, headers: { ...headers, "X-MCMods-Project-ACL-Version": "13" } }));
    await read;
    const refreshed = f.auth.bootstrapAuth(true);
    f.pending.shift()!(response(actor));
    await refreshed;
    assert.equal(f.states[0].value.user?.projectAclVersion, 13);
    f.auth.saveAuth({ user: user("new") });
    assert.equal(f.states[0].value.user?.projectAclVersion, undefined);
  } finally { f.cleanup(); }
});

test("a legacy me reporting a different session discards prior ACL observations and in-flight authentication headers", async () => {
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: { ...user("first"), projectAclVersion: 21 }, sessionMarker: marker("first") });
    f.mount(1);
    const outstanding = f.api.backendFetch("/api/v1/mods/fixture", { protectedSession: true });
    const finishOutstanding = f.pending.shift()!;
    const next = user("replacement");
    for (let i = 0; i < 2; i++) {
      const identity = f.auth.bootstrapAuth(true);
      f.pending.shift()!(response(next));
      await identity;
      assert.equal(f.states[0].value.user?.id, next.id);
      assert.equal(f.states[0].value.user?.projectAclVersion, undefined);
    }
    finishOutstanding(new Response(null, { status: 401 }));
    await outstanding;
    assert.equal(f.states[0].value.user?.id, next.id);
  } finally { f.cleanup(); }
});

test("degraded backend errors expose Retry-After without a JSON code or retryAfter", async () => {
  const f = await fixture();
  try {
    const call = f.api.apiRequest("/api/v1/mods");
    f.pending.shift()!(Response.json({ error: "database unavailable", data: { ready: false, status: "error", issues: [] } }, { status: 503, headers: { "Retry-After": "5" } }));
    await assert.rejects(call, { message: "database unavailable", status: 503, retryAfter: 5, details: { ready: false, status: "error", issues: [] } });
  } finally { f.cleanup(); }
});

for (const profileFirst of [true, false]) {
  test(`profile save and same-session permission refresh merge in either order (profile first=${profileFirst})`, async () => {
    const f = await fixture();
    try {
      f.auth.saveAuth({ user: user("A"), sessionMarker: marker("first") });
      const owner = f.auth.captureAuthenticatedSession("cookie-session", "A");
      const refresh = f.auth.bootstrapAuth(true);
      const save = () => f.auth.updateAuthProfile(owner, { username: "Saved name" });
      if (profileFirst) save();
      f.pending.shift()!(response({ ...user("A"), permissionVersion: 19 }, marker("first")));
      await refresh;
      if (!profileFirst) save();
      assert.equal((await f.auth.bootstrapAuth())?.username, "Saved name");
      assert.equal((await f.auth.bootstrapAuth())?.permissionVersion, 19);
      f.auth.saveAuth({ user: user("A"), sessionMarker: marker("second") });
      assert.equal(owner.isCurrent(), false);
      save();
      assert.equal((await f.auth.bootstrapAuth())?.username, user("A").username);
    } finally { f.cleanup(); }
  });
}

test("a permission save can continue only under the same login after RBAC refresh", async () => {
  const f = await fixture();
  try {
    const editor = user("editor");
    f.auth.saveAuth({ user: editor, sessionMarker: marker("editor") });
    f.mount(1);
    const initial = f.auth.captureAuthenticatedSession("cookie-session", editor.id);
    const post = f.api.backendFetch("/api/v1/admin/permissions", { method: "POST" });
    f.pending.shift()!(new Response(null, { status: 204, headers: { "X-MCMods-RBAC-Version": "2" } }));
    await post;
    assert.equal(initial.signal.aborted, true);
    const continued = f.auth.continueVerifiedLogin("cookie-session", initial);
    f.pending.shift()!(response({ ...editor, rbacVersion: 2 }));
    assert.ok((await continued).isCurrent());
    f.auth.saveAuth({ user: editor, sessionMarker: marker("new-login") });
    await assert.rejects(f.auth.continueVerifiedLogin("cookie-session", initial), { name: "AbortError" });
  } finally { f.cleanup(); }
});

test("public GET omits JSON content-type and reversed 8/9/8 responses do not regress RBAC", async () => {
  const f = await fixture();
  try {
    const versions: string[] = [];
    f.fakeWindow.addEventListener("mcmods-permissions-changed", event => versions.push((event as CustomEvent).detail.rbacVersion));
    for (const version of ["8", "9", "8", "9"]) {
      const read = f.api.apiRequest("/api/v1/mods");
      f.pending.shift()!(Response.json({ data: [] }, { headers: { "X-MCMods-RBAC-Version": version } }));
      await read;
      assert.equal(f.headers.at(-1)?.get("Accept"), "application/json");
      assert.equal(f.headers.at(-1)?.has("Content-Type"), false);
    }
    assert.deepEqual(versions, ["9"]);
  } finally { f.cleanup(); }
});

test("an empty successful identity envelope clears the old actor and remains retryable", async () => {
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: user("a") });
    f.mount(1);
    const refresh = f.auth.bootstrapAuth(true);
    f.pending.shift()!(Response.json({}));
    assert.equal(await refresh, null);
    assert.equal(f.states[0].value.ready, false);
    assert.equal(f.states[0].value.user, null);
    const retry = f.auth.retryAuthentication();
    f.pending.shift()!(response(user("b")));
    assert.equal((await retry)?.id, "b");
  } finally { f.cleanup(); }
});


test("M-361 project creation uses effective grants, even without a role name, and honors explicit denies", async () => {
  const f = await fixture();
  try {
    const actor = user("editor");
    actor.roleCodes = ["admin"];
    assert.equal(f.auth.canCreateMod(null), false);
    assert.equal(f.auth.canCreateMod(actor), false);
    actor.roleCodes = [];
    actor.permissionRules = [{ code: "admin.*", priority: 4, allow: true }];
    assert.equal(f.auth.canCreateMod(actor), true);
    actor.permissionRules.push({ code: "project.create", priority: 4, allow: false });
    assert.equal(f.auth.canCreateMod(actor), false);
    actor.permissionRules.push({ code: "project.create", priority: 5, allow: true });
    assert.equal(f.auth.canCreateMod(actor), true);
    actor.permissionRules.push({ code: "project.create", priority: 5, allow: false });
    assert.equal(f.auth.canCreateMod(actor), false);
  } finally { f.cleanup(); }
});

test("each starter project grant unlocks exactly its own editor and respects explicit denies", async () => {
  const f = await fixture();
  try {
    const actor = user("member");
    const grants = { mod: "project.create", modpack: "modpack.create", plugin: "project.create.plugin",
      addon: "project.create.addon", map: "project.create.map", datapack: "project.create.datapack",
      resource_pack: "project.create.resource_pack", shader_pack: "project.create.shader_pack" };
    for (const [kind, code] of Object.entries(grants)) {
      actor.permissionRules = [{ code, allow: true, priority: 10 }];
      for (const other of Object.keys(grants)) assert.equal(f.auth.canCreateProject(actor, other), kind === other);
      actor.permissionRules.push({ code, allow: false, priority: 11 });
      assert(!f.auth.canCreateProject(actor, kind));
    }
    actor.permissionRules = [{ code: "project.create.*", allow: true, priority: 10 }];
    assert(f.auth.canCreateProject(actor, "map"));
    assert(!f.auth.canCreateProject(actor, "modpack"));
    actor.permissionRules.push({ code: "project.create.map", allow: false, priority: 10 });
    assert(!f.auth.canCreateProject(actor, "map"));
  } finally { f.cleanup(); }
});

test("invalid login contracts cannot partially replace an existing actor", async () => {
  const f = await fixture();
  try {
    f.auth.saveAuth({ user: user("existing") });
    f.mount(1);
    const verified = f.auth.captureAuthenticatedSession("cookie-session", "existing");
    const broadcast = f.storage.get("mcmods-auth-sync");
    for (const bad of [{}, { user: { ...user("broken"), id: "" } },
      { user: { ...user("broken"), roleCodes: [null] } },
      { user: user("broken"), token: "invalid" }, { user: user("broken"), sessionMarker: "short" }]) {
      assert.throws(() => f.auth.saveAuth(bad as { user: User }));
      assert.equal(f.states[0].value.user?.id, "existing");
      assert.equal(f.storage.get("mcmods-auth-sync"), broadcast);
      assert(verified.isCurrent());
    }
  } finally { f.cleanup(); }
});

test("a failed ACL refresh keeps identity while disabling grants until a focused retry", async () => {
  const f = await fixture();
  try {
    const editor = { ...user("editor"), permissionRules: [{ code: "project.create", priority: 1, allow: true }] };
    f.auth.saveAuth({ user: editor });
    f.mount(1);
    f.fakeWindow.dispatchEvent(new Event("mcmods-permissions-changed"));
    assert.equal(f.states[0].value.permissionsStale, true);
    assert(!f.auth.canCreateMod(f.states[0].value.user));
    f.pending.shift()!(Response.json({}, { status: 503 }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.states[0].value.user?.id, editor.id);
    assert.equal(f.states[0].value.permissionsStale, true);
    assert(!f.auth.canCreateMod(f.states[0].value.user));
    f.fakeWindow.dispatchEvent(new Event("focus"));
    assert.equal(f.pending.length, 1);
    f.pending.shift()!(response({ ...editor, rbacVersion: 2 }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.states[0].value.permissionsStale, false);
    assert(f.auth.canCreateMod(f.states[0].value.user));
  } finally { f.cleanup(); }
});
