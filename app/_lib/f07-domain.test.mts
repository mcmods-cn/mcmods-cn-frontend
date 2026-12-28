import assert from "node:assert/strict";
import test from "node:test";
import { mergeLevels } from "./level-edit.mts";
import { activityActions, taskActions } from "./activity-filters.ts";
import { balanceAfterRead, pendingEdit } from "./editor-state.mts";
import { downloadTicket, ticketOrigins } from "./download-ticket.mts";
import { pollDelay, terminalPollError } from "./job-polling.mts";
import { ApiError, apiErrorMessage, retryAfterSeconds } from "./api-error.mts";
import { stickerSnapshot } from "./sticker-draft.mts";
import { sameTeamMemberships } from "./creator-member-edits.mts";
import { localizedAssetContentPayload } from "./localized-asset-update.mts";
import { createOSSUploadBatchTasks, processOSSUploadBatch } from "./oss-upload-batch.mts";
import { projectIssue } from "./project-submission.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { bundleForPath, projectMessages } from "./route-messages.mts";
import { uiLocaleCodes } from "./ui-locale.mts";
import { collectWindows, readSizedPage } from "./collection-pages.mts";

test("M-380 a reconciliation cannot stage a balance as a delta or fall back to the first asset", () => {
  const rows = [{ code: "gold", balance: 120 }, { code: "silver", balance: 57 }];
  assert.deepEqual(balanceAfterRead(rows), { code: "gold", amount: "120" });
  assert.deepEqual(balanceAfterRead(rows, "silver"), { code: "silver", amount: "" });
  assert.deepEqual(balanceAfterRead(rows.slice(0, 1), "silver"), { code: "", amount: "" });
});

test("M-381 signed URLs preserve queries and stay on their provider's hosts", () => {
  const signed = "?a=A%2Fb+%2B&b=2&b=1";
  for (const [source, origin] of [["modrinth", "https://cdn.modrinth.com"], ["curseforge", "https://mediafilez.forgecdn.net"], ["internal", "https://oss.mcmods.cn"]]) {
    const allowed = ticketOrigins("", source);
    const resolve = (url: string, expiresAt?: string) => downloadTicket({ url, expiresAt }, "https://api.example.test", allowed, 1000);
    const url = origin + "/file" + signed;
    assert.equal(resolve(url)?.href, url);
    assert.equal(resolve(origin + ".invalid/file"), undefined);
    assert.equal(resolve(url, new Date(999).toISOString()), undefined);
    assert.equal(resolve(url.replace("https:", "http:")), undefined);
    assert.equal(resolve(url.replace("//", "//name@")), undefined);
    assert.equal(resolve("https://attacker.invalid"), undefined);
    assert.equal(resolve("javascript:void(0)"), undefined);
  }
});

test("M-403 M-405 clearing a scan or one translation cannot erase other targets", () => {
  const one = pendingEdit({}, "en-US:common.save", "Confirm");
  const two = pendingEdit(one, "zh-CN:common.save", "确认");
  assert.deepEqual(pendingEdit(two, "zh-CN:common.save"), one);
  assert.equal(two["zh-CN:common.save"], "确认");
  const scan = { file1: { note: "one", version: 12 }, file2: { note: "two", version: 13 } };
  assert.deepEqual(pendingEdit(scan, "file1"), { file2: scan.file2 });
});

test("M-384 sticker sort order accepts exactly signed 32-bit integers", () => {
  const snapshot = (order: string) => stickerSnapshot(["en-US"], { names: { "en-US": "Pine" }, order });
  for (const n of [-2147483648, 0, 2147483647]) assert.equal(snapshot(String(n))?.sortOrder, n);
  for (const n of ["", "-2147483649", "2147483648", "2.5", "NaN"]) assert.equal(snapshot(n), undefined);
});

