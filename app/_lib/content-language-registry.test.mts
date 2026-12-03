import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createEmptyLocalizedContent, dirtyLocalizedContent, ensureLocalizedContent, localizedCatalogResourceName, updateLocalizedContent, normalizeContentLanguage, toEditableContentLanguage } from "./content-language.ts";
import { supportedUILocales, uiLocaleCodes } from "./ui-locale.mts";

test("editable content languages are derived from the UI locale registry", async () => {
  const source = await readFile(new URL("./content-language.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /editableContentLanguages\s*=\s*\[/);
  assert.doesNotMatch(source, /from "\.\/i18n-provider"/);
  assert.match(source, /from "\.\/ui-locale\.mts"/);
  assert.match(source, /editableContentLanguages\s*=\s*uiLocaleCodes/);
  assert.deepEqual(uiLocaleCodes, supportedUILocales.map(({ code }) => code));
});

test("unrecognized content language keys remain strings and do not prevent catalog display", () => {
  const unknown = "constructor";
  assert.equal(normalizeContentLanguage(unknown), unknown);
  assert.equal(toEditableContentLanguage(unknown), undefined);
  assert.equal(localizedCatalogResourceName({
    id: "minecraft:stone",
    names: { [unknown]: "Unrecognized source locale", en_us: "Stone" },
  }, "en-US"), "Stone");
});

test("a human correction replaces an alias once and preserves revision metadata across edits", () => {
  const seed = { ...createEmptyLocalizedContent("en-US"), locale: "en_us", provenance: "ai" as const,
    reviewStatus: "approved" as const, revisionId: "original", generatedFromLocale: "de-DE" };
  const baseline = [seed, createEmptyLocalizedContent("zh-CN")];
  assert.equal(ensureLocalizedContent(baseline, "en-US"), baseline);
  const draft = updateLocalizedContent(baseline, "en-US", { name: "Oak" }, { humanEdit: true });
  const revised = updateLocalizedContent(draft, "en-US", { name: "Oak wood" }, { humanEdit: true });
  assert.equal(revised.length, 2);
  assert.deepEqual(revised[0], { ...seed, locale: "en-US", fields: { ...seed.fields, name: "Oak wood" },
    provenance: "human_corrected", reviewStatus: "draft" });
  assert.equal(revised[1], baseline[1]);
  assert.deepEqual([...dirtyLocalizedContent(revised, baseline)], ["en-US"]);
  const reverted = updateLocalizedContent(revised, "en-US", { name: "" }, { humanEdit: true });
  assert.equal(dirtyLocalizedContent(reverted, baseline).size, 0);
  assert.equal(updateLocalizedContent(baseline, "en-US", { summary: "note" },
    { humanEdit: true, keepReviewStatus: true })[0].reviewStatus, "approved");
  assert.equal(dirtyLocalizedContent(revised, draft).has("en-US"), true);
});
