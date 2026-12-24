import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import ts from "typescript";
import type * as Recovery from "../app/_lib/mod-export-upload-store.ts";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

test("upload recovery releases its database after persisting multipart checkpoints", { timeout: 20_000 }, async () => {
  const source = await readFile(new URL("../app/_lib/mod-export-upload-store.ts", import.meta.url), "utf8");
  const script = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const { page, close } = await fixture.page(() => undefined);
  try {
    await page.route(fixture.origin + "/store.js", route => route.fulfill({ contentType: "text/javascript", body: script }));
    await page.goto(fixture.origin + "/login");
    const observed = await page.evaluate(async () => {
      const path = "/store.js";
      const store = await import(path) as typeof Recovery;
      const userPublicId = "test048u1";
      const key = store.modExportUploadTaskKey("fixture", "v00000001", userPublicId);
      const oldOwner = "u00000002";
      const oldKey = store.modExportUploadTaskKey("fixture", "v00000001", oldOwner);
      await new Promise<void>((resolve, reject) => {
        const v1 = indexedDB.open("mcmods-cn-import-uploads", 1);
        v1.onupgradeneeded = () => {
          for (const name of ["tasks", "files"]) v1.result.createObjectStore(name, { keyPath: "key" });
        };
        v1.onerror = () => reject(v1.error);
        v1.onsuccess = () => {
          const db = v1.result;
          const tx = db.transaction(["tasks", "files"], "readwrite");
          tx.objectStore("tasks").put({ key: oldKey, subjectId: oldOwner, siteId: "fixture", targetVersionId: "v00000001",
            phase: "uploading", completedPartNumbers: [3], ticket: { objectKey: "legacy/object", originalName: "legacy.zip",
              sizeBytes: 3, contentType: "application/zip", sha256: "f".repeat(64), uploadUrl: "https://fixture.invalid/secret",
              headers: { Authorization: "secret" }, multipart: { uploadId: "legacy-parts", parts: [{ partNumber: 1, url: "https://fixture.invalid/part" }] } } });
          tx.objectStore("files").put({ key: oldKey, file: new File(["old"], "legacy.zip") });
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onabort = () => { db.close(); reject(tx.error); };
        };
      });
      const file = new File(["fixture"], "test.zip");
      const attempt = crypto.randomUUID();
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      await store.createPersistedModExportUploadTask({
        key, subjectId: userPublicId, siteId: "fixture", targetVersionId: "v00000001", attempt, sha256,
        overwriteExistingImportData: false, phase: "uploading", completedPartNumbers: [],
        createdAt: 1, updatedAt: 1,
      }, file);
      const legacy = await store.readPersistedModExportUploadTask(oldKey, oldOwner);
      const migrated = { keys: Object.keys(legacy!.task.ticket!).sort(), uploadId: legacy!.task.ticket!.multipartUploadId,
        parts: legacy!.task.completedPartNumbers, contents: await legacy!.file!.text() };
      await store.deletePersistedModExportUploadTask(oldKey, oldOwner);
      await store.updatePersistedModExportUploadTask(key, userPublicId, { completedPartNumbers: [1] }, attempt);
      const recovered = await store.readPersistedModExportUploadTask(key, userPublicId);
      const next = await store.claimUploadTask(recovered!.task);
      await Promise.all([2, 3].map(part => store.updatePersistedModExportUploadTask(key, userPublicId, { completedPartNumbers: [part] }, next.attempt)));
      const merged = await store.readPersistedModExportUploadTask(key, userPublicId);
      const stale = await store.deletePersistedModExportUploadTask(key, userPublicId, attempt).then(() => false, error => error.name === "AbortError");
      let observer = false;
      await store.withUploadOwnership(key, async () => {
        await store.withUploadOwnership(key, async () => { throw Error("second upload"); }, () => { observer = true; });
      }, () => { throw Error("lock unavailable"); });
      await store.deletePersistedModExportUploadTask(key, userPublicId, next.attempt);
      const afterDeletion = await store.readPersistedModExportUploadTask(key, userPublicId);
      // Make the second put fail synchronously after the task was queued, as a
      // browser may do when it cannot clone the selected File for this store.
      const put = IDBObjectStore.prototype.put;
      const failedTask = { ...recovered!.task, completedPartNumbers: [] };
      IDBObjectStore.prototype.put = function (value: unknown, id?: IDBValidKey) {
        if (this.name === "files") throw new DOMException("Cannot persist selected file", "DataCloneError");
        return put.call(this, value, id);
      };
      let failure = "";
      try {
        await store.createPersistedModExportUploadTask(failedTask, recovered!.file!);
      } catch (error) {
        if (error instanceof DOMException) failure = error.name;
      } finally {
        IDBObjectStore.prototype.put = put;
      }
      const taskCount = await new Promise<number>((resolve, reject) => {
        const request = indexedDB.open("mcmods-cn-import-uploads");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction("tasks");
          const count = transaction.objectStore("tasks").count();
          transaction.oncomplete = () => { database.close(); resolve(count.result); };
          transaction.onabort = () => { database.close(); reject(transaction.error); };
        };
      });
      const upgrade = await new Promise<string>((resolve, reject) => {
        const request = indexedDB.open("mcmods-cn-import-uploads", 3);
        request.onblocked = () => resolve("blocked");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => { request.result.close(); resolve("upgraded"); };
      });
      return {
        stale, observer, merged: merged?.task.completedPartNumbers,
        migrated, name: recovered?.file?.name,
        sameUpload: recovered?.task.subjectId === userPublicId && recovered.task.attempt === attempt && recovered.task.sha256 === sha256,
        contents: await recovered?.file?.text(),
        parts: recovered?.task.completedPartNumbers,
        deleted: afterDeletion === undefined, failure, taskCount,
        upgrade,
      };
    });
    assert.deepEqual(observed, {
      stale: true, observer: true, merged: [1, 2, 3],
      migrated: { keys: ["contentType", "multipartUploadId", "objectKey", "originalName", "sha256", "sizeBytes"], uploadId: "legacy-parts", parts: [3], contents: "old" },
      name: "test.zip", sameUpload: true, contents: "fixture", parts: [1], deleted: true, failure: "DataCloneError", taskCount: 0, upgrade: "upgraded",
    });
  } finally {
    await close();
  }
});
