export function markdownLineStarts(text: string) {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
  return starts;
}

export function markdownLineAtOffset(starts: readonly number[], offset: number) {
  let low = 0;
  let high = starts.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (starts[middle] <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

type PreviewRange = { start: number; end: number; depth: number };

export function indexMarkdownPreview(container: HTMLElement) {
  const entries: Array<PreviewRange & { element: HTMLElement }> = [];
  for (const element of container.querySelectorAll<HTMLElement>("[data-source-start-line]")) {
    const offset = Number(element.closest<HTMLElement>("[data-line-offset]")?.dataset.lineOffset || 0);
    const start = offset + Number(element.dataset.sourceStartLine);
    const end = offset + Number(element.dataset.sourceEndLine || element.dataset.sourceStartLine);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    let depth = 0;
    for (let current: HTMLElement | null = element; current && current !== container; current = current.parentElement) depth++;
    entries.push({ element, start, end, depth });
  }
  return entries;
}

export function previewTargetForLine<T extends PreviewRange>(entries: readonly T[], line: number): T | undefined {
  let containing: T | undefined;
  let predecessor: T | undefined;
  for (const entry of entries) {
    if (entry.start > line) continue;
    if (entry.end >= line) {
      const width = entry.end - entry.start;
      if (!containing || width < containing.end - containing.start ||
        (width === containing.end - containing.start && entry.depth > containing.depth)) containing = entry;
    } else if (!predecessor || entry.start > predecessor.start ||
      (entry.start === predecessor.start && entry.depth > predecessor.depth)) {
      predecessor = entry;
    }
  }
  return containing ?? predecessor ?? entries[0];
}

// Only split independent prose paragraphs. Definitions, headings, fences, lists,
// directives and inline extensions may span blocks or affect the whole document.
export function previewBlocks(text: string) {
  if (text.length < 8192 || /[^\p{L}\p{N}\p{P}\s]|[\[\]<>:`*_#~\\|]|^(?:\s*[-+=>]|\d+\.|[ \t])/mu.test(text)) return [{ markdown: text, offset: 0 }];
  const blocks: { markdown: string; offset: number }[] = [];
  let start = 0, offset = 0;
  for (const match of text.matchAll(/\n{2,}/g)) {
    if (match.index - start < 4096) continue;
    const end = match.index + match[0].length;
    const markdown = text.slice(start, end);
    blocks.push({ markdown, offset });
    offset += markdown.split("\n").length - 1;
    start = end;
  }
  if (start < text.length) blocks.push({ markdown: text.slice(start), offset });
  return blocks;
}
