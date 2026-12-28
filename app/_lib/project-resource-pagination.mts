export type ProjectResourceSourcePage<T> = {
  items: T[];
  total?: number;
  hasMore?: boolean;
  nextCursor?: string;
};

type CompositeProjectCursor = {
  v: 1;
  previous?: string;
  scope: string;
  typeIndex: number;
  offsets: number[];
  cursors: string[];
};

export async function loadCompositeProjectPage<T, TProjectType extends string>(
  projectTypes: readonly TProjectType[],
  scope: string,
  limit: number,
  rawCursor: string,
  fetchPage: (projectType: TProjectType, limit: number, offset: number, cursor: string) => Promise<ProjectResourceSourcePage<T>>,
) {
  const cursor = decodeCompositeProjectCursor(rawCursor, projectTypes, scope);
  const items: T[] = [];
  const seen = new Set<string>([cursor.previous ?? ""]);
  let iterations = 0;
  let prefetchWidth = 1;
  const pending = new Map<number, { size: number; result: Promise<PromiseSettledResult<ProjectResourceSourcePage<T>>> }>();
  const prefetch = (index: number, size: number) => {
    const result = Promise.resolve().then(() => fetchPage(projectTypes[index], size, cursor.offsets[index], cursor.cursors[index]))
      .then(value => ({ status: "fulfilled" as const, value }), reason => ({ status: "rejected" as const, reason }));
    pending.set(index, { size, result });
  };
  while (cursor.typeIndex < projectTypes.length && items.length < limit) {
    if (++iterations > 256) throw new Error("project picker cursor did not advance");
    const typeIndex = cursor.typeIndex;
    const remaining = limit - items.length;
    if (!pending.has(typeIndex)) {
      for (let i = typeIndex; i < Math.min(typeIndex + prefetchWidth, projectTypes.length); i++) {
        if (!pending.has(i)) prefetch(i, remaining);
      }
    }
    const prepared = pending.get(typeIndex)!;
    pending.delete(typeIndex);
    const result = await prepared.result;
    if (result.status === "rejected") throw result.reason;
    // Never consume only a prefix of an opaque cursor page.
    const page = prepared.size !== remaining && (result.value.items.length > remaining || result.value.hasMore)
      ? await fetchPage(projectTypes[typeIndex], remaining, cursor.offsets[typeIndex], cursor.cursors[typeIndex])
      : result.value;
    if (page.items.length > remaining) throw new Error("project picker source exceeded its requested page size");
    prefetchWidth = page.items.length ? 1 : 3;
    if (typeof page.hasMore === "boolean") {
      if (page.hasMore) {
        if (!page.nextCursor || page.nextCursor === cursor.cursors[typeIndex] || seen.has(page.nextCursor) || page.items.length === 0) throw new Error("project picker cursor source did not advance");
        seen.add(cursor.cursors[typeIndex]);
        cursor.previous = cursor.cursors[typeIndex];
        cursor.cursors[typeIndex] = page.nextCursor;
      } else {
        cursor.cursors[typeIndex] = "";
        cursor.previous = "";
        seen.clear();
        cursor.typeIndex += 1;
      }
      items.push(...page.items);
      continue;
    }
    if (!Number.isSafeInteger(page.total) || (page.total ?? -1) < 0) {
      throw new Error("project picker offset source omitted its total");
    }
    items.push(...page.items);
    cursor.offsets[typeIndex] = (cursor.offsets[typeIndex] ?? 0) + page.items.length;
    if (cursor.offsets[typeIndex] >= (page.total ?? 0) || page.items.length === 0) cursor.typeIndex += 1;
  }
  const hasMore = cursor.typeIndex < projectTypes.length;
  return {
    items,
    hasMore,
    nextCursor: hasMore ? encodeCompositeProjectCursor(cursor, projectTypes) : "",
  };
}

function decodeCompositeProjectCursor(raw: string, projectTypes: readonly string[], scope: string): CompositeProjectCursor {
  if (!raw) {
    return { v: 1, scope, typeIndex: 0, offsets: projectTypes.map(() => 0), cursors: projectTypes.map(() => "") };
  }
  if (raw.length > (raw.startsWith("{") ? 65536 : 8192)) throw new Error("invalid project picker cursor");
  try {
    const value = JSON.parse(raw.startsWith("{") ? raw : decodeURIComponent(raw)) as Partial<CompositeProjectCursor>;
    if (value.v !== 1 || (value.previous !== undefined && (typeof value.previous !== "string" || value.previous.length > 4096)) || value.scope !== scope || !Number.isInteger(value.typeIndex) ||
      (value.typeIndex ?? -1) < 0 || (value.typeIndex ?? 0) >= projectTypes.length ||
      !Array.isArray(value.offsets) || value.offsets.length !== projectTypes.length ||
      value.offsets.some((offset) => !Number.isSafeInteger(offset) || offset < 0) ||
      !Array.isArray(value.cursors) || value.cursors.length !== projectTypes.length ||
      value.cursors.some((cursor) => typeof cursor !== "string" || cursor.length > 4096)) {
      throw new Error("invalid project picker cursor");
    }
    return value as CompositeProjectCursor;
  } catch {
    throw new Error("invalid project picker cursor");
  }
}

function encodeCompositeProjectCursor(cursor: CompositeProjectCursor, types: readonly string[]) {
  // This opaque cursor stays in memory. Avoid percent expansion and validate
  // every emitted value against the same bounded reader, including escaping.
  const raw = JSON.stringify(cursor);
  decodeCompositeProjectCursor(raw, types, cursor.scope);
  return raw;
}
