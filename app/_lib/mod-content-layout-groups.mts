type GroupMember = { similarGroupId?: string; sectionPublicId: string };

// A single member on a cursor page does not establish global group size.
// The backend validates the merged complete layout when applying the patch.
export function normalizeSimilarResourceGroups<T extends GroupMember>(resources: T[], complete: boolean): T[] {
  const groups = new Map<string, { section: string; count: number }>();
  const invalid = new Set<string>();
  for (const { similarGroupId, sectionPublicId } of resources) {
    if (!similarGroupId) continue;
    const group = groups.get(similarGroupId);
    if (group) {
      group.count++;
      if (group.section !== sectionPublicId) invalid.add(similarGroupId);
    } else {
      groups.set(similarGroupId, { section: sectionPublicId, count: 1 });
    }
  }
  if (complete) {
    for (const [id, group] of groups) if (group.count === 1) invalid.add(id);
  }
  return resources.map((resource) => resource.similarGroupId && invalid.has(resource.similarGroupId) ? { ...resource, similarGroupId: "" } : resource);
}

export function groupSectionResources<T extends { sectionPublicId: string }>(resources: readonly T[]) {
  const sections = new Map<string, T[]>();
  for (const resource of resources) {
    const entries = sections.get(resource.sectionPublicId);
    if (entries) entries.push(resource);
    else sections.set(resource.sectionPublicId, [resource]);
  }
  return sections;
}
