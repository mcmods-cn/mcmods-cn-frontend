import type { NextConfig } from "next";
import { resolvePublicDeploymentConfig } from "./app/_lib/deployment-env.mts";

import { checkPublicBuild, deploymentVersion } from "./app/_lib/build-policy.mts";

const isDevelopment = process.env.NODE_ENV !== "production";
const deploymentConfig = resolvePublicDeploymentConfig({
  apiBaseURL: process.env.NEXT_PUBLIC_API_BASE_URL,
  siteURL: process.env.NEXT_PUBLIC_SITE_URL,
  yggdrasilAPIRoot: process.env.NEXT_PUBLIC_YGGDRASIL_API_ROOT,
}, process.env.NODE_ENV);

checkPublicBuild(deploymentConfig, process.env);
const deploymentId = deploymentVersion(process.env);
const nextConfig: NextConfig = {
  ...(deploymentId ? { deploymentId, generateBuildId: async () => deploymentId } : {}),
  cacheComponents: false,
  cacheMaxMemorySize: 0,
  output: "standalone",
  // The native sharp binding also loads libvips shared libraries at runtime.
  outputFileTracingIncludes: {
    "/api/site-logo": ["./node_modules/@img/sharp-*/lib/**/*", "./node_modules/@img/sharp-*/versions.json"],
  },
  async redirects() {
    return [{ source: "/favicon.ico", destination: "/favicon.svg", permanent: true }];
  },
  async headers() {
    const securityHeaders = [
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    ];
    if (!isDevelopment) {
      securityHeaders.push({ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" });
    }
    if (deploymentConfig.yggdrasilAPIRoot) {
      securityHeaders.push({
        key: "X-Authlib-Injector-API-Location",
        value: deploymentConfig.yggdrasilAPIRoot,
      });
    }
    return [{
      source: "/:path*",
      headers: securityHeaders,
    }, {
      source: "/authentication-write-worker.js",
      headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }],
    }, {
      source: "/api/:path*",
      headers: [{ key: "Cache-Control", value: "private, no-store" }],
    }];
  },
  images: {
    remotePatterns: [
      ...["mods/*", "modpacks/*", "content-projects/*/*"].map(project =>
        new URL(`${deploymentConfig.apiBaseURL}/api/v1/${project}/gallery/*`)),
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
      { protocol: "https", hostname: "raw.githubusercontent.com" },
      { protocol: "https", hostname: "oss.mcmods.cn" },
    ],
  },
};

export default nextConfig;
