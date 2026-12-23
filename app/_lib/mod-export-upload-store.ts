import type { OSSDirectUploadTicket } from "./oss-upload";

export type UploadResumeIdentity = Pick<OSSDirectUploadTicket, "objectKey" | "originalName" | "contentType" | "sizeBytes" | "sha256"> & { multipartUploadId: string };

export function uploadResumeIdentity(ticket: UploadResumeIdentity | OSSDirectUploadTicket): UploadResumeIdentity {
  return {
    objectKey: ticket.objectKey,
    originalName: ticket.originalName,
    contentType: ticket.contentType,
    sizeBytes: ticket.sizeBytes,
    sha256: ticket.sha256,
    multipartUploadId: "multipartUploadId" in ticket ? ticket.multipartUploadId : ticket.multipart?.uploadId || "",
  };
}

export type PersistedModExportUploadTask = {
  key: string;
  subjectId: string;
  siteId: string;
  targetVersionId: string;
  overwriteExistingImportData: boolean;
  phase: "uploading" | "confirming" | "importing";
  sha256?: string;
  attempt?: string;
  completion?: { category: string; source: string };
  fileId?: string;
  ticket?: UploadResumeIdentity;
  completedPartNumbers: number[];
  jobId?: string;
  createdAt: number;
  updatedAt: number;
};

type PersistedModExportUploadFile = {
  key: string;
  file: File;
};

const databaseName = "mcmods-cn-import-uploads";
const taskStore = "tasks";
const fileStore = "files";

export function modExportUploadTaskKey(siteId: string, targetVersionId: string, subjectId: string) {
  if (!siteId || !targetVersionId || /[:\s]/.test(siteId + targetVersionId)) throw new Error("Invalid upload target");
  const normalizedSubjectId = normalizeSubjectId(subjectId);
  return `exporter:${normalizedSubjectId}:${siteId}:${targetVersionId}`;
}

export function persistedModExportUploadTaskBelongsToSubject(
  task: PersistedModExportUploadTask,
  subjectId: string,
) {
  let normalizedSubjectId: string;
  try {
    normalizedSubjectId = normalizeSubjectId(subjectId);
  } catch {
    return false;
  }
  if (!task.siteId || !task.targetVersionId || /[:\s]/.test(task.siteId + task.targetVersionId)) return false;
  return task.subjectId === normalizedSubjectId &&
    task.key === modExportUploadTaskKey(task.siteId, task.targetVersionId, normalizedSubjectId);
}

export async function createPersistedModExportUploadTask(
  task: PersistedModExportUploadTask,
  file: File,
) {
  if (!task.attempt || !task.sha256 || !/^[a-f0-9]{64}$/.test(task.sha256) || !persistedModExportUploadTaskBelongsToSubject(task, task.subjectId)) {
    throw new Error("The upload task is not bound to a valid user public ID.");
  }
  await requestPersistentBrowserStorage();
  await withUploadTransaction([taskStore, fileStore], "readwrite", (transaction) => {
    transaction.objectStore(taskStore).add(sanitizeTask(task));
    transaction.objectStore(fileStore).put({ key: task.key, file } satisfies PersistedModExportUploadFile);
  });
}

export async function readPersistedModExportUploadTask(key: string, subjectId: string) {
  return withUploadTransaction([taskStore, fileStore], "readonly", async (transaction) => {
    const [task, fileRecord] = await Promise.all([
      requestPromise<PersistedModExportUploadTask | undefined>(transaction.objectStore(taskStore).get(key)),
      requestPromise<PersistedModExportUploadFile | undefined>(transaction.objectStore(fileStore).get(key)),
    ]);
    if (!task || (!fileRecord?.file && !task.fileId && !task.jobId && !task.completion) || !persistedModExportUploadTaskBelongsToSubject(task, subjectId)) return undefined;
    if (task.key !== key || (fileRecord && fileRecord.key !== key)) return undefined;
    return { task: sanitizeTask(task), file: fileRecord?.file };
  });
}

// The lock protects transport and cancellation. The IDB generation also
// fences late callbacks queued by a previous owner after its page closed.
export async function claimUploadTask(task: PersistedModExportUploadTask) {
  return withUploadTransaction([taskStore], "readwrite", async transaction => {
    const store = transaction.objectStore(taskStore);
    const current = await requestPromise<PersistedModExportUploadTask | undefined>(store.get(task.key));
    if (!current || current.attempt !== task.attempt || !persistedModExportUploadTaskBelongsToSubject(current, task.subjectId)) {
      throw new DOMException("Superseded upload", "AbortError");
    }
    const claimed = sanitizeTask({ ...current, attempt: crypto.randomUUID(), updatedAt: Date.now() });
    store.put(claimed);
    return claimed;
  });
}

export function withUploadOwnership<T>(key: string, run: () => Promise<T>, observe: () => void) {
  if (!navigator.locks) throw new Error("This browser cannot safely coordinate concurrent uploads");
  return navigator.locks.request("mcmods:" + key, { ifAvailable: true }, lock => lock ? run() : observe());
}

