import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { validateAntiAbuseSettings, type AntiAbuseSettings } from "./anti-abuse-settings.mts";
import en from "../_locales/en-US.ts";
import zhCN from "../_locales/zh-CN.ts";

function settings(): AntiAbuseSettings {
  return {
    enabled: true, emergencyMode: false,
    logThreshold: 20, moderationThreshold: 40, challengeThreshold: 60, tempBlockThreshold: 80, denyThreshold: 100,
    newAccountDays: 7, trustedAccountDays: 90, trustedMinimumLevel: 5,
    duplicateWindowHours: 24, similarityThreshold: 900, temporaryBlockMinutes: 30,
    policies: { "comment.create": { burstLimit: 4, burstSeconds: 10, hourLimit: 60, dayLimit: 240, objectLimit: 12, objectMinutes: 10, pendingLimit: 0 } },
  };
}

test("the complete default-shaped anti-abuse configuration is valid", () => {
  assert.equal(validateAntiAbuseSettings(settings()), undefined);
});

test("global bounds and threshold dependencies fail before save", () => {
  const invalid = settings();
  invalid.trustedMinimumLevel = 1001;
  assert.equal(validateAntiAbuseSettings(invalid), "globalBounds");
  invalid.trustedMinimumLevel = 5;
  invalid.trustedAccountDays = 6;
  assert.equal(validateAntiAbuseSettings(invalid), "accountOrder");
  invalid.trustedAccountDays = 90;
  invalid.challengeThreshold = 30;
  assert.equal(validateAntiAbuseSettings(invalid), "thresholdOrder");
});

test("per-action second and minute windows use their real service bounds", () => {
  const invalid = settings();
  invalid.policies["comment.create"]!.burstSeconds = 3601;
  assert.equal(validateAntiAbuseSettings(invalid), "policyBounds");
  invalid.policies["comment.create"]!.burstSeconds = 10;
  invalid.policies["comment.create"]!.objectMinutes = 0;
  assert.equal(validateAntiAbuseSettings(invalid), "policyBounds");
});

test("the administrator panel renders every persisted setting", async () => {
  const source = await readFile(new URL("../_components/admin-anti-abuse-panel.tsx", import.meta.url), "utf8");
  assert.match(source, /validateAntiAbuseSettings/);
  for (const key of ["newAccountDays", "trustedAccountDays", "trustedMinimumLevel", "duplicateWindowHours", "temporaryBlockMinutes", "burstSeconds", "objectMinutes"]) {
    assert.match(source, new RegExp(key));
  }
  assert.match(source, /t\(`antiAbuse\.policy\.\$\{field\.key\}`\)/);
  assert.equal(zhCN.antiAbuse.policy.burstSeconds, "瞬时窗口（秒）");
  assert.equal(zhCN.antiAbuse.policy.objectMinutes, "单对象窗口（分钟）");
  assert.equal(en.antiAbuse.policy.burstSeconds, "Burst window (seconds)");
  assert.equal(en.antiAbuse.policy.objectMinutes, "Per-object window (minutes)");
});

test("M-169 rebase preserves untouched remote rules, revision and newly published actions", async () => {
  const { mergeRiskEdits, restrictionInput } = await import("./anti-abuse-settings.mts");
  const base = { ...settings(), revision: 1 }, mine = { ...settings(), revision: 1, logThreshold: 19 };
  const remote = { ...settings(), revision: 2, trustedAccountDays: 80 };
  mine.policies["comment.create"].hourLimit = 90;
  remote.policies["comment.create"].dayLimit = 300;
  remote.policies["post.create"] = { ...remote.policies["comment.create"] };
  const next = mergeRiskEdits(base, mine, remote);
  assert.deepEqual(next, { ...remote, logThreshold: 19, policies: { ...remote.policies,
    "comment.create": { ...remote.policies["comment.create"], hourLimit: 90 } } });
  const form = new FormData();
  form.append("mode", "permanent_ban");
  form.append("actions", "unused");
  assert.equal(restrictionInput(form).durationMinutes, undefined);
  assert.equal(restrictionInput(form).actions, undefined);
});
