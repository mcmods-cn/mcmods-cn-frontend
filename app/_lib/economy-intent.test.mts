import assert from "node:assert/strict";
import test from "node:test";
import { beginEconomyIntent, economyIntentRequest, pendingEconomyIntent, settleEconomyIntent, type EconomyIntent } from "./economy-intent.mts";

function makeStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null, clear: () => values.clear(),
    getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
  };
}

for (const intent of [
  { kind: "transfer", payload: { recipientPublicId: "alice1234", currency: "coin", amount: 7 } },
  { kind: "transfer", payload: { recipient: "Example", currency: "coin", amount: 3 } },
  { kind: "purchase", payload: { itemCode: "background", quantity: 1 } },
] satisfies EconomyIntent[]) {
  test("an unacknowledged " + intent.kind + " replays its original recipient field, parameters and receipt key", () => {
    const storage = makeStorage();
    const first = beginEconomyIntent(storage, "buyer", intent);
    const restored = pendingEconomyIntent(storage, "buyer");
    assert.ok(restored);
    assert.deepEqual(economyIntentRequest(restored), economyIntentRequest(first));
    assert.deepEqual(JSON.parse(economyIntentRequest(restored).options.body), { ...intent.payload, idempotencyKey: first.key });
    assert.equal(economyIntentRequest(restored).options.headers["Idempotency-Key"], first.key);
    assert.notEqual(beginEconomyIntent(storage, "other", intent).key, first.key);
    settleEconomyIntent(storage, "buyer", first.key);
    const next = beginEconomyIntent(storage, "buyer", intent);
    assert.notEqual(next.key, first.key);
    settleEconomyIntent(storage, "buyer", first.key);
    assert.equal(pendingEconomyIntent(storage, "buyer")?.key, next.key);
  });
}

test("shop use replays the uploaded file or heat target and its key after reload", () => {
  const storage = makeStorage();
  for (const payload of [{ itemCode: "background", fileId: "file00001" }, { itemCode: "ticket", targetType: "mod", targetId: "target001" }]) {
    const intent = beginEconomyIntent(storage, "buyer", { kind: "use", payload });
    const replay = pendingEconomyIntent(storage, "buyer")!;
    assert.deepEqual(replay, intent);
    const request = economyIntentRequest(replay);
    assert.equal(request.path, "/api/v1/users/me/shop/use");
    assert.equal(request.options.headers["Idempotency-Key"], intent.key);
    assert.deepEqual(JSON.parse(request.options.body), payload);
    settleEconomyIntent(storage, "buyer", intent.key);
    assert.equal(pendingEconomyIntent(storage, "buyer"), null);
  }
});
