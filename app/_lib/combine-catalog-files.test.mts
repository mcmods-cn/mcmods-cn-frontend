import assert from "node:assert/strict";
import test from "node:test";
import { combineCatalogFiles } from "./combine-catalog-files.mts";

const message = (key: string, values?: Record<string, string | number>) => [key, ...Object.values(values || {})].join(" ");
const combine = (files: File[], signal = new AbortController().signal) => combineCatalogFiles(files, "iconrenderer", "IconRenderer", message, signal);

test("mixed JSON arrays and JSON lines retain exact order and UTF-8 values across empty files", async () => {
  const result = await combine([
    new File(["\ufeff[ { \"name\": \"矿石\" }, 0 ]"], "a.json"),
    new File(["[]"], "empty.json"),
    new File([" \n"], "blank.json"),
    new File(['null\r\n {"nested": [0, false]} \r\n'], "b.json"),
  ]);
  assert.equal(await result.text(), '{"name":"矿石"}\n0\nnull\n{"nested":[0,false]}');
  assert.equal(result.type, "application/x-ndjson");
});

test("JSONL errors report the physical line including leading whitespace", async () => {
  await assert.rejects(combine([new File([" \r\n\n{}\r\ninvalid\r\n"], "input.jsonl")]), /invalidLine input.jsonl 4$/);
});

test("JSONL skips blank physical lines but retains JSON whitespace validation on the first actual row", async () => {
  await assert.rejects(combine([new File(["\u00a0\n\u00a0{}"], "indent.jsonl")]), /invalidLine indent.jsonl 2/);
  assert.equal(await (await combine([new File(["\u00a0\n\t{}"], "blank.jsonl")])).text(), "{}");
});

test("invalid input fails with its filename and line and never returns a partial catalog", async () => {
  await assert.rejects(combine([new File(['{"ok":true}\nwrong'], "bad.json")]), /invalidLine bad.json 2/);
  await assert.rejects(combine([new File(["[]"], "empty.json")]), /catalogImport.empty/);
  await assert.rejects(combine(Array.from({ length: 9 }, () => new File(["[]"], "empty.json"))), /tooManyFiles/);
});

test("cancellation during a local file read stops before parsing or opening the next file", async () => {
  const controller = new AbortController();
  const first = new File([], "start.json");
  first.stream = () => new ReadableStream({ pull() { controller.abort(); } });
  const next = new File([], "next.json");
  let nextReads = 0;
  next.stream = () => { nextReads++; return new Blob(["[]"]).stream(); };
  await assert.rejects(combine([first, next], controller.signal), { name: "AbortError" });
  assert.equal(nextReads, 0);
});

test("split UTF-8 and nested array delimiters survive each byte boundary without a whole-file text read", async () => {
  const entries = [[], { "nested": ["a,]\"\\", { emoji: "\u{1f9f1}", bracket: "[" }] }, false, null, 42];
  const file = new File([], "split.json");
  const input = new TextEncoder().encode("\ufeff \r\n " + JSON.stringify(entries));
  file.text = async () => { throw new Error("unexpected whole-file text read"); };
  let cursor = 0;
  file.stream = () => new ReadableStream({
    pull(controller) {
      if (cursor === input.length) controller.close();
      else controller.enqueue(input.slice(cursor, ++cursor));
    },
  });
  assert.equal(await (await combine([file])).text(), entries.map((entry) => JSON.stringify(entry)).join("\n"));
  for (const invalid of ["[1,]", "[1,,2]", "[1", "[true]tail", "[{]"]) {
    await assert.rejects(combine([new File([invalid], "broken.json")]), /invalidLine broken.json 1/);
  }
});

test("terminating an active worker rejects without opening another file or returning its late result", async (t) => {
  const controller = new AbortController();
  let terminations = 0;
  class WorkerStub {
    postMessage(files: File[]) { assert.equal(files[0].name, "worker.json"); controller.abort(); }
    terminate() { terminations++; }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", { configurable: true, value: WorkerStub });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Worker", previous);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
  await assert.rejects(combine([new File(["[1]"], "worker.json")], controller.signal), { name: "AbortError" });
  assert.equal(terminations, 1);
});
