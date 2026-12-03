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
  phase: "uploading" | "importing";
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
  return task.subjectId === normalizedSubjectId &&
    task.key === modExportUploadTaskKey(task.siteId, task.targetVersionId, normalizedSubjectId);
}

export async function createPersistedModExportUploadTask(
  task: PersistedModExportUploadTask,
  file: File,
) {
  if (!persistedModExportUploadTaskBelongsToSubject(task, task.subjectId)) {
    throw new Error("The upload task is not bound to a valid user public ID.");
  }
  await requestPersistentBrowserStorage();
  await withUploadTransaction([taskStore, fileStore], "readwrite", (transaction) => {
    transaction.objectStore(taskStore).put(sanitizeTask(task));
    transaction.objectStore(fileStore).put({ key: task.key, file } satisfies PersistedModExportUploadFile);
  });
}

export async function readPersistedModExportUploadTask(key: string, subjectId: string) {
  return withUploadTransaction([taskStore, fileStore], "readonly", async (transaction) => {
    const [task, fileRecord] = await Promise.all([
      requestPromise<PersistedModExportUploadTask | undefined>(transaction.objectStore(taskStore).get(key)),
      requestPromise<PersistedModExportUploadFile | undefined>(transaction.objectStore(fileStore).get(key)),
    ]);
    if (!task || !fileRecord?.file || !persistedModExportUploadTaskBelongsToSubject(task, subjectId)) return undefined;
    return { task, file: fileRecord.file };
  });
}

export async function updatePersistedModExportUploadTask(
  key: string,
  subjectId: string,
  patch: Partial<Omit<PersistedModExportUploadTask, "key" | "subjectId" | "siteId" | "targetVersionId" | "createdAt">>,
) {
  await withUploadTransaction([taskStore], "readwrite", async (transaction) => {
    const store = transaction.objectStore(taskStore);
    const current = await requestPromise<PersistedModExportUploadTask | undefined>(store.get(key));
    if (current && persistedModExportUploadTaskBelongsToSubject(current, subjectId)) {
      store.put(sanitizeTask({ ...current, ...patch, subjectId: current.subjectId, updatedAt: Date.now() }));
    }
  });
}

export async function deletePersistedModExportUploadTask(key: string, subjectId: string) {
  await withUploadTransaction([taskStore, fileStore], "readwrite", async (transaction) => {
    const store = transaction.objectStore(taskStore);
    const current = await requestPromise<PersistedModExportUploadTask | undefined>(store.get(key));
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
    request.onsuccess = () => resolve(request.result);
  });
}

function requestPromise<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onerror = () => reject(request.error || new Error("Upload task storage request failed."));
    request.onsuccess = () => resolve(request.result);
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
