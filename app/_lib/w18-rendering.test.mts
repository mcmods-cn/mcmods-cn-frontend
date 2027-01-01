import test from "node:test";
import assert from "node:assert/strict";
import type { Root, Element, Text } from "hast";
import { recipeDisplaySource, recipeIngredientMergeKey as key } from "./recipe-identity.mts";
import { protectCustomSyntax, rehypeMcmodsExtensions } from "./markdown-extensions.mts";
import { previewBlocks } from "./markdown-preview-position.mts";

test("a flowing fluid can use only its resolved source sibling for presentation", () => {
  const flowing = { id: "mekanism:flowing_brine", kind: "fluid", ingredient_kind: "fluid", unresolved: true, amount: 10 };
  const source = { id: "mekanism:brine", visualType: "fluid", unresolved: false, resourcePublicId: "fluid0001",
    detailUrl: "/mods/mek/resources/fluid0001?version=version01", iconUrl: "/api/v1/catalog/resources/fluid0001/icon" };
  const gas = { ...source, visualType: "chemical" };
  const slot = { alternatives: [gas, flowing, source] };
  const identity = key(slot, flowing);
  assert.equal(recipeDisplaySource(slot, flowing), source);
  assert.equal(key(slot, flowing), identity);
  for (const other of [gas, { ...source, id: "example:brine" }, { ...source, unresolved: true }, { ...source, detailUrl: "" }]) {
    assert.equal(recipeDisplaySource({ alternatives: [flowing, other] }, flowing), flowing);
  }
  for (const candidate of [{ ...flowing, unresolved: false }, { ...flowing, kind: "chemical" }, { ...flowing, id: "mekanism:unknown" }]) {
    assert.equal(recipeDisplaySource(slot, candidate), candidate);
  }
});

test("recipe ingredient keys preserve structure and types, including delimiters inside tags and variants", () => {
  const variant = (components: unknown) => key({}, { id: "stone", components });
  assert.notEqual(variant(1), variant("1"));
  assert.notEqual(variant(null), variant(""));
  assert.notEqual(variant(["a,b", "c"]), variant(["a", "b,c"]));
  assert.notEqual(variant([[1, 2], 3]), variant([1, [2, 3]]));
  assert.equal(variant({ x: 1, y: { b: 1, a: ["a"] } }), variant({ y: { a: ["a"], b: 1 }, x: 1 }));
  assert.notEqual(key({ tag: "a|b", tagRegistry: "c" }, {}), key({ tag: "b", tagRegistry: "c|a" }, {}));
  assert.equal(key({ alternatives: [{ id: "a" }, { id: "b" }] }, {}), key({ alternatives: [{ id: "b" }, { id: "a" }] }, {}));
});

test("protected link text restores literal extensions and alert detection skips leading whitespace", () => {
  const txt = (value: string): Text => ({ type: "text", value });
  const el = (tagName: string, ...children: (Text | Element)[]): Element => ({ type: "element", tagName, properties: {}, children });
  const label = "[icon:hello] [intro:ABC123DEF] [video:bilibili:BV123] [recipe:abcdef123]";
  const link = el("a", el("strong", txt(protectCustomSyntax(label))));
  const note = txt("[!NOTE] Body");
  const quote = el("blockquote", txt("\n"), el("p", note));
  const outside = el("p", txt(protectCustomSyntax("[intro:ABC123DEF]")));
  const tree: Root = { type: "root", children: [link, quote, outside] };
  rehypeMcmodsExtensions({ alertBlocks: true } as Parameters<typeof rehypeMcmodsExtensions>[0], new Map(), false)(tree);
  assert.equal(((link.children[0] as Element).children[0] as Text).value, label);
  assert.deepEqual(quote.properties.className, ["markdown-alert", "markdown-alert-note"]);
  assert.equal(note.value, "Body");
  assert.equal(((outside.children[0] as Element).children[0] as Text).value, "abc123def");
});

test("independent preview paragraphs retain line offsets and fenced Markdown stays intact", () => {
  const prose = ("Line.\n\n").repeat(2100);
  const blocks = previewBlocks(prose);
  assert(blocks.length > 1);
  assert.equal(blocks.map(block => block.markdown).join(""), prose);
  assert.equal(blocks[1].offset, blocks[0].markdown.split("\n").length - 1);
  assert.equal(previewBlocks(prose + "\n```\ntext\n```").length, 1);
});
