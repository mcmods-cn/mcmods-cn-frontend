import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { unified } from "unified";
import remarkParse from "remark-parse";

function inlineModule(source: string) {
  return `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
}

async function loadUploadModule(apiModule: string, hashModule = 'export function computeFileSHA256(){throw Error("Unexpected hash")}') {
  const source = (await readFile(new URL("./oss-upload.ts", import.meta.url), "utf8"))
    .replaceAll('"./auth"', JSON.stringify(inlineModule('export const captureAuthenticatedSession=()=>({subjectId:"synthetic",isCurrent:()=>true,signal:new AbortController().signal})')))
    .replaceAll('"./verified-session-write"', JSON.stringify(inlineModule('export const withVerifiedSession=(_token,_session,write)=>write()')))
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
    await assert.rejects(putFileToOSS({ url: "https://store.example.test/object" }, new File(["abc"], "a.zip")), OSSPutUnconfirmed);
  }
  assert.equal(attempts, 3);
});

test("ordinary uploads verify lost PUTs and retry only the same completion receipt", async t => {
  const previous = [globalThis.window, globalThis.XMLHttpRequest];
  const key = "oss-" + crypto.randomUUID();
  const calls: Array<{ path: string; body: Record<string, unknown>; signal: AbortSignal }> = [];
  let unavailable = true;
  let sends = 0;
  let status = 0;
  const cancel = new AbortController();
  let multipart = false;
  Reflect.set(globalThis, key, async (path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ path, body, signal: init.signal! });
    if (path.endsWith("/presign")) return { ...body, objectKey: "original", url: "https://store.invalid/object",
      multipart: multipart ? { uploadId: "u", partSize: 3, parts: [{ partNumber: 1, sizeBytes: 3, url: "https://store.invalid/part" }] } : undefined };
    if (unavailable) throw new Error("verification offline");
    return { id: "verified" };
  });
  Reflect.set(globalThis, "window", { setTimeout, clearTimeout });
  Reflect.set(globalThis, "XMLHttpRequest", class {
    upload = {};
    status = status;
    onerror?: () => void;
    onabort?: () => void;
    onload?: () => void;
    open() {}
    setRequestHeader() {}
    abort() { this.onabort?.(); }
    send() {
      sends++;
      if (multipart) cancel.abort();
      else if (status) this.onload?.();
      else this.onerror?.();
    }
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, key);
    for (const [i, name] of ["window", "XMLHttpRequest"].entries()) {
      if (!previous[i]) Reflect.deleteProperty(globalThis, name);
      else Reflect.set(globalThis, name, previous[i]);
    }
  });
  const api = await loadUploadModule(`export const apiRequest=globalThis[${JSON.stringify(key)}]`, 'export const computeFileSHA256=async()=>"a".repeat(64)');
  const file = new File(["abc"], "a[b].png", { type: "image/png" });
  await assert.rejects(api.uploadUserFileToOSS(file, "token"), /verification offline/);
  assert.equal(sends, 1);
  unavailable = false;
  assert.equal((await api.uploadUserFileToOSS(file, "token")).id, "verified");
  assert.equal(sends, 1);
  assert.deepEqual(calls.map(item => item.path.split("/").at(-1)), ["presign", "complete", "complete"]);
  assert.deepEqual(calls[1].body, calls[2].body);
  assert.equal(calls[2].body.objectKey, "original");
  assert.equal(calls[2].body.url, undefined);
  assert.equal(api.markdownForUploadedFile(file, "https://img.test/a(b)"), "![a\\[b\\]\\.png](https://img.test/a%28b%29)");
  status = 403;
  await assert.rejects(api.uploadUserFileToOSS(file, "token"), /403/);
  assert.equal(sends, 2);
  multipart = true;
  await assert.rejects(api.uploadUserFileToOSS(file, "token", "playground", undefined, cancel.signal), { name: "AbortError" });
  assert.equal(calls.at(-1)?.body.multipartAction, "abort");
  assert.equal(calls.at(-1)?.signal.aborted, false);
  assert.equal(sends, 3);
});

test("project uploads combine the owner and page lifetimes before signing", async () => {
  for (const end of ["page", "account"]) {
    const page = new AbortController();
    const account = new AbortController();
    const hash = Promise.withResolvers<string>();
    const key = crypto.randomUUID();
    Reflect.set(globalThis, key, hash.promise);
    try {
      const upload = await loadUploadModule('export const apiRequest=()=>{throw Error("unexpected sign")}', `export const computeFileSHA256=()=>globalThis[${JSON.stringify(key)}]`);
      const pending = upload.uploadBoundFile(new File(["abc"], "mod.jar"), "token", {
        root: "/api/v1/projects/mod/abc/files/uploads", category: "project/download", source: "project_download",
        session: { signal: account.signal, subjectId: "a", isCurrent: () => !account.signal.aborted }, signal: page.signal,
      });
      (end === "page" ? page : account).abort();
      hash.resolve("0".repeat(64));
      await assert.rejects(pending, { name: "AbortError" });
    } finally { Reflect.deleteProperty(globalThis, key); }
  }
});

test("uploaded file labels round-trip as one Markdown image or link", async () => {
  const { markdownForUploadedFile } = await loadUploadModule("export function apiRequest(){}");
  for (const type of ["image/png", "application/zip"]) {
    const file = new File(["abc"], "demo[one] (v2) !*_.png", { type });
    const tree = unified().use(remarkParse).parse(markdownForUploadedFile(file, "https://img.test/a(b)"));
    assert.equal(tree.children.length, 1);
    const [paragraph] = tree.children;
    assert.ok(paragraph.type === "paragraph");
    assert.equal(paragraph.children.length, 1);
    const [node] = paragraph.children;
    assert.ok(node.type === "image" || node.type === "link");
    assert.equal(node.type, type === "image/png" ? "image" : "link");
    assert.equal(node.url, "https://img.test/a%28b%29");
    if (node.type === "image") assert.equal(node.alt, file.name);
    else {
      assert.equal(node.children.length, 1);
      const [label] = node.children;
      assert.ok(label.type === "text");
      assert.equal(label.value, file.name);
    }
  }
});

test("F02 preparing and media pressure retry only the issued completion with the provider delay", async t => {
  const oldWindow = Reflect.get(globalThis, "window");
  const key = crypto.randomUUID();
  const delays: number[] = [];
  const bodies: string[] = [];
  const { ApiError } = await import("./api-error.mts");
  t.after(() => {
    if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Reflect.set(globalThis, "window", oldWindow);
    Reflect.deleteProperty(globalThis, key);
  });
  Reflect.set(globalThis, "window", { setTimeout(callback: () => void, delay: number) {
    delays.push(delay);
    return setTimeout(callback, 0);
  }, clearTimeout });
  Reflect.set(globalThis, key, async (_url: string, options: RequestInit) => {
    bodies.push(String(options.body));
    if (bodies.length === 1) throw new ApiError("", 409, "OSS_PREPARING");
    if (bodies.length === 2) throw new ApiError("", 429, "OSS_MEDIA_BUSY", 4);
    return { id: "published", objectKey: "private/blob/transformed.webp" };
  });
  const { completeOSSUpload } = await loadUploadModule(`export const apiRequest=globalThis[${JSON.stringify(key)}]`);
  const original = { objectKey: "raw/staging.png", originalName: "原始.png", category: "gallery", sizeBytes: 3,
    source: "mod-gallery:draft", sha256: "a".repeat(64), contentType: "image/png", url: "https://store.invalid/?temporary" };
  const receipt = await completeOSSUpload("/complete", original, "cookie-session");
  assert.deepEqual(delays, [2000, 4000]);
  assert.equal(bodies.length, 3);
  assert.equal(new Set(bodies).size, 1);
  const payload = JSON.parse(bodies[0]);
  for (const [name, value] of Object.entries(original)) if (name !== "url") assert.equal(payload[name], value);
  assert.equal(payload.url, undefined);
  assert.equal(receipt.id, "published");
  assert.notEqual(receipt.objectKey, original.objectKey);
});

test("blueprint reuse accepts a standalone receipt and never sends bytes or registers it again", async t => {
  const key = crypto.randomUUID();
  const calls: string[] = [];
  const blueprint = { id: "blueprint01", disposition: "public", nextAction: "view", canEdit: false };
  Reflect.set(globalThis, key, async (path: string) => {
    calls.push(path);
    return { uploadRequired: false, blueprint };
  });
  t.after(() => { Reflect.deleteProperty(globalThis, key); });
  const upload = await loadUploadModule(`export const apiRequest=globalThis[${JSON.stringify(key)}]`, 'export const computeFileSHA256=async()=>"a".repeat(64)');
  const result = await upload.uploadBoundFile(new File(["nbt"], "one.nbt"), "session", {
    root: "/api/v1/users/me/oss/uploads", source: "blueprint", contentType: "application/octet-stream", uploadTransport: "relay",
  });
  assert.equal(result.blueprintId, blueprint.id);
  assert.deepEqual(result.blueprint, blueprint);
  assert.deepEqual(calls, ["/api/v1/users/me/oss/uploads/presign"]);
});

test("a stale or mismatched blueprint ticket cannot authorize an upload or completion", async t => {
  const key = crypto.randomUUID();
  const calls: string[] = [];
  const ticket = {
    method: "PUT", source: "blueprint_cover:b1", sizeBytes: 3, sha256: "a".repeat(64), originalName: "cover.webp",
    contentType: "image/webp", category: "file", objectKey: "opaque", uploadTransport: "relay",
    url: "/api/v1/blueprints/uploads/content", headers: { "Content-Type": "application/octet-stream", "X-Upload-Ticket": "fixture" },
  };
  let response: unknown;
  Reflect.set(globalThis, key, async (path: string) => { calls.push(path); return response; });
  t.after(() => { Reflect.deleteProperty(globalThis, key); });
  const upload = await loadUploadModule(`export const apiRequest=globalThis[${JSON.stringify(key)}]`, 'export const computeFileSHA256=async()=>"a".repeat(64)');
  for (const mismatch of [
    { url: "https://storage.example.test/content" }, { source: "blueprint_cover:b2" }, { headers: {} },
    { sizeBytes: 4 }, { sha256: "b".repeat(64) }, { uploadTransport: "direct" }, { method: "POST" },
    { contentType: "image/jpeg" }, { url: "/api/v1/users/me/oss/uploads/content" },
  ]) {
    response = { ...ticket, ...mismatch };
    await assert.rejects(upload.uploadBoundFile(new File(["abc"], "cover.webp", { type: "image/webp" }), "session", {
      root: "/api/v1/users/me/oss/uploads", source: ticket.source, contentType: ticket.contentType, uploadTransport: "relay",
    }), /Invalid relay upload ticket/);
    assert.deepEqual(calls.splice(0), ["/api/v1/users/me/oss/uploads/presign"]);
  }
});

test("F02 staged cover receipts do not bind a blueprint or invent access links, and media budgets fence both sides", async t => {
  const key = crypto.randomUUID();
  const file = new File(["abc"], "cover.png", { type: "image/png" });
  let maxOutputBytes = 10;
  Reflect.set(globalThis, key, async () => ({ uploadRequired: false, coverDisposition: "staged", maxOutputBytes,
    blueprintId: "not-yet-bound", file: { id: "file1", objectKey: "opaque", sizeBytes: 5, blueprintId: "unverified" } }));
  t.after(() => { Reflect.deleteProperty(globalThis, key); });
  const api = await loadUploadModule(`export const apiRequest=globalThis[${JSON.stringify(key)}]`, 'export const computeFileSHA256=async()=>"b".repeat(64)');
  const send = () => api.uploadUserFileToOSS(file, "session", "blueprint_cover:example");
  const receipt = await send();
  assert.equal(receipt.id, "file1");
  assert.equal(receipt.coverDisposition, "staged");
  for (const key of ["accessUrl", "storageUrl", "blueprintId"]) assert.equal(receipt[key], undefined);
  maxOutputBytes = 4;
  await assert.rejects(send(), { status: 413, code: "OSS_RASTER_LIMIT" });
  await assert.rejects(api.putFileToOSS({ maxInputBytes: 2 }, file), { status: 413 });
});
