import { serverAPIURL } from "../../_lib/server-api-url";
import { decodeFileCursor, encodeFileCursor, filteredFilePage } from "../../_lib/project-file-filter.mts";
import type { ProjectFilesResponse } from "../../_lib/project-download-api";

const headers = { "Cache-Control": "private, no-store" };

// Only anonymous public lists go through this adapter. Never forward cookies or issue tickets.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const path = q.get("path") || "",
    source = q.get("source") || "";
  const version = q.get("version") || "",
    loader = q.get("loader") || "";
  const build = q.get("build")?.trim() || "";
  const channel = q.get("channel") || "";
  const scope = JSON.stringify([path, source, version, loader, channel, build, 20]);
  const cursor = decodeFileCursor(scope, q.get("cursor") || "");
  if (
    cursor === null ||
    !["internal", "curseforge", "modrinth"].includes(source) ||
    (!version && !loader && !channel && !build) ||
    (channel && !["release", "beta", "alpha"].includes(channel)) ||
    build.length > 256 ||
    version.length > 100 ||
    loader.length > 100 ||
    !path.startsWith("/api/v1/projects/") ||
    !path.endsWith("/files")
  )
    return Response.json({ error: "Invalid project file search" }, { status: 400, headers });
  let endpoint;
  try {
    endpoint = serverAPIURL(path);
  } catch {
    return Response.json({ error: "Invalid project" }, { status: 400, headers });
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(18000)]);
  try {
    const page = await filteredFilePage({ version, loader, channel, build }, cursor, async (after) => {
      const params = new URLSearchParams({ source, limit: "20" });
      if (after) params.set("cursor", after);
      const response = await fetch(endpoint + "?" + params, {
        signal,
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
      });
      const payload = await response.json();
      if (!response.ok)
        throw Response.json(payload, {
          status: response.status,
          headers: {
            ...headers,
            ...(response.headers.has("retry-after") ? { "Retry-After": response.headers.get("retry-after")! } : {}),
          },
        });
      const data: ProjectFilesResponse = payload.data;
      if (data.source !== source || !Array.isArray(data.items) || data.items.length > 20) throw new Error();
      return data;
    });
    return Response.json({ data: { ...page, nextCursor: encodeFileCursor(scope, page.nextCursor) } }, { headers });
  } catch (error) {
    if (error instanceof Response) return error;
    return Response.json({ error: "Project files unavailable" }, { status: 502, headers });
  }
}
