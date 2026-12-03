import type { Nodes, PhrasingContent, RootContent } from "mdast";

export type StickerMarkdownItem = {
  imageURL: string;
  name: string;
};

export function replaceStickerTokensInTree(
  tree: Nodes,
  resolve: (packCode: string, stickerCode: string) => StickerMarkdownItem | undefined,
  unavailableText = "[表情不可用]",
  maxTokens = 50,
) {
  let tokenCount = 0;
  replaceMarkdownTextNodes(tree, (value) => {
    if (tokenCount >= maxTokens) return null;
    const pattern = /\[sticker:([a-z0-9][a-z0-9_-]{0,47}):([a-z0-9][a-z0-9_-]{0,47})]/g;
    const children: PhrasingContent[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while (tokenCount < maxTokens && (match = pattern.exec(value))) {
      if (match.index > lastIndex) children.push({ type: "text", value: value.slice(lastIndex, match.index) });
      const sticker = resolve(match[1], match[2]);
      if (sticker) {
        children.push({
          type: "image",
          url: sticker.imageURL,
          alt: sticker.name,
          title: sticker.name,
          data: { hProperties: { className: ["markdown-sticker"], title: sticker.name, loading: "lazy" } },
        });
      } else {
        children.push({ type: "text", value: unavailableText });
      }
      tokenCount += 1;
      lastIndex = pattern.lastIndex;
    }
    if (!children.length) return null;
    if (lastIndex < value.length) children.push({ type: "text", value: value.slice(lastIndex) });
    return children;
  });
  return tokenCount;
}

export function replaceMarkdownTextNodes(
  node: Nodes,
  replace: (value: string) => PhrasingContent[] | null,
) {
  if (["link", "linkReference", "code", "inlineCode"].includes(node.type) || !("children" in node)) return;
  const children: RootContent[] = node.children;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child.type === "text") {
      const replacement = replace(child.value);
      if (replacement) {
        children.splice(index, 1, ...replacement);
        index += replacement.length - 1;
      }
      continue;
    }
    replaceMarkdownTextNodes(child, replace);
  }
}
