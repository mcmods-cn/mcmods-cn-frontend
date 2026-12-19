import { resolvePublicAPIBaseURL } from "./deployment-env.mts";
// Private textures served by the configured API need the current HttpOnly
// session. Other providers and local blob/data previews remain anonymous.
export function skinTextureCrossOrigin(source: string, apiBaseURL = resolvePublicAPIBaseURL(process.env.NEXT_PUBLIC_API_BASE_URL, process.env.NODE_ENV)): "anonymous" | "use-credentials" {
  try {
    const api = new URL(apiBaseURL);
    const target = new URL(source, api);
    return target.origin === api.origin ? "use-credentials" : "anonymous";
  } catch { return "anonymous"; }
}
