import test from "node:test";
import assert from "node:assert/strict";
import type { Root, Element, Text } from "hast";
import { recipeIngredientMergeKey as key } from "./recipe-identity.mts";
import { protectCustomSyntax, rehypeMcmodsExtensions } from "./markdown-extensions.mts";
import { previewBlocks } from "./markdown-preview-position.mts";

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