export async function updatePersistedModExportUploadTask(
  key: string,
  subjectId: string,
  patch: Partial<Omit<PersistedModExportUploadTask, "key" | "subjectId" | "siteId" | "targetVersionId" | "createdAt" | "sha256" | "attempt">>,
  attempt?: string,
) {
  await withUploadTransaction([taskStore], "readwrite", async (transaction) => {
    const store = transaction.objectStore(taskStore);
    const current = await requestPromise<PersistedModExportUploadTask | undefined>(store.get(key));
    if (current?.attempt !== attempt) throw new DOMException("Superseded upload", "AbortError");
    if (current && persistedModExportUploadTaskBelongsToSubject(current, subjectId)) {
      const completedPartNumbers = [...new Set([...current.completedPartNumbers, ...(patch.completedPartNumbers ?? [])])].sort((a, b) => a - b);
      store.put(sanitizeTask({ ...current, ...patch, completedPartNumbers, subjectId: current.subjectId, updatedAt: Date.now() }));
    }
  });
}

export async function deletePersistedModExportUploadTask(key: string, subjectId: string, attempt?: string) {
  await withUploadTransaction([taskStore, fileStore], "readwrite", async (transaction) => {
    const store = transaction.objectStore(taskStore);
    const current = await requestPromise<PersistedModExportUploadTask | undefined>(store.get(key));
    if (current?.attempt !== attempt) throw new DOMException("Superseded upload", "AbortError");
    if (current && persistedModExportUploadTaskBelongsToSubject(current, subjectId)) {
      store.delete(key);
      transaction.objectStore(fileStore).delete(key);
    }
  });
}

function sanitizeTask(task: PersistedModExportUploadTask): PersistedModExportUploadTask {
  return { ...task, ticket: task.ticket && uploadResumeIdentity(task.ticket) };
}

function openUploadDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 2);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new DOMException("Upload storage is blocked", "InvalidStateError")); };
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(taskStore)) {
        database.createObjectStore(taskStore, { keyPath: "key" });
      } else {
        // Remove live URLs from every account's v1 records in the upgrade transaction.
        const cursor = request.transaction!.objectStore(taskStore).openCursor();
        cursor.onsuccess = () => {
          if (!cursor.result) return;
          cursor.result.update(sanitizeTask(cursor.result.value as PersistedModExportUploadTask));
          cursor.result.continue();
        };
      }
      if (!database.objectStoreNames.contains(fileStore)) {
        database.createObjectStore(fileStore, { keyPath: "key" });
      }
    };
    request.onerror = () => reject(request.error || new Error("Failed to open the upload task database."));
    request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); };
  });
}

function requestPromise<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onerror = () => reject(request.error || new Error("Upload task storage request failed."));
    request.onsuccess = () => { resolve(request.result); };
  });
}

function transactionCompletion(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.onabort = () => reject(transaction.error || new Error("Upload task storage transaction was aborted."));
    transaction.onerror = () => reject(transaction.error || new Error("Upload task storage transaction failed."));
    transaction.oncomplete = () => resolve();
  });
}

async function withUploadTransaction<T>(
  stores: string[],
  mode: IDBTransactionMode,
  action: (transaction: IDBTransaction) => T | Promise<T>,
): Promise<T> {
  const database = await openUploadDatabase();
  try {
    const transaction = database.transaction(stores, mode);
    const completion = transactionCompletion(transaction);
    const operation = Promise.resolve().then(() => action(transaction));
    try {
      const [result] = await Promise.all([operation, completion]);
      return result;
    } catch (error) {
      // A synchronous put failure can leave earlier writes queued in this transaction.
      try { transaction.abort(); } catch { /* Already settled by IndexedDB. */ }
      throw error;
    }
  } finally {
    database.close();
  }
}

function normalizeSubjectId(subjectId: string) {
  const normalized = subjectId.trim().toLowerCase();
  if (!/^[a-z0-9]{9}$/.test(normalized)) {
    throw new Error("A valid authenticated user public ID is required for upload recovery.");
  }
  return normalized;
}

async function requestPersistentBrowserStorage() {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // IndexedDB remains usable when the browser cannot grant durable storage.
  }
}

export function assertUploadBinding(resume: UploadResumeIdentity | undefined, file: Pick<File, "size" | "name">,
  sha256: string, expected?: string, renewed?: OSSDirectUploadTicket) {
  if (!/^[a-f0-9]{64}$/.test(sha256) || (expected !== undefined && sha256 !== expected)
      || (resume && (resume.sizeBytes !== file.size || resume.originalName !== file.name || resume.sha256 !== sha256))
      || (renewed && (renewed.sha256 !== sha256 || renewed.sizeBytes !== file.size || renewed.originalName !== file.name
        || !renewed.objectKey || !renewed.expiresAt || !(Date.parse(renewed.expiresAt) > Date.now())
        || (resume && JSON.stringify(uploadResumeIdentity(renewed)) !== JSON.stringify(uploadResumeIdentity(resume)))))) {
    throw new Error("Upload identity or content changed");
  }
}
