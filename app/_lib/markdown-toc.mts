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
  const processor = unified().use(remarkParse).use(plugins);
  const tree = processor.runSync(processor.parse(markdown)) as Root;
  return indexHeadings(tree, minDepth, maxDepth);
}

function indexHeadings(tree: Root, min: number, max: number, prefix = "") {
  const slugger = new GithubSlugger();
  const result: MarkdownTocItem[] = [];
  visit(tree, "heading", node => {
    const text = restoreMarkdownMarkerLiterals(headingText(node));
    const id = prefix + slugger.slug(text);
    node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } };
    if (node.depth >= min && node.depth <= max) result.push({ depth: node.depth, id, text });
  });
  return result;
}

export function remarkHeadingIndex(options: { toc: boolean; tocMinDepth: number; tocMaxDepth: number; headingPrefix?: string }) {
  return (tree: Root) => {
    const items = indexHeadings(tree, options.tocMinDepth, options.tocMaxDepth, options.headingPrefix);
    if (options.toc && items.length) tree.children.unshift({
      type: "paragraph", children: [],
      data: { hName: "nav", hProperties: { dataHeadings: JSON.stringify(items) } },
    });
  };
}

function headingText(node: Nodes): string {
  if (node.type === "image" || node.type === "imageReference") return "";
  if ("value" in node) return node.value;
  return "children" in node ? node.children.map(headingText).join("") : "";
}
