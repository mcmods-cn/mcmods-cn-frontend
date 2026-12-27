export function transferEstimate(input: string, taxBps: number) {
  if (!/^[0-9]+$/.test(input)) return;
  const amount = Number(input);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000_000) return;
  // Split before multiplication to keep the basis-point calculation exact.
  const tax = Math.floor(amount / 10_000) * taxBps + Math.ceil((amount % 10_000) * taxBps / 10_000);
  return { amount, tax, received: amount - tax };
}

export function taskProgress(progress: number, target: number) {
  const complete = progress >= target;
  return { complete, percent: complete ? 100 : Math.min(99, Math.round(progress / target * 100)) };
}

// Transactions are append-only and sorted newest first. Compare contiguous
// rows, not a set of IDs, since identical-looking purchases can be distinct.
export function mergeTransactionHead<T>(head: T[], previous: T[], identity: (item: T) => string) {
  const before = previous.map(identity);
  const after = head.map(identity);
  for (let size = Math.min(before.length, after.length); size > 0; size--) {
    if (after.slice(-size).every((item, i) => item === before[i])) return { items: [...head, ...previous.slice(size)], overlap: size };
  }
  return { items: head, overlap: 0 };
}
