import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { classifyCandidates } from "./audit-contracts.mjs";
import { buildIdentity, selectEvidence } from "./release-evidence.mjs";
import { publishStatic, staticManifest } from "./static-release.mjs";

test("a valid contract never masks another verb, unregistered path or unresolved branch", () => {
  const ok = "/api/v1/reviews", missing = ok + "/lost";
  const routes = [{ Method: "GET", Path: ok }];
  const input = { methods: ["GET","PUT"], paths: [ok, missing, "/api/v1/{}/logs"] };
  assert.deepEqual(classifyCandidates(input, routes).map(c => c.status),
    ["matched", "missing", "unresolved", "missing", "missing", "unresolved"]);
  const path = ok + "/{}";
  routes.push({ Method: "PUT", Path: ok + "/{id}" });
  assert.deepEqual(classifyCandidates({ ...input, pathsByMethod: { GET: [ok], PUT: [path] } }, routes)
    .map(c => [c.method, c.path, c.status]), [["GET", ok, "matched"], ["PUT", path, "matched"]]);
});

test("release identity includes the public config and artifacts survive partial and publish-only reruns", () => {
  const sha = "3".repeat(40);
  const env = { GITHUB_SHA: sha, GITHUB_RUN_ID: "13", GITHUB_RUN_ATTEMPT: "3", NEXT_PUBLIC_SITE_URL: "https://a.test", NEXT_PUBLIC_API_BASE_URL: "https://api.test" };
  assert.deepEqual(buildIdentity(env), buildIdentity(Object.fromEntries(Object.entries(env).reverse())));
  assert.notEqual(buildIdentity(env).deployment, buildIdentity({ ...env, NEXT_PUBLIC_SITE_URL: "https://b.test" }).deployment);
  assert.equal(buildIdentity({ ...env, DEPLOYMENT_OVERRIDE: "manual" }).deployment, "manual");
  assert.throws(() => buildIdentity({ ...env, DEPLOYMENT_OVERRIDE: "../invalid" }));
  const evidence = (arch: string, attempt: number) => ({ name: "native-13-" + sha + "-" + arch + "-" + attempt,
    workflow_run: { id: 13, head_sha: sha }, id: 20 + attempt, digest: "sha256:" + "0".repeat(64), expired: false });
  const job = (arch: string, attempt: number, conclusion = "success") => ({ name: "native-" + arch, head_sha: sha, run_id: 13, run_attempt: attempt, conclusion });
  const pages = [{ artifacts: [evidence("amd64", 1), evidence("arm64", 1)] }, { artifacts: [evidence("arm64", 2)] }];
  const jobs = [{ jobs: [job("amd64", 1), job("arm64", 1, "failure"), job("arm64", 2)] }];
  for (const current of ["2","3"]) {
    assert.equal(selectEvidence(pages, jobs, { ...env, GITHUB_RUN_ATTEMPT: current }, "amd64").id, 21);
    assert.equal(selectEvidence(pages, jobs, { ...env, GITHUB_RUN_ATTEMPT: current }, "arm64").id, 22);
  }
  for (const bad of [{ expired: true }, { workflow_run: { id: 14, head_sha: sha } }, { digest: "" }, { workflow_run: { id: 13, head_sha: "other" } }]) {
    assert.throws(() => selectEvidence([{ artifacts: [{ ...evidence("arm64", 2), ...bad }] }], jobs, env, "arm64"));
  }
  assert.throws(() => selectEvidence([pages[0]], jobs, env, "arm64"));
});

test("immutable upload preflights, limits concurrency, verifies 412s and only commits after every readback", async t => {
  const root = await mkdtemp(join(tmpdir(), "static-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "chunks"));
  for (let n = 0; n < 7; n++) await writeFile(join(root, "chunks", n + ".js"), "script " + n);
  const manifest = await staticManifest(root, "build");
  const objects = new Map<string, string>();
  const marker = "/build/manifest.json", first = "/build/_next/static/chunks/0.js";
  let active = 0, maximum = 0, writes = 0, retries = 0, done = 0, network = true, limited = true;
  const send: typeof fetch = async (input, options) => {
    const path = new URL(String(input)).pathname;
    const headers = new Headers(options?.headers);
    assert(options?.signal);
    assert.equal(options.redirect, "error");
    active++;
    maximum = Math.max(active, maximum);
    try {
      await delay(5);
      if (options.method === "PUT") {
        assert.equal(headers.get("If-None-Match"), "*");
        assert.equal(headers.get("X-Retention-Days"), "30");
        if (path === marker) assert.equal(done, 7);
        writes++;
        if (objects.has(path)) return new Response(null, { status: 412 });
        objects.set(path, String(options.body));
        if (network) { network = false; throw new TypeError("lost acknowledgement"); }
      } else if (path !== marker && limited) {
        limited = false;
        return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
      }
      return objects.has(path) ? new Response(objects.get(path)) : new Response(null, { status: 404 });
    } finally { active--; }
  };
  async function publish() {
    done = writes = 0;
    await publishStatic(root, manifest, "https://static.test", "credential", 30, send, {
      concurrency: 3, wait: async (ms: number) => { assert(ms >= 250); retries++; }, progress: () => { done++; },
    });
  }
  objects.set(marker, "other deployment");
  await assert.rejects(publish, /Immutable/);
  assert.equal(writes, 0);
  objects.delete(marker);
  objects.set(first, "corrupt");
  await assert.rejects(publish, /Integrity/);
  assert.equal(objects.has(marker), false);
  assert.equal(active, 0);
  objects.delete(first);
  await publish();
  assert.equal(retries, 2);
  assert.equal(maximum, 3);
  assert.equal(objects.get(marker), JSON.stringify(manifest));
  await publish();
  assert.equal(writes, 8);
});
