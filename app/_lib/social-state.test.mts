import assert from "node:assert/strict";
import test from "node:test";
import { mergeTransactionHead, taskProgress, transferEstimate } from "./economy-display.mts";
import { statisticsCache } from "./statistics-cache.mts";

test("transfer validation keeps empty input invalid and rounds fees up with precise arithmetic", () => {
  for (const input of ["", "-2", "0", "0.1", "2e3", "1 0", "1000000000001"]) {
    assert.equal(transferEstimate(input, 100), undefined);
  }
  assert.deepEqual(transferEstimate("1", 1), { amount: 1, tax: 1, received: 0 });
  for (const amount of [101, 999_999_999_999, 1_000_000_000_000]) {
    for (const rate of [0, 1, 500, 9876, 9999]) {
      const tax = Number((BigInt(amount) * BigInt(rate) + 9999n) / 10000n);
      assert.deepEqual(transferEstimate(String(amount), rate), { amount, tax, received: amount - tax });
    }
  }
});

test("task completion uses actual progress rather than rounded percentages", () => {
  assert.deepEqual(taskProgress(999, 1000), { complete: false, percent: 99 });
  assert.deepEqual(taskProgress(1000, 1000), { complete: true, percent: 100 });
  assert.deepEqual(taskProgress(1001, 1000), { complete: true, percent: 100 });
});

test("only the overlapping sequence of transactions is collapsed on refresh", () => {
  assert.deepEqual(mergeTransactionHead([5, 4, 4], [4, 4, 3, 2], String).items, [5, 4, 4, 3, 2]);
  assert.deepEqual(mergeTransactionHead([5, 4, 3], [5, 4, 3, 2], String).items, [5, 4, 3, 2]);
  assert.deepEqual(mergeTransactionHead([7, 6], [5, 4, 3], String), { items: [7, 6], overlap: 0 });
});

test("statistics share only the current account's latest overview and expire each range at 60 seconds", () => {
  let now = 0;
  const create = () => statisticsCache<{ range: string; cumulative: number; selectedRange: number }, number>(() => now);
  const cache = create();
  cache.put({ range: "7d", cumulative: 30, selectedRange: 5 });
  now += 30_000;
  cache.put({ range: "30d", cumulative: 31, selectedRange: 11 });
  assert.deepEqual(cache.get("7d"), { range: "7d", cumulative: 31, selectedRange: 5 });
  assert.equal(create().get("7d"), undefined);
  now = 60_000;
  assert.equal(cache.get("7d"), undefined);
  assert.equal(cache.get("all")?.selectedRange, 31);
  cache.clear();
  assert.equal(cache.get("30d"), undefined);
  assert.equal(cache.get("all"), undefined);
});
