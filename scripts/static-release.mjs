import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const mimeTypes = new Map(Object.entries({
  ".js": "text/javascript", ".css": "text/css", ".map": "application/json", ".json": "application/json",
  ".woff": "font/woff", ".woff2": "font/woff2", ".wasm": "application/wasm", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
}));
const hash = data => createHash("sha256").update(data).digest("hex");

export async function staticManifest(root, deploymentId) {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,95}$/.test(deploymentId)) throw new Error("Invalid deployment id");
  /** @type {Record<string, string>} */
  const files = {};
  const paths = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter(file => file.isFile()).map(file => relative(root, join(file.parentPath, file.name)).split(sep).join("/")).sort();
  if (!paths.some(path => path.startsWith("chunks/") && path.endsWith(".js"))) throw new Error("Missing chunks");
  for (const path of paths) files[path] = hash(await readFile(join(root, path)));
  return { deploymentId, files };
}

// The publication marker is written last. Existing versions are immutable.
// The store must honor conditional creation and its configured retention.
export async function publishStatic(root, manifest, base, token, days, send = fetch, { concurrency = 6, wait = (ms) => sleep(ms), progress = () => {} } = {}) {
  const endpoint = new URL(base);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || /[?#]/.test(endpoint.href)
      || !Number.isSafeInteger(days) || days < 1 || !token) throw new Error("Invalid static publication configuration");
  if (JSON.stringify(await staticManifest(root, manifest.deploymentId)) !== JSON.stringify(manifest)) throw new Error("Static manifest mismatch");
  const prefix = endpoint.href.replace(/\/+$/, "") + "/" + manifest.deploymentId + "/";
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Invalid concurrency");
  async function request(path, method, bytes) {
    const url = prefix + path.split("/").map(encodeURIComponent).join("/");
    const headers = { Authorization: "Bearer " + token };
    if (method === "PUT") Object.assign(headers, {
      "Content-Type": mimeTypes.get(extname(path)) || "application/octet-stream",
      "If-None-Match": "*", "X-Retention-Days": String(days), "X-Content-SHA256": hash(bytes),
    });
    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await send(url, {
          method, headers, body: bytes, cache: "no-store", redirect: "error",
          signal: AbortSignal.timeout(method === "PUT" ? 60000 : 30000),
        });
        if (method === "GET" && response.ok && response.status !== 206) return hash(Buffer.from(await response.arrayBuffer()));
        await response.body?.cancel();
        if (method === "PUT" && (response.ok || response.status === 412)) return;
        if (method === "GET" && path === "manifest.json" && response.status === 404) return null;
        if (![408, 425, 429, 500, 502, 503, 504].includes(response.status)) break;
      } catch (error) {
        if (attempt >= 3) throw new Error(method + " failed for " + path, { cause: error });
      }
      if (attempt >= 3) break;
      const retry = response?.headers?.get("retry-after");
      const delay = retry && !/^\d+$/.test(retry) ? Date.parse(retry) - Date.now() : Number(retry) * 1000;
      if (delay > 60000) throw new Error("Retry deferred for " + path);
      await wait(Math.max(delay || 0, 250 * 2 ** attempt + Math.random() * 200));
    }
    throw new Error(method + " failed for " + path);
  }
  async function publish(path, bytes) {
    await request(path, "PUT", bytes);
    if (await request(path, "GET") !== hash(bytes)) throw new Error("Integrity mismatch for " + path);
  }
  const marker = Buffer.from(JSON.stringify(manifest));
  const existing = await request("manifest.json", "GET");
  if (existing !== null && existing !== hash(marker)) throw new Error("Immutable deployment already exists");
  const entries = Object.entries(manifest.files);
  let next = 0, verified = 0, failure;
  async function worker() {
    while (!failure && next < entries.length) {
      const [path, digest] = entries[next++];
      try {
        const bytes = await readFile(join(root, path));
        if (hash(bytes) !== digest) throw new Error("Static input changed");
        await publish("_next/static/" + path, bytes);
        progress({ path, digest, verified: ++verified, total: entries.length });
      } catch (error) { failure ??= error; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
  if (failure) throw failure;
  await publish("manifest.json", marker);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [root, output, id] = process.argv.slice(2);
  const manifest = await staticManifest(root, id);
  const rendered = JSON.stringify(manifest);
  await writeFile(output, rendered);
  if (process.env.STATIC_UPLOAD_URL) {
    await publishStatic(root, manifest, process.env.STATIC_UPLOAD_URL, process.env.STATIC_UPLOAD_TOKEN, Number(process.env.STATIC_RETENTION_DAYS), fetch, {
      progress: entry => console.log("Verified static object", JSON.stringify(entry)),
    });
  }
  console.log("Verified static manifest", id, hash(rendered));
}
