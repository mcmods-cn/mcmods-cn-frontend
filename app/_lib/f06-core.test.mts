import { firstRecipeQuery, mergeRecipeAlternatives, nextAlternativeOffset, resolveRecipeLayouts } from "./export-recipe-page.mts";
import { anchorFrame } from "./anchor-frame.ts";
import ts from "typescript";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { collectWindows } from "./collection-pages.mts";
import { downloadTicket } from "./download-ticket.mts";
import { contentPath, resourcePath } from "./navigation.ts";
import { comparisonIds, parseResourceQuery, revisionId } from "./page-query.mts";
import { pageNumber, readCursorPage } from "./page-location.mts";
import { checkPublicBuild } from "./build-policy.mts";
import { loadCompositeProjectPage } from "./project-resource-pagination.mts";
import { restoreServerPages } from "./server-cursor-pagination.mts";
import { streamCatalogFiles } from "./catalog-file-stream.mts";
import { readBoundedRequestBody } from "./site-logo-image.mts";
import { plantUmlPreview } from "./plantuml-preview.mts";
import { bundleForPath, projectMessages } from "./route-messages.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { uiLocaleCodes } from "./ui-locale.mts";
import { waitForPolledJob, waitForVisibility } from "./job-polling.mts";
import { mergeTransactionHead } from "./economy-display.mts";
import { buildIdentity } from "../../scripts/release-evidence.mjs";

test("internal content and resource links reject provider starts, off-site metadata and path confusion", () => {
  for (const invalid of [null, "javascript:alert(1)", "/\\evil", "/%2fexample.org", "//example.org", "/login/provider", "https://example.org", "/api/v1/other", "/mods/a%5cb", "/mods/a\nb"]) {
    assert.equal(contentPath(invalid), "");
    assert.equal(resourcePath(invalid), "");
  }
  const valid = "/mods/example/resources/abc123xyz?version=def456abc";
  assert.equal(resourcePath(valid), valid);
  assert.equal(resourcePath("/user"), "");
  assert.equal(contentPath("/mods/a/edit?draft=b#editor"), "/mods/a/edit?draft=b#editor");
});

test("private download links are short-lived and preserve exact signed octets", () => {
  const origin = "https://oss.example.test";
  const check = (url: string, expiresAt?: string) => downloadTicket({ url, expiresAt }, "https://api.example.test", origin, 1000);
  const url = origin + "/object?x=1+2&key=%2b%2F%3d&x=3";
  assert.equal(check(url)?.href, url);
  assert.equal(check(url, new Date(999).toISOString()), undefined);
  assert.equal(check(url, "invalid"), undefined);
  for (const bad of ["//oss.example.test/", "https://oss.example.test.evil.org", "http://oss.example.test", "https://user@oss.example.test/a", "javascript:void(0)"]) assert.equal(check(bad), undefined);
});

test("opaque compare IDs and public versions enforce cardinality and required pairs", () => {
  const pair = { before: "before01", after: "after01" };
  assert.deepEqual(comparisonIds(pair), pair);
  assert.equal(revisionId("importrev1"), "importrev1");
  for (const bad of [undefined, "", "bad/id", ["revision1"], ["a", "b"]]) {
    assert.equal(comparisonIds({ ...pair, before: bad }), null);
    assert.equal(comparisonIds({ ...pair, after: bad }), null);
  }
  assert.equal(parseResourceQuery({ version: ["abc123xyz", "abc123xyz"] }), null);
  for (const value of ["1garbage", "-1", "1000000", "3.1"]) assert.equal(pageNumber(value), 1);
});

