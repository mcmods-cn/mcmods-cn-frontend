import { publicAPIURL } from "./deployment-env.mts";

export const defaultMetadataSiteName = "Mcmods-cn";

export function normalizeMetadataSiteName(value: unknown) {
  if (typeof value !== "string") return defaultMetadataSiteName;
  const normalized = value.trim().replaceAll("%s", "% s");
  return normalized || defaultMetadataSiteName;
}

export async function loadMetadataSiteName(resolve = publicAPIURL) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_000);
  try {
    const response = await fetch(resolve("/api/v1/site/config"), { redirect: "error", cache: "no-store", signal: controller.signal });
    if (!response.ok) return defaultMetadataSiteName;
    const envelope = await response.json() as { data?: { siteName?: unknown } };
    return normalizeMetadataSiteName(envelope.data?.siteName);
  } catch {
    return defaultMetadataSiteName;
  } finally {
    clearTimeout(timer);
  }
}
