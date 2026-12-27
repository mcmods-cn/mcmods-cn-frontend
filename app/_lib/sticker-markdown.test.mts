import assert from "node:assert/strict";
import test from "node:test";

import type { Root } from "mdast";
import { replaceStickerTokensInTree } from "./sticker-markdown.mts";

test("renders text tokens but leaves code and links untouched", () => {
  const tree: Root = {
    type: "root",
    children: [
      { type: "paragraph", children: [{ type: "text", value: "Hello [sticker:animals:happy]" }] },
      { type: "inlineCode", value: "[sticker:animals:happy]" },
      { type: "code", value: "[sticker:animals:happy]" },
      { type: "link", url: "https://example.test", children: [{ type: "text", value: "[sticker:animals:happy]" }] },
      { type: "linkReference", identifier: "protected", referenceType: "shortcut", children: [{ type: "text", value: "[sticker:animals:happy]" }] },
    ],
  };
  replaceStickerTokensInTree(tree, (packCode, stickerCode) => packCode === "animals" && stickerCode === "happy"
    ? { imageURL: "/happy.png", name: "Happy" }
    : undefined, "Unavailable");

  const paragraph = tree.children[0];
  assert.equal(paragraph.type, "paragraph");
  assert.deepEqual(paragraph.children.map(node => node.type), ["text", "image"]);
  const image = paragraph.children[1];
  assert.equal(image.type, "image");
  assert.equal(image.url, "/happy.png");
  for (const node of tree.children.slice(1)) {
    const content = "children" in node ? node.children[0] : node;
    assert.ok("value" in content);
    assert.equal(content.value, "[sticker:animals:happy]");
  }
});

test("uses a safe placeholder and enforces the per-document token budget", () => {
  const token = "[sticker:animals:missing]";
  const tree: Root = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: Array(51).fill(token).join(" ") }] }] };
  const count = replaceStickerTokensInTree(tree, () => undefined, "[unavailable]", 50);
  assert.equal(count, 50);
  const paragraph = tree.children[0];
  assert.equal(paragraph.type, "paragraph");
  const rendered = paragraph.children.map(node => "value" in node ? node.value : "").join("");
  assert.equal(rendered.split("[unavailable]").length - 1, 50);
  assert.match(rendered, /\[sticker:animals:missing]/);
});
