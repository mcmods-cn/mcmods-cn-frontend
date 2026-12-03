// Keep failed or interrupted writes available when the user returns to the editor.
// Limit the durable copy to this browser tab, scoped by the authenticated user.
type Recovery<T> = { key: string; at: number; payload: T };
const memory = new Map<string, Recovery<object>>();

export function draftRecoveryPrefix(owner: string, editorKey: string) {
  return `mcmods-draft-recovery:${encodeURIComponent(owner)}:${encodeURIComponent(editorKey)}:`;
}

export function rememberDraftRecovery<T extends object>(key: string, payload: T) {
  const entry = { key, at: Date.now(), payload };
  memory.set(key, entry);
  try { window.sessionStorage.setItem(key, JSON.stringify(entry)); } catch { /* Full or denied storage still has an in-tab copy. */ }
}

export function forgetDraftRecovery(key: string) {
  memory.delete(key);
  try { window.sessionStorage.removeItem(key); } catch { /* Tab storage unavailable. */ }
}

export function readDraftRecovery<T extends object>(prefix: string): Recovery<T> | undefined {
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
  return Array.from(memory.values()).filter(entry => entry.key.startsWith(prefix)).sort((a, b) => b.at - a.at)[0] as Recovery<T> | undefined;
}
