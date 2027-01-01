import "server-only";
import { publicAPIURL, isPublicHostname } from "./deployment-env.mts";

const endpoint = /^\/api\/v1\/(?:site\/(?:config|logo\/[a-z0-9]{9})|admin\/config\/general\/logo(?:-upload-access)?)$/;

// Read on every server request. A single standalone image can run in different zones.
export function serverAPIURL(path: string) {
  const publicPage = /^\/api\/v1\/(?:(?:public-links|community\/posts|creators|skins|blueprints|servers|changelogs)\/[a-z0-9]{9}|(?:mods|modpacks|content-projects\/(?:plugin|map|resource_pack|shader_pack|datapack|addon))\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127})$/;
  const document = /^\/api\/v1\/site-affairs\/(?:about|terms|privacy)\?locale=[a-z]{2}-[A-Z]{2}$/;
  const announcement = /^\/api\/v1\/site-affairs\/changelogs\/[a-z0-9]{9}\?locale=[a-z]{2}-[A-Z]{2}$/;
  const projectFiles = /^\/api\/v1\/projects\/(?:mod|modpack|plugin|map|resource_pack|shader_pack|datapack|addon)\/[a-z0-9]{9}\/files$/;
  if (!projectFiles.test(path) && !endpoint.test(path) && !publicPage.test(path) && !announcement.test(path) && !document.test(path)) throw new Error("Invalid server API path");
  const raw = process.env.INTERNAL_API_BASE_URL?.trim();
  if (!raw) return publicAPIURL(path);
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\\?#%\s@]/.test(raw) || /\/\.{1,2}(?:\/|$)/.test(raw)) {
    throw new Error("Invalid internal API base");
  }
  let base: URL;
  try { base = new URL(raw); } catch { throw new Error("Invalid internal API base"); }
  if (base.hostname.includes("*")) throw new Error("Invalid internal API base");
  return base.href.replace(/\/+$/, "") + path;
}

export function storageOrigins() {
  const raw = process.env.SITE_ASSET_ORIGINS?.trim() || "https://oss.mcmods.cn";
  return new Set(raw.split(",").map(entry => {
    const value = entry.trim();
    const url = new URL(value);
    const local = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!/^https?:\/\/[^/]+\/?$/i.test(value) || /[\\?#@\s*]/.test(value)
        || (!local && (url.protocol !== "https:" || !isPublicHostname(url.hostname)))) {
      throw new Error("Invalid public storage origin");
    }
    return url.origin;
  }));
}

export function publicAssetLocation(value: string) {
  if (!/^https?:\/\/[^/]/i.test(value) || /[\\#\s]/.test(value) || value.split("/")[2].includes("@")) return false;
  const url = new URL(value);
  return !url.username && !url.password && storageOrigins().has(url.origin);
}
