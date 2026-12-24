import assert from "node:assert/strict";
import test from "node:test";
import { exportPhase, exportActions, separateRemoteJob, partCheckpoint } from "./export-session.mts";
import { advancementLayout } from "./advancement-graph.ts";
import { recipeInputs, mergeRecipeMaterials } from "./recipe-slot-amount.mts";
import { chartSeries, nearestSample } from "./server-history.mts";
import { invalidServerLink, probeChanges, serverTextBytes, maxProofTextBytes } from "./server-submission.mts";
import { serverReturnHref, serverReturnQuery, restoreServerPages } from "./server-cursor-pagination.mts";

test("export receipts distinguish lookup, transport and terminal failures, including actions without permission", () => {
  const failed = exportPhase("polling", { result: "failed" });
  assert.deepEqual(exportActions(failed, ["retry"]), { refresh: false, discard: true, retry: true, cancel: false });
  assert.equal(exportActions(failed, []).retry, false);
  assert.equal(exportActions(exportPhase(failed, "reset")).discard, false);
  for (const error of [exportPhase("checking", { error: "lookup" }), exportPhase("polling", { error: "status" })]) {
    assert.deepEqual(exportActions(error, ["retry", "cancel"]), { refresh: true, discard: false, retry: false, cancel: false });
  }
  assert.equal(exportActions(exportPhase("idle", { start: "hashing" })).cancel, true);
  assert.equal(exportActions("polling").cancel, false);
  assert.equal(exportActions("polling", ["cancel"]).cancel, true);
  assert.equal(exportPhase("polling", { result: "confirmation_required" }), "confirmation");
  for (const result of ["ready", "partial", "cancelled"] as const) assert.equal(exportPhase("polling", { result }), "idle");
});

test("an active export for the same target never claims a different or unbound file", () => {
  assert.equal(separateRemoteJob({ jobId: "a" }, { id: "a" }), false);
  assert.equal(separateRemoteJob({ jobId: "a" }, { id: "b" }), true);
  assert.equal(separateRemoteJob({}, { id: "b" }), true);
  assert.equal(separateRemoteJob({}, null), false);
});

test("multipart checkpoints deduplicate deltas and drain in-flight writes before confirmation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gate = Promise.withResolvers<void>();
  const writes: number[][] = [];
  const parts = partCheckpoint(async delta => { writes.push(delta); await gate.promise; }, () => assert.fail());
  for (let n = 1; n <= 1000; n++) parts.add(n);
  parts.add(52);
  assert.equal(writes.length, 0);
  t.mock.timers.tick(251);
  parts.add(1001);
  const flushing = parts.flush();
  assert.deepEqual(writes.map(row => row.length), [1000]);
  gate.resolve();
  await flushing;
  assert.deepEqual(writes[1], [1001]);
  await parts.flush();
  assert.equal(writes.length, 2);
  let stopped = false;
  const broken = partCheckpoint(async () => { throw new Error("quota"); }, () => { stopped = true; });
  broken.add(1);
  t.mock.timers.tick(251);
  await assert.rejects(broken.flush(), /quota/);
  assert.equal(stopped, true);
});

test("recipe alternatives and tags remain independent of coordinates and summation", () => {
  const options = [{ id: "a", amount: 2 }, { id: "b", amount: 3 }];
  const group = { role: "input", alternatives: options, item_tag_equivalent: "forge:ores" };
  const rows = recipeInputs([group, group, { role: "output", alternatives: options },
    { role: "input", ingredient_present: false }, { semantic_role: "input", id: "a", amount: 1 }],
  (_, item) => ({ id: String(item.id), name: String(item.id), quantity: Number(item.amount), amount: String(item.amount) }));
  assert.equal(mergeRecipeMaterials(rows).length, 3);
  assert.deepEqual(rows[0].alternatives?.map(option => [option.id, option.amount]), [["a", "2"], ["b", "3"]]);
  assert.equal(rows[0].tag, "#forge:ores");
  assert.equal(rows[2].id, "a");
});

