import assert from "node:assert/strict";
import test from "node:test";
import { markdownLineAtOffset, markdownLineStarts, previewTargetForLine } from "./markdown-preview-position.mts";

test("Markdown caret offsets use textarea UTF-16 coordinates including blank and final lines", () => {
  const starts = markdownLineStarts("😀甲\n\n尾\n");
  assert.deepEqual(starts, [0, 4, 5, 7]);
  assert.deepEqual([0, 2, 3, 4, 5, 6, 7].map(offset => markdownLineAtOffset(starts, offset)), [1, 1, 1, 2, 3, 3, 4]);
});

test("preview picks the narrowest containing range, deepest equal range, then nearest predecessor", () => {
  const list = { start: 2, end: 9, depth: 2 };
  const item = { start: 3, end: 4, depth: 3 };
  const paragraph = { ...item, depth: 4 };
  const sameRank = { ...paragraph };
  const entries = [list, item, paragraph, sameRank];
  assert.equal(previewTargetForLine(entries, 1), list);
  assert.equal(previewTargetForLine(entries, 3), paragraph);
  assert.equal(previewTargetForLine(entries, 5), list);
  assert.equal(previewTargetForLine(entries, 10), paragraph);
  assert.equal(previewTargetForLine([], 6), undefined);
});
