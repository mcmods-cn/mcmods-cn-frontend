import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ProductionBrowserFixture } from "./fixture.mts";
import { staticManifest, publishStatic } from "../scripts/static-release.mjs";

test("versioned static origin retains every old chunk across promotion and rollback", { timeout: 90000 }, async () => {
  const current = (await readFile(".next/BUILD_ID", "utf8")).trim();
  const previous = process.env.MCMODS_PREVIOUS_BUILD;
  // A local single-build run also exercises two independent publication namespaces.
  const old = previous ? (await readFile(join(previous, "BUILD_ID"), "utf8")).trim() : current + "-previous";
  assert.notEqual(current, old);
  const objects = new Map<string, Buffer>();
  const origin = "https://static.example.test/";
  const store: typeof fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const headers = new Headers(init.headers);
    if (init.method === "PUT") {
      assert.equal(headers.get("if-none-match"), "*");
      if (path.endsWith(".js")) assert.equal(headers.get("content-type"), "text/javascript");
      assert.equal(headers.get("x-retention-days"), "30");
      if (objects.has(path)) return new Response(null, { status: 412 });
      objects.set(path, Buffer.from(init.body as Uint8Array));
      return new Response(null, { status: 201 });
    }
    const bytes = objects.get(path);
    return bytes ? new Response(Uint8Array.from(bytes)) : new Response(null, { status: 404 });
  };
  const manifests: Record<string, Record<string, string>> = {};
  for (const [version, root] of [[old, previous ? join(previous, "static") : ".next/static"], [current, ".next/static"]]) {
    const manifest = await staticManifest(root, version);
    manifests[version] = manifest.files;
    await publishStatic(root, manifest, origin, "test-only", 30, store);
    assert.ok(objects.has("/" + version + "/manifest.json"));
  }
  if (previous) assert.notDeepEqual(manifests[old], manifests[current]);
  const fixture = new ProductionBrowserFixture();
  await fixture.start(() => ({ data: { siteName: "Release" } }));
  try {
    const browser = await fixture.page(() => undefined);
    try {
      const { page } = browser;
      const requested = new Set<string>();
      await page.route(fixture.origin + "/_next/static/**", async route => {
        const url = new URL(route.request().url());
        const version = url.searchParams.get("dpl") || current;
        const bytes = objects.get("/" + version + url.pathname);
        if (!bytes) return route.fulfill({ status: 404 });
        requested.add(version);
        await route.fulfill({ body: bytes, contentType: url.pathname.endsWith(".js") ? "application/javascript" : url.pathname.endsWith(".css") ? "text/css" : "application/octet-stream" });
      });
      await page.goto(fixture.origin + "/login");
      const id = await page.locator("html").getAttribute("data-dpl-id");
      if (id) {
        assert.equal(id, current);
        assert.ok(await page.locator('script[src*="dpl=' + current + '"]').count() > 0);
      }
      for (const version of [old, current, old]) {
        // Exercise the routed browser URLs on both sides of the cutover.
        const files = Object.keys(manifests[version]);
        const hashes = await page.evaluate(async ({ version, files }) => {
          const results: Record<string, string> = {};
          for (let i = 0; i < files.length; i += 8) {
            await Promise.all(files.slice(i, i + 8).map(async file => {
              const path = file.split("/").map(encodeURIComponent).join("/");
              const response = await fetch("/_next/static/" + path + "?dpl=" + version, { cache: "no-store" });
              if (response.status !== 200) throw new Error("Missing static asset " + file);
              const hash = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
              results[file] = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
            }));
          }
          return results;
        }, { version, files });
        assert.deepEqual(hashes, manifests[version]);
      }
      assert.deepEqual(requested, new Set([old, current]));
      const manifest = await staticManifest(".next/static", current);
      objects.set("/" + current + "/_next/static/" + Object.keys(manifest.files)[0], Buffer.from("collision"));
      await assert.rejects(publishStatic(".next/static", manifest, origin, "test-only", 30, store), /Integrity mismatch/);
    } finally { await browser.close(); }
  } finally { await fixture.close(); }
});
