// Measure every dirty floating surface before writing any positions.
type Measure = () => (() => void) | undefined;
const dirty = new Set<Measure>();
let frame = 0;
function flush() {
  frame = 0;
  const measurements = Array.from(dirty);
  dirty.clear();
  measurements.map(measure => measure()).forEach(write => write?.());
}

export function anchorFrame(measure: Measure) {
  const schedule = () => {
    dirty.add(measure);
    if (!frame) frame = requestAnimationFrame(flush);
  };
  schedule.cancel = () => {
    dirty.delete(measure);
    if (!dirty.size && frame) { cancelAnimationFrame(frame); frame = 0; }
  };
  return schedule;
}
