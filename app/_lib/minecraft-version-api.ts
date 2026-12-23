import { apiRequest } from "./api";
import type { MinecraftVersionConfig } from "./mod-api";

let validUntil = 0;
const ttl = 60_000;
let cachedConfig: MinecraftVersionConfig | undefined;
let latestConfig: Promise<MinecraftVersionConfig> | undefined;

export function getCachedMinecraftVersionConfig() {
  return cachedConfig;
}

export function cacheMinecraftVersionConfig(config: MinecraftVersionConfig) {
  // Keep the picker cache on the public contract even after an admin save or sync.
  const publicFields = ["versions", "commonVersions", "loaders", "latestRelease", "latestSnapshot"];
  cachedConfig = Object.keys(config).every(key => publicFields.includes(key))
    ? config
    : Object.fromEntries(Object.entries(config).filter(([key]) => publicFields.includes(key))) as MinecraftVersionConfig;
  validUntil = Date.now() + ttl;
  latestConfig = undefined;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("mcmods-versions"));
    try { window.localStorage.setItem("mcmods-versions", crypto.randomUUID()); } catch { /* TTL fallback */ }
  }
}

export function loadMinecraftVersionConfig(options: { refresh?: boolean } = {}) {
  if (latestConfig && !options.refresh) return latestConfig;
  if (!options.refresh && cachedConfig && Date.now() < validUntil) return Promise.resolve(cachedConfig);

  const request: Promise<MinecraftVersionConfig> = apiRequest<MinecraftVersionConfig>("/api/v1/minecraft/versions")
    .then(config => {
      if (latestConfig !== request) return latestConfig ?? cachedConfig ?? config;
      validUntil = Date.now() + ttl;
      cachedConfig = config;
      return config;
    }, error => {
      if (latestConfig !== request && (latestConfig || cachedConfig)) return (latestConfig ?? cachedConfig)!;
      throw error;
    }).finally(() => { if (latestConfig === request) latestConfig = undefined; });
  latestConfig = request;
  return request;
}
