import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { localCalendarDate } from "./local-calendar-date.mts";

test("changelog dates follow the operator's calendar on both sides of the UTC day", () => {
  assert.equal(localCalendarDate(new Date(2026, 1, 3, 12)), "2026-02-03");
  const url = new URL("./local-calendar-date.mts", import.meta.url);
  const program = `import {localCalendarDate} from ${JSON.stringify(url.href)}; console.log(localCalendarDate(new Date("2026-01-01T16:30:00Z")))`;
  for (const [TZ, expected] of [["Asia/Shanghai", "2026-01-02"], ["America/Los_Angeles", "2026-01-01"]]) {
    assert.equal(execFileSync(process.execPath, ["--input-type=module", "-e", program], { env: { ...process.env, TZ }, encoding: "utf8" }).trim(), expected);
  }
});
