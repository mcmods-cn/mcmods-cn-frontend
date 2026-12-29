import type { Messages } from "./locale-dictionaries.mts";

export const coreFlows = {
  navigation: /^nav\.|^site\.|^common\.|^footer\./,
  authentication: /^(contentLanguage|login|oauth|oauthBind|timezonePicker|countryPicker|minecraftLanguagePicker)\.|^antiAbuse\.challengeDescription$|^apiErrors\.HTTP_(400|401|403|404|409|413|422|429|500|503)$/,
  upload: new RegExp([
    "^uploadBatch\\.",
    "^skins\\.(upload\\w*|description|invalidCapeSize|invalidSkinSize|model\\w*|kind\\w*|invalidPng|submit|visibility\\w*|apply\\w*|selectProfileHint|name|noFileSelected|reviewHint|tagHint|tagInput|tags|textureFile|textureHint|preview\\w*)$",
    "^blueprints\\.(uploadPage\\..+|dropFile|dropFileHint|introduction|open|title|upload|uploadFailed|uploadQueuedNotice)$",
    "^resourceEditor\\.(assetsDescription|renderHint)$",
  ].join("|")),
  payment: /^user\.(transfer|confirmTransfer|purchase|payment)/,
  confirmation: /^(user|favorites|drafts|skins|logShare\.tool|mods\.comments|mods\.detail\.downloads|ratings)\.(delete\w*Confirm|revokeCredentialConfirm|removeWardrobeConfirm)$/,
} as const;

function keys(messages: Messages, path = ""): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === "string" ? (value.trim() ? [path + key] : []) : keys(value, path + key + "."));
}

export function translationCoverage(reference: Messages, own: Messages) {
  const all = keys(reference);
  const available = new Set(keys(own));
  const missing = all.filter(key => !available.has(key));
  return {
    total: all.length, translated: all.length - missing.length, missing,
    percent: Math.floor((all.length - missing.length) * 100 / all.length),
    flows: Object.entries(coreFlows).map(([name, pattern]) => ({
      name, total: all.filter(key => pattern.test(key)).length,
      missing: missing.filter(key => pattern.test(key)),
    })),
  };
}
