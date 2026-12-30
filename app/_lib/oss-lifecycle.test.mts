import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, ossAccessDiagnostic, ossSaveDiagnostic } from "./api-error.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { canInitializeLifecycle, lifecycleRequest, type LifecycleDraft } from "./oss-lifecycle.mts";
import { projectMessages } from "./route-messages.mts";
import { uiLocaleCodes } from "./ui-locale.mts";

const id = "257286f46fb881a8a3ac577bacbd0c91";
const t = (key: string) => key;
const lifecycle = (details: object, code = "lifecycle_policy_error") =>
  new ApiError("sensitive SDK body", 503, code, 0, { stage: "lifecycle", requestId: id, ...details });

test("all admin bundles resolve lifecycle reasons and operations without leaking them into login", async () => {
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    const messages = projectMessages(ownMessages, "admin");
    const translate = (key: string, params?: Record<string, string | number>) => {
      const value = readMessage(messages, key);
      assert.ok(value, locale + " " + key);
      return value.replace("{id}", String(params?.id));
    };
    const incident = ossSaveDiagnostic(lifecycle({ operation: "policy", reason: "unattested_delivery_origin", unchanged: true }, "unsafe_storage"), translate);
    assert.equal(incident.field, "publicEndpoint");
    assert.equal(incident.uncertain, false);
    assert.equal(incident.operation, "policy");
    assert(incident.text.includes("MCMODS_OSS_PRIVATE_ORIGINS") && incident.text.includes(id));
    assert(incident.text.includes(translate("editorFlow.ossUnchanged")));
    assert.equal(readMessage(projectMessages(ownMessages, "login"), "adminUI.lifecycle.title"), undefined);
    for (const operation of ["policy", "acl", "public_access_block", "anonymous_head", "versioning", "get_lifecycle", "put_lifecycle", "readback"]) {
      const result = ossSaveDiagnostic(lifecycle({ operation, reason: "access_denied", providerCode: "AccessDenied", providerStatus: 403 }, "storage_probe_unavailable"), translate, "check");
      assert.equal(result.operation, operation);
      assert(translate("adminUI.lifecycle." + operation));
      assert.equal(result.providerStatus, 403);
      assert.equal(result.providerCode, "AccessDenied");
      assert.equal(result.uncertain, false);
      assert(!result.text.includes(translate("editorFlow.ossUnknown")));
      assert.equal(result.text.includes(translate("adminUI.lifecycle.recheck")), ["put_lifecycle", "readback"].includes(operation));
    }
    for (const reason of ["unsafe", "public_acl", "block_disabled", "anonymous_read", "anonymous_probe_inconclusive", "versioned", "expiration",
      "malformed_policy", "readback_mismatch", "probe_unavailable", "credentials", "checksum", "unsupported", "provider_unavailable",
      "missing", "disabled", "prefix", "days", "filtered", "access_denied", "timeout", "connection", "endpoint"]) {
      const result = ossSaveDiagnostic(lifecycle({ reason, unchanged: true }), translate);
      assert.equal(result.reason, reason);
      assert(!result.text.includes(translate("editorFlow.ossCheck")));
    }
  }
});

test("stored bucket status localizes blocked probes and only echoes recognized reasons and HTTP status", () => {
  const blocked = ossAccessDiagnostic({ state: "unknown", reason: "block_unavailable" }, t);
  assert.equal(blocked.operation, "public_access_block");
  assert.equal(blocked.text, "adminUI.lifecycle.probe");
  const anonymous = ossAccessDiagnostic({ state: "unsafe", reason: "anonymous_read", anonymousStatus: 200 }, t);
  assert.equal(anonymous.operation, "anonymous_head");
  assert.equal(anonymous.providerStatus, 200);
  assert.equal(anonymous.text, "adminUI.lifecycle.private");
  const unsafe = ossAccessDiagnostic({ state: "unknown", reason: "secret", anonymousStatus: 900 }, t);
  assert.equal(unsafe.providerStatus, undefined);
  assert.equal(unsafe.reason, "probe_unavailable");
});

