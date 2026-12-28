import { serverAPIURL } from "../../_lib/server-api-url.ts";
import { resolvePublicSiteURL } from "../../_lib/deployment-env.mts";
import {
  createSafeSiteLogo,
  maximumLogoBytes,
  readBoundedRequestBody,
} from "../../_lib/site-logo-image.mts";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const versionHeaders = new Headers({ "Cache-Control": "private, no-store" });
  const credentials = logoCredentials(request);
  if (!credentials) {
    const foreignOrigin = request.headers.has("origin") && !sameOrigin(request);
    return Response.json({ error: foreignOrigin ? "forbidden" : "authentication required" }, {
      status: foreignOrigin ? 403 : 401, headers: versionHeaders,
    });
  }
  const denied = await checkLogoUploadAccess(credentials, versionHeaders, request.signal);
  if (denied) return denied;
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    return Response.json({ error: "multipart form data is required" }, { status: 415, headers: versionHeaders });
  }
  const readSignal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  const body = await readBoundedRequestBody(request, undefined, readSignal).catch(() => null);
  if (readSignal.aborted) return upstreamFailure(readSignal.reason, versionHeaders);
  if (!body) {
    return Response.json({ error: "logo request body is too large or invalid" }, { status: 413, headers: versionHeaders });
  }
  const boundedRequest = new Request(request.url, {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
  const form = await boundedRequest.formData().catch(() => null);
  const files = form?.getAll("file") ?? [];
  const file = files[0];
  if (files.length !== 1 || !(file instanceof File) || file.size <= 0 || file.size > maximumLogoBytes) {
    return Response.json({ error: "invalid logo file" }, { status: 422, headers: versionHeaders });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (request.signal.aborted) return upstreamFailure(request.signal.reason, versionHeaders);
  const safeLogo = await createSafeSiteLogo(bytes).catch(() => null);
  if (!safeLogo) {
    return Response.json({ error: "logo must be a safe PNG, JPEG, WebP, or GIF image" }, { status: 422, headers: versionHeaders });
  }
  try {
    request.signal.throwIfAborted();
    const response = await fetch(serverAPIURL("/api/v1/admin/config/general/logo"), {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
      headers: new Headers([...credentials, ["Content-Type", "image/webp"]]),
      body: Uint8Array.from(safeLogo).buffer,
    });
    copyAuthorizationVersions(response.headers, versionHeaders);
    if (!response.ok) return filteredFailure(response, versionHeaders);
    const responseBody = await readBoundedRequestBody(response, 32 * 1024);
    const result = JSON.parse(responseBody.toString("utf8")) as { data?: { url?: unknown } } | null;
    const url = result?.data?.url;
    if (response.status !== 201 || typeof url !== "string" || !/^\/site-assets\/site-logo-[a-z0-9]{9}\.png$/.test(url)) {
      return Response.json({ error: "shared logo storage returned an invalid asset identity" }, { status: 502, headers: versionHeaders });
    }
    return Response.json({ url }, { status: 201, headers: versionHeaders });
  } catch (error) {
    return upstreamFailure(error, versionHeaders);
  }
}

function sameOrigin(request: Request) {
  const origin = process.env.NODE_ENV === "production"
    ? resolvePublicSiteURL(process.env.NEXT_PUBLIC_SITE_URL, process.env.NODE_ENV)
    : new URL(request.url).origin;
  return request.headers.get("origin") === origin;
}

function logoCredentials(request: Request): Headers | null {
  const authorization = request.headers.get("authorization")?.trim() ?? "";
  if (authorization) {
    return /^(Bearer|SiteLogo) \S+$/.test(authorization) ? new Headers({ Authorization: authorization }) : null;
  }
  // Same-host deployments can forward the HttpOnly session, but only for a
  // same-origin browser mutation. Split-host deployments use the scoped
  // delegation issued by the backend, never the real session JWT in JS.
  const session = request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith("mcmods_session="));
  if (!session || !sameOrigin(request)) return null;
  return new Headers({ Cookie: session, Origin: request.headers.get("origin")! });
}

function upstreamFailure(error: unknown, versionHeaders: Headers) {
  const timedOut = error instanceof Error && error.name === "TimeoutError";
  return Response.json({ error: timedOut ? "logo service timed out" : "logo service unavailable" }, { status: timedOut ? 504 : 502, headers: versionHeaders });
}

function copyAuthorizationVersions(source: Headers, destination: Headers) {
  for (const name of ["X-MCMods-Permission-Version", "X-MCMods-RBAC-Version", "X-MCMods-Project-ACL-Version"]) {
    const version = source.get(name);
    if (version !== null && /^\d+$/.test(version)) destination.set(name, version);
  }
}

async function checkLogoUploadAccess(credentials: Headers, versionHeaders: Headers, signal: AbortSignal) {
  try {
    const response = await fetch(serverAPIURL("/api/v1/admin/config/general/logo-upload-access"), {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      headers: credentials,
    });
    copyAuthorizationVersions(response.headers, versionHeaders);
    if (response.status === 204) return;
    return filteredFailure(response, versionHeaders);
  } catch (error) {
    return upstreamFailure(error, versionHeaders);
  }
}

const permittedCodes = new Set([
  "SITE_LOGO_FORMAT_INVALID", "SITE_LOGO_SIZE_LIMIT", "SITE_LOGO_IMAGE_INVALID",
  "SITE_LOGO_STORAGE_UNAVAILABLE", "SITE_LOGO_UPLOAD_FAILED", "SITE_LOGO_AUTH_UNAVAILABLE",
  "SITE_LOGO_AUTH_INVALID", "SITE_LOGO_AUTH_DENIED", "rate_limit_unavailable",
]);

async function filteredFailure(response: Response, headers: Headers) {
  const status = response.status >= 400 ? response.status : 502;
  const retry = response.headers.get("retry-after");
  if (retry && /^[1-9]\d{0,8}$/.test(retry)) headers.set("Retry-After", retry);
  let code = "HTTP_" + status;
  try {
    const body = await readBoundedRequestBody(response, 32 * 1024);
    const details = JSON.parse(body.toString("utf8"));
    if (permittedCodes.has(details?.code)) code = details.code;
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") return upstreamFailure(error, headers);
  }
  const error = status === 401 ? "logo authorization expired" : status === 403 ? "logo access denied"
    : status >= 500 ? "logo service unavailable" : "logo request rejected";
  return Response.json({ error, code }, { status, headers });
}
