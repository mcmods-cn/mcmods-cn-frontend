import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { messagesWithFallback } from "../_locales/messages-with-fallback.ts";
import { loadLocaleDictionary, type Messages } from "./locale-dictionaries.mts";
import { translationCoverage } from "./translation-coverage.mts";
import { translationProgress } from "./translation-progress.mts";
import { uiLocaleCodes } from "./ui-locale.mts";

const localeFiles = ["en-US", "zh-CN", "zh-TW", "de", "es", "fr", "ja", "ru"];

function flatten(messages: Messages, prefix = ""): Record<string, string> {
  return Object.fromEntries(Object.entries(messages).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [[path, value]] : Object.entries(flatten(value, path));
  }));
}

async function loadDictionary(name: string, own = false): Promise<Messages> {
  const messages = await import(new URL(`../_locales/${name}.ts`, import.meta.url).href);
  if (own) assert.ok(messages.ownMessages, `${name}: missing ownMessages export`);
  return (own ? messages.ownMessages : messages.default) as Messages;
}

test("explicitly translated technical terms retain their provenance even if fallback text is identical", async () => {
  const german = await loadDictionary("de", true);
  const explicit = flatten(german);
  assert.equal(explicit["mods.detail.downloads.loader"], "Loader");
  assert.equal(explicit["common.copyFailed"], "Kopieren fehlgeschlagen. Kopiere den Text von Hand.");
  const english = await loadDictionary("en-US");
  const subset = { mods: german.mods, common: german.common };
  const effective = flatten(messagesWithFallback(english, subset));
  assert.equal(flatten(subset)["apiErrors.invalidLanguageTag"], undefined);
  assert.equal(effective["apiErrors.invalidLanguageTag"], flatten(english)["apiErrors.invalidLanguageTag"]);
  assert.equal(effective["mods.detail.downloads.loader"], explicit["mods.detail.downloads.loader"]);
  assert.equal(effective["common.copyFailed"], explicit["common.copyFailed"]);
  const zhCN = await loadDictionary("zh-CN");
  const partial = messagesWithFallback(zhCN, { apiErrors: { HTTP_400: "請檢查輸入內容。" } });
  assert.equal(flatten(partial)["apiErrors.invalidLanguageTag"], flatten(zhCN)["apiErrors.invalidLanguageTag"]);
  assert.equal(flatten(partial)["apiErrors.HTTP_400"], "請檢查輸入內容。");
});

test("translated dictionaries own their language errors and preserve verification limits", async () => {
  const reference = flatten(await loadDictionary("en-US"));
  for (const [name, languageTagError] of [
    ["zh-TW", "請為兩項內容語言填寫有效的 BCP-47 語言標籤。"],
    ["ja", "両方のコンテンツ言語に有効な BCP-47 言語タグを入力してください。"],
    ["fr", "Saisissez une balise BCP-47 valide pour chacune des deux langues préférées."],
    ["de", "Gib für beide bevorzugten Sprachen gültige BCP-47-Sprachcodes ein."],
    ["es", "Introduce etiquetas BCP-47 válidas para los dos idiomas preferidos."],
    ["ru", "Укажите действительные языковые теги BCP-47 для обоих предпочитаемых языков."],
  ]) {
    const own = flatten(await loadDictionary(name, true));
    assert.deepEqual(Object.keys(own).sort(), Object.keys(reference).sort(), `${name}: explicit keys`);
    assert.deepEqual(own, flatten(await loadDictionary(name)), `${name}: effective messages`);
    assert.equal(own["apiErrors.invalidLanguageTag"], languageTagError);
    assert.deepEqual(own["login.emailCodeSent"].match(/\d+/g), reference["login.emailCodeSent"].match(/\d+/g),
      `${name}: verification code lifetime`);
    assert.deepEqual(own["user.transferRecipientPublicIdHint"].match(/\d+/g), reference["user.transferRecipientPublicIdHint"].match(/\d+/g),
      `${name}: public recipient ID length`);
  }
});

function placeholders(message: string) {
  // Preserve repeated substitutions and distinguish single and double braces.
  return (message.match(/\{\{[^{}]+\}\}|\{[^{}]+\}|%(?:\d+\$)?[sdif]|<\/?[a-zA-Z][^<>]*>/g) ?? []).sort();
}

