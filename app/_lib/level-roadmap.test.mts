import assert from "node:assert/strict";
import test from "node:test";
import { invalidThreshold, minimumThreshold } from "./level-edit.mts";
import { optionName, orderOptions, roleName, type ComparisonOption } from "./level-roadmap.mts";

test("seeded and resolved role labels show the current level exactly once", () => {
  const role: ComparisonOption = { kind: "role", code: "level_30", level: 30, experienceThreshold: 8500,
    name: "Lv.30 · Dragon’s Legacy", translations: { "zh-CN": { name: "Lv.30 · 龙之传承" } } };
  assert.equal(roleName(role, "zh-CN"), "龙之传承");
  assert.equal(optionName(role, "zh-CN", role.name), "Lv.30 · 龙之传承");
  assert.equal(optionName(role, "en-US"), role.name);
  assert.equal(optionName(role, "en-US", role.name), role.name);
  assert.equal(roleName({ ...role, level: undefined }, "en-US"), role.name);
});

test("zero is a valid initial XP threshold, including after an edit to Lv.30", () => {
  const levels = Array.from({ length: 30 }, (_, index) => index * 10);
  levels[29] = 8500;
  assert.equal(minimumThreshold(levels, 0), 0);
  assert.equal(minimumThreshold(levels, 1), 1);
  assert.equal(invalidThreshold(levels), -1);
  assert.equal(invalidThreshold([10, 20]), -1);
  assert.equal(invalidThreshold([-1, 1]), 0);
  assert.equal(invalidThreshold([0, 0]), 1);
  assert.equal(invalidThreshold([0, 1.3]), 1);
  assert.equal(invalidThreshold([0, 10, 1]), 2);
  assert.equal(invalidThreshold([Number.MAX_SAFE_INTEGER + 1]), 0);
});

test("only options with a level and XP form the localized roadmap, independently of role codes", () => {
  const items: ComparisonOption[] = [
    { kind: "me", name: "Myself", code: "me", level: 3, experienceThreshold: 30 },
    { kind: "role", code: "level_1", name: "Custom role" },
    { kind: "role", code: "last", level: 30, name: "Last", experienceThreshold: 8500 },
    { kind: "role", code: "start", level: 1, name: "Oak Sapling", experienceThreshold: 0, translations: { "zh-CN": { name: "橡树苗" } } },
  ];
  const { levels, options } = orderOptions(items);
  assert.deepEqual(levels.map(level => level.experienceThreshold), [0, 8500]);
  assert.deepEqual(options.map(option => option.code), ["me", "level_1", "start", "last"]);
  assert.equal(optionName(levels[0], "zh-CN"), "Lv.1 · 橡树苗");
  assert.equal(optionName(levels[0], "en-US"), "Lv.1 · Oak Sapling");
  assert.equal(optionName(items[1], "en-US", "Resolved role"), "Resolved role");
  assert.equal(optionName(levels[0], "zh-CN", "Oak Sapling"), "Lv.1 · 橡树苗");
  assert.equal(orderOptions(items.slice(0, 2)).levels.length, 0);
});