test("provider diagnostics reject unknown values, raw messages and signed URLs", () => {
  for (const value of ["https://private.invalid/?secret=1", "private", {}, ["acl"], true, -1, 800, 403.4]) {
    const result = ossSaveDiagnostic(lifecycle({ requestId: "private?signature", providerCode: value, providerStatus: value,
      operation: value, reason: value, stage: value }), t);
    assert.equal(result.providerCode, undefined);
    assert.equal(result.providerStatus, undefined);
    assert.equal(result.operation, undefined);
    assert.doesNotMatch(JSON.stringify(result), /private|secret|sensitive/);
  }
  assert.match(ossSaveDiagnostic(new Error(), t, "initialize").text, /recheck/);
});

test("initialization requires a typed missing-policy response to the read operation", () => {
  const missing = { operation: "get_lifecycle", reason: "missing", providerStatus: 404, providerCode: "NoSuchLifecycle" };
  const eligible = (fields: object) => canInitializeLifecycle(ossSaveDiagnostic(lifecycle({ ...missing, ...fields }), t, "check"));
  assert(eligible({}));
  assert(eligible({ providerCode: "NoSuchLifecycleConfiguration" }));
  for (const fields of [{ operation: "readback" }, { reason: "filtered" }, { stage: "validation" }, { providerStatus: 403 },
    { providerCode: "NoSuchBucket" }, { providerCode: "unknown" }, { providerCode: undefined }]) assert(!eligible(fields));
});

const draft: LifecycleDraft = {
  provider: "aliyun", region: "cn-beijing", endpoint: "https://oss-cn-beijing.aliyuncs.com/", bucket: "test-bucket",
  prefix: "root/uploads/", accessKeyId: "test-id", accessKeySecret: "test-secret", securityToken: "", usePathStyle: false,
};

test("lifecycle checks validate separate credentials, root, endpoint, region and provider addressing", () => {
  for (const change of [
    { accessKeyId: "********" }, { accessKeySecret: " " }, { securityToken: "a\nb" }, { usePathStyle: true },
    { bucket: "bad..bucket" }, { region: "" }, { prefix: "" }, { prefix: "/v2/" }, { prefix: "Root" }, { prefix: "a/../b" },
    { endpoint: "http://example.org" }, { endpoint: "https://key@example.org" }, { endpoint: "https://example.org/x" },
    { endpoint: "https://example.org?signature=bad" }, { provider: "aws" }, { provider: "r2" },
    { provider: "cos", region: "ap-beijing", endpoint: "https://cos.ap-beijing.myqcloud.com", usePathStyle: true },
  ] as Partial<LifecycleDraft>[]) assert("field" in lifecycleRequest({ ...draft, ...change }));
  for (const [provider, endpoint, region, usePathStyle, expected] of [
    ["aliyun", draft.endpoint, draft.region, false, draft.region],
    ["aws", "https://s3.eu-west-1.amazonaws.com", "eu-west-1", false, "eu-west-1"],
    ["cos", "https://cos.ap-beijing.myqcloud.com", "ap-beijing", false, "ap-beijing"],
    ["r2", "https://account.r2.cloudflarestorage.com", "", true, "auto"],
    ["minio", "https://gateway.example.org", "", true, "us-east-1"],
    ["s3", "https://gateway.example.org", "test", true, "test"],
  ] as const) {
    const result = lifecycleRequest({ ...draft, provider, region, endpoint, usePathStyle });
    assert("payload" in result);
    assert.equal(result.payload.region, expected);
    assert.equal(result.payload.prefix, "root/uploads");
    assert.equal(result.payload.usePathStyle, usePathStyle);
    assert(!("initializeIfMissing" in result.payload));
  }
});
