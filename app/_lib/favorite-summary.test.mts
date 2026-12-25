import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "./api-error.mts";
import { favoritePageKey, favoriteRetryDelay, invalidateFavoriteReads, readFavoritePage } from "./favorite-summary.mts";

test("favorite summaries share pending batches only within one account and entity type", async () => {
  const a = new AbortController();
  const b = new AbortController();
  const page = favoritePageKey(["y", "", "x", "y"]);
  assert.equal(page, favoritePageKey(["x", "y"]));
  let reads = 0;
  const read = async (ids: string[], signal: AbortSignal) => {
    assert.deepEqual(ids, ["x", "y"]);
    reads++;
    return { entityPublicIds: [signal === a.signal ? "x" : "y"] };
  };
  const first = readFavoritePage(a.signal, "mod", page, read);
  assert.equal(readFavoritePage(a.signal, "mod", page, read), first);
  const other = readFavoritePage(b.signal, "mod", page, read);
  const pack = readFavoritePage(a.signal, "modpack", page, read);
  assert.equal(reads, 3);
  assert.deepEqual(await first, new Set(["x"]));
  assert.deepEqual(await pack, new Set(["x"]));
  assert.deepEqual(await other, new Set(["y"]));
  await readFavoritePage(a.signal, "mod", page, read);
  assert.equal(reads, 4);
});

test("saving a favorite breaks coalescing with a pending read and logout rejects stale data", async () => {
  const session = new AbortController();
  const page = favoritePageKey(["new"]);
  const before = readFavoritePage(session.signal, "mod", page, async () => ({ entityPublicIds: [] }));
  invalidateFavoriteReads(session.signal);
  const after = readFavoritePage(session.signal, "mod", page, async () => ({ entityPublicIds: ["new"] }));
  assert.notEqual(before, after);
  assert.deepEqual(await after, new Set(["new"]));
  const stale = readFavoritePage(session.signal, "mod", page, async () => ({ entityPublicIds: ["new"] }));
  session.abort();
  await assert.rejects(stale, { name: "AbortError" });
});

test("favorite retries respect session-wide Retry-After and stop on denial or repeated failures", async () => {
  const { signal } = new AbortController();
  const slow = new ApiError("Busy", 429, "LIMIT", 30);
  await assert.rejects(readFavoritePage(signal, "mod", favoritePageKey(["x"]), async () => { throw slow; }), slow);
  await assert.rejects(readFavoritePage(signal, "modpack", favoritePageKey(["y"]), async () => {
    assert.fail("must not issue another HTTP request during a cooldown");
  }), { status: 429 });
  assert.equal(favoriteRetryDelay(slow, 0), 30);
  assert.equal(favoriteRetryDelay(new ApiError("Denied", 403), 0), 0);
  assert.deepEqual([0, 1, 2, 3].map(n => favoriteRetryDelay(new Error("Offline"), n)), [1, 2, 4, 0]);
});
