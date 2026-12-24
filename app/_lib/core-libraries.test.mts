import assert from "node:assert/strict";
import test from "node:test";
import { draftRecoveryPrefix, readDraftRecovery, rememberDraftRecovery, supersedeDraftRecovery } from "./auto-draft-recovery.ts";
import { streamCatalogFiles } from "./catalog-file-stream.mts";
import { beginEconomyIntent, discardDamagedPayment, inspectEconomyIntent } from "./economy-intent.mts";
import { waitForPolledJob } from "./job-polling.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { lootEntryQuantity, withLootEntryQuantity } from "./loot-table-model.ts";
import { mergeLogUploadTasks } from "./log-upload-batch.mts";
import { loadCompositeProjectPage } from "./project-resource-pagination.mts";
import { createRealtimeQueryCoordinator, readRealtimeStream } from "./realtime-query-cache.mts";
import { resolveResourceBatches } from "./resource-batches.mts";
import { timezoneOption } from "./timezones.ts";
import { uiLocaleCodes } from "./ui-locale.mts";
import { commentIntent } from "./write-intent.mts";

function storageFixture(): Storage {
  const values = new Map<string, string>();
  return { get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key), clear: () => values.clear() };
}

test("draft retention is bounded and superseding a version cannot discard another owner", t => {
  const storage = storageFixture();
  const original = globalThis.window;
  Reflect.set(globalThis, "window", { sessionStorage: storage });
  t.after(() => { if (original) Reflect.set(globalThis, "window", original); else Reflect.deleteProperty(globalThis, "window"); });
  t.mock.method(Date, "now", () => 123456);
  const a = draftRecoveryPrefix("a", "mod:new");
  const b = draftRecoveryPrefix("b", "mod:new");
  for (let i = 0; i < 6; i++) rememberDraftRecovery(a, a + i, { i });
  assert.equal(storage.length, 3);
  rememberDraftRecovery(b, b + 1, { body: "other" });
  const choice = readDraftRecovery(a)!;
  assert.deepEqual(choice.payload, { i: 5 });
  assert.ok(readDraftRecovery(a), "dismissal keeps the copy until success");
  supersedeDraftRecovery(a, choice.at);
  assert.equal(readDraftRecovery(a), undefined);
  assert.deepEqual(readDraftRecovery(b)?.payload, { body: "other" });
  rememberDraftRecovery(a, a + 7, { text: "大".repeat(900_000) });
  rememberDraftRecovery(a, a + 8, { text: "大".repeat(900_000) });
  assert.equal(storage.length, 2, "budget counts encoded bytes including CJK characters");
});

test("catalog compression preserves precision and strings and rejects invalid and truncated UTF-8", async () => {
  const raw = '[{ "n":9007199254740993123, "x": -0.004000e+99, "s":"a  b" }, 1e999]';
  const read = (data: BlobPart) => streamCatalogFiles([new File([data], "input.json")], new AbortController().signal);
  assert.equal(await (await read(raw)).text(), '{"n":9007199254740993123,"x":-0.004000e+99,"s":"a  b"}\n1e999');
  for (const data of [[34, 255, 34], [34, 0xe2, 0x82]]) await assert.rejects(read(Uint8Array.from(data)), /input.json .*byte .*UTF-8/);
});

test("a corrupt confirmation blocks new payments and reconciliation cannot erase a newer record", () => {
  const storage = storageFixture();
  const key = "mcmods-economy-confirmation:A";
  storage.setItem(key, '{"kind":"purchase"}');
  const damaged = inspectEconomyIntent("A", storage);
  assert.equal(damaged.state, "damaged");
  const pay = () => beginEconomyIntent(storage, "A", { kind: "purchase", payload: { itemCode: "item", quantity: 1 } });
  assert.throws(pay);
  storage.setItem(key, "truncated");
  discardDamagedPayment(storage, "A", damaged.raw);
  assert.equal(storage.getItem(key), "truncated");
  discardDamagedPayment(storage, "A", "truncated");
  assert.equal(inspectEconomyIntent("A", storage).state, "empty");
  const pending = pay();
  assert.deepEqual(pay(), pending);
  assert.equal(inspectEconomyIntent("B", storage).state, "empty");
  assert.equal(inspectEconomyIntent("A", { ...storage, getItem() { throw Error(); } }).state, "disabled");
});

test("hydration is ordered, scoped to 1000 inputs and 8 MiB, and retains successful batches", async () => {
  const items = Array.from({ length: 2100 }, (_, i) => ({ publicId: String(i), id: "test:" + i, kind: "item", registry: "items", names: {} }));
  let active = 0, peak = 0;
  const result = await resolveResourceBatches(items, "zh-CN", async body => {
    const group = JSON.parse(body).items;
    assert.ok(group.length <= 1000);
    peak = Math.max(++active, peak);
    await new Promise<void>(resolve => setImmediate(resolve));
    active--;
    if (group[0].publicId === "1000") throw Error("unavailable");
    return [{ ...items[0], inputIndex: 1 }, { ...items[0], inputIndex: 0 }];
  });
  assert.equal(peak, 2);
  assert.deepEqual(result.failed, [2]);
  assert.deepEqual(result.items.map(item => item.requestedPublicId), ["0", "1", "2000", "2001"]);
  const large = { ...items[0], id: "中".repeat(1_500_000) };
  const sizes: number[] = [];
  await resolveResourceBatches([large, large], "zh-CN", async body => { sizes.push(Buffer.byteLength(body)); return []; });
  assert.ok(sizes.length === 2 && sizes.every(size => size < 8 * 1024 * 1024));
});

