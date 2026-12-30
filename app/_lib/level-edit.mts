type Levels = { roleTrackCode: string; levelThresholds: number[]; version?: number };

export function minimumThreshold(values: number[], index: number) {
  return index === 0 ? 0 : values[index - 1] + 1;
}

export function invalidThreshold(values: number[]) {
  return values.findIndex((value, index) => !Number.isSafeInteger(value) || value < minimumThreshold(values, index));
}

export function sameLevels(a: Levels, b: Levels) {
  return a.roleTrackCode === b.roleTrackCode && JSON.stringify(a.levelThresholds) === JSON.stringify(b.levelThresholds);
}

// Reapply only changed thresholds when the track is still the same.
// A concurrent track change invalidates the meaning of each position.
export function mergeLevels(base: Levels, local: Levels, current: Levels): Levels | undefined {
  if (local.roleTrackCode !== base.roleTrackCode) return { ...local, version: current.version };
  if (base.roleTrackCode !== current.roleTrackCode || base.levelThresholds.length !== current.levelThresholds.length) return;
  return {
    ...current,
    levelThresholds: local.levelThresholds.map((value, i) =>
      value === base.levelThresholds[i] ? current.levelThresholds[i] : value),
  };
}
