export function isRoleBinding(code?: string) {
  return code?.trim().toLowerCase().startsWith("group.") === true;
}

export function appendPermissionEntries(
  current: { code: string; allow: boolean; expiresAt?: string }[],
  codes: string[],
  allow: boolean,
  expiresAt: string,
  userBindings = false,
) {
  const seen = new Set(current.map((entry) => entry.code));
  const entries = [...current];
  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    entries.push({ code, allow: (userBindings && isRoleBinding(code)) || allow, expiresAt });
  }
  return entries;
}

export async function saveChangedPermissionNodes(
  baseline: Map<string, string>,
  draft: { code: string; body: string }[],
  read: (code: string) => Promise<string | undefined>,
  write: (body: string) => Promise<unknown>,
  isCurrent: () => boolean,
  conflictMessage: (code: string) => string,
) {
  const confirmed: string[] = [];
  for (const { code, body } of draft) {
    if (!isCurrent()) return confirmed;
    if (body === baseline.get(code)) continue;
    const actual = await read(code);
    if (!isCurrent()) return confirmed;
    if (actual !== body) {
      if (actual !== baseline.get(code)) throw new Error(conflictMessage(code));
      await write(body);
      if (!isCurrent()) return confirmed;
      if (await read(code) !== body) throw new Error(conflictMessage(code));
    }
    baseline.set(code, body);
    confirmed.push(code);
  }
  return confirmed;
}
