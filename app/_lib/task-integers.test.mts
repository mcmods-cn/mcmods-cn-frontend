import assert from "node:assert/strict";
import test from "node:test";
import { parseTaskJSON, serializeTask } from "./task-integers.mts";

test("task int64 numbers survive the editor and remain unquoted JSON integers", () => {
  const extra = { note: 'quoted "9223372036854775807" and \\ braces {}' };
  const data = { ...extra, condition: { target: "9223372036854775807" }, rewards: { experience: 0, currencies: { 'e"c': "9007199254740993" } } };
  const encoded = serializeTask(data);
  assert.match(encoded, /"target":9223372036854775807/);
  assert.deepEqual(parseTaskJSON(encoded), data);
  assert.deepEqual(parseTaskJSON(serializeTask({ condition: { target: "1" }, rewards: {} })), { condition: { target: 1 }, rewards: { currencies: {} } });
  for (const target of ["0", "", "-1", "1.5", "2e2", "9223372036854775808", Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => serializeTask({ condition: { target }, rewards: {} }), RangeError);
  }
});