test("M-385 normalized language copies ignore untouched tabs and preserve non-default input", () => {
  const version = (locale: string, name: string) => ({ locale, fields: { name, summary: "", contentMarkdown: "" } });
  const primary = version("en-US", "Spire");
  const one = localizedAssetContentPayload("en-US", [primary]);
  assert.deepEqual(localizedAssetContentPayload("en-US", [primary, version("zh-CN", " ")]), one);
  assert.equal(localizedAssetContentPayload("en-US", [primary, version("zh-CN", "尖塔")]).localizations.length, 2);
});

test("M-389 a failed gallery item keeps its reserved slot and retry identity across a second batch", async () => {
  const batch = (names: string[], capacity: number) => createOSSUploadBatchTasks(names.map(name => ({ name })), {
    capacity, capacityError: "full", identity: () => crypto.randomUUID(), validate: () => "",
  });
  const first = await processOSSUploadBatch(batch(["one", "two"], 2), {
    upload: async file => { if (file.name === "two") throw new Error("retry"); return { id: file.name }; },
  });
  const failed = first.filter(task => task.stage === "failed");
  const next = [...failed, ...batch(["three"], 32 - 31 - failed.length)];
  const retried = await processOSSUploadBatch(next, {
    upload: async file => ({ id: file.name }), shouldProcess: task => task.key === first[1].key,
  });
  assert.equal(retried[0].file, first[1].file);
  assert.deepEqual(retried.map(task => task.stage), ["uploaded", "invalid"]);
});

test("M-396 M-397 a failed continuation backs off, honors the server deadline and stops on terminal errors", () => {
  assert.equal(pollDelay(1), 6000);
  assert.equal(pollDelay(12), 60000);
  assert.equal(pollDelay(1, retryAfterSeconds("120")), 120000);
  for (const status of [400, 401, 403, 404, 410, 422]) assert.ok(terminalPollError(new ApiError("", status)));
  for (const status of [408, 429, 500, 502, 503]) assert.ok(!terminalPollError(new ApiError("", status)));
});

test("M-407 role changes, removals, reordering and reversions compare by membership identity", () => {
  const team = [{ creatorId: "a", roleId: "writer", title: " Lead " }, { creatorId: "b", roleId: "tester" }];
  assert.ok(sameTeamMemberships(team, [team[1], { ...team[0], title: "Lead" }]));
  assert.ok(!sameTeamMemberships(team, [{ ...team[0], roleId: "tester" }, team[1]]));
  assert.ok(!sameTeamMemberships(team, team.slice(0, 1)));
});

