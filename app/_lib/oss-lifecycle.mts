import type { OSSDiagnostic } from "./api-error.mts";

export const lifecycleProviders = {
  aliyun: "Alibaba Cloud OSS",
  aws: "Amazon S3",
  cos: "Tencent Cloud COS",
  r2: "Cloudflare R2",
  minio: "MinIO",
  s3: "S3",
} as const;

export type LifecycleDraft = {
  provider: keyof typeof lifecycleProviders;
  region: string;
  endpoint: string;
  bucket: string;
  prefix: string;
  usePathStyle: boolean;
  accessKeyId: string;
  accessKeySecret: string;
  securityToken: string;
};

export function supportsPathStyle(provider: LifecycleDraft["provider"]) {
  return provider !== "aliyun" && provider !== "cos";
}

// Validate the independent probe without using or modifying the saved OSS identity.
// The API checks its own origin allowlist and the live bucket policy.
export function lifecycleRequest(draft: LifecycleDraft) {
  const { provider, usePathStyle } = draft;
  const invalid = (field: keyof LifecycleDraft, message: string) => ({ field, message });
  if (!Object.hasOwn(lifecycleProviders, provider) || (usePathStyle && !supportsPathStyle(provider))) {
    return invalid("provider", "adminUI.lifecycle.invalid");
  }
  const region = draft.region.trim() || (provider === "r2" ? "auto" : provider === "minio" ? "us-east-1" : "");
  if (!/^[a-z0-9_-]{1,63}$/.test(region) || (provider === "r2" && region !== "auto")) {
    return invalid("region", "adminUI.lifecycle.region");
  }
  const endpoint = draft.endpoint.trim();
  const url = URL.parse(endpoint);
  if (!url || !/^https:\/\/[a-z0-9.-]+(?::443)?\/?$/i.test(endpoint) || !url.hostname.includes(".")
    || url.hostname.includes("..") || url.hostname.endsWith(".") || /^\d+(\.\d+){3}$/.test(url.hostname)) {
    return invalid("endpoint", "adminUI.lifecycle.endpoint");
  }
  const host = url.hostname;
  if ((provider !== "aliyun" && host.endsWith(".aliyuncs.com"))
    || (provider === "aws" && host !== `s3.${region}.amazonaws.com` && host !== `s3.${region}.amazonaws.com.cn`
      && !(region === "us-east-1" && host === "s3.amazonaws.com"))
    || (provider === "cos" && host !== `cos.${region}.myqcloud.com`)
    || (provider === "r2" && !host.endsWith(".r2.cloudflarestorage.com"))) {
    return invalid("endpoint", "adminUI.lifecycle.endpoint");
  }
  const bucket = draft.bucket.trim();
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes("..") || (!usePathStyle && bucket.includes("."))
    || /^\d+(\.\d+){3}$/.test(bucket)) return invalid("bucket", "adminUI.lifecycle.bucket");
  const prefix = draft.prefix.trim().replace(/^\/+|\/+$/g, "");
  if (prefix.length > 256 || prefix.split("/").some(part => part === "v2" || !/^[a-z0-9_-]+$/.test(part))) {
    return invalid("prefix", "adminUI.lifecycle.prefix");
  }
  const accessKeyId = draft.accessKeyId.trim();
  const accessKeySecret = draft.accessKeySecret.trim();
  const securityToken = draft.securityToken.trim();
  if (!accessKeyId || accessKeyId === "********" || /[\r\n]/.test(accessKeyId)) return invalid("accessKeyId", "adminUI.lifecycle.keys");
  if (!accessKeySecret || /[\r\n]/.test(accessKeySecret)) return invalid("accessKeySecret", "adminUI.lifecycle.keys");
  if (/[\r\n]/.test(securityToken)) return invalid("securityToken", "adminUI.lifecycle.keys");
  return { payload: { provider, region, endpoint: url.origin, bucket, prefix, usePathStyle, accessKeyId, accessKeySecret, securityToken } };
}

export function canInitializeLifecycle(diagnostic: OSSDiagnostic) {
  return diagnostic.stage === "lifecycle" && diagnostic.operation === "get_lifecycle" && diagnostic.reason === "missing"
    && diagnostic.providerStatus === 404 && (diagnostic.providerCode === "NoSuchLifecycle" || diagnostic.providerCode === "NoSuchLifecycleConfiguration");
}
