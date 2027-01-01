import { apiRequest } from "./api";
import { captureAuthenticatedSession } from "./auth";
import { withVerifiedSession } from "./verified-session-write";
import { ApiError, retryAfterSeconds } from "./api-error.mts";
import { computeFileSHA256 } from "./oss-file-hash";

export { computeFileSHA256 } from "./oss-file-hash";

export type OSSFileRecord = {
  id: string;
  bucket: string;
  endpoint: string;
  region: string;
  objectKey: string;
  category: string;
  source: string;
  originalName: string;
  sourceOriginalName?: string;
  contentType: string;
  sizeBytes: number;
  sourceSizeBytes?: number;
  sourceSha256?: string;
  storedSha256?: string;
  converted?: boolean;
  sha256: string;
  status: string;
  scanStatus: string;
  createdAt: string;
  updatedAt: string;
  url?: string;
  accessUrl?: string;
  storageUrl?: string;
  coverDisposition?: "bound" | "staged";
  blueprintId?: string;
  blueprint?: { id: string; status: string; jobId?: string; disposition?: "new" | "owned" | "public"; canEdit?: boolean; nextAction?: "edit" | "resume" | "view" };
  locked?: boolean;
  lockReason?: "creator_claim_review" | "server_review";
};

export type OSSDirectUploadTicket = {
  uploadTransport?: "relay" | "direct";
  method?: string;
  url?: string;
  accessUrl?: string;
  storageUrl?: string;
  headers?: Record<string, string>;
  bucket: string;
  objectKey: string;
  category: string;
  source: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  expiresAt?: string;
  maxInputBytes?: number;
  maxOutputBytes?: number;
  uploadRequired?: boolean;
  file?: OSSFileRecord;
  coverDisposition?: "bound" | "staged";
  blueprintId?: string;
  blueprint?: { id: string; status: string; jobId?: string; disposition?: "new" | "owned" | "public"; canEdit?: boolean; nextAction?: "edit" | "resume" | "view" };
  multipart?: {
    uploadId: string;
    partSize: number;
    parts: Array<{
      partNumber: number;
      sizeBytes: number;
      method: string;
      url: string;
      headers?: Record<string, string>;
    }>;
  };
};

export type OSSUploadMetrics = {
  loadedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  etaSeconds: number;
  retryCount: number;
  stalled: boolean;
  multipart: boolean;
};

