// Preserve integer literals outside the safe Number range before JSON.parse rounds them.
// Quoted strings (including escaped quotes) pass through unchanged.
export function parseTaskJSON(source: string): unknown {
  return JSON.parse(source.replace(/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g, token =>
    /^-?\d+$/.test(token) && !Number.isSafeInteger(Number(token)) ? JSON.stringify(token) : token,
  ));
}

type TaskAmount = number | string;
type TaskFields = {
  condition: { target?: TaskAmount };
  rewards: { experience?: TaskAmount; currencies?: Record<string, TaskAmount> };
};

function integerLiteral(value: TaskAmount | undefined, minimum: number): string {
  const text = String(value);
  if (!/^\d{1,19}$/.test(text) || (typeof value === "number" && !Number.isSafeInteger(value))) throw new RangeError("Invalid task integer");
  const number = BigInt(text);
  if (number < minimum || number > 9223372036854775807n) throw new RangeError("Invalid task integer");
  return number.toString();
}

// Compose only the validated integer fields as literals. All business text and keys
// still pass through the native JSON serializer, including names containing quotes.
function withJSONFields(fields: object, encoded: [string, string][]) {
  const original = JSON.stringify(fields);
  const extra = encoded.map(([key, value]) => JSON.stringify(key) + ":" + value).join(",");
  return original.slice(0, -1) + (original.length > 2 && extra ? "," : "") + extra + "}";
}

export function serializeTask<T extends TaskFields>(task: T): string {
  const { condition, rewards, ...metadata } = task;
  const { target, ...filters } = condition;
  const { experience, currencies, ...otherRewards } = rewards;
  const amounts: [string, string][] = Object.entries(currencies ?? {}).map(([code, value]) => [code, integerLiteral(value, 1)]);
  const rewardFields: [string, string][] = [["currencies", withJSONFields({}, amounts)]];
  if (experience !== undefined) rewardFields.push(["experience", integerLiteral(experience, 0)]);
  return withJSONFields(metadata, [
    ["condition", withJSONFields(filters, [["target", integerLiteral(target, 1)]])],
    ["rewards", withJSONFields(otherRewards, rewardFields)],
  ]);
}
