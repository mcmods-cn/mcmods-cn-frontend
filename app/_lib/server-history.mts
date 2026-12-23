import type { ServerHistory, ServerHistoryPoint } from "./server-api.ts";

export function nearestSample(times: number[], target: number) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  return lo === times.length || target - times[lo - 1] <= times[lo] - target ? lo - 1 : lo;
}

export function chartSeries(history: ServerHistory | null, columns: number) {
  const points = (history?.points ?? []).map(point => ({ ...point, time: Date.parse(point.checkedAt) }))
    .filter(point => Number.isFinite(point.time)).sort((a, b) => a.time - b.time);
  const timestamps = points.map(point => point.time);
  const start = Date.parse(history?.start ?? "");
  const end = Date.parse(history?.end ?? "");
  const firstTime = Number.isFinite(start) ? start : timestamps[0] ?? 0;
  const timeSpan = Math.max(1, (Number.isFinite(end) ? end : timestamps.at(-1) ?? firstTime) - firstTime);
  const segments: number[][] = [];
  let run: number[] = [];
  let bucket = -1, first = -1, last = -1, min = -1, max = -1, maxPlayers = 1;
  function flush() {
    if (first < 0) return;
    run.push(...[...new Set([first, min, max, last])].sort((a, b) => a - b));
    first = -1;
  }
  function breakRun() {
    flush();
    if (run.length) segments.push(run);
    run = [];
  }
  const measured = (point: ServerHistoryPoint) => point.online && typeof point.playersOnline === "number";
  points.forEach((point, index) => {
    const missing = point.gapBefore ?? (index > 0 && point.time - timestamps[index - 1] > 15 * 60_000);
    if (missing || !measured(point)) breakRun();
    if (!measured(point)) return;
    maxPlayers = Math.max(maxPlayers, point.playersOnline!, point.playersMax ?? 0);
    const column = Math.floor((point.time - firstTime) / timeSpan * columns);
    if (column !== bucket) flush();
    bucket = column;
    if (first < 0) first = min = max = index;
    if (point.playersOnline! < points[min].playersOnline!) min = index;
    if (point.playersOnline! > points[max].playersOnline!) max = index;
    last = index;
  });
  breakRun();
  return { points, timestamps, segments, maxPlayers, firstTime, timeSpan };
}
