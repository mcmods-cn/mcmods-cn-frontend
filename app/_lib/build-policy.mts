import { diagramOrigin } from "./diagram-origin.mts";
import { isPublicHostname, type PublicDeploymentConfig } from "./deployment-env.mts";
import { resolveIconfontConfig } from "./iconfont-url.mts";
import { buildContentSecurityPolicy } from "./csp-policy.mts";

type Environment = Record<string, string | undefined>;

const publicInputs = new Set([
  "NEXT_PUBLIC_DRAWIO_ORIGIN", "NEXT_PUBLIC_API_BASE_URL", "NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_YGGDRASIL_API_ROOT",
  "NEXT_PUBLIC_ICONFONT_SYMBOL_URL", "NEXT_PUBLIC_ICONFONT_SYMBOL_INTEGRITY",
  "NEXT_PUBLIC_CSP_IMAGE_ORIGINS", "NEXT_PUBLIC_CSP_CONNECT_ORIGINS",
  "NEXT_PUBLIC_CSP_FONT_ORIGINS", "NEXT_PUBLIC_CSP_MEDIA_ORIGINS",
]);

export function checkPublicBuild(config: PublicDeploymentConfig, env: Environment) {
  const production = env.NODE_ENV === "production";
  resolveIconfontConfig(env.NEXT_PUBLIC_ICONFONT_SYMBOL_URL, env.NEXT_PUBLIC_ICONFONT_SYMBOL_INTEGRITY);
  const origins = [env.NEXT_PUBLIC_CSP_CONNECT_ORIGINS, env.NEXT_PUBLIC_CSP_IMAGE_ORIGINS,
    env.NEXT_PUBLIC_CSP_MEDIA_ORIGINS, env.NEXT_PUBLIC_CSP_FONT_ORIGINS];
  buildContentSecurityPolicy({
    production, nonce: "validation", apiBaseURL: config.apiBaseURL,
    connectOrigins: origins[0], imageOrigins: origins[1], mediaOrigins: origins[2], fontOrigins: origins[3],
  });
  if (!production) return;
  if (Object.keys(env).some(key => key.startsWith("NEXT_PUBLIC_") && !publicInputs.has(key) && env[key])) {
    throw new Error("Unregistered NEXT_PUBLIC_ build input");
  }
  const registry = env.PUBLIC_ORIGIN_ALLOWLIST?.trim()
    || "https://mcmods.cn,https://www.mcmods.cn,https://api.mcmods.cn,https://oss.mcmods.cn,https://embed.diagrams.net,https://api.example.test,https://www.example.test";
  const allowed = new Set(registry.split(",").map(entry => {
    const url = new URL(entry.trim());
    if (url.protocol !== "https:" || !isPublicHostname(url.hostname) || url.href !== url.origin + "/") {
      throw new Error("Invalid PUBLIC_ORIGIN_ALLOWLIST");
    }
    return url.origin;
  }));
  const diagram = diagramOrigin(env.NEXT_PUBLIC_DRAWIO_ORIGIN);
  if ([config.siteURL, config.apiBaseURL].some(origin => new URL(origin).origin === diagram)) {
    throw new Error("Diagram embeds require an isolated origin");
  }
  const targets = [env.NEXT_PUBLIC_DRAWIO_ORIGIN, config.apiBaseURL, config.siteURL, config.yggdrasilAPIRoot,
    ...origins.flatMap(list => list?.trim() ? list.split(",") : [])];
  for (const entry of targets) {
    if (!entry) continue;
    if (/[\\?#@\s]/.test(entry.trim()) || !allowed.has(new URL(entry).origin)) {
      throw new Error("Public origin must be approved in PUBLIC_ORIGIN_ALLOWLIST");
    }
  }
}

export function deploymentVersion(env: Environment) {
  const id = env.NEXT_DEPLOYMENT_ID || undefined;
  if (id && !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,95}$/.test(id)) throw new Error("Invalid NEXT_DEPLOYMENT_ID");
  if (env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY) {
    const bytes = Buffer.from(env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY, "base64");
    if (![16, 24, 32].includes(bytes.length) || bytes.toString("base64") !== env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY) {
      throw new Error("Invalid Server Actions encryption key");
    }
  }
  return id;
}
