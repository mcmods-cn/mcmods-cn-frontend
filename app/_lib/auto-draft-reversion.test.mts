import assert from "node:assert/strict";
import test from "node:test";

import { createDraftSaveQueue, draftEditorKey, draftRevisionConflict, newDraftStorageKey, shouldPersistAutoDraft } from "./auto-draft-save-state.ts";


test("A to B to A compares only with the latest successful remote snapshot", () => {
  const initial = JSON.stringify({ title: "A" });
  const changed = JSON.stringify({ title: "B" });

  assert.equal(shouldPersistAutoDraft(initial, initial), false);
  assert.equal(shouldPersistAutoDraft(changed, initial), true);
  assert.equal(shouldPersistAutoDraft(initial, changed), true);
});

test("editing during a successful save requires an immediate follow-up snapshot", () => {
  const savedInFlight = JSON.stringify({ title: "B" });
  const latest = JSON.stringify({ title: "C" });
  assert.equal(shouldPersistAutoDraft(latest, savedInFlight), true);
  assert.equal(shouldPersistAutoDraft(savedInFlight, savedInFlight), false);
});

test("restored drafts use the restored payload as the sole remote baseline", () => {
  const restored = JSON.stringify({ title: "remote B" });
  const reverted = JSON.stringify({ title: "initial A" });
  assert.equal(shouldPersistAutoDraft(reverted, restored), true);
});

const snapshot = (title: string) => ({ projectKey: "mod:new", kind: "mod", editUrl: "/mods/new", title, payload: { title } });

test("a new or resumed editor retains a private write key and reads legacy keys", () => {
  const first = newDraftStorageKey("mod:new");
  const second = newDraftStorageKey(draftEditorKey(first));
  assert.notEqual(first, second);
  assert.equal(draftEditorKey(first), "mod:new");
  assert.equal(draftEditorKey("mod:new"), "mod:new");
  assert.equal(draftEditorKey("mod-resource:example:edit:item:ver1"), "mod-resource:example:edit:item:ver1");
});

test("missing and stale draft revisions require explicit comparison", () => {
  assert.equal(draftRevisionConflict("revision1", undefined), true);
  assert.equal(draftRevisionConflict("revision1", null), true);
  assert.equal(draftRevisionConflict("revision1", "revision0"), true);
  assert.equal(draftRevisionConflict("revision1", "revision1"), false);
  assert.equal(draftRevisionConflict("", null), true);
  assert.equal(draftRevisionConflict("", ""), false);
});

test("leaving with a save outstanding writes the final snapshot and retries failed follow-ups", async () => {
  const gate = Promise.withResolvers<void>();
  const writes: string[] = [], failures: string[] = [];
  const queue = createDraftSaveQueue(snapshot("A"), {
    isCurrent: () => true,
    save: async ({ title }) => {
      writes.push(title);
      if (writes.length === 1) await gate.promise;
      if (writes.length === 2) throw new Error("offline");
      return "saved";
    },
    saved() {},
    failed(_error, latest) { failures.push(latest.title); },
  });
  queue.update(snapshot("B"));
  const first = queue.flush();
  queue.update(snapshot("A"));
  assert.equal(queue.hasPending(), true);
  queue.flush(true);
  gate.resolve();
  await first;
  assert.deepEqual(writes, ["B", "A"]);
  assert.deepEqual(failures, ["A"]);
  assert.equal(queue.dirty(), true);
  await queue.flush();
  assert.deepEqual(writes, ["B", "A", "A"]);
  assert.equal(queue.dirty(), false);
});

test("successful completion waits for an autosave, then closes the writer", async () => {
  const gate = Promise.withResolvers<void>(), writes: string[] = [];
  const queue = createDraftSaveQueue(snapshot("A"), {
    isCurrent: () => true, save: async ({ title }) => { writes.push(title); await gate.promise; return "saved"; },
    saved() {}, failed(error) { throw error; },
  });
  queue.update(snapshot("B")); queue.flush();
  queue.update(snapshot("C"));
  const done = queue.complete(async snap => { writes.push("complete:" + snap.title); });
  assert.deepEqual(writes, ["B"]);
  gate.resolve(); await done;
  queue.update(snapshot("D")); await queue.flush();
  assert.deepEqual(writes, ["B", "complete:C"]);
});

test("switching accounts prevents old background and completion writes", async () => {
  let current = true;
  const gate = Promise.withResolvers<void>(), writes: string[] = [];
  const queue = createDraftSaveQueue(snapshot("A"), {
    isCurrent: () => current, save: async ({ title }) => { writes.push(title); await gate.promise; return "saved"; },
    saved() { assert.fail("Old response must not update the new session"); }, failed(error) { throw error; },
  });
  queue.update(snapshot("B")); const save = queue.flush();
  queue.update(snapshot("C")); current = false; gate.resolve(); await save;
  await queue.flush(true);
  await assert.rejects(queue.complete(async () => assert.fail("Wrong account")), { name: "AbortError" });
  assert.deepEqual(writes, ["B"]);
});

test("M-402 a failed draft completion leaves one recovery write available on exit", async () => {
  const writes: string[] = [];
  const queue = createDraftSaveQueue(snapshot("original"), {
    isCurrent: () => true,
    save: async (value, keepalive) => {
      assert.equal(keepalive, true);
      writes.push(value.title);
      return "saved";
    },
    saved() {}, failed(error) { throw error; },
  });
  queue.update(snapshot("committed resource"));
  await assert.rejects(queue.complete(async () => { throw new Error("receipt offline"); }), /receipt offline/);
  assert.ok(queue.dirty());
  await queue.flush(true);
  await queue.flush(true);
  assert.deepEqual(writes, ["committed resource"]);
  assert.equal(queue.dirty(), false);
});
