import test from "node:test";
import assert from "node:assert/strict";
import { nextRetryAttempt, reconnectDelay, readRealtimeStream, type RealtimeEventDetail } from "./realtime-query-cache.mts";
import { retryDelay, backendUnavailableDetails, apiErrorMessage, ApiError } from "./api-error.mts";
import { commentIntent, pendingWrite } from "./write-intent.mts";
import { assertUploadBinding } from "./mod-export-upload-store.ts";

test("backoff keeps jitter at the cap and respects gateway and quota delays", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 20].map(attempt => reconnectDelay(attempt, 0, () => 0)), [1000, 2000, 4000, 8000, 15000, 15000]);
  assert.equal(nextRetryAttempt(3, 59999), 3);
  assert.equal(nextRetryAttempt(3, 60000), 0);
  assert.ok(reconnectDelay(20, 0, () => 0.99) > 29000);
  assert.ok(reconnectDelay(1, 45) >= 45000);
  assert.equal(retryDelay("30", 1), 30);
  assert.equal(retryDelay(null, 7), 7);
  assert.equal(retryDelay(null, -1), 0);
  const data = { ready: false, status: "error", issues: [{ code: "dependency_unavailable" }] };
  assert.deepEqual(backendUnavailableDetails({ error: "unavailable", data }), data);
  for (const [status, code] of [[503, "rate_limit_unavailable"], [429, "REALTIME_CONNECTION_LIMIT"]] as const) {
    assert.equal(apiErrorMessage(new ApiError("unsafe", status, code), key => "translated " + key, ""), "translated apiErrors.HTTP_" + status);
  }
});

test("SSE parses split UTF-8 and CRLF without treating heartbeats or truncated frames as business events", async () => {
  const bytes = new TextEncoder().encode(': heartbeat\r\n\r\nid: 2\r\nevent: message.created\r\ndata: {"text":"测试"}\r\n\r\nevent: unread.changed\ndata: {}');
  const body = new ReadableStream<Uint8Array>({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); } });
  const events: RealtimeEventDetail[] = [];
  let frames = 0;
  await readRealtimeStream(body, event => events.push(event), () => { frames++; });
  assert.equal(frames, 2);
  assert.deepEqual(events, [{ id: "2", type: "message.created", data: { text: "测试" } }]);
});

test("pending comments survive refresh, bind subject, target and canonical body, and only settle the relevant receipt", async () => {
  const entries = new Map<string, string>();
  const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value), removeItem: (key: string) => entries.delete(key) } as unknown as Storage;
  const submit = (user = "A", target = "/comments/1", attachments = ["a", "b"]) => pendingWrite(storage, user, target, commentIntent("private draft", "P", attachments));
  const first = await submit();
  assert.equal(first.replay, false);
  const retry = await pendingWrite(storage, "A", "/comments/1", commentIntent(" private draft ", " p ", ["A", "a", "b"]));
  assert.equal(retry.key, first.key);
  assert.equal(retry.replay, true);
  assert.notEqual((await submit("B")).key, first.key);
  assert.notEqual((await submit("A", "/comments/2")).key, first.key);
  assert.notEqual((await submit("A", "/comments/1", ["b", "a"])).key, first.key);
  assert.doesNotMatch(JSON.stringify([...entries]), /private draft/);
  retry.settle();
  const next = await submit();
  first.settle();
  assert.notEqual(next.key, retry.key);
  assert.ok(next.current());
});

test("same-size file substitution, cross-ticket resume and stale signatures fail before PUT", () => {
  const sha256 = "a".repeat(64);
  const file = { name: "archive.zip", size: 123 };
  const resume = { objectKey: "one", originalName: file.name, contentType: "application/zip", sizeBytes: file.size, sha256, multipartUploadId: "parts" };
  const renewed = { objectKey: "one", originalName: file.name, contentType: "application/zip", sizeBytes: file.size, sha256, bucket: "b", source: "mcmods_exporter", category: "staging", multipart: { uploadId: "parts", parts: [], partSize: 1 }, expiresAt: new Date(Date.now() + 60000).toISOString() };
  assertUploadBinding(resume, file, sha256, sha256, renewed);
  assert.throws(() => assertUploadBinding(resume, file, "b".repeat(64), sha256));
  for (const patch of [{ objectKey: "two" }, { multipart: undefined }, { expiresAt: "2020-01-01" }, { sha256: "b".repeat(64) }]) {
    assert.throws(() => assertUploadBinding(resume, file, sha256, sha256, { ...renewed, ...patch }));
  }
});