test("F04 rename conflict and duplicate member errors point to the submitted fields", () => {
  const t = (key: string) => key;
  assert.equal(projectIssue(new ApiError("", 409, "PROJECT_SLUG_TAKEN"), t, "conflict").field, "siteId");
  const issue = projectIssue(new ApiError("", 409, "DUPLICATE_MODPACK_MEMBERS", 0, { positions: [0, 3] }), t, "conflict");
  assert.equal(issue.field, "mods");
  assert.match(issue.text, /#1, #4/);
});

test("F05 all wallet and contributor windows follow the matching offset independently", async () => {
  for (const scope of ["balance", "inventory", "pending", "editor", "developer", "mod"]) {
    const page = scope + "Page";
    const first = { [page]: { limit: 2, offset: 0, nextOffset: 2, hasMore: true } };
    const values = await collectWindows(first, p => [p[page].offset], p => p[page], async (next, limit) => {
      assert.deepEqual([next, limit], [2, 2]);
      return { [page]: { limit, offset: next, nextOffset: 4, hasMore: false } };
    });
    assert.deepEqual(values, [0, 2]);
  }
});

test("F01–F05 client diagnostics and editor recovery actions exist in all eight languages", async () => {
  for (const locale of uiLocaleCodes) {
    const messages = (await loadLocaleDictionary(locale)).default;
    for (const [path, keys] of [
      ["/admin", ["admin.minecraftVersions.uniqueCode", "admin.minecraftVersions.unadded", "social.archived", "drafts.revisionConflict"]],
      ["/mods/new", ["editorFlow.replacement", "editorFlow.continuePublished", "editorFlow.needsGrant"]],
      ["/skins/upload", ["drafts.restoreCopy", "editorFlow.reselectFile"]],
      ["/authors/new", ["creators.inheritsTeamAccess"]],
      ["/mods/example", ["editorFlow.currentSettings", "user.downloadFailed"]],
    ] as const) {
      const projected = projectMessages(messages, bundleForPath(path));
      for (const key of keys) assert.ok(readMessage(projected, key), locale + "/" + key);
    }
    for (const code of ["OSS_RASTER_INVALID", "OSS_CATEGORY_RETRY", "OSS_MEDIA_BUSY", "OSS_CAPACITY_EXHAUSTED", "OSS_DRAIN_REQUIRED",
      "NATS_CONFIG_INVALID", "SERVER_DESTINATION_POLICY", "search_busy", "search_timeout", "SETTINGS_UNAVAILABLE", "BLUEPRINT_METADATA_CHANGED",
      "TAG_EDIT_LIMIT", "MODPACK_CONFLICT", "MODPACK_STORAGE_UNAVAILABLE", "MINECRAFT_DISCOVERY_FAILED", "MINECRAFT_STORAGE_UNAVAILABLE",
      "BLUEPRINT_LEGACY_UNMAPPED", "RESOURCE_DETAIL_TOO_LARGE", "INVALID_MOD_FILTER", "LEVEL_CONFIG_CHANGED", "WALLET_CAPACITY",
      "SHOP_LOOKUP_UNAVAILABLE", "COMMUNITY_REFERENCE_CHANGED", "STICKER_SORT_ORDER_INVALID", "NO_COMPATIBLE_RELEASE"]) {
      const text = apiErrorMessage(new ApiError("provider detail", 409, code), key => readMessage(messages, key) ?? key, "");
      assert.ok(text && !text.includes("provider detail"), locale + "/" + code);
    }
  }
});

test("F05 collection byte limits keep independent offsets, narrow the window and terminate at one", async () => {
  const calls: string[] = [];
  const large = new ApiError("large", 422, "PAGE_TOO_LARGE");
  const url = "/users/me/economy?inventoryOffset=21&inventoryLimit=7";
  const value = await readSizedPage(url, ["balanceLimit", "inventoryLimit", "pendingLimit"], async path => {
    calls.push(path);
    if (calls.length < 3) throw large;
    return "ok";
  });
  assert.equal(value, "ok");
  assert.equal(calls[2], "/users/me/economy?inventoryOffset=21&inventoryLimit=1&balanceLimit=12&pendingLimit=12");
  let attempts = 0;
  await assert.rejects(readSizedPage("/items?limit=2", ["limit"], async () => { attempts++; throw large; }), large);
  assert.equal(attempts, 2);
  await assert.rejects(readSizedPage("/items", ["limit"], async () => { attempts++; throw new ApiError("", 403); }));
  assert.equal(attempts, 3);
});

test("F03 views remain available to audit filters but never to the reward editor", () => {
  assert.ok(activityActions.includes("view"));
  assert.deepEqual(taskActions, activityActions.filter(value => value !== "view"));
  assert.ok(taskActions.includes("purchase"));
});

test("F05 stale level edits retain a colleague’s independent threshold and cannot cross tracks", () => {
  const base = { roleTrackCode: "builder", levelThresholds: [2, 8], version: 4 };
  const local = { ...base, levelThresholds: [2, 15] };
  const current = { ...base, levelThresholds: [3, 8], version: 5 };
  assert.deepEqual(mergeLevels(base, local, current), { ...current, levelThresholds: [3, 15] });
  assert.equal(mergeLevels(base, local, { ...current, roleTrackCode: "another" }), undefined);
});
