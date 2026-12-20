import "server-only";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serverAPIURL, storageOrigins } from "./server-api-url.ts";
import { resolvePublicSiteURL } from "./deployment-env.mts";

export async function locallyReady() {
  try {
    serverAPIURL("/api/v1/site/config");
    resolvePublicSiteURL(process.env.NEXT_PUBLIC_SITE_URL, process.env.NODE_ENV);
    storageOrigins();
    if (process.env.NODE_ENV === "production") {
      const id = await readFile(join(process.cwd(), ".next", "BUILD_ID"), "utf8");
      if (!id.trim()) return false;
      if (!(await stat(join(process.cwd(), ".next", "static", "chunks"))).isDirectory()) return false;
    }
  } catch {
    return false;
  }
  try {
    const marker = process.env.FRONTEND_DRAIN_FILE || join(tmpdir(), "mcmods-draining");
    await stat(/* turbopackIgnore: true */ marker);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

export function probe(status: "alive" | "ready" | "not_ready", head: boolean) {
  const headers = new Headers({ "Cache-Control": "private, no-store", "Content-Type": "application/json" });
  const failed = status === "not_ready";
  if (failed) headers.set("Retry-After", "5");
  return new Response(head ? null : JSON.stringify({ data: { status, app: "mcmods-cn-frontend" } }), {
    status: failed ? 503 : 200, headers,
  });
}
