import { publicAPIURL } from "./deployment-env.mts";
import { readFilings } from "./site-filings.mts";

export const defaultMetadataSiteName = "Mcmods-cn";

export function normalizeMetadataSiteName(value: unknown) {
  if (typeof value !== "string") return defaultMetadataSiteName;
  const normalized = value.trim().replaceAll("%s", "% s");
  return normalized || defaultMetadataSiteName;
}

export async function loadMetadataSiteName(resolve = publicAPIURL) {
  return normalizeMetadataSiteName((await loadPublicBrand(resolve))?.siteName);
}

export async function loadPublicBrand(resolve = publicAPIURL) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_000);
  try {
    const response = await fetch(resolve("/api/v1/site/config"), { redirect: "error", cache: "no-store", signal: controller.signal });
    if (!response.ok) return;
    const { data } = await response.json();
    if (typeof data?.siteName !== "string" || !data.siteName.trim()) return;
    return { ...readFilings(data), siteName: data.siteName.trim() as string, logoUrl: typeof data.logoUrl === "string" ? data.logoUrl as string : "",
      revision: Number.isSafeInteger(data.revision) ? data.revision as number : 0 };
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }
}

export function brandedTitle(siteName: string, title?: string) {
  return { default: title ? title + " | " + siteName : siteName, template: "%s | " + siteName };
}
