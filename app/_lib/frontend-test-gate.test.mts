import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";

async function collectTestFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory() && !["node_modules", ".next", ".git"].includes(entry.name)) {
        return collectTestFiles(entryPath);
      }
      return entry.isFile() && /\.test\.[cm]?[jt]s$/.test(entry.name) ? [entryPath] : [];
    }),
  );
  return nested.flat();
}

test("the repository test command relies on automatic whole-tree discovery", async () => {
  const packageJSON = JSON.parse(await readFile("package.json", "utf8")) as {
    scripts?: Record<string, string>;
  };
  const testFiles = await collectTestFiles(".");

  assert.equal(packageJSON.scripts?.test, "node --test");
  assert.equal(packageJSON.scripts?.pretest, undefined);
  assert.equal(packageJSON.scripts?.["test:browser"], "node --test --test-concurrency=1 browser-tests/*.browser.mts");
  assert.equal(packageJSON.scripts?.["test:live"], "node --test browser-tests/live-backend.mts");
  // A separate runner enqueues the real tree. Stop before loading test modules,
  // so checking discovery does not recursively run this gate or any side effects.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const probe = `
    import { run } from "node:test";
    import { relative } from "node:path";
    const stop = new AbortController();
    const files = [];
    const events = run({ concurrency: 1, signal: stop.signal, execArgv: ["--import=data:text/javascript,process.exit(0)"] });
    for await (const {type, data} of events) {
      if (type !== "test:enqueue" || data.nesting) continue;
      if (!files.length) setImmediate(() => stop.abort());
      files.push(relative(process.cwd(), data.file));
    }
    console.log(JSON.stringify(files));
  `;
  const actual: string[] = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probe], { env, encoding: "utf8" }));
  assert.ok(testFiles.includes("residue-contract.test.mts"));
  assert.ok(testFiles.includes(path.join("scripts", "review-tools.test.mts")));
  assert.ok(testFiles.includes(path.join("app", "_lib", "frontend-test-gate.test.mts")));
  assert.ok(!actual.some(file => file.startsWith("browser-tests" + path.sep)));
  assert.deepEqual(actual.sort(), testFiles.sort());
});