test("locale source files parse and have no silently overwritten object keys", async () => {
  for (const name of localeFiles) {
    const source = await readFile(new URL(`../_locales/${name}.ts`, import.meta.url), "utf8");
    const file = ts.createSourceFile(`${name}.ts`, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    // The compiler reports actual grammar errors; braces inside strings are data.
    const parsed = ts.transpileModule(source, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext } });
    assert.deepEqual((parsed.diagnostics ?? []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error), [], name);
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const keys = new Set<string>();
        for (const property of node.properties) {
          if (!ts.isPropertyAssignment(property)) continue;
          const key = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : property.name.getText(file);
          assert.equal(keys.has(key), false, `${name}: duplicate ${key} at line ${file.getLineAndCharacterOfPosition(property.getStart(file)).line + 1}`);
          keys.add(key);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
});

test("all eight locales own every nonblank key and core flow with matching Chinese and English placeholders", async () => {
  const zhCN = await loadDictionary("zh-CN");
  const chinese = flatten(zhCN);
  const english = flatten(await loadDictionary("en-US"));
  const keys = Object.keys(chinese).sort();
  assert.deepEqual(keys, Object.keys(english).sort(), "reference key sets");
  assert.deepEqual([...uiLocaleCodes].sort(), ["de-DE", "en-US", "es-ES", "fr-FR", "ja-JP", "ru-RU", "zh-CN", "zh-TW"]);
  assert.deepEqual(Object.keys(translationProgress).sort(), [...uiLocaleCodes].sort());
  for (const locale of uiLocaleCodes) {
    const { default: effective, ownMessages } = await loadLocaleDictionary(locale);
    assert.ok(ownMessages, `${locale}: missing ownMessages export`);
    const coverage = translationCoverage(zhCN, ownMessages);
    assert.deepEqual(coverage.missing, [], `${locale}: missing or blank messages`);
    assert.equal(coverage.total, keys.length, locale);
    assert.equal(coverage.translated, keys.length, locale);
    assert.equal(coverage.percent, 100, locale);
    assert.equal(translationProgress[locale], coverage.percent, locale);
    assert.deepEqual(coverage.flows.map(flow => flow.name).sort(),
      ["authentication", "confirmation", "navigation", "payment", "upload"]);
    for (const flow of coverage.flows) {
      assert.ok(flow.total > 0, `${locale}: empty flow ${flow.name}`);
      assert.deepEqual(flow.missing, [], `${locale}: ${flow.name}`);
    }
    const messages = flatten(ownMessages);
    assert.deepEqual(Object.keys(messages).sort(), keys, `${locale}: missing or extra keys`);
    assert.deepEqual(messages, flatten(effective), `${locale}: effective messages must be owned`);
    for (const [key, message] of Object.entries(messages)) {
      assert.ok(message.trim(), `${locale}: ${key} is blank`);
      const tokens = placeholders(message);
      assert.deepEqual(tokens, placeholders(chinese[key]), `${locale}: ${key} differs from zh-CN`);
      assert.deepEqual(tokens, placeholders(english[key]), `${locale}: ${key} differs from en-US`);
    }
  }
});

test("localized UI copy never falls back to complete English sentences", async () => {
  // Names like Google Drive and technical labels like Mod ID can legitimately match.
  const sentences = Object.entries(flatten(await loadDictionary("en-US")))
    .filter(([, text]) => /\s/.test(text) && /[.!?]$/.test(text));
  assert.ok(sentences.length > 0);
  for (const locale of uiLocaleCodes) {
    if (locale === "en-US") continue;
    const own = flatten((await loadLocaleDictionary(locale)).ownMessages);
    const copies = sentences.filter(([key, text]) => own[key]?.trim() === text).map(([key]) => key);
    assert.deepEqual(copies, [], `${locale}: copied English sentences`);
  }
});

test("statically named interface translations exist in the source dictionary", async () => {
  const keys = new Set(Object.keys(flatten(await loadDictionary("en-US"))));
  const roots = [new URL("../", import.meta.url), new URL("../../components/", import.meta.url)];
  const missing: string[] = [];
  for (const root of roots) for (const path of (await readdir(root, { recursive: true })).filter((path) => /\.(ts|tsx|mts)$/.test(path) && !path.includes(".test."))) {
    const source = await readFile(new URL(path, root), "utf8");
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const checkArgument = (argument: ts.Expression | undefined) => {
      if (!argument) return;
      if (ts.isStringLiteralLike(argument)) {
        if (!keys.has(argument.text)) missing.push(`${path}:${file.getLineAndCharacterOfPosition(argument.getStart(file)).line + 1} ${argument.text}`);
      } else if (ts.isConditionalExpression(argument)) {
        checkArgument(argument.whenTrue);
        checkArgument(argument.whenFalse);
      }
    };
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t") checkArgument(node.arguments[0]);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  // Runtime-computed keys remain part of semantic review; do not guess them.
  assert.deepEqual(missing, [], "missing interface translation keys");
});
