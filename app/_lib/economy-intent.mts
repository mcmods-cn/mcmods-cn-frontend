export type TransferInput = { recipient: string; recipientPublicId?: never } | { recipientPublicId: string; recipient?: never };
export type EconomyIntent =
  | { kind: "transfer"; payload: TransferInput & { currency: string; amount: number } }
  | { kind: "use"; payload: { itemCode: string } & ({ fileId: string } | { targetId: string; targetType: string }) }
  | { kind: "purchase"; payload: { itemCode: string; quantity: number } };
export type PendingEconomyIntent = EconomyIntent & { key: string };

// Each tab records its own confirmations. A reloaded tab can replay the exact
// request, while another tab can independently confirm a second purchase.
function storageKey(subjectId: string) { return `mcmods-economy-confirmation:${subjectId}`; }

export function pendingEconomyIntent(storage: Storage, subjectId: string): PendingEconomyIntent | null {
  const raw = storage.getItem(storageKey(subjectId));
  if (raw === null) return null;
  return parsePending(raw);
}

function parsePending(raw: string) {
  const value = JSON.parse(raw) as PendingEconomyIntent;
  if (!value || typeof value.key !== "string" || !/^[!-~]{1,128}$/.test(value.key) || !value.payload) throw new Error("Invalid pending transaction");
  if (value.kind === "use" && typeof value.payload.itemCode === "string" && value.payload.itemCode.trim()) {
    const input = value.payload;
    if ("fileId" in input && typeof input.fileId === "string" && input.fileId.trim() && Object.keys(input).length === 2) return value;
    if ("targetId" in input && typeof input.targetId === "string" && input.targetId.trim()
      && typeof input.targetType === "string" && input.targetType.trim() && Object.keys(input).length === 3) return value;
  }
  if (value.kind === "purchase" && typeof value.payload.itemCode === "string" && value.payload.itemCode.trim() && value.payload.quantity === 1) return value;
  if (value.kind === "transfer" && typeof value.payload.currency === "string" && value.payload.currency.trim() && Number.isSafeInteger(value.payload.amount) && value.payload.amount > 0
    && (typeof value.payload.recipient === "string" ? value.payload.recipient.trim() && value.payload.recipientPublicId === undefined : value.payload.recipient === undefined && typeof value.payload.recipientPublicId === "string" && value.payload.recipientPublicId.trim())) return value;
  throw new Error("Invalid pending transaction");
}

export function inspectEconomyIntent(subjectId: string, storage?: Storage) {
  try {
    const raw = (storage ?? window.sessionStorage).getItem(storageKey(subjectId));
    if (raw === null) return { state: "empty" } as const;
    try {
      return { state: "pending", payment: parsePending(raw) } as const;
    } catch {
      let receipt = "";
      try {
        const key = JSON.parse(raw)?.key;
        if (typeof key === "string" && /^[!-~]{1,128}$/.test(key)) receipt = key;
      } catch { /* Keep the exact bytes for compare-and-remove. */ }
      return { state: "damaged", raw, receipt } as const;
    }
  } catch {
    return { state: "disabled" } as const;
  }
}

export function discardDamagedPayment(storage: Storage, subjectId: string, raw: string) {
  const record = inspectEconomyIntent(subjectId, storage);
  if (record.state === "damaged" && record.raw === raw) storage.removeItem(storageKey(subjectId));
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
  if (intent.kind === "use") return {
    path: "/api/v1/users/me/shop/use",
    options: { method: "POST", headers: { "Idempotency-Key": intent.key }, body: JSON.stringify(intent.payload) },
  };
  // Older replicas reject unknown JSON fields. Including the same key in both
  // locations prevents a legacy writer from accepting a keyless debit.
  return {
    path: intent.kind === "transfer" ? "/api/v1/users/me/economy/transfer" : "/api/v1/users/me/shop/purchase",
    options: { method: "POST", headers: { "Idempotency-Key": intent.key }, body: JSON.stringify({ ...intent.payload, idempotencyKey: intent.key }) },
  };
}
