import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

function inlineModule(source: string) {
  return `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
}

async function loadUploadModule(apiModule: string, hashModule = 'export function computeFileSHA256(){throw Error("Unexpected hash")}') {
  const source = (await readFile(new URL("./oss-upload.ts", import.meta.url), "utf8"))
    .replaceAll('"./api"', JSON.stringify(inlineModule(apiModule)))
    .replaceAll('"./api-error.mts"', JSON.stringify(new URL("./api-error.mts", import.meta.url).href))
    .replaceAll('"./oss-file-hash"', JSON.stringify(inlineModule(hashModule)));
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(inlineModule(compiled));
}

test("an already-cancelled multipart upload does not send file bytes", async () => {
  const { putFileToOSS } = await loadUploadModule('export function apiRequest(){throw Error("Unexpected API call")}');
  const previousWindow = Reflect.get(globalThis, "window");
  const previousXHR = Reflect.get(globalThis, "XMLHttpRequest");
  const sentSizes: number[] = [];
  // Keep transport local while observing any attempt to hand bytes to XHR.
  class FakeXHR {
    status = 200;
    upload = {};
    onload?: () => void;
    open() {}
    setRequestHeader() {}
    send(body: Blob) {
      sentSizes.push(body.size);
      queueMicrotask(() => this.onload?.());
    }
  }
  Reflect.set(globalThis, "window", { setTimeout, clearTimeout });
  Reflect.set(globalThis, "XMLHttpRequest", FakeXHR);
  try {
    const controller = new AbortController();
    controller.abort();
    const ticket = { multipart: {
      uploadId: "fixture",
      partSize: 1,
      parts: [1, 2].map((partNumber) => ({
        partNumber,
        sizeBytes: 1,
        method: "PUT",
        url: "https://storage.example.test/object",
      })),
    } };
    const result = await putFileToOSS(ticket, new File(["ab"], "fixture.bin"), undefined, { signal: controller.signal })
      .then(() => undefined, (error: unknown) => error);
    assert.deepEqual(sentSizes, []);
    assert(result instanceof DOMException && result.name === "AbortError");
  } finally {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Reflect.set(globalThis, "window", previousWindow);
    if (previousXHR === undefined) Reflect.deleteProperty(globalThis, "XMLHttpRequest");
    else Reflect.set(globalThis, "XMLHttpRequest", previousXHR);
  }
});

test("cancelling export confirmation prevents retries after a failed response", async (t) => {
  const controller = new AbortController();
  const calls: RequestInit[] = [];
  const previousWindow = Reflect.get(globalThis, "window");
  t.after(() => {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Reflect.set(globalThis, "window", previousWindow);
    Reflect.deleteProperty(globalThis, "mcmodsTestConfirmUpload");
  });
  Reflect.set(globalThis, "window", { setTimeout, clearTimeout });
  Reflect.set(globalThis, "mcmodsTestConfirmUpload", async (_path: string, init: RequestInit) => {
    calls.push(init);
    controller.abort();
    throw new TypeError("connection lost");
  });
  const { completeOSSUpload } = await loadUploadModule('export const apiRequest = (...args) => globalThis.mcmodsTestConfirmUpload(...args);');
  await assert.rejects(completeOSSUpload("/complete", { objectKey: "fixture" }, "cookie-session", controller.signal), { name: "AbortError" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal, controller.signal);
});

test("completion retries a temporary gateway failure and returns permanent API errors immediately", async (t) => {
  const previousWindow = Reflect.get(globalThis, "window");
  t.after(() => {
    if (previousWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Reflect.set(globalThis, "window", previousWindow);
    Reflect.deleteProperty(globalThis, "mcmodsTestConfirmUpload");
  });
  Reflect.set(globalThis, "window", { setTimeout: (fn: () => void) => setTimeout(fn, 0), clearTimeout });
  const apiErrorURL = new URL("./api-error.mts", import.meta.url).href;
  const { ApiError } = await import(apiErrorURL);
  const { completeOSSUpload } = await loadUploadModule('export const apiRequest = (...args) => globalThis.mcmodsTestConfirmUpload(...args);');
  const ticket = { objectKey: "fixture" };
  const received: string[] = [];
  const denied = new ApiError("not available for this account", 403);
  Reflect.set(globalThis, "mcmodsTestConfirmUpload", async (_path: string, init: RequestInit) => {
    received.push(String(init.body));
    if (received.length === 1) throw new ApiError("unavailable", 503);
    throw denied;
  });
  await assert.rejects(completeOSSUpload("/complete", ticket, "cookie-session"), (error: unknown) => error === denied);
  assert.equal(received.length, 2);
  assert.equal(received[0], received[1]);
});

test("changing the form owner during hashing stops signing and handing bytes to object storage", async t => {
  let finishHash!: (checksum: string) => void;
  const checksum = new Promise<string>(resolve => { finishHash = resolve; });
  const apiCalls: string[] = [];
  const key = "uploadOwnerFixture" + crypto.randomUUID();
  Reflect.set(globalThis, key, { checksum, apiCalls });
  t.after(() => Reflect.deleteProperty(globalThis, key));
  const harness = `globalThis[${JSON.stringify(key)}]`;
  const { uploadUserFileToOSS } = await loadUploadModule(
    `export function apiRequest(path){ ${harness}.apiCalls.push(path); throw Error("unexpected write") }`,
    `export const computeFileSHA256=()=>${harness}.checksum`,
  );
  const controller = new AbortController();
  const pending = uploadUserFileToOSS(new File(["private log"], "old-account.log"), "cookie-session", "log_share", undefined, controller.signal);
  controller.abort();
  finishHash("a".repeat(64));
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(apiCalls, []);
});

test("non-overwriting exporter PUT delegates lost responses and conflicts to receipt verification without repeating bytes", async t => {
  const { putFileToOSS, OSSPutUnconfirmed } = await loadUploadModule('export function apiRequest(){throw Error("Unexpected API call")}');
  const previousWindow = Reflect.get(globalThis, "window");
  const previousXHR = Reflect.get(globalThis, "XMLHttpRequest");
  t.after(() => {
    for (const [key, value] of [["window", previousWindow], ["XMLHttpRequest", previousXHR]] as const) {
      if (value === undefined) Reflect.deleteProperty(globalThis, key);
      else Reflect.set(globalThis, key, value);
    }
  });
  let attempts = 0;
  Reflect.set(globalThis, "window", { setTimeout, clearTimeout });
  for (const status of [0, 409, 412]) {
    class FakeXHR {
      status = status;
      upload: { onprogress?(event: { loaded: number }): void } = {};
      onload?: () => void;
      onerror?: () => void;
      open() {}
      setRequestHeader() {}
      send(body: Blob) {
        attempts++;
        this.upload.onprogress?.({ loaded: body.size });
        if (status === 0) this.onerror?.();
        else this.onload?.();
      }
    }
    Reflect.set(globalThis, "XMLHttpRequest", FakeXHR);
    await assert.rejects(putFileToOSS({ url: "https://store.example.test/object" }, new File(["abc"], "a.zip"),
      undefined, { verifySinglePut: true }), OSSPutUnconfirmed);
  }
  assert.equal(attempts, 3);
});
