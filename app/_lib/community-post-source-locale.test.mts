import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { translatedRecord } from "./community-api.ts";

const editor = readFileSync(new URL("../_components/community-post-editor.tsx", import.meta.url), "utf8");
const api = readFileSync(new URL("community-post-api.ts", import.meta.url), "utf8");

test("community post editor requires and preserves a registered source locale", () => {
  assert.match(editor, /supportedLocales/);
  assert.match(editor, /sourceLocale:\s*post\.sourceLocale/);
  assert.match(editor, /value=\{draft\.sourceLocale/);
  assert.match(editor, /setDraft\(\{\s*\.\.\.draft,\s*sourceLocale:/);
  assert.match(editor, /communityPosts\.fields\.sourceLocale/);
  assert.match(editor, /communityPosts\.fields\.sourceLocaleHint/);
  assert.match(api, /body:\s*JSON\.stringify\(\{\s*\.\.\.draft,/);
});

test("editor and published bounties use the localized currency name or the recorded fallback", () => {
  const detail = readFileSync(new URL("../_components/community-post-detail.tsx", import.meta.url), "utf8");
  assert.match(editor, /translatedRecord\(currency\.translations/);
  assert.match(detail, /translatedRecord\(post\.bounty\.translations/);
  for (const name of [undefined, 23, "", "   "]) {
    assert.equal(translatedRecord({ en: { name } }, "en", "name", "Coin"), "Coin");
  }
  assert.equal(translatedRecord({ en: { name: "Credits" } }, "en", "name", "Coin"), "Credits");
});
