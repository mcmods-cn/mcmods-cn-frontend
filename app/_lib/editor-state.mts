export function balanceAfterRead<T extends { code: string; balance: number }>(
  items: T[], requested?: string,
) {
  const current = requested ? items.find(row => row.code === requested) : items[0];
  // A refreshed balance is never a new intent, even for an absolute write.
  return { code: current?.code ?? "", amount: current && !requested ? String(current.balance) : "" };
}

export function pendingEdit<T>(changes: Record<string, T>, key: string, value?: T) {
  const next = { ...changes };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}
