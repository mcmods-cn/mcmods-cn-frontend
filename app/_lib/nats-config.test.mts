import assert from "node:assert/strict";
import test from "node:test";

import { buildNATSUpdatePayload, supportsLimits, validJetSettings, bytesPerMiB, streamCapacityBytes, type NATSConfig } from "./nats-config.mts";

test("NATS update payload always includes reliability settings and explicit secret actions", () => {
  const draft: NATSConfig = {
    revision: "a".repeat(64),
    enabled: true,
    url: "nats://127.0.0.1:4222",
    username: "worker",
    password: "",
    hasPassword: true,
    clearPassword: true,
    token: "replacement",
    hasToken: true,
    clearToken: false,
    subjectPrefix: "mcmods",
    tasks: [{ code: "ai", enabled: true, subject: "ai.tasks", queueGroup: "ai", maxConcurrent: 2, timeoutSeconds: 300 }],
    outboxEnabled: false,
    realtime: true,
    jetStream: { enabled: true, stream: "MCMODS_TASKS", maxDeliver: 8, ackWaitSeconds: 300, publishTimeoutSeconds: 5 },
    status: { enabled: true, connected: true, url: "nats://127.0.0.1:4222", subjectPrefix: "mcmods", tasks: [], jetStream: true },
  };

  assert.deepEqual(buildNATSUpdatePayload(draft), {
    revision: "a".repeat(64),
    enabled: true,
    url: "nats://127.0.0.1:4222",
    username: "worker",
    password: "",
    clearPassword: true,
    token: "replacement",
    clearToken: false,
    subjectPrefix: "mcmods",
    tasks: draft.tasks,
    outboxEnabled: true,
    realtime: true,
    jetStream: draft.jetStream,
  });
  draft.jetStream.newStreamMaxBytes = 256 * bytesPerMiB;
  assert.equal(Object.hasOwn(buildNATSUpdatePayload(draft).jetStream, "newStreamMaxBytes"), false, "untouched budgets retain database precision");
  assert.equal(buildNATSUpdatePayload(draft, streamCapacityBytes("16.5")).jetStream.newStreamMaxBytes, 17_301_504);
  assert.equal(draft.jetStream.newStreamMaxBytes, 268_435_456, "editing a payload must not mutate the last read snapshot");
});

test("stream capacity edits require a positive, exactly representable number of bytes", () => {
  assert.equal(streamCapacityBytes(String(1 / bytesPerMiB)), 1);
  for (const invalid of ["", "0", "-1", "0.1", "Infinity", "1e300", "not a number"]) {
    assert.equal(streamCapacityBytes(invalid), undefined, invalid);
  }
});

test("B07/B08 writes only editable limits in seconds and bytes, never legacy aliases or fleet state", () => {
  const jetStream = { enabled: true, stream: "TEST", maxDeliver: 5, ackWaitSeconds: 60, publishTimeoutSeconds: 3,
    replicas: 3 as const, maxAgeSeconds: 86400, maxBytes: 4294967296, deadLetterMaxAgeSeconds: 604800, deadLetterMaxBytes: 536870912 };
  const draft = {
    enabled: true, revision: "opaque", username: "app", url: "nats://local", hasPassword: false, hasToken: true,
    tasks: [], realtime: true, outboxEnabled: true, subjectPrefix: "test",
    jetStream: { ...jetStream, newStreamMaxBytes: 4294967296, unknown: true },
    fleet: { instances: null, pending: 1, failed: 0, applied: 0, missing: 1, expected: 2 },
    status: { enabled: true, connected: false, jetStream: false, url: "", subjectPrefix: "", tasks: null },
  };
  const payload = buildNATSUpdatePayload(draft, 100);
  assert.deepEqual(payload.jetStream, { ...jetStream, maxBytes: 100 });
  for (const field of ["replicas", "status", "fleet", "hasPassword", "hasToken"]) assert.ok(!Object.hasOwn(payload, field));
  assert.ok(!supportsLimits({ ...jetStream, replicas: undefined }));
  for (const invalid of [{ replicas: 2 }, { maxBytes: Number.MAX_SAFE_INTEGER + 1 }, { deadLetterMaxBytes: 1.5 }, { maxAgeSeconds: 599 }, { deadLetterMaxAgeSeconds: 31536001 }]) {
    const broken = { ...jetStream, ...invalid } as NATSConfig["jetStream"];
    assert.equal(validJetSettings(broken), false);
    assert.throws(() => buildNATSUpdatePayload({ ...draft, jetStream: broken }));
  }
});

test("all eight UI dictionaries resolve NATS rollout messages", async () => {
  const { loadLocaleDictionary, readMessage } = await import("./locale-dictionaries.mts");
  const { uiLocaleCodes } = await import("./ui-locale.mts");
  for (const code of uiLocaleCodes) {
    const { default: messages } = await loadLocaleDictionary(code);
    for (const field of ["replicas", "capacity", "counts", "pending", "failed", "target", "applied", "deadLetterMaxBytes", "deadLetterMaxAgeSeconds"]) {
      assert.ok(readMessage(messages, "admin.nats." + field), code + " " + field);
    }
  }
});

test("M-178 preserves remote task changes and requires per-field decisions for overlaps and deletion", async () => {
  const { mergeNATSTasks } = await import("./nats-config.mts");
  const row = { code: "work", enabled: true, subject: "jobs", queueGroup: "q", maxConcurrent: 2, timeoutSeconds: 4 };
  const mine = { ...row, maxConcurrent: 5 }, remote = { ...row, timeoutSeconds: 7 };
  const added = { ...row, code: "new" };
  const safe = mergeNATSTasks([row], [mine], [added, remote]);
  assert(safe.ready);
  assert.deepEqual(safe.tasks, [added, { ...remote, maxConcurrent: 5 }]);
  const conflict = { ...remote, maxConcurrent: 3 };
  assert(!mergeNATSTasks([row], [mine], [conflict]).ready);
  assert.deepEqual(mergeNATSTasks([row], [mine], [conflict], { "work.maxConcurrent": "local" }).tasks, safe.tasks.slice(1));
  assert(!mergeNATSTasks([row], [], [remote]).ready);
  assert(!mergeNATSTasks([row], [mine], []).ready);
  assert.deepEqual(mergeNATSTasks([row], [row], []).tasks, []);
  assert(!mergeNATSTasks([row], [mine, row], []).ready);
  assert(!mergeNATSTasks([], [{ ...row, code: " " }], []).ready);
});
