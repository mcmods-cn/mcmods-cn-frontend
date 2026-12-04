import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { localizedAssetContentPayload } from "./localized-asset-update.mts";

test("localized asset content is serialized as one bounded snapshot", () => {
  assert.deepEqual(localizedAssetContentPayload("zh-CN", [
    { locale: "zh-CN", fields: { name: " 中文 ", summary: " 介绍 ", contentMarkdown: "正文" }, editable: true },
    { locale: "en-US", fields: { name: "English", summary: "Summary", contentMarkdown: "Body" }, editable: true },
    { locale: "de-DE", fields: { name: "", summary: " Zusammenfassung ", contentMarkdown: "" }, editable: true },
    { locale: "ja", fields: { name: "", summary: "", contentMarkdown: "" }, editable: true },
    { locale: "ru", fields: { name: "Generated", summary: "", contentMarkdown: "" }, editable: false },
  ]), {
    defaultLocale: "zh-CN",
    localizations: [
      { locale: "zh-CN", name: "中文", summary: "介绍", contentMarkdown: "正文" },
      { locale: "en-US", name: "English", summary: "Summary", contentMarkdown: "Body" },
      { locale: "de-DE", name: "", summary: "Zusammenfassung", contentMarkdown: "" },
    ],
  });
});

test("the editor submits exactly one mutation for each asset kind", async () => {
  const source = await readFile(new URL("../_components/localized-asset-editor.tsx", import.meta.url), "utf8");
  assert.match(source, /localizedAssetContentPayload/);
  assert.match(source, /updateSkin[\s\S]{0,500}\.\.\.content/);
  assert.match(source, /blueprints[\s\S]{0,500}\.\.\.content/);
  assert.doesNotMatch(source, /for \(const version[\s\S]{0,800}method: "PUT"/);
});

test("asset names use default-locale code points, translated byte bounds and typed publication receipts", async () => {
  const { validAssetNames, assetReceiptMessage } = await import("./localized-asset-update.mts");
  const version = (locale: string, name: string) => ({ locale, fields: { name, summary: "", contentMarkdown: "" } });
  for (const [kind, limit] of [["skin", 80], ["blueprint", 120]] as const) {
    const base = version("zh-CN", "𠮷".repeat(limit));
    assert(validAssetNames(kind, "zh-CN", [base, version("ja-JP", "𠮷".repeat(128))]));
    assert(!validAssetNames(kind, "zh-CN", [base, version("ja-JP", "𠮷".repeat(129))]));
    assert(!validAssetNames(kind, "en-US", [base]));
    assert(!validAssetNames(kind, "zh-CN", [version("zh-CN", base.fields.name + "a")]));
    assert.equal(assetReceiptMessage({ reviewRequired: true }, kind, "a"), "assetEditor.pendingReview");
    assert.equal(assetReceiptMessage({ reviewRequired: false }, kind, "a"), "assetEditor.published");
    assert.equal(assetReceiptMessage({}, kind, "a"), "assetEditor.submitted");
  }
  assert.equal(assetReceiptMessage({ publicId: "a", kind: "cape" }, "skin", "a"), "assetEditor.published");
});

type SkinUpdate = Parameters<typeof import("./skin-api").updateSkin>[1];
const legal: SkinUpdate = { model: "slim", defaultLocale: "en-US", localizations: [], reason: "edit" };
// @ts-expect-error immutable texture kind is excluded from a skin update
const immutableKind: SkinUpdate = { kind: "cape" };
// @ts-expect-error uploaded texture cannot be replaced by a metadata update
const immutableFile: SkinUpdate = { fileId: "another" };
test("skin metadata update accepts the editable shape", () => {
  assert.equal(legal.model, "slim"); assert.ok(immutableKind && immutableFile);
});
