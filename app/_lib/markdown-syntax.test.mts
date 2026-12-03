import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { prepareMarkdownDefinitions, remarkSiteGfm } from "./markdown-syntax.mts";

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
