import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkDirective from "remark-directive";
import { prepareMarkdownDefinitions, remarkDetailsDirective, remarkSiteGfm } from "./markdown-syntax.mts";

const markdown = "| animal |\n| --- |\n| cat |\n\n- [x] select me\n\nOne note[^a].\n\n[^a]: note text";
for (const enhancedTables of [false, true]) for (const taskLists of [false, true]) for (const footnotes of [false, true]) {
  const config = { enhancedTables, taskLists, footnotes, abbreviations: false };
  test("public Markdown independently renders GFM features " + JSON.stringify(config), () => {
    const { text } = prepareMarkdownDefinitions(markdown, config);
    const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [[remarkSiteGfm, config]] }, text));
    assert.equal(html.includes("<table>"), enhancedTables);
    assert.equal(html.includes('type="checkbox"'), taskLists);
    assert.equal(html.includes("data-footnote-ref"), footnotes);
    if (!taskLists) assert.match(html, /\[x\] select me/);
    if (!footnotes) assert.match(html, /\[\^a\]: note text/);
    if (!enhancedTables) assert.match(html, /\| cat \|/);
  });
}

test("abbreviation definitions survive disabled syntax and code examples stay literal", () => {
  const source = "*[API]: Application interface\n\nAPI\n\n~~~\n*[CODE]: shown literally\n[^b]: code\n~~~";
  assert.equal(prepareMarkdownDefinitions(source, { abbreviations: false, footnotes: true }).text, source);
  const parsed = prepareMarkdownDefinitions(source, { abbreviations: true, footnotes: false });
  assert.deepEqual([...parsed.abbreviations], [["API", "Application interface"]]);
  assert.doesNotMatch(parsed.text, /Application interface/);
  assert.match(parsed.text, /\*\[CODE\]: shown literally\n\[\^b\]: code/);
});

test("details directives preserve a formatted label or supply the site default for an unlabeled block", () => {
  const source = ":::details[**Read** this]\nOne\n:::\n\n:::details\nTwo\n:::";
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkDirective, [remarkDetailsDirective, "Details"]] }, source));
  assert.match(html, /<summary[^>]*><strong>Read<\/strong> this<\/summary>/);
  assert.match(html, /<summary[^>]*>Details<\/summary>/);
  assert.equal(html.split("Read").length - 1, 1);
});

test("definitions preserve source lines and share code boundaries with custom tokens", () => {
  const source = "*[X]: explanation\n\n## X\n[icon:x] `[icon:x]`\n\n    [icon:x]";
  const result = prepareMarkdownDefinitions(source, { abbreviations: true, footnotes: true },
    text => text.replaceAll("[icon:x]", "protected"));
  assert.equal(result.text, "\n\n## X\nprotected `[icon:x]`\n\n    [icon:x]");
  assert.equal(result.abbreviations.get("X"), "explanation");
});
