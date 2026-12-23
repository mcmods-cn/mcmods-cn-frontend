import { API_BASE_URL } from "./api";

export function safeImageURL(value?: string) {
  const candidate = value?.trim() ?? "";
  if (!candidate) return "";
  if (candidate.startsWith("//") || candidate.includes("\\")) return "";
  if (candidate.startsWith("/")) return `${API_BASE_URL}${candidate}`;
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "blob:" ? url.toString() : "";
  } catch {
    return "";
  }
}
