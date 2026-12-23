import { trimCommentBody } from "./comment-text-limit.mts";

// Keep only a digest and the random receipt key in this tab. Never persist
// comment text, attachment URLs, session markers or a bearer credential.
export async function pendingWrite(storage: Storage, user: string, path: string, payload: unknown) {
  if (!user || !path) throw new Error("Missing write scope");
  const bytes = new TextEncoder().encode(JSON.stringify([user, path, payload]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const slot = "mcmods-write:" + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const prior = storage.getItem(slot);
  const key = prior ?? crypto.randomUUID();
  if (!/^[a-f0-9-]{36}$/.test(key)) throw new Error("Invalid pending request");
  if (!prior) storage.setItem(slot, key);
  return {
    key, replay: Boolean(prior),
    current: () => storage.getItem(slot) === key,
    settle: () => { if (storage.getItem(slot) === key) storage.removeItem(slot); },
  };
}

export function commentIntent(body: string, parent: string | undefined, attachments: string[]) {
  return [trimCommentBody(body), trimCommentBody(parent ?? "").toLowerCase() || "",
    [...new Set(attachments.map(id => trimCommentBody(id).toLowerCase()))]];
}