test("log selection accounts for duplicates and full batches", () => {
  const files = Array.from({ length: 11 }, (_, i) => ({ name: i + ".log" }));
  const { accepted, skipped } = mergeLogUploadTasks([], [...files, files[0]], file => file.name, 10);
  assert.equal(accepted.length, 10);
  assert.deepEqual(skipped, [{ file: files[10], reason: "limit" }, { file: files[0], reason: "duplicate" }]);
});

test("unchanged jobs back off and visible progress resets the delay", async () => {
  const times: number[] = [];
  const jobs = [0, 0, 0, 50, 100];
  await waitForPolledJob(async () => ({ status: jobs.length === 1 ? "ready" : "pending", progress: jobs.shift() }),
    new Set(["ready"]), () => {}, undefined, async ms => { times.push(ms); });
  assert.equal(times[0], 1200);
  assert.ok(times[1] >= 2400 && times[2] >= 4800);
  assert.equal(times[3], 1200);
});

test("empty composite searches prefetch bounded groups in stable type order", async () => {
  let active = 0, peak = 0;
  const result = await loadCompositeProjectPage(["a","b","c","d","e","f","g","h"], "scope", 5, "", async type => {
    peak = Math.max(peak, ++active);
    await new Promise<void>(resolve => setImmediate(resolve));
    active--;
    const items = ["g","h"].includes(type) ? [type] : [];
    return { items, total: items.length };
  });
  assert.deepEqual(result.items, ["g", "h"]);
  assert.equal(peak, 3);
});

test("35000 coalesced SSE frames and split UTF-8 produce identical events while individual frames stay bounded", async () => {
  const bytes = new TextEncoder().encode('event: unread.changed\ndata: "中"\r\n\r\n'.repeat(35000));
  for (const parts of [[bytes], [bytes.slice(0, 30), bytes.slice(30, 12000), bytes.slice(12000)]]) {
    let count = 0;
    await readRealtimeStream(new ReadableStream({ start(c) { for (const part of parts) c.enqueue(part); c.close(); } }),
      event => { assert.equal(event.data, "中"); count++; }, () => {});
    assert.equal(count, 35000);
  }
  const oversized = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(1024 * 1024 + 1)); c.close(); } });
  await assert.rejects(readRealtimeStream(oversized, () => {}, () => {}), /too large/);
});

test("a delayed forced read reuses the newer generation without a third load", async () => {
  const cache = createRealtimeQueryCoordinator();
  const old = Promise.withResolvers<number>();
  let calls = 0;
  const load = async () => ++calls === 1 ? old.promise : 2;
  const pending = cache.readQuery("unread", load, { maxAgeMs: 0 });
  await Promise.resolve();
  cache.invalidate("unread");
  assert.equal(await cache.readQuery("unread", load, { maxAgeMs: 1000 }), 2);
  old.resolve(1);
  assert.equal(await pending, 2);
  assert.equal(calls, 2);
});

test("cached time zone names recompute DST offsets and all eight dictionaries resolve dotted types", async () => {
  const winter = timezoneOption("America/New_York", "en-US", new Date("2026-01-05Z"));
  const summer = timezoneOption("America/New_York", "en-US", new Date("2026-07-05Z"));
  assert.notEqual(winter.offset, summer.offset);
  for (const locale of uiLocaleCodes) {
    const messages = (await loadLocaleDictionary(locale)).default;
    for (const key of ["item", "enchantment"]) assert.ok(readMessage(messages, "admin.unresolved.types.minecraft." + key), locale);
  }
  assert.deepEqual(commentIntent("\u0085hello\u0085", undefined, []), commentIntent("hello", undefined, []));
  assert.notDeepEqual(commentIntent("\ufeffhello", undefined, []), commentIntent("hello", undefined, []));
});

test("loot quantity uses the edited function and clearing it never restores the stale top-level count", () => {
  const entry = { count: 3, functions: [{ function: "set_count", count: 2, add: false }, { function: "other" }] };
  const updated = withLootEntryQuantity(entry, { min: 4, max: 9 });
  assert.equal(lootEntryQuantity(updated), "4–9");
  assert.equal("count" in updated, false);
  const cleared = withLootEntryQuantity(updated, undefined);
  assert.equal(lootEntryQuantity(cleared), "");
  assert.deepEqual(cleared.functions, [{ function: "other" }]);
  assert.equal(lootEntryQuantity(entry), "2");
});
