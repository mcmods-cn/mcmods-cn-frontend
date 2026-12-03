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
    const start = Number(element.dataset.sourceStartLine);
    const end = Number(element.dataset.sourceEndLine || element.dataset.sourceStartLine);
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
