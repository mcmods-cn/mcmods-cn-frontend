import { builtInImageOrigins } from "./csp-policy.mts";
import { publicAPIURL, isPublicHostname } from "./deployment-env.mts";

export function apiImageURL(value?: string) {
  const candidate = value?.trim() ?? "";
  if (!candidate) return "";
  if (candidate.startsWith("//") || candidate.includes("\\")) return "";
  if (candidate.startsWith("/")) return publicAPIURL(candidate);
  try {
    const parsed = new URL(candidate);
    if (parsed.username || parsed.password || (process.env.NODE_ENV === "production" && (parsed.protocol !== "https:" || !isPublicHostname(parsed.hostname)))) return "";
    if (process.env.NODE_ENV === "production") {
      const explicit = process.env.NEXT_PUBLIC_CSP_IMAGE_ORIGINS?.split(",").map(entry => entry.trim()).filter(Boolean) ?? [];
      if (!builtInImageOrigins.includes(parsed.origin) && parsed.origin !== new URL(publicAPIURL("")).origin
          && !explicit.some(entry => new URL(entry).origin === parsed.origin)) return "";
    }
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}
