import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import type { MinecraftVersionConfig } from "./mod-api";

function version(code: string): MinecraftVersionConfig {
  return { versions: [{ code, type: "release" }], loaders: [] };
}

test("a late version read cannot restore the catalog from before an administrator save", async () => {
  const initial = Promise.withResolvers<MinecraftVersionConfig>();
  const refresh = Promise.withResolvers<MinecraftVersionConfig>();
  const reads = [initial, refresh];
  const key = "mcmodsVersionRead-" + crypto.randomUUID();
  Reflect.set(globalThis, key, () => reads.shift()!.promise);
  try {
    const source = (await readFile(new URL("./minecraft-version-api.ts", import.meta.url), "utf8")).replace(
      'import { apiRequest } from "./api";', `const apiRequest = globalThis[${JSON.stringify(key)}];`,
    );
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const catalog = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`) as typeof import("./minecraft-version-api");
    const picker = catalog.loadMinecraftVersionConfig();
    const otherPicker = catalog.loadMinecraftVersionConfig();
    const admin = catalog.loadMinecraftVersionConfig({ refresh: true });
    assert.equal(reads.length, 0);
    const saved = version("saved");
    catalog.cacheMinecraftVersionConfig(saved);
    refresh.resolve(version("before-save"));
    initial.resolve(version("oldest"));
    assert.deepEqual(await Promise.all([picker, otherPicker, admin]), [saved, saved, saved]);
    assert.equal(catalog.getCachedMinecraftVersionConfig(), saved);
    assert.equal(await catalog.loadMinecraftVersionConfig(), saved);

    const first = Promise.withResolvers<MinecraftVersionConfig>();
    const second = Promise.withResolvers<MinecraftVersionConfig>();
    reads.push(first, second);
    const former = catalog.loadMinecraftVersionConfig({ refresh: true });
    const latter = catalog.loadMinecraftVersionConfig({ refresh: true });
    first.reject(new Error("obsolete read failed"));
    const synced = version("synced");
    second.resolve(synced);
    assert.deepEqual(await Promise.all([former, latter]), [synced, synced]);

    const unavailable = Promise.withResolvers<MinecraftVersionConfig>();
    reads.push(unavailable);
    const failed = catalog.loadMinecraftVersionConfig({ refresh: true });
    unavailable.reject(new Error("version catalog unavailable"));
    await assert.rejects(failed, /version catalog unavailable/);
    assert.equal(catalog.getCachedMinecraftVersionConfig(), synced);
    assert.equal(await catalog.loadMinecraftVersionConfig(), synced);

    const visible = { ...version("private-source"), commonVersions: ["private-source"], latestRelease: "private-source" };
    catalog.cacheMinecraftVersionConfig({
      ...visible, sourceUrl: "https://upstream.example.test", lastSyncedAt: "2026-12-22T00:00:00Z",
      loaderSyncs: [{ code: "example", sourceUrl: "https://loader.example.test", status: "failed", error: "private diagnostics", versionCount: 0 }],
    });
    const afterAdminSync = catalog.getCachedMinecraftVersionConfig();
    assert.deepEqual(afterAdminSync, visible);
    assert.equal(await catalog.loadMinecraftVersionConfig(), afterAdminSync);
  } finally {
    Reflect.deleteProperty(globalThis, key);
  }
});

test("two version pickers share one refresh per visible invalidation", async t => {
  const key = "picker-" + crypto.randomUUID();
  let reads = 0;
  const win = Object.assign(new EventTarget(), { setInterval, clearInterval });
  const doc = Object.assign(new EventTarget(), { hidden: true });
  const original = new Map([key, "document", "window"].map(k => [k, Reflect.get(globalThis, k)]));
  t.after(() => { original.forEach((v, k) => { if (v) Reflect.set(globalThis, k, v); else Reflect.deleteProperty(globalThis, k); }); });
  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", doc);
  Reflect.set(globalThis, key, async () => version("v" + (++reads)));
  const source = (await readFile(new URL("./minecraft-version-api.ts", import.meta.url), "utf8")).replace(
    'import { apiRequest } from "./api";', 'const apiRequest = globalThis["' + key + '"];',
  );
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const catalog = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64")) as typeof import("./minecraft-version-api");
  const values: string[] = [];
  const receive = (config?: MinecraftVersionConfig) => values.push(config!.versions[0].code);
  const a = catalog.subscribeMinecraftVersions(true, receive);
  const b = catalog.subscribeMinecraftVersions(true, config => receive(config));
  const notify = (value: string) => win.dispatchEvent(Object.assign(new Event("storage"), { key: "mcmods-versions", newValue: value }));
  try {
    notify("a"); notify("b"); win.dispatchEvent(new Event("focus"));
    assert.equal(reads, 0);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(values, ["v1", "v1"]);
    notify("b"); notify("c"); notify("c");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 2);
    assert.deepEqual(values.slice(2), ["v2", "v2"]);
  } finally { a(); b(); }
  notify("d");
  assert.equal(reads, 2);
});