test("tag and history restoration reuse only successful continuations and abort stale reads", async () => {
  const chain = [""];
  const reads: string[] = [];
  const controller = new AbortController();
  const read = async (cursor: string) => {
    reads.push(cursor);
    return { nextCursor: cursor === "" ? "next" : "", hasMore: !cursor };
  };
  assert.equal((await readCursorPage(chain, 2, controller.signal, read)).number, 2);
  assert.equal((await readCursorPage(chain, 50, controller.signal, read)).number, 2);
  assert.deepEqual(reads, ["", "next", "next"]);
  controller.abort();
  await assert.rejects(readCursorPage(chain, 1, controller.signal, read), { name: "AbortError" });
  assert.equal(reads.length, 3);
});

test("server recovery publishes the first usable page immediately and resumes after interruption", async () => {
  for (const count of [1, 10, 50]) {
    const source = new URLSearchParams({ pages: String(count) });
    let calls = 0;
    const read = async (cursor: string) => {
      const id = Number(cursor || 0) + 1;
      calls++;
      return { items: [{ id: String(id) }], nextCursor: String(id), hasMore: true, limit: 1 };
    };
    const controller = new AbortController();
    const progress: number[] = [];
    const state = await restoreServerPages(source, read, controller.signal, value => progress.push(value.loadedPages));
    assert.equal(calls, count);
    assert.equal(progress[0], 1);
    assert.equal(progress.at(-1), count);
    await restoreServerPages(source, read, controller.signal, undefined, state);
    assert.equal(calls, count);
    controller.abort();
    await assert.rejects(restoreServerPages(source, read, controller.signal), { name: "AbortError" });
  }
});

test("composite cursors reject stationary and cyclic sources across calls and discard exhausted tokens", async () => {
  const types = ["first", "second"];
  const token = "%".repeat(4096);
  const read = (raw: string, nextCursor: string) => loadCompositeProjectPage(types, "scope", 1, raw, async () => ({ items: [1], hasMore: true, nextCursor }));
  const first = await read("", token);
  await assert.rejects(read(first.nextCursor, token), /advance/);
  const second = await read(first.nextCursor, "b");
  await assert.rejects(read(second.nextCursor, token), /advance/);
  const other = await loadCompositeProjectPage(types, "scope", 1, first.nextCursor, async type =>
    type === "first" ? { items: [], hasMore: false } : { items: [2], hasMore: true, nextCursor: "z".repeat(4096) });
  assert(!other.nextCursor.includes(token));
  assert.equal((await read(other.nextCursor, "different")).items.length, 1);
});

test("truncated UTF-8 reports the first byte of the incomplete sequence", async () => {
  for (const tail of [[0xc3], [0xe2], [0xe2, 0x82], [0xf0, 0x90, 0x80]]) {
    const file = new File([new Uint8Array([123, 125, 10, ...tail])], "upload.jsonl");
    await assert.rejects(streamCatalogFiles([file], new AbortController().signal), /byte 4 /);
  }
});

