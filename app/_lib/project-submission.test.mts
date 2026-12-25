import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, ossSaveDiagnostic, type ErrorTranslator } from "./api-error.mts";
import { modErrorField, submissionKey } from "./mod-editor-rules.mts";
import { projectFieldLabel, projectIssue, submitWithToken } from "./project-submission.mts";

const t: ErrorTranslator = (key, params) => (key === "editorFlow.requestId" ? "#" + params?.id : "translated/" + key);
const error = (code: string, status: number, details?: object, delay = 0) =>
  new ApiError("iconURL siteId modIds permissions", status, code, delay, details);

test("project image decisions follow the server contract regardless of provider prose", () => {
  for (const [code, label, status, retryable] of [
    ["PROJECT_IMAGE_FETCH_FAILED", "imageFetch", 502, true],
    ["PROJECT_IMAGE_STORAGE_DISABLED", "imageDisabled", 422, false],
    ["PROJECT_IMAGE_STORAGE_UNAVAILABLE", "imageUnavailable", 503, true],
    ["PROJECT_IMAGE_INVALID", "imageInvalid", 422, false],
  ] as const) {
    const issue = projectIssue(error(code, status, { fields: ["iconUrl"], canRemoveIcon: true, requestId: "123", retryable }), t, "");
    assert.deepEqual(issue, { field: "iconUrl", text: t("editorFlow." + label) + " · #123", removable: true, retryable,
      storageDisabled: code === "PROJECT_IMAGE_STORAGE_DISABLED" });
    assert.equal(projectFieldLabel(issue.field, t), t("mods.submission.fields.icon"));
  }
  assert.equal(modErrorField("invalid iconUrl"), "");
  assert.equal(projectIssue(error("", 502), t, "").field, "");
  assert.equal(projectIssue(error("PROJECT_IMAGE_INVALID", 422), t, "").removable, false);
});

test("idempotency conflicts, site IDs and Mod IDs have distinct recovery targets", () => {
  assert.equal(projectIssue(error("MOD_SITE_ID_CONFLICT", 409), t, "").field, "siteId");
  const conflict = (index?: number, count = 4) => projectIssue(error("MOD_ID_CONFLICT", 409, { index }), t, "", count);
  assert.equal(conflict(2).field, "modIds[2]");
  assert.equal(conflict().field, "modIds");
  assert.equal(conflict(4).field, "modIds");
  assert.equal(conflict(undefined, 1).field, "modIds[0]");
  assert.equal(projectIssue(error("IDEMPOTENCY_KEY_CONFLICT", 409, { field: "siteId" }), t, "").field, "");
  const snapshot = submissionKey(undefined, "same");
  assert.equal(submissionKey(snapshot, "same"), snapshot);
  assert.notEqual(submissionKey(snapshot, "edited").key, snapshot.key);
});

test("an unknown denial, policy decision and duplicate are never creation grant failures", () => {
  for (const [code, label] of Object.entries({
    duplicate_content: "duplicateProject", action_restricted: "restricted", request_denied: "restricted",
    HTTP_403: "unknownDenied", unknown: "unknownDenied", PROJECT_CREATE_FORBIDDEN: "permissionChanged",
  })) {
    const issue = projectIssue(error(code, 403, { field: "iconUrl", requestId: "xyz" }), t, "");
    assert.deepEqual(issue, { field: "", text: t("editorFlow." + label) + " · #xyz" });
  }
});

test("only a confirmed, unaccepted token rejection permits one automatic replay", async () => {
  const invalid = error("FORM_TOKEN_INVALID", 409, { accepted: false, refreshFormToken: true });
  let issued = 0;
  const take = async () => "credential-" + (++issued);
  const sent: string[] = [];
  assert.equal(await submitWithToken(take, async token => {
    sent.push(token);
    if (sent.length === 1) throw invalid;
    return "receipt";
  }), "receipt");
  assert.deepEqual(sent, ["credential-1", "credential-2"]);
  for (const failure of [invalid, error("FORM_TOKEN_INVALID", 409, { refreshFormToken: true }),
    error("FORM_TOKEN_INVALID", 409, { accepted: false, refreshFormToken: true }, 7),
    error("FORM_TOKEN_INVALID", 403, { accepted: false, refreshFormToken: true }),
    error("FORM_TOKEN_UNAVAILABLE", 503), error("PROJECT_IMAGE_FETCH_FAILED", 502),
    error("challenge_required", 428), error("rate_limited", 429), new TypeError("offline")]) {
    issued = 0;
    await assert.rejects(submitWithToken(take, async () => { throw failure; }), cause => cause === failure);
    assert.equal(issued, failure === invalid ? 2 : 1);
  }
});

test("OSS lifecycle rejection and an uncertain commit have different actions", () => {
  const policy = ossSaveDiagnostic(error("lifecycle_policy_error", 503, {
    reason: "days", stage: "policy", unchanged: true, requestId: "817",
  }), t);
  assert.equal(policy.uncertain, false);
  assert.equal(policy.text, t("editorFlow.ossUnchanged") + " " + t("editorFlow.ossDays") + " #817");
  const lost = ossSaveDiagnostic(error("OSS_CONFIG_SAVE_FAILED", 503, { stage: "commit", unchanged: null }), t);
  assert.equal(lost.uncertain, true);
  assert(lost.text.includes("ossUnknown"));
  assert(!lost.text.includes("ossUnchanged"));
});