// A conflict from a non-overwriting PUT can mean a prior send succeeded.
// Only the API's byte and ownership verification can establish that.
export class OSSPutError extends Error {
  status: number;
  retryAfter: number;
  constructor(message: string, status = 0, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
export class OSSPutUnconfirmed extends OSSPutError {}

export type OSSPutOptions = {
  signal?: AbortSignal;
  completedPartNumbers?: Iterable<number>;
  onPartComplete?: (partNumber: number) => void;
};

export async function uploadUserFileToOSS(
  file: File,
  token: string,
  source = "playground",
  onProgress?: (loaded: number, total: number, metrics: OSSUploadMetrics) => void,
  signal?: AbortSignal,
  authorizeTicket?: (presign: () => Promise<OSSDirectUploadTicket>) => Promise<OSSDirectUploadTicket>,
) {
  return uploadBoundFile(file, token, {
    root: "/api/v1/users/me/oss/uploads", source, category: source, signal, onProgress, authorizeTicket,
  });
}

type BoundUpload = {
  root: string;
  category?: string;
  source: string;
  contentType?: string;
  fields?: Record<string, string>;
  uploadTransport?: "relay";
  session?: ReturnType<typeof captureAuthenticatedSession>;
  signal?: AbortSignal;
  onProgress?: Parameters<typeof putFileToOSS>[2];
  authorizeTicket?: Parameters<typeof uploadUserFileToOSS>[5];
  onReceipt?: (discard: () => void) => void;
  onRegistered?: (record: OSSFileRecord) => void;
  onHashProgress?: (loaded: number, total: number) => void;
  onTransferring?: () => void;
  onConfirming?: () => void;
  onReused?: (record: OSSFileRecord) => void;
};

// Persist completion fields only, never signed URLs, tokens or headers.
const pendingReceipts = new Map<string, string>();
function saveReceipt(key: string, value?: string) {
  if (value) pendingReceipts.set(key, value);
  else pendingReceipts.delete(key);
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch { /* The current page still owns the receipt. */ }
}

function pendingReceipt(key: string, sha256: string, file: File): OSSDirectUploadTicket | undefined {
  let raw = pendingReceipts.get(key);
  try { raw ??= sessionStorage.getItem(key) ?? undefined; } catch { /* Storage disabled. */ }
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    if (saved.sha256 === sha256 && saved.sizeBytes === file.size && saved.objectKey && saved.originalName) {
      return { ...saved, multipart: saved.multipartUploadId ? { uploadId: saved.multipartUploadId, parts: [], partSize: 0 } : undefined };
    }
  } catch { /* Ignore a corrupt tab-local receipt. */ }
  saveReceipt(key);
}

export async function uploadBoundFile(file: File, token: string, options: BoundUpload) {
  const { root, category, source, onProgress, fields } = options;
  const session = options.session ?? captureAuthenticatedSession(token);
  const signal = options.signal ? AbortSignal.any([options.signal, session.signal]) : session.signal;
  const sha256 = await computeFileSHA256(file, { signal, onProgress: options.onHashProgress });
  signal.throwIfAborted();
  const blueprint = source === "blueprint";
  const scope = source.startsWith("sticker-upload:") ? "sticker-upload" : source;
  const key = "mcmods:upload:" + JSON.stringify([session.subjectId, root, category, scope, file.name, sha256]);
  const endpoint = root + "/complete";
  const sign = () => apiRequest<OSSDirectUploadTicket>(
    root.endsWith("/evidence/uploads") ? root : root + "/presign", {
      method: "POST", signal,
      body: JSON.stringify({
        originalName: file.name, contentType: options.uploadTransport ? options.contentType : file.type || options.contentType || "application/octet-stream",
        uploadTransport: options.uploadTransport,
        sizeBytes: file.size, sha256, category, source, ...fields,
      }),
    }, token);
  const presign = () => options.authorizeTicket ? options.authorizeTicket(sign)
    : withVerifiedSession(token, session, sign, signal);
  const abandon = async (ticket: OSSDirectUploadTicket) => {
    if (!ticket.multipart || !session.isCurrent()) return;
    const cleanup = AbortSignal.any([session.signal, AbortSignal.timeout(5000)]);
    await withVerifiedSession(token, session, () => abortMultipartUpload(endpoint, ticket, token, cleanup), cleanup)
      .catch(() => undefined); // The server independently reaps inactive multipart sessions.
  };
  let ticket = pendingReceipt(key, sha256, file);
  if (!ticket) {
    for (let renewal = 0; ; renewal++) {
      ticket = await presign();
      if (ticket.uploadRequired === false) {
        // A deduplicated blueprint can have a navigation receipt without a new OSS file.
        const fileRecord = ticket.file ?? (blueprint && (ticket.blueprintId || ticket.blueprint?.id)
          ? { id: "", blueprintId: ticket.blueprintId, blueprint: ticket.blueprint } as OSSFileRecord : undefined);
        if (!fileRecord || (!fileRecord.id && !(blueprint && (fileRecord.blueprintId || fileRecord.blueprint?.id)))) {
          throw new Error("Missing reusable upload record");
        }
        const reused = normalizeUploadResult(fileRecord, ticket);
        options.onRegistered?.(reused);
        options.onReused?.(reused);
        return reused;
      }
      try {
        signal.throwIfAborted();
        if (options.uploadTransport === "relay") {
          options.onTransferring?.();
          const isBlueprintUpload = blueprint || source.startsWith("blueprint_cover:");
          // Only a local, known endpoint may receive the user's session and ticket.
          const path = isBlueprintUpload ? "/api/v1/blueprints/uploads/content" : root + "/content";
          const headers = new Headers(ticket.headers);
          if (ticket.uploadTransport !== "relay" || ticket.url !== path || ticket.method !== "PUT" ||
              !headers.get("X-Upload-Ticket") || ticket.multipart ||
              (isBlueprintUpload && (headers.get("Content-Type") !== "application/octet-stream" || typeof ticket.category !== "string" ||
                ticket.source !== source || ticket.sizeBytes !== file.size || ticket.sha256 !== sha256 ||
                ticket.contentType !== options.contentType || !ticket.objectKey || !ticket.originalName))) {
            throw new Error("Invalid relay upload ticket");
          }
          const report = createUploadReporter(file.size, false, onProgress);
          // Fetch provides no intermediate byte count. Report only confirmed bytes.
          // A failed PUT must never enter completion recovery.
          for (let attempt = 0; ; attempt++) {
            try {
              report(0, attempt, false, true);
              await withVerifiedSession(token, session, () => apiRequest<void>(path, {
                method: "PUT", headers, body: file, redirect: "error", expectedStatus: 204, signal,
              }, token), signal);
              report(file.size, attempt, false, true);
              break;
            } catch (error) {
              signal.throwIfAborted();
              if (attempt || !(error instanceof TypeError) ||
                  (ticket.expiresAt && Date.parse(ticket.expiresAt) <= Date.now())) throw error;
              await uploadRetryDelay(500, signal);
            }
          }
        } else {
          await putFileToOSS(ticket, file, onProgress, { signal });
        }
        break;
      } catch (error) {
        if (!ticket.multipart && error instanceof OSSPutUnconfirmed) break;
        await abandon(ticket);
        if (!renewal && error instanceof OSSPutError && error.status === 403 && ticket.expiresAt
            && Date.parse(ticket.expiresAt) <= Date.now()) continue;
        throw error;
      }
    }
    saveReceipt(key, JSON.stringify({ ...ossUploadCompletionPayload(ticket), maxOutputBytes: ticket.maxOutputBytes }));
  }
  const receipt = pendingReceipts.get(key);
  options.onReceipt?.(() => {
    if (pendingReceipts.get(key) === receipt) saveReceipt(key);
  });
  options.onConfirming?.();
  try {
    const record = await completeOSSUpload<OSSFileRecord>(endpoint, ticket, token, signal,
      write => withVerifiedSession(token, session, async () => {
        const result = await write();
        if (!result?.id && !(blueprint && (result?.blueprintId || result?.blueprint?.id))) throw new Error("Missing upload receipt");
        const verified = normalizeUploadResult(result, ticket);
        options.onRegistered?.(verified);
        return verified;
      }, signal));
    saveReceipt(key);
    return record;
  } catch (error) {
    if (error instanceof ApiError && error.code !== "OSS_PREPARING" && [400, 404, 409, 410, 422].includes(error.status)) saveReceipt(key);
    throw error;
  }
}

export function markdownForUploadedFile(file: File, url: string) {
  const escapedName = file.name.replace(/[\r\n]+/g, " ").replace(/[!-/:-@[-\x60{-~]/g, "\\$&");
  const destination = url.replace(/[<>\s\\()]/g, char => encodeURIComponent(char).replace("(", "%28").replace(")", "%29"));
  return `${file.type.startsWith("image/") ? "!" : ""}[${escapedName}](${destination})`;
}

export function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export async function putFileToOSS(
  ticket: OSSDirectUploadTicket,
  file: File,
  onProgress?: (loaded: number, total: number, metrics: OSSUploadMetrics) => void,
  options: OSSPutOptions = {},
) {
  if (options.signal?.aborted) throw new DOMException("OSS upload aborted", "AbortError");
  if (ticket.maxInputBytes !== undefined && (!Number.isSafeInteger(ticket.maxInputBytes) || file.size > ticket.maxInputBytes)) {
    throw new ApiError("Upload exceeds ticket budget", 413, "OSS_RASTER_LIMIT");
  }
  if (ticket.sizeBytes !== undefined && ticket.sizeBytes !== file.size) throw new Error("Upload size mismatch");
  if (ticket.multipart) {
    await putMultipartFileToOSS(ticket, file, onProgress, options);
    return;
  }
  if (!ticket.url) throw new Error("OSS upload ticket has no upload URL");
  const report = createUploadReporter(file.size, false, onProgress);
  await uploadWithRetry(
    ticket.method || "PUT",
    ticket.url,
    ticket.headers,
    file,
    (loaded, retryCount, stalled) => report(loaded, retryCount, stalled),
    options.signal,
    true,
  );
  report(file.size, 0, false, true);
}

function ossUploadCompletionPayload(ticket: OSSDirectUploadTicket, multipartAction = "complete") {
  return {
    objectKey: ticket.objectKey,
    originalName: ticket.originalName,
    contentType: ticket.contentType,
    sizeBytes: ticket.sizeBytes,
    sha256: ticket.sha256,
    category: ticket.category,
    source: ticket.source,
    ...(ticket.source === "iconexporter" || ticket.source === "blueprint" || ticket.source?.startsWith("blueprint_cover:") ? {} : {
      multipartUploadId: ticket.multipart?.uploadId || "",
      multipartAction: ticket.multipart ? multipartAction : "",
    }),
  };
}

export async function completeOSSUpload<T = OSSFileRecord>(
  endpoint: string,
  ticket: OSSDirectUploadTicket,
  token: string,
  signal?: AbortSignal,
  authorize?: (write: () => Promise<T>) => Promise<T>,
) {
  const body = JSON.stringify(ossUploadCompletionPayload(ticket));
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    try {
      const write = () => apiRequest<T>(endpoint, { method: "POST", body, signal }, token);
      return await (authorize ? authorize(write) : write());
    } catch (error) {
      signal?.throwIfAborted();
      const temporary = error instanceof TypeError || error instanceof ApiError
        && !["OSS_UPLOAD_READ_DENIED", "OSS_STORAGE_DISABLED", "OSS_STORAGE_UNAVAILABLE"].includes(error.code)
        && error.retryAfter <= 60 && (error.code === "OSS_PREPARING" || [408, 429, 500, 502, 503, 504].includes(error.status));
      if (attempt >= 2 || !temporary) throw error;
      const delay = (error instanceof ApiError && error.retryAfter * 1000) || 500 * 2 ** attempt;
      await uploadRetryDelay(error instanceof ApiError && error.code === "OSS_PREPARING" ? Math.max(2000, delay) : error instanceof ApiError && error.code === "OSS_READ_RETRY" ? Math.max(1000, delay) : delay, signal);
    }
  }
}

export async function abortMultipartUpload(endpoint: string, ticket: OSSDirectUploadTicket, token: string, signal = AbortSignal.timeout(5000)) {
  if (!ticket.multipart?.uploadId) return;
  try {
    await apiRequest(endpoint, {
      method: "POST",
      signal, body: JSON.stringify(ossUploadCompletionPayload(ticket, "abort")),
    }, token);
  } catch {
    // An OSS lifecycle rule remains the final cleanup safety net when the
    // browser loses connectivity before the abort request can reach the API.
  }
}

async function putMultipartFileToOSS(
  ticket: OSSDirectUploadTicket,
  file: File,
  onProgress?: (loaded: number, total: number, metrics: OSSUploadMetrics) => void,
  options: OSSPutOptions = {},
) {
  const multipart = ticket.multipart;
  if (!multipart || multipart.parts.length === 0 || multipart.partSize <= 0) {
    throw new Error("OSS multipart upload ticket is incomplete");
  }
  if (multipart.parts.length !== Math.ceil(file.size / multipart.partSize) || multipart.parts.some((part, index) =>
    part.partNumber !== index + 1 || part.sizeBytes !== Math.min(multipart.partSize, file.size - index * multipart.partSize))) {
    throw new Error("Invalid multipart byte ranges");
  }
  const report = createUploadReporter(file.size, true, onProgress);
  const completed = new Set(options.completedPartNumbers || []);
  const loadedByPart = multipart.parts.map((part) => completed.has(part.partNumber) ? part.sizeBytes : 0);
  const controller = new AbortController();
  const pendingPartIndexes = multipart.parts
    .map((part, index) => completed.has(part.partNumber) ? -1 : index)
    .filter((index) => index >= 0);
  let nextPendingPart = 0;
  let highestRetry = 0;
  const abort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", abort, { once: true });

  const reportAggregate = (retryCount: number, stalled: boolean, final = false) => {
    highestRetry = Math.max(highestRetry, retryCount);
    report(loadedByPart.reduce((sum, value) => sum + value, 0), highestRetry, stalled, final);
  };
  const worker = async () => {
    for (;;) {
      if (controller.signal.aborted) throw new DOMException("OSS upload aborted", "AbortError");
      const index = pendingPartIndexes[nextPendingPart];
      nextPendingPart += 1;
      if (index === undefined) return;
      const part = multipart.parts[index];
      const start = (part.partNumber - 1) * multipart.partSize;
      const body = file.slice(start, start + part.sizeBytes);
      await uploadWithRetry(
        part.method || "PUT",
        part.url,
        part.headers,
        body,
        (loaded, retryCount, stalled) => {
          loadedByPart[index] = Math.min(part.sizeBytes, loaded);
          reportAggregate(retryCount, stalled);
        },
        controller.signal,
      );
      loadedByPart[index] = part.sizeBytes;
      completed.add(part.partNumber);
      options.onPartComplete?.(part.partNumber);
      reportAggregate(0, false);
    }
  };

  try {
    reportAggregate(0, false);
    await Promise.all(Array.from({ length: Math.min(4, pendingPartIndexes.length) }, () => worker()));
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", abort);
  }
  report(file.size, highestRetry, false, true);
}

async function uploadWithRetry(
  method: string,
  url: string,
  rawHeaders: Record<string, string> | undefined,
  body: Blob,
  onProgress: (loaded: number, retryCount: number, stalled: boolean) => void,
  signal?: AbortSignal,
  single = false,
) {
  const maximumRetries = 3;
  for (let retryCount = 0; retryCount <= maximumRetries; retryCount += 1) {
    if (signal?.aborted) throw new DOMException("OSS upload aborted", "AbortError");
    try {
      await uploadBlobWithXHR(method, url, rawHeaders, body, (loaded, stalled) => onProgress(loaded, retryCount, stalled), signal);
      return;
    } catch (error) {
      if (signal?.aborted || error instanceof DOMException && error.name === "AbortError") throw error;
      if (!(error instanceof OSSPutError) || retryCount >= maximumRetries || error.retryAfter > 60
        || (single && error instanceof OSSPutUnconfirmed)
        || !(error.status === 429 || (!single && (error.status === 0 || error.status === 408 || error.status >= 500)))) throw error;
      onProgress(0, retryCount + 1, false);
      await uploadRetryDelay(error.retryAfter * 1000 || 500 * 2 ** retryCount, signal);
    }
  }
}

async function uploadBlobWithXHR(
  method: string,
  url: string,
  rawHeaders: Record<string, string> | undefined,
  body: Blob,
  onProgress: (loaded: number, stalled: boolean) => void,
  signal?: AbortSignal,
) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders ?? {})) {
    if (!["host", "content-length"].includes(key.toLowerCase())) headers.set(key, value);
  }
  if (!headers.has("Content-Type") && body.type) headers.set("Content-Type", body.type);
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    let stalled = false;
    let settled = false;
    let stallTimer = 0;
    const clear = () => {
      window.clearTimeout(stallTimer);
      signal?.removeEventListener("abort", abort);
    };
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clear();
      action();
    };
    const armStallTimer = () => {
      window.clearTimeout(stallTimer);
      stallTimer = window.setTimeout(() => {
        stalled = true;
        onProgress(0, true);
        request.abort();
      }, 30_000);
    };
    const abort = () => request.abort();
    request.open(method, url, true);
    headers.forEach((value, key) => request.setRequestHeader(key, value));
    request.upload.onprogress = (event) => {
      armStallTimer();
      onProgress(event.loaded, false);
    };
    const lostResponse = (message: string) => new OSSPutUnconfirmed(message);
    request.onerror = () => finish(() => reject(lostResponse("OSS upload network error")));
    request.onabort = () => finish(() => reject(stalled ? lostResponse("OSS upload stalled for 30 seconds") : new DOMException("OSS upload aborted", "AbortError")));
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(body.size, false);
        finish(resolve);
        return;
      }
      const message = "OSS upload failed: HTTP " + request.status;
      const Failure = [0, 408, 409, 412].includes(request.status) || request.status >= 500 ? OSSPutUnconfirmed : OSSPutError;
      finish(() => reject(new Failure(message, request.status, retryAfterSeconds(request.getResponseHeader?.("Retry-After") ?? null))));
    };
    signal?.addEventListener("abort", abort, { once: true });
    armStallTimer();
    request.send(body);
  });
}

