// Keep failed or interrupted writes available when the user returns to the editor.
// Limit the durable copy to this browser tab, scoped by the authenticated user.
type Recovery<T> = { key: string; at: number; payload: T };
const memory = new Map<string, Recovery<object>>();

export function draftRecoveryPrefix(owner: string, editorKey: string) {
  return `mcmods-draft-recovery:${encodeURIComponent(owner)}:${encodeURIComponent(editorKey)}:`;
}

export function rememberDraftRecovery<T extends object>(prefix: string, key: string, payload: T) {
  if (!key.startsWith(prefix)) throw new Error("Invalid recovery scope");
  // A pagehide and a failed save can enqueue different copies in the same millisecond.
  const latest = retainedCopies(prefix)[0];
  const entry = { key, at: Math.max(Date.now(), (latest?.at ?? 0) + 1), payload };
  memory.set(key, entry);
  retainedCopies(prefix);
  if (!memory.has(key)) return;
  try { window.sessionStorage.setItem(key, JSON.stringify(entry)); } catch { /* Full or denied storage still has an in-tab copy. */ }
}

export function forgetDraftRecovery(key: string) {
  memory.delete(key);
  try { window.sessionStorage.removeItem(key); } catch { /* Tab storage unavailable. */ }
}

function retainedCopies(prefix: string) {
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (!key?.startsWith(prefix) || memory.has(key)) continue;
      try {
        const entry = JSON.parse(window.sessionStorage.getItem(key) || "null");
        if (entry?.key === key && Number.isFinite(entry.at) && entry.payload && typeof entry.payload === "object") memory.set(key, entry);
      } catch { /* Ignore incomplete or unsupported records. */ }
    }
  } catch { /* Memory remains available. */ }
  const entries = [...memory.values()].filter(entry => entry.key.startsWith(prefix)).sort((a, b) => b.at - a.at);
  let remaining = 4 * 1024 * 1024;
  const encoder = new TextEncoder();
  let count = 0;
  return entries.filter(entry => {
    const bytes = encoder.encode(JSON.stringify(entry)).byteLength;
    if (count < 3 && bytes <= remaining) {
      remaining -= bytes;
      count++;
      return true;
    }
    forgetDraftRecovery(entry.key);
    return false;
  });
}

export function readDraftRecovery<T extends object>(prefix: string) {
  return retainedCopies(prefix)[0] as Recovery<T> | undefined;
}

export function supersedeDraftRecovery(prefix: string, through: number) {
  for (const entry of retainedCopies(prefix)) {
    if (entry.at <= through) forgetDraftRecovery(entry.key);
  }
}