test("fractional, sparse and duplicate advancements cannot overlap or escape the canvas", () => {
  const { positions, nodeWidth, nodeHeight, width, height, gap } = advancementLayout(
    [[0, 0], [0.01, 0], [0, 0], [0, 0.01], [125000, -10]].map(([x, y], entry) => ({ entry, x, y })));
  assert.equal(positions.length, 5);
  assert.ok(width < 1100);
  for (const a of positions) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + nodeWidth <= width && a.y + nodeHeight <= height);
    for (const b of positions) if (a !== b) {
      assert.ok(Math.abs(a.x - b.x) >= nodeWidth + gap || Math.abs(a.y - b.y) >= nodeHeight);
    }
  }
});

test("one-sample peaks and troughs survive history reduction without bridging outages, unknowns or gaps", () => {
  const at = (index: number) => new Date(index * 1000).toISOString();
  const points = Array.from({ length: 1200 }, (_, i) => ({
    checkedAt: at(i), bucketStart: at(i), online: i !== 200, gapBefore: i === 300, latencyMs: 1,
    playersOnline: i === 112 ? 76 : i === 113 ? 0 : i === 400 ? null : 5, playersMax: 100, sampleCount: 1, onlineRatio: 1,
  }));
  const { segments, timestamps } = chartSeries({ range: "24h", start: at(0), end: at(1200), points: points.reverse(),
    generatedAt: at(1200), retentionDays: 1, bucketSeconds: 1, resolution: 1200 }, 1);
  assert.deepEqual(segments, [[0, 112, 113, 199], [201, 299], [300, 399], [401, 1199]]);
  assert.equal(nearestSample(timestamps, 111800), 112);
  assert.equal(nearestSample(timestamps, 115000), 115);
  assert.equal(nearestSample(timestamps, -1), 0);
  assert.equal(nearestSample(timestamps, Infinity), 1199);
});

test("probe deltas retain hand edits until merge and server form limits use UTF-8", () => {
  const old = [{ id: "manual" }, { id: "same", version: "1" }];
  const next = [{ id: "SAME", version: "2" }, { id: "new" }];
  assert.deepEqual(probeChanges(old, next), { added: next, removed: [old[0]] });
  const link = { kind: "website" as const, label: "站".repeat(20), url: "https://example.test/路径" };
  assert.equal(invalidServerLink([link]), undefined);
  assert.equal(invalidServerLink([link, { ...link, label: link.label + "x" }])?.field, "label-1");
  for (const url of ["javascript:alert(1)", "ftp://example.test", "https:///x", link.url + "站".repeat(700)]) {
    assert.equal(invalidServerLink([{ ...link, url }])?.field, "url-0");
  }
  assert.equal(invalidServerLink(Array(13).fill(link))?.field, "url-12");
  assert.equal(serverTextBytes(" " + "😀".repeat(2500)), maxProofTextBytes);
});

test("server returns retain only catalog filters, restore by cursor, bound replays and deduplicate", async () => {
  const query = serverReturnQuery("q=test&version=1.20.1&next=evil&token=private", 99);
  assert.equal(serverReturnHref(query, "abc"), "/servers?q=test&version=1.20.1&pages=50&focus=abc");
  assert.equal(serverReturnHref(serverReturnQuery("", 1), "abc"), "/servers?pages=1&focus=abc");
  const seen: string[] = [];
  const result = await restoreServerPages(new URLSearchParams(query), async cursor => {
    seen.push(cursor);
    return { items: cursor ? [{ id: "1" }, { id: "2" }] : [{ id: "1" }], hasMore: true, nextCursor: "repeat", limit: 2 };
  }, new AbortController().signal);
  assert.deepEqual(seen, ["", "repeat"]);
  assert.deepEqual(result.items, [{ id: "1" }, { id: "2" }]);
});
