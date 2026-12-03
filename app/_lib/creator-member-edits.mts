type Member = { creatorId?: string; roleId?: string; title?: string };

export function membershipKey(member: Member) {
  return `${member.creatorId}\0${member.roleId}`;
}

export function validTeamMembers(members: Member[]) {
  return members.every((member) => member.creatorId && member.roleId)
    && new Set(members.map(membershipKey)).size === members.length;
}

export function sameTeamMemberships(left: Member[], right: Member[]) {
  const titles = new Map(right.map((member) => [membershipKey(member), member.title?.trim() || ""]));
  return left.length === right.length && left.every((member) => titles.get(membershipKey(member)) === (member.title?.trim() || ""));
}

// Apply the local additions, removals and title edits to the latest member list.
// A separately changed membership needs an explicit resolution by its editor.
export function mergeTeamMembers<T extends Member>(base: T[], draft: T[], latest: T[]) {
  const byKey = (rows: T[]) => new Map(rows.map((member) => [membershipKey(member), member]));
  const before = byKey(base);
  const edits = byKey(draft);
  const result = byKey(latest);
  const title = (member?: T) => member && (member.title?.trim() || "");
  const conflicts: string[] = [];
  for (const key of new Set([...before.keys(), ...edits.keys()])) {
    const old = before.get(key);
    const local = edits.get(key);
    if (title(local) === title(old)) continue;
    const remote = result.get(key);
    if (title(remote) !== title(old) && title(remote) !== title(local)) conflicts.push(key);
    if (local) result.set(key, local);
    else result.delete(key);
  }
  return { members: Array.from(result.values()), conflicts };
}
