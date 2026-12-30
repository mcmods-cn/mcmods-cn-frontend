import assert from "node:assert/strict";
import test from "node:test";
import { comparisonRows, type ComparisonRow } from "./permission-comparison.mts";

function storage(amount: number): ComparisonRow {
  const code = "user.file.total_limit." + amount;
  const inherited = { code, allow: true, priority: 10, source: "registered" };
  return {
    code, name: "Storage · " + amount, description: "",
    translations: { "zh-CN": { name: "存储 · " + amount } },
    leftValue: 256, rightValue: 16384,
    leftAllowed: amount === 256, rightAllowed: amount !== 512,
    leftEffective: amount === 256 ? inherited : undefined,
    rightEffective: amount === 256 ? inherited : amount === 16384
      ? { ...inherited, priority: 40, source: "level_30" } : undefined,
  };
}

test("compare effective limits once, including when both subjects inherit the starter grant", () => {
  const raw = [storage(512), storage(16384), storage(256)];
  const rows = comparisonRows(raw, "zh-CN", false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, "user.file.total_limit");
  assert.equal(rows[0].leftLabel, "存储 · 256");
  assert.equal(rows[0].rightLabel, "存储 · 16384");
  assert.equal(rows[0].left?.source, "registered");
  assert.equal(rows[0].right?.source, "level_30");
  const all = comparisonRows(raw, "en-US", true);
  assert.deepEqual(all.map(r => r.code), raw.map(r => r.code));
  assert.equal(all[0].rightValue, undefined);
  assert.equal(all[1].rightValue, 16384);
  assert.equal(all[2].rightValue, undefined);
  assert.equal(raw[0].rightValue, 16384);
});

test("explicit denials and unrelated numbered permissions survive quota comparisons", () => {
  const denied = storage(512);
  denied.leftEffective = { code: denied.code, priority: 60, allow: false };
  const other = { code: "project.edit.123", name: "", description: "" };
  const rows = comparisonRows([denied, storage(256), storage(16384), other], "en-US", false);
  assert.equal(rows.find(r => r.code === denied.code)?.leftEffective?.allow, false);
  assert(rows.includes(other));
});
