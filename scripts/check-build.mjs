import { checkIcon } from "./compact-icon.mjs";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function assertPublic(bytes, sentinels = []) {
  const text = bytes.toString().toLowerCase();
  for (const marker of ["INTERNAL_API_BASE_URL", "SITE_ASSET_ORIGINS", ".svc.", "cluster.local", ...sentinels]) {
    if (marker && [marker, encodeURIComponent(marker)].some(value => text.includes(value.toLowerCase()))) {
      throw new Error("Private address in browser output");
    }
  }
}

export function checkRendering(prerender, actions, key) {
  for (const [path, route] of Object.entries(prerender.routes)) {
    if (!["/_global-error", "/robots.txt", "/sitemap.xml", "/favicon.ico"].includes(path) || typeof route.initialRevalidateSeconds === "number") {
      throw new Error("Unexpected prerender or ISR without shared cache and tag invalidation");
    }
  }
  if (Object.keys(prerender.dynamicRoutes).length) throw new Error("Review static route caching before publishing");
  if (Object.keys(actions.node).length || Object.keys(actions.edge).length) {
    if (!key || key !== actions.encryptionKey) throw new Error("Server Actions require the release encryption key at build time");
  }
}

export async function checkBuild(root = ".", sentinels = []) {
  await checkIcon();
  const json = async name => JSON.parse(await readFile(join(root, ".next", name), "utf8"));
  checkRendering(await json("prerender-manifest.json"), await json("server/server-reference-manifest.json"), process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY);
  let scanned = 0;
  for (const directory of [".next/static", "public", ".next/server/app", ".next/server/pages"]) {
    const base = join(root, directory);
    for (const item of await readdir(base, { recursive: true, withFileTypes: true })) {
      if (!item.isFile() || (directory.startsWith(".next/server") && !/\.(?:html|rsc|body|meta|txt)$/.test(item.name))) continue;
      const path = join(item.parentPath, item.name);
      try { assertPublic(await readFile(path), sentinels); }
      catch (error) { throw new Error("Public artifact scan failed for " + path, { cause: error }); }
      scanned++;
    }
  }
  return scanned;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const markers = process.env.INTERNAL_API_BASE_URL ? [new URL(process.env.INTERNAL_API_BASE_URL).hostname] : [];
  console.log("Public artifacts verified", await checkBuild(".", markers));
}
