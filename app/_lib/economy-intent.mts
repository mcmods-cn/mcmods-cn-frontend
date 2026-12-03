export type TransferInput = { recipient: string; recipientPublicId?: never } | { recipientPublicId: string; recipient?: never };
export type EconomyIntent =
  | { kind: "transfer"; payload: TransferInput & { currency: string; amount: number } }
  | { kind: "purchase"; payload: { itemCode: string; quantity: number } };
export type PendingEconomyIntent = EconomyIntent & { key: string };

// Each tab records its own confirmations. A reloaded tab can replay the exact
// request, while another tab can independently confirm a second purchase.
function storageKey(subjectId: string) { return `mcmods-economy-confirmation:${subjectId}`; }

export function pendingEconomyIntent(storage: Storage, subjectId: string): PendingEconomyIntent | null {
  const raw = storage.getItem(storageKey(subjectId));
  if (!raw) return null;
  const value = JSON.parse(raw) as PendingEconomyIntent;
  if (!value || typeof value.key !== "string" || !/^[!-~]{1,128}$/.test(value.key) || !value.payload) throw new Error("Invalid pending transaction");
  if (value.kind === "purchase" && typeof value.payload.itemCode === "string" && value.payload.quantity === 1) return value;
  if (value.kind === "transfer" && typeof value.payload.currency === "string" && Number.isSafeInteger(value.payload.amount) && value.payload.amount > 0
    && (typeof value.payload.recipient === "string" ? value.payload.recipientPublicId === undefined : typeof value.payload.recipientPublicId === "string")) return value;
  throw new Error("Invalid pending transaction");
}

export function beginEconomyIntent(storage: Storage, subjectId: string, intent: EconomyIntent) {
  const existing = pendingEconomyIntent(storage, subjectId);
  if (existing) return existing;
  const pending = { ...intent, key: crypto.randomUUID() };
  storage.setItem(storageKey(subjectId), JSON.stringify(pending));
  return pending;
}

export function settleEconomyIntent(storage: Storage, subjectId: string, key: string) {
  if (pendingEconomyIntent(storage, subjectId)?.key === key) storage.removeItem(storageKey(subjectId));
}

export function economyIntentRequest(intent: PendingEconomyIntent) {
  // Older replicas reject unknown JSON fields. Including the same key in both
  // locations prevents a legacy writer from accepting a keyless debit.
  return {
    path: intent.kind === "transfer" ? "/api/v1/users/me/economy/transfer" : "/api/v1/users/me/shop/purchase",
    options: { method: "POST", headers: { "Idempotency-Key": intent.key }, body: JSON.stringify({ ...intent.payload, idempotencyKey: intent.key }) },
  };
}
