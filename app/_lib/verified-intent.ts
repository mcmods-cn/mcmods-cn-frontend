import { apiRequest } from "./api";
import { captureAuthenticatedSession } from "./auth";
import { withVerifiedSession } from "./verified-session-write";
import { pendingWrite } from "./write-intent.mts";

export async function createAITask(token: string, payload: object, signal?: AbortSignal) {
  const session = captureAuthenticatedSession(token);
  const path = "/api/v1/admin/ai/tasks";
  const lifetime = signal ? AbortSignal.any([signal, session.signal]) : session.signal;
  const intent = await pendingWrite(sessionStorage, session.subjectId, path, payload);
  const result = await withVerifiedSession(token, session, async () => {
    if (!session.isCurrent() || !intent.current()) throw new DOMException("Expired intent", "AbortError");
    return apiRequest<{ id: string; taskUid: string; status: string }>(path, {
      method: "POST", headers: { "Idempotency-Key": intent.key }, body: JSON.stringify(payload), signal: lifetime,
    }, token);
  }, lifetime);
  if (!result.id) throw new Error("Missing task receipt");
  intent.settle();
  return result;
}

export async function resolveReport(token: string, reportId: string, payload: object) {
  const session = captureAuthenticatedSession(token);
  const report = "/api/v1/admin/reports/" + encodeURIComponent(reportId);
  const path = report + "/resolve";
  const intent = await pendingWrite(sessionStorage, session.subjectId, path, payload);
  await withVerifiedSession(token, session, async () => {
    if (intent.replay) {
      const latest = await apiRequest<{ status: string; claimedByCurrentUser: boolean }>(report, { signal: session.signal }, token);
      if (latest.status !== "in_review" || !latest.claimedByCurrentUser) throw new Error("Reload this report before continuing.");
    }
    if (!session.isCurrent() || !intent.current()) throw new DOMException("Expired intent", "AbortError");
    await apiRequest(path, {
      method: "POST", body: JSON.stringify({ ...payload, idempotencyKey: intent.key }), signal: session.signal,
    }, token);
  });
  intent.settle();
}

export async function submitAdminIntent<T>(token: string, path: string, payload: object) {
  const session = captureAuthenticatedSession(token);
  const intent = await pendingWrite(sessionStorage, session.subjectId, path, payload);
  const receipt = await withVerifiedSession(token, session, async () => {
    if (!intent.current()) throw new DOMException("Expired intent", "AbortError");
    return apiRequest<T>(path, {
      method: "POST", headers: { "Idempotency-Key": intent.key }, body: JSON.stringify(payload), signal: session.signal,
    }, token);
  });
  intent.settle();
  return receipt;
}

export async function runSeedCrawler(token: string, payload: object, signal?: AbortSignal) {
  const session = captureAuthenticatedSession(token);
  const path = "/api/v1/admin/seed-crawler/runs";
  const lifetime = signal ? AbortSignal.any([signal, session.signal]) : session.signal;
  const intent = await pendingWrite(sessionStorage, session.subjectId, path, payload);
  const result = await withVerifiedSession(token, session, async () => {
    if (!session.isCurrent() || !intent.current()) throw new DOMException("Expired intent", "AbortError");
    return apiRequest<{ id: string; configRevision: number; dryRun: boolean; status: string }>(path, {
      method: "POST", headers: { "Idempotency-Key": intent.key }, body: JSON.stringify(payload), signal: lifetime,
    }, token);
  }, lifetime);
  if (!result.id || !Number.isSafeInteger(result.configRevision)) throw new Error("Missing task receipt");
  intent.settle();
  return result;
}
