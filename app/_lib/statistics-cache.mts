// The API returns both projections. Keep one overview per account panel and only
// the activity slice for each visited range. Never extend a slice's TTL on read.
export function statisticsCache<T extends { range: string; cumulative?: A; selectedRange?: A }, A>(now = Date.now) {
  const ranges = new Map<string, { expires: number; activity?: A }>();
  let latest: T | undefined;
  return {
    put(value: T) {
      latest = value;
      const expires = now() + 60_000;
      ranges.set(value.range, { expires, activity: value.selectedRange });
      if (value.cumulative) ranges.set("all", { expires, activity: value.cumulative });
    },
    get(range: string) {
      const cached = ranges.get(range);
      if (!latest || !cached || cached.expires <= now()) return;
      return { ...latest, range, selectedRange: cached.activity };
    },
    clear() { latest = undefined; ranges.clear(); },
  };
}
