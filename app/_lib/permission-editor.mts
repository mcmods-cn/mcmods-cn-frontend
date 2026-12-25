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
  const seen = new Set(current.map((entry) => normalizeGrantCode(entry.code)));
  const entries = [...current];
  for (const value of codes) {
    const code = normalizeGrantCode(value);
    if (seen.has(code)) continue;
    seen.add(code);
    entries.push({ code, allow: (userBindings && isRoleBinding(code)) || allow, expiresAt });
  }
  return entries;
}

export function normalizeGrantCode(input: string) {
  return input.trim().replace(/<[^>]*>|\[[^\]]*\]|[A-Z]/g, part => part.length === 1 ? part.toLowerCase() : part);
}

export function validGrantCodes(codes: string[]) {
  return new Set(codes).size === codes.length && codes.every(code => /^[a-z][a-z0-9]*(\.[a-z0-9_*:-]+)+$/.test(code));
}

type Grant = { code: string; allow: boolean; expiresAt?: string };

// These rules are seeded by the server. Only the exact, unchanged snapshot
// of the matching role can round-trip them. Never pass them to the add path.
export function protectedGrant(role: string, rule: Grant) {
  if (role === "banned") return rule.code === "*" && !rule.allow;
  return (role === "project_developer.[ProjectID]" || role === "project_editor.[ProjectID]")
    && rule.code.startsWith("project.") && rule.code.endsWith(".<projectID>");
}

export function validGrantDraft(role: string, original: Grant[], entries: Grant[]) {
  const locked = original.filter(rule => protectedGrant(role, rule));
  const editable: string[] = [];
  for (const row of entries) {
    const index = locked.findIndex(old => old.code === row.code);
    if (index === -1) editable.push(normalizeGrantCode(row.code));
    else {
      const [old] = locked.splice(index, 1);
      if (old.allow !== row.allow || old.expiresAt !== row.expiresAt) return false;
    }
  }
  return !locked.length && validGrantCodes(editable);
}

export function permissionTokens(input: string) {
  const tokens = input.split(/[\s,;，；]+/);
  const query = tokens.pop() ?? "";
  return { query, selected: Array.from(new Set(tokens.filter(Boolean).map(normalizeGrantCode))) };
}

// The API accepts one node per POST. Read one snapshot for the entire diff,
// collect independent receipts and verify every outcome against one fresh read.
export async function saveChangedPermissionNodes(
  baseline: Map<string, string>,
  draft: { code: string; body: string }[],
  read: () => Promise<Map<string, string>>,
  write: (body: string) => Promise<unknown>,
  isCurrent: () => boolean,
  conflictMessage: (code: string) => string,
  runBatch: (submit: () => Promise<void>) => Promise<void> = submit => submit(),
) {
  const changes = draft.filter(({ code, body }) => baseline.get(code) !== body);
  if (!changes.length || !isCurrent()) return [];
  const before = await read();
  if (!isCurrent()) return [];
  const failures = new Map<string, unknown>();
  const pending = changes.filter(({ code, body }) => {
    const actual = before.get(code);
    if (actual === body) return false;
    if (!actual || actual !== baseline.get(code)) {
      failures.set(code, new Error(conflictMessage(code)));
      return false;
    }
    return true;
  });
  for (let start = 0; start < pending.length && isCurrent(); start += 4) {
    const group = pending.slice(start, start + 4);
    await runBatch(async () => {
      await Promise.all(group.map(async ({ code, body }) => {
        if (!isCurrent()) return;
        try { await write(body); } catch (error) { failures.set(code, error); }
      }));
    });
  }
  if (!isCurrent()) return [];
  const after = pending.length ? await read() : before;
  if (!isCurrent()) return [];
  const confirmed: string[] = [];
  for (const { code, body } of changes) {
    if (after.get(code) === body) {
      confirmed.push(code);
      baseline.set(code, body);
      failures.delete(code);
    } else if (!failures.has(code)) failures.set(code, new Error(conflictMessage(code)));
  }
  if (failures.size) throw new Error(Array.from(failures, ([code, error]) =>
    code + " · " + (error instanceof Error ? error.message : String(error))).join("\n"));
  return confirmed;
}
