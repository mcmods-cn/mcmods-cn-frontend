import assert from "node:assert/strict";
import test from "node:test";
import { advanceThreadCursor, mergeComments } from "./comment-pages.mts";

test("thread pages preserve order, merge overlapping IDs and replace stale replies", () => {
  const first = [{ id: "a", body: "one" }, { id: "b", body: "two" }];
  const next = [{ id: "b", body: "updated" }, { id: "c", body: "three" }];
  const result = mergeComments(first, next);
  assert.deepEqual(result, [first[0], ...next]);
  assert.deepEqual(mergeComments(result, next), result);
  assert.deepEqual(mergeComments(result, []), result);
  assert.equal(first[1].body, "two");
});

test("thread pagination advances across empty pages and stops on a repeated or final cursor", () => {
  const seen = new Set<string>();
  assert.equal(advanceThreadCursor(seen, "one", "two"), "two");
  assert.equal(advanceThreadCursor(seen, "two", "one"), "");
  assert.equal(advanceThreadCursor(seen, "end", ""), "");
  assert.equal(advanceThreadCursor(new Set(), "same", "same"), "");
});
