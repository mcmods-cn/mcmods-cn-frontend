import GithubSlugger from "github-slugger";
import type { Nodes, Root } from "mdast";
import { visit } from "unist-util-visit";
import remarkParse from "remark-parse";
import { unified, type PluggableList } from "unified";
import { restoreMarkdownMarkerLiterals } from "./markdown-markers.mts";

export type MarkdownTocItem = { depth: number; id: string; text: string };

// Parse the same prepared document and remark extensions as the renderer.
// Slug all headings before filtering, so headings outside the TOC depth range
// still reserve their IDs exactly as they do in the rendered document.
export function extractMarkdownToc(markdown: string, plugins: PluggableList, minDepth: number, maxDepth: number): MarkdownTocItem[] {
  const slugger = new GithubSlugger();
  const result: MarkdownTocItem[] = [];
  const processor = unified().use(remarkParse).use(plugins).use(() => (tree: Root) => {
    visit(tree, "heading", node => {
      const text = restoreMarkdownMarkerLiterals(headingText(node));
      const id = slugger.slug(text);
      if (node.depth >= minDepth && node.depth <= maxDepth) result.push({ depth: node.depth, id, text });
    });
  });
  processor.runSync(processor.parse(markdown));
  return result;
}

function headingText(node: Nodes): string {
  if (node.type === "image" || node.type === "imageReference") return "";
  if ("value" in node) return node.value;
  return "children" in node ? node.children.map(headingText).join("") : "";
}