test("a stalled logo body releases the reader on client cancellation", async () => {
  const controller = new AbortController();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({ cancel() { cancelled = true; } });
  const result = readBoundedRequestBody({ headers: new Headers(), body }, 2048, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert(cancelled && !body.locked);
});

test("diagram host approval is isolated and part of release identity", () => {
  const config = { siteURL: "https://www.example.test", apiBaseURL: "https://api.example.test" };
  const env = { NODE_ENV: "production", GITHUB_SHA: "b".repeat(40) };
  checkPublicBuild(config, env);
  const custom = { ...env, NEXT_PUBLIC_DRAWIO_ORIGIN: "https://diagram.example.test" };
  assert.throws(() => checkPublicBuild(config, custom));
  assert.throws(() => checkPublicBuild(config, { ...custom, NEXT_PUBLIC_DRAWIO_ORIGIN: config.siteURL }));
  const approved = { ...custom, PUBLIC_ORIGIN_ALLOWLIST: [config.siteURL, config.apiBaseURL, custom.NEXT_PUBLIC_DRAWIO_ORIGIN].join(",") };
  checkPublicBuild(config, approved);
  assert.notEqual(buildIdentity(approved).digest, buildIdentity({ ...approved, NEXT_PUBLIC_DRAWIO_ORIGIN: "" }).digest);
});

test("the same source and compressed URL budgets protect both PlantUML surfaces", () => {
  assert.match(plantUmlPreview("A -> B"), /^\/plantuml\/svg\//);
  assert.equal(plantUmlPreview("A".repeat(32769)), "");
  assert.equal(plantUmlPreview("x", "https://other.example"), "");
  let seed = 73;
  const noise = Array.from({ length: 24000 }, () => String.fromCharCode(32 + (seed = seed * 48271 % 2147483647) % 90)).join("");
  assert.equal(plantUmlPreview(noise), "");
});

test("offset window contracts preserve rows and reject non-progress", async () => {
  const signal = new AbortController().signal;
  const page = (offset: number) => ({ items: [offset], offset, limit: 1, nextOffset: offset + 1, hasMore: offset < 3 });
  assert.deepEqual(await collectWindows(page(0), p => p.items, p => p, async offset => page(offset), signal), [0, 1, 2, 3]);
  await assert.rejects(collectWindows(page(0), p => p.items, p => p, async () => page(0)), /window/);
  const head = Array.from({ length: 20 }, (_, n) => 45 - n);
  assert.deepEqual(mergeTransactionHead(head, [20, 19, 18], String), { items: head, overlap: 0 });
});

test("hidden polling waits for visibility and coalesces repeated resume hints", async () => {
  const doc = Object.assign(new EventTarget(), { hidden: true });
  const original = Reflect.get(globalThis, "document");
  Reflect.set(globalThis, "document", doc);
  try {
    const abort = new AbortController();
    const stopped = waitForVisibility(abort.signal);
    abort.abort();
    await assert.rejects(stopped, { name: "AbortError" });
    let reads = 0;
    const complete = waitForPolledJob(async () => { reads++; return { status: "ready" }; }, new Set(["ready"]), () => {});
    await Promise.resolve();
    assert.equal(reads, 0);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    doc.dispatchEvent(new Event("visibilitychange"));
    await complete;
    assert.equal(reads, 1);
  } finally { Reflect.set(globalThis, "document", original); }
});

test("all locales project tool errors and bounded public dictionaries", async t => {
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    for (const route of ["/tools/plantuml", "/tools/playground", "/mods-tag", "/recipe-types"]) {
      const bundle = projectMessages(ownMessages, bundleForPath(route));
      const keys = ["common.stickerMissing", "common.retryIn", "common.languageFailed"];
      if (route === "/mods-tag") keys.push("common.loadAlternatives");
      if (route.startsWith("/tools/")) keys.push("interaction.diagramError", "tools.playground.detailsTitle");
      for (const key of keys) assert.equal(readMessage(bundle, key), readMessage(ownMessages, key));
      if (locale === "en-US") t.diagnostic(route + " gzip " + gzipSync(JSON.stringify(bundle)).length);
      if (route !== "/tools/plantuml") assert(JSON.stringify(bundle).length < JSON.stringify(projectMessages(ownMessages, "detail")).length * .8);
    }
  }
});

test("standalone startup validates packaged assets without filesystem mutation", async () => {
  const start = await readFile("scripts/start-standalone.mjs", "utf8");
  assert.doesNotMatch(start, /\b(?:cp|rm|writeFile|unlink)\b/);
  assert.match(start, /\.assets-ready/);
});

test("anchor measurements share a frame and finish before any write, including teardown", t => {
  const effects: string[] = [];
  const frames: FrameRequestCallback[] = [];
  const original = new Map(["requestAnimationFrame", "cancelAnimationFrame"].map(k => [k, Reflect.get(globalThis, k)]));
  t.after(() => { original.forEach((v, k) => { if (v) Reflect.set(globalThis, k, v); else Reflect.deleteProperty(globalThis, k); }); });
  Reflect.set(globalThis, "requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  Reflect.set(globalThis, "cancelAnimationFrame", () => frames.pop());
  const schedule = (id: string) => anchorFrame(() => {
    effects.push("read " + id);
    return () => effects.push("write " + id);
  });
  const avatar = schedule("avatar"), tip = schedule("tooltip");
  avatar(); tip(); avatar(); tip();
  assert.equal(frames.length, 1);
  frames.shift()!(0);
  assert.deepEqual(effects, ["read avatar", "read tooltip", "write avatar", "write tooltip"]);
  avatar(); avatar.cancel();
  assert.equal(frames.length, 0);
});

test("a stalled challenge releases the shared script and a second verified load succeeds", async t => {
  const scripts: Array<EventTarget & { remove(): void }> = [];
  const fakeWindow: { turnstile?: object; setTimeout(fn: () => void, ms: number): number } = {
    setTimeout(fn, ms) { assert.equal(ms, 10000); timeout = fn; return 1; },
  };
  let timeout: () => void = () => assert.fail("Missing challenge timeout");
  const fakeDocument = {
    createElement() {
      const node = Object.assign(new EventTarget(), { remove() { scripts.splice(scripts.indexOf(node), 1); } });
      return node;
    },
    head: { appendChild(node: typeof scripts[number]) { scripts.push(node); } },
  };
  const original = new Map(["document", "window"].map(k => [k, Reflect.get(globalThis, k)]));
  t.after(() => { original.forEach((v, k) => { if (v) Reflect.set(globalThis, k, v); else Reflect.deleteProperty(globalThis, k); }); });
  Reflect.set(globalThis, "window", fakeWindow);
  Reflect.set(globalThis, "document", fakeDocument);
  const source = await readFile("app/_components/anti-abuse-challenge.tsx", "utf8");
  const loader = source.slice(source.indexOf("let turnstileScript"), source.indexOf("export function AntiAbuseChallengeDialog"));
  const compiled = ts.transpileModule(loader + "\nexport { loadTurnstile };", {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const challengeLoader = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
  const stalled = challengeLoader.loadTurnstile();
  assert.equal(challengeLoader.loadTurnstile(), stalled);
  assert.equal(scripts.length, 1);
  timeout();
  await assert.rejects(stalled, /Turnstile/);
  assert.equal(scripts.length, 0);
  const recovered = challengeLoader.loadTurnstile();
  fakeWindow.turnstile = { render() {}, remove() {} };
  scripts[0].dispatchEvent(new Event("load"));
  assert.equal(await recovered, fakeWindow.turnstile);
});

test("expanded recipe pages share layouts, validate slot continuations and isolate revisions", () => {
  const slot = { alternatives: [{ id: "first" }], nextAlternativeOffset: 16 };
  const layout = { slots: [slot] };
  const page = resolveRecipeLayouts({ recipes: [{ entityId: "one", layout }], uses: [{ entityId: "one", layoutRef: "one" }] }, firstRecipeQuery);
  assert.equal(page.uses[0].layout, page.recipes[0].layout);
  assert.equal(nextAlternativeOffset(page.uses, 0), 16);
  const update = { entityId: "one", layout: { slots: [{ alternatives: [{ id: "second" }] }] } };
  const expanded = mergeRecipeAlternatives(page.uses, [update], 16);
  assert.equal(nextAlternativeOffset(expanded, 16), undefined);
  assert.deepEqual(expanded[0].layout.slots[0].alternatives, [{ id: "first" }, { id: "second" }]);
  assert.equal(slot.alternatives.length, 1);
  assert.throws(() => mergeRecipeAlternatives(page.uses, [{ ...update, entityId: "other" }], 16));
  assert.throws(() => resolveRecipeLayouts({ recipes: [], uses: [{ layoutRef: "missing" }] }, firstRecipeQuery));
  assert.throws(() => nextAlternativeOffset(page.uses, 16));
  assert.equal(resolveRecipeLayouts({ recipes: [{ jeiLayout: layout }], uses: [] }, firstRecipeQuery).recipes[0].layout, layout);
});
