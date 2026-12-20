import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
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
export async function publishStatic(root, manifest, base, token, days, send = fetch) {
  const endpoint = new URL(base);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || /[?#]/.test(endpoint.href)
      || !Number.isSafeInteger(days) || days < 1 || !token) throw new Error("Invalid static publication configuration");
  if (JSON.stringify(await staticManifest(root, manifest.deploymentId)) !== JSON.stringify(manifest)) throw new Error("Static manifest mismatch");
  const prefix = endpoint.href.replace(/\/+$/, "") + "/" + manifest.deploymentId + "/";
  async function publish(path, bytes) {
    const url = prefix + path.split("/").map(encodeURIComponent).join("/");
    const headers = { Authorization: "Bearer " + token };
    const options = { redirect: "error", signal: AbortSignal.timeout(60000) };
    const result = await send(url, { ...options, method: "PUT", headers: {
      ...headers, "Content-Type": mimeTypes.get(extname(path)) || "application/octet-stream",
      "If-None-Match": "*", "X-Retention-Days": String(days), "X-Content-SHA256": hash(bytes),
    }, body: bytes });
    await result.body?.cancel();
    if (!result.ok && result.status !== 412) throw new Error("Static publication failed for " + path);
    const remote = await send(url, { ...options, headers, cache: "no-store" });
    if (!remote.ok || hash(Buffer.from(await remote.arrayBuffer())) !== hash(bytes)) throw new Error("Integrity mismatch for " + path);
  }
  for (const [path, digest] of Object.entries(manifest.files)) {
    const bytes = await readFile(join(root, path));
    if (hash(bytes) !== digest) throw new Error("Static input changed");
    await publish("_next/static/" + path, bytes);
  }
  await publish("manifest.json", Buffer.from(JSON.stringify(manifest)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [root, output, id] = process.argv.slice(2);
  const manifest = await staticManifest(root, id);
  const rendered = JSON.stringify(manifest);
  await writeFile(output, rendered);
  if (process.env.STATIC_UPLOAD_URL) {
    await publishStatic(root, manifest, process.env.STATIC_UPLOAD_URL, process.env.STATIC_UPLOAD_TOKEN, Number(process.env.STATIC_RETENTION_DAYS));
  }
  console.log("Verified static manifest", id, hash(rendered));
}
