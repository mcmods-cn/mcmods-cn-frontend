import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "./api-error.mts";
import { createPresenceSchedule } from "./presence.mts";
import { activityScope, clearActivity, deadline, whileVisible } from "./session-activity.mts";

test("activity deadlines are isolated by identity and logout clears only that session", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: { localStorage: storage }, configurable: true });
  try {
    const a = activityScope("first", "session", null);
    assert.equal(a, activityScope("first", "session", "login:2"));
    assert.notEqual(a, activityScope("first", "other", null));
    assert.notEqual(a, activityScope("second", "session", null));
    assert.notEqual(activityScope("first", "", "login:1"), activityScope("first", "", "login:2"));
    const guest = activityScope("", "session", "login:2");
    assert.equal(guest, "guest");
    deadline(a, "realtime").write(27);
    deadline(a, "presence").write(35);
    deadline(guest, "presence").write(44);
    assert.equal(deadline(a, "realtime").read(), 27);
    assert.equal(deadline(a, "presence").read(), 35);
    clearActivity(a);
    assert.equal(deadline(a, "realtime").read(), 0);
    assert.equal(deadline(a, "presence").read(), 0);
    assert.equal(deadline(guest, "presence").read(), 44);
    clearActivity(guest);
    assert.equal(values.size, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("presence reserves before sending and honors Retry-After across remounts", async () => {
  let now = 1, next = 0, count = 0;
  const mount = () => createPresenceSchedule(() => now, { read: () => next, write: value => { next = value; } });
  const send = async () => { count++; };
  const leader = mount();
  const pending = leader.touch("one", async () => {
    count++;
    throw new ApiError("wait", 429, "rate_limited", 120);
  });
  assert.equal(next, now + 60_000);
  assert.equal(await mount().touch("one", send), 60_000);
  assert.equal(await pending, 120_000);
  leader.reset();
  now += 90_000;
  assert.equal(await mount().touch("one", send), 30_000);
  assert.equal(count, 1);
  now += 30_000;
  assert.equal(await mount().touch("one", send), 60_000);
  assert.equal(await mount().touch("one", send), 60_000);
  assert.equal(count, 2);
});

test("hiding, freezing and ending a session revoke ownership even before unmount", () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = new EventTarget();
  const prev = ["document", "window"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
  try {
    const session = new AbortController();
    const leases: AbortSignal[] = [];
    const dispose = whileVisible(signal => { leases.push(signal); }, session.signal);
    win.dispatchEvent(new Event("pageshow"));
    assert.equal(leases.length, 1);
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    assert(leases[0].aborted);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    doc.dispatchEvent(new Event("freeze"));
    assert(leases[1].aborted);
    doc.dispatchEvent(new Event("resume"));
    win.dispatchEvent(new Event("pagehide"));
    assert(leases[2].aborted);
    win.dispatchEvent(new Event("pageshow"));
    session.abort();
    assert(leases[3].aborted);
    win.dispatchEvent(new Event("pageshow"));
    assert.equal(leases.length, 4);
    dispose();
  } finally {
    for (const [key, descriptor] of prev) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
