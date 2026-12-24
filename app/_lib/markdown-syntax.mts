import type { Root } from "mdast";
import { visit } from "unist-util-visit";
import type { Processor } from "unified";
import type {} from "remark-parse";
import { gfmAutolinkLiteral } from "micromark-extension-gfm-autolink-literal";
import { gfmAutolinkLiteralFromMarkdown } from "mdast-util-gfm-autolink-literal";
import { gfmStrikethrough } from "micromark-extension-gfm-strikethrough";
import { gfmStrikethroughFromMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { transformMarkdownOutsideCode } from "./markdown-code-boundaries.mts";
import type { MarkdownRendererConfig } from "./markdown-config.ts";

type GfmConfig = Pick<MarkdownRendererConfig, "enhancedTables" | "taskLists" | "footnotes">;

export function remarkSiteGfm(this: Processor, config: GfmConfig) {
  const data = this.data();
  const syntax = data.micromarkExtensions ??= [];
  const parser = data.fromMarkdownExtensions ??= [];
  if (config.enhancedTables || config.taskLists || config.footnotes) {
    syntax.push(gfmAutolinkLiteral(), gfmStrikethrough());
    parser.push(gfmAutolinkLiteralFromMarkdown(), gfmStrikethroughFromMarkdown());
  }
  if (config.enhancedTables) {
    syntax.push(gfmTable());
    parser.push(gfmTableFromMarkdown());
  }
  if (config.taskLists) {
    syntax.push(gfmTaskListItem());
    parser.push(gfmTaskListItemFromMarkdown());
  }
  if (config.footnotes) {
    syntax.push(gfmFootnote());
    parser.push(gfmFootnoteFromMarkdown());
  }
}

export function prepareMarkdownDefinitions(source: string, config: Pick<MarkdownRendererConfig, "abbreviations" | "footnotes">, protect?: (text: string) => string) {
  const abbreviations = new Map<string, string>();
  const custom = protect && /\[(?:icon|vedio|video|geogebra|time|bluemap|intro|recipe):/i.test(source);
  if (!custom && !(config.abbreviations && source.includes("*[")) && (config.footnotes || !source.includes("[^"))) {
    return { text: source, abbreviations };
  }
  const text = transformMarkdownOutsideCode(source, segment => {
    // A disabled footnote definition would otherwise become an invisible CommonMark link definition.
    if (!config.footnotes) segment = segment.replace(/(?<!\\)\[(?=\^[^\]\n]+\])/g, "\\[");
    if (config.abbreviations) segment = segment.split("\n").map(line => {
      const definition = line.match(/^\*\[([^\]]+)]:\s+(.+)$/);
      if (!definition) return line;
      abbreviations.set(definition[1], definition[2]);
      return "";
    }).join("\n");
    return custom ? protect(segment) : segment;
  });
  return { text, abbreviations };
}

export function remarkDetailsDirective(defaultTitle: string) {
  return (tree: Root) => {
    visit(tree, "containerDirective", (node) => {
      if (node.name !== "details") return;
      const [first, ...body] = node.children;
      const label = first?.type === "paragraph" && first.data?.directiveLabel ? first : undefined;
      node.data = { ...(node.data ?? {}), hName: "details", hProperties: { className: ["markdown-details"] } };
      node.children = [
        {
          type: "paragraph",
          data: { hName: "summary", hProperties: { className: ["markdown-details-summary"] } },
          children: label?.children ?? [{ type: "text", value: defaultTitle }],
        },
        ...(label ? body : node.children),
      ];
    });
  };
}
