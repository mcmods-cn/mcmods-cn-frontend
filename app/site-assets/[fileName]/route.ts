import { serverAPIURL, publicAssetLocation } from "../../_lib/server-api-url.ts";

export const runtime = "nodejs";

const logoNamePattern = /^site-logo-([a-z0-9]{9})\.png$/;

export async function GET(_request: Request, context: { params: Promise<{ fileName: string }> }) {
  const { fileName } = await context.params;
  const identity = logoNamePattern.exec(fileName)?.[1];
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  const empty = (status: number) => new Response(null, { status, headers });
  if (!identity) return empty(404);
  try {
    const response = await fetch(serverAPIURL(`/api/v1/site/logo/${identity}`), {
      cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if ([401, 403, 404, 429, 503, 504].includes(response.status)) {
      const retry = response.headers.get("retry-after");
      if (retry && /^[1-9]\d{0,8}$/.test(retry)) headers.set("Retry-After", retry);
      return empty(response.status);
    }
    const location = response.headers.get("location");
    if (![302, 307].includes(response.status) || !location || !publicAssetLocation(location)) return empty(502);
    // The signature covers the external host and exact path.
    headers.set("Location", location);
    return empty(307);
  } catch (error) {
    return empty(error instanceof Error && error.name === "TimeoutError" ? 504 : 502);
  }
}