function createUploadReporter(
  totalBytes: number,
  multipart: boolean,
  onProgress?: (loaded: number, total: number, metrics: OSSUploadMetrics) => void,
) {
  const startedAt = performance.now();
  let maximumLoaded = 0;
  let lastEmittedAt = 0;
  return (loadedBytes: number, retryCount: number, stalled: boolean, final = false) => {
    maximumLoaded = Math.max(maximumLoaded, Math.min(totalBytes, loadedBytes));
    const now = performance.now();
    if (!final && !stalled && now - lastEmittedAt < 100) return;
    lastEmittedAt = now;
    const elapsedSeconds = Math.max(0.001, (now - startedAt) / 1000);
    const bytesPerSecond = maximumLoaded / elapsedSeconds;
    const etaSeconds = bytesPerSecond > 0 ? Math.max(0, (totalBytes - maximumLoaded) / bytesPerSecond) : 0;
    onProgress?.(maximumLoaded, totalBytes, {
      loadedBytes: maximumLoaded, totalBytes, bytesPerSecond, etaSeconds,
      retryCount, stalled, multipart,
    });
  };
}

function uploadRetryDelay(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("OSS upload aborted", "AbortError"));
      return;
    }
    const abort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("OSS upload aborted", "AbortError"));
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

function normalizeUploadResult(record: OSSFileRecord, ticket: OSSDirectUploadTicket) {
  if (ticket.maxOutputBytes !== undefined && (!Number.isSafeInteger(ticket.maxOutputBytes) || record.sizeBytes > ticket.maxOutputBytes)) {
    throw new ApiError("Receipt exceeds ticket budget", 413, "OSS_RASTER_LIMIT");
  }
  const coverDisposition = record.coverDisposition ?? ticket.coverDisposition;
  return {
    ...record,
    coverDisposition,
    // Only a reuse receipt describes the final object at the top level.
    // A normal presign points to staging, which conversion can consume.
    accessUrl: record.accessUrl || record.url || (ticket.uploadRequired === false ? ticket.accessUrl : undefined),
    storageUrl: record.storageUrl || (ticket.uploadRequired === false ? ticket.storageUrl : undefined),
    blueprintId: coverDisposition === "staged" ? undefined : record.blueprintId || ticket.blueprintId || record.blueprint?.id || ticket.blueprint?.id,
    blueprint: record.blueprint || ticket.blueprint,
  };
}
