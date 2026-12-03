import { publicAPIURL } from "./deployment-env.mts";

export function apiImageURL(value?: string) {
  const candidate = value?.trim() ?? "";
  if (!candidate) return "";
  if (candidate.startsWith("//") || candidate.includes("\\")) return "";
  if (candidate.startsWith("/")) return publicAPIURL(candidate);
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}
