import test from "node:test";
import assert from "node:assert/strict";
import { ApiError, ossSaveDiagnostic, type ErrorTranslator } from "./api-error.mts";
import { protectedGrant, validGrantCodes, validGrantDraft } from "./permission-editor.mts";
import { stickerNames, stickerSnapshot } from "./sticker-draft.mts";

test("a sticker snapshot validates unmounted languages and measures trimmed Unicode code points", () => {
  const locales = ["zh-CN", "zh-TW", "en-US", "ja-JP", "fr-FR", "es-ES", "de-DE", "ru-RU"];
  const names = Object.fromEntries(locales.map(code => [code, "  " + code + "  "]));
  const draft = { names, order: "17" };
  names["zh-TW"] = " ";
  names["de-DE"] = "🌱".repeat(81);
  const status = stickerNames(locales, names);
  assert.equal(status.complete, 6);
  assert.deepEqual([...status.errors], [["zh-TW", "missing"], ["de-DE", "long"]]);
  assert.equal(stickerSnapshot(locales, draft), undefined);
  assert.equal(stickerSnapshot([], draft), undefined);
  names["zh-TW"] = "草";
  names["de-DE"] = "🌱".repeat(80);
  const receipt = stickerSnapshot(locales, draft);
  assert(receipt);
  assert.equal(receipt.sortOrder, 17);
  assert.deepEqual(Object.keys(receipt.translations), locales);
  names["en-US"] = "new draft";
  assert.equal(receipt.translations["en-US"], "en-US");
});

test("only server-supplied immutable rules round-trip on their own role", () => {
  for (const [role, code, allow] of [
    ["banned", "*", false],
    ["project_developer.[ProjectID]", "project.manage.<projectID>", true],
    ["project_editor.[ProjectID]", "project.edit.<projectID>", true],
  ] as const) {
    const original = [{ code, allow }];
    assert(protectedGrant(role, original[0]));
    assert(validGrantDraft(role, original, [...original, { code: "mod.read", allow: true }]));
    assert(!validGrantCodes([code]));
    assert(!validGrantDraft("custom", original, original));
    assert(!validGrantDraft(role, [], original));
    assert(!validGrantDraft(role, original, []));
    assert(!validGrantDraft(role, original, [...original, ...original]));
    assert(!validGrantDraft(role, original, [{ code, allow: !allow }]));
    assert(!validGrantDraft(role, original, [{ code, allow, expiresAt: "2030-01-01" }]));
  }
  assert(!validGrantDraft("banned", [{ code: "*", allow: true }], [{ code: "*", allow: true }]));
});

const translate: ErrorTranslator = (key, params) => [key, ...Object.values(params ?? {})].join(" ");

test("storage failures expose only the documented operation, reason, retry time and correlation ID", () => {
  for (const [reason, key, field] of [
    ["days", "editorFlow.ossDays"], ["prefix", "editorFlow.ossPrefix", "prefix"],
    ["endpoint", "editorFlow.ossEndpoint", "endpoint"], ["access_denied", "editorFlow.ossAccess"],
    ["filtered", "editorFlow.ossFilter"], ["missing", "adminUI.ossRuleMissing"], ["disabled", "adminUI.ossRuleOff"],
    ["timeout", "editorFlow.ossNetwork"], ["connection", "editorFlow.ossNetwork"],
  ]) {
    const error = new ApiError("provider private text", 503, "lifecycle_policy_error", 7,
      { unchanged: true, stage: "lifecycle", reason, requestId: "oss-17", signature: "private" });
    const result = ossSaveDiagnostic(error, translate);
    assert.equal(result.stage, "lifecycle");
    assert.equal(result.reason, reason);
    assert.equal(result.field, field);
    assert.equal(result.uncertain, false);
    assert.equal(result.text, `editorFlow.ossUnchanged ${key} adminUI.ossRetry 7 editorFlow.requestId oss-17`);
  }
  const internal = "https://storage.internal/?signature=private";
  const unsafe = ossSaveDiagnostic(new ApiError(internal, 503, "UNKNOWN", 0,
    { requestId: internal, reason: internal, stage: internal }), translate);
  assert.equal(unsafe.uncertain, true);
  assert(!JSON.stringify(unsafe).includes("private"));
  assert(ossSaveDiagnostic(new Error(internal), translate).uncertain);
  assert(ossSaveDiagnostic(new ApiError(internal, 503, "OSS_CONFIG_SAVE_FAILED", 0, { stage: "commit" }), translate).uncertain);
  assert.equal(ossSaveDiagnostic(new ApiError(internal, 409, "OSS_CONFIG_CHANGED"), translate).text, "adminUI.ossChanged");
});
